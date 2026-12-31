import { existsSync } from 'node:fs'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { fileURLToPath } from 'node:url'
import fastifyStatic from '@fastify/static'
import Fastify, { type FastifyReply, type FastifyRequest, LogController } from 'fastify'
import { knowsLanguage, MAX_PIECE_BYTES, MAX_SENTENCE } from '../../shared/speech.ts'
import {
  type Decider, DECIDERS, FAILURE_CODES, type FailureCode, type PageAction, type SessionRequest, type SettingsView, type ToolCall, type TurnEvent, type TurnInput,
  type Usage, type VoiceConfig,
} from '../../shared/types.ts'
import { primaryLanguage } from '../../shared/voices.ts'
import type { Account, Verify } from './auth.ts'
import { type Conversation, Conversations, RESERVED_TOOLS } from './conversations.ts'
import type { Database } from './db.ts'
import { type Products, ProductUnauthorized } from './mcp.ts'
import type { Metrics } from './metrics.ts'
import { instructions } from './providers/instructions.ts'
import { ProviderError } from './providers/types.ts'
import type { SecretBox } from './secrets.ts'
import { active, checkSpeed, checkTemperature, checkVoice, SettingsError, SettingsStore, VersionConflict } from './settings.ts'
import { isPiece, SAMPLES, SpeechError, type SpeechService } from './speech.ts'
import { span, traceId } from './tracing.ts'
import { parseUsage, UsageStore } from './usage.ts'
import type { ProviderAdapter } from './providers/types.ts'

export type Dependencies = {
  db: Database
  box: SecretBox
  verify: Verify
  providers: ProviderAdapter[]
  products: Products
  speech: SpeechService
  metrics: Metrics
  authUrl: string
  /** How long authBuddy may take to answer. */
  authTimeoutMs?: number
  now?: () => Date
  log?: boolean
  staticDirs?: { web?: string; widget?: string }
}

const AUDIO_ROUTE = '/voice/api/sessions/:id/audio'
const END_REASONS = ['button', 'requested', 'silence', 'duration', 'hidden', 'signed_out', 'limit', 'connection', 'error']
const TOOL_NAME = /^[a-z][a-z0-9_]{0,63}$/
const LANGUAGE_TAG = /^[a-z]{2,3}(-[A-Za-z0-9]{2,8}){0,3}$/
const MAX_WORDS = 8000
/** A turn carries tool results, which can be long lists, and reports of confirmed actions. */
const MAX_TURN_BYTES = 1024 * 1024
const SIGN_IN_ACTIONS = ['token', 'refresh', 'logout']
/** A code, a verifier, and an address. */
const MAX_SIGN_IN_BYTES = 16 * 1024
const RENEWAL_COOKIE = '__Secure-homebuddy-renewal='

/** Of the cookies of this host, authBuddy gets the renewal cookie only. */
const renewalCookie = (header: string | undefined) =>
  (header ?? '').split(';').map((part) => part.trim()).filter((part) => part.startsWith(RENEWAL_COOKIE)).join('; ')

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

function sessionRequest(body: unknown): SessionRequest | null {
  if (!isObject(body) || typeof body.product !== 'string' || body.contract !== 1 || !isObject(body.offer)) return null
  const offer = body.offer
  if (!(offer.type === 'simulated-token' || (offer.type === 'webrtc-sdp' && typeof offer.sdp === 'string')
    || (offer.type === 'text-turns' && typeof offer.language === 'string' && LANGUAGE_TAG.test(offer.language)))) return null
  const actions = (body.pageActions ?? []) as PageAction[]
  const valid = Array.isArray(actions) && actions.length <= 10 && actions.every((action) => isObject(action)
    && typeof action.name === 'string' && TOOL_NAME.test(action.name) && !action.name.includes('__') && !RESERVED_TOOLS.includes(action.name)
    && typeof action.description === 'string' && isObject(action.parameters))
  return valid ? body as SessionRequest : null
}

function turnInput(value: unknown): TurnInput[] | null {
  const valid = Array.isArray(value) && value.length > 0 && value.length <= 50 && value.every((entry: unknown) => isObject(entry)
    && (entry.type === 'result' ? typeof entry.callId === 'string'
      : (entry.type === 'text' || entry.type === 'note') && typeof entry.text === 'string'
        // A note can hold the results of a confirmed action; only the size of the body limits it.
        && entry.text.trim() !== '' && (entry.type === 'note' || entry.text.length <= MAX_WORDS)))
  return valid ? value as TurnInput[] : null
}

export function buildApp(dependencies: Dependencies) {
  const { db, box, verify, providers, products, speech, metrics } = dependencies
  const settings = new SettingsStore(db, box, providers)
  const usage = new UsageStore(db, dependencies.now)
  const conversations = new Conversations(products, metrics, (name) => settings.productEnabled(name),
    () => (dependencies.now?.() ?? new Date()).getTime())

  const app = Fastify({
    bodyLimit: 256 * 1024,
    logger: dependencies.log ?? false,
    // The default request log holds URLs; ours holds the route template and no content.
    logController: new LogController({ disableRequestLogging: true }),
  })

  const traces = new WeakMap<FastifyRequest, string>()
  app.addHook('onResponse', async (request, reply) => {
    const route = request.routeOptions.url
    // Sound arrives seven times a second.
    const usual = route === '/healthz' || (route === AUDIO_ROUTE && reply.statusCode < 400)
    if (route && !usual) request.log.info({
      method: request.method, route, status: reply.statusCode, trace: traces.get(request),
    }, 'request')
  })

  app.setErrorHandler((error, request, reply) => {
    if (error instanceof SettingsError)
      return reply.code(400).send({ message: error.message, fieldErrors: { [error.field]: error.message } })
    if (error instanceof VersionConflict)
      return reply.code(409).send({ code: 'conflict', message: 'Someone else changed the settings. Reload and try again.' })
    if (error instanceof ProductUnauthorized)
      return reply.code(401).send({ code: 'unauthorized', message: 'Sign in again.' })
    if (error instanceof SpeechError)
      return reply.code(error.code === 'speech-unavailable' ? 503 : 502).send({ code: error.code, message: error.message })
    const status = (error as { statusCode?: number }).statusCode ?? 500
    if (status >= 500) request.log.error({ trace: traceId(), error: (error as Error).name }, 'request failed')
    return reply.code(status).send({ message: status < 500 ? (error as Error).message : 'Something went wrong.' })
  })

  app.addContentTypeParser('application/octet-stream', { parseAs: 'buffer' }, (_request, body, done) => done(null, body))

  /** Wraps a handler that needs a homeBuddy token with the audience voicebuddy. */
  const signedIn = (handler: (request: FastifyRequest, reply: FastifyReply, account: Account, token: string) => unknown) =>
    async (request: FastifyRequest, reply: FastifyReply) => {
      const account = await verify(request.headers.authorization)
      if (!account) return reply.code(401).send({ code: 'unauthorized', message: 'Sign in again.' })
      const token = request.headers.authorization!.slice('Bearer '.length)
      return span(`${request.method} ${request.routeOptions.url}`, {},
        async () => {
          const trace = traceId()
          if (trace) traces.set(request, trace)
          return handler(request, reply, account, token)
        }, request.headers)
    }

  const who = (account: Account) => account.email || account.id
  const params = (request: FastifyRequest) => request.params as Record<string, string>
  const body = (request: FastifyRequest) => (isObject(request.body) ? request.body : {})
  const notFound = (reply: FastifyReply) => reply.code(404).send({ message: 'Not found' })

  app.addHook('onClose', async () => conversations.forgetAll())

  app.get('/healthz', async () => ({ status: 'ok' }))

  // Voice API, used by the widget through each product's /voice/ proxy.

  app.get('/voice/api/config', signedIn(async (): Promise<VoiceConfig> => {
    const current = settings.get()
    const { provider } = active(current, providers)
    const kind = settings.provider(provider)?.speech ?? 'provider'
    return {
      enabled: current.enabled,
      configured: settings.key(provider) !== null,
      limitReached: usage.limitReached(current.timeZone, current.dailyLimitUsd),
      provider,
      providerName: settings.provider(provider)?.name ?? provider,
      speech: kind,
      speechReady: kind === 'provider' || await speech.ready(),
      language: current.language,
      silenceTimeoutSeconds: current.silenceTimeoutSeconds,
      maxDurationSeconds: current.maxDurationSeconds,
    }
  }))

  app.post('/voice/api/sessions', signedIn(async (request, reply, account, token) => {
    const input = sessionRequest(request.body)
    if (!input || !products.urls.has(input.product))
      return reply.code(400).send({ code: 'invalid', message: 'Invalid session request.' })
    const current = settings.get()
    const refuse = (code: string, message: string) => reply.code(409).send({ code, message })
    if (!current.enabled) return refuse('voice_off', 'Voice control is switched off.')
    const choice = active(current, providers)
    const provider = settings.provider(choice.provider)
    const key = provider && settings.key(provider.id)
    if (!provider || !key) return refuse('not_configured', 'Voice control is not set up yet.')
    if (usage.limitReached(current.timeZone, current.dailyLimitUsd))
      return refuse('limit_reached', 'The daily spending limit is used up.')
    // The speech service hears and speaks in one language, so the answer uses the same one.
    const language = current.language === 'auto' && input.offer.type === 'text-turns' ? input.offer.language : current.language
    const spoken = primaryLanguage(language)
    if (provider.speech === 'service') {
      if (!knowsLanguage(spoken)) return refuse('language', 'homeBuddy cannot recognize and speak this language.')
      if (!await speech.ready()) throw new SpeechError('speech-unavailable')
    }

    const conversation = await conversations.prepare({
      account: account.id, product: input.product, provider: provider.id, model: choice.model,
      pageActions: input.pageActions ?? [],
      // The same margin as for the words of the conversation, for the time it takes to open it.
      maxSeconds: current.maxDurationSeconds + 60,
    }, token)
    const started = performance.now()
    let connection
    try {
      const config = {
        model: choice.model,
        voice: choice.voice,
        instructions: instructions({
          language, context: conversations.contexts(conversation),
          unavailable: conversation.unavailable, page: input.page,
        }),
        tools: conversations.tools(conversation),
        safetyId: box.accountHash(account.id),
        language,
      }
      connection = await provider.openSession(config, input.offer, key)
      const text = provider.openConversation?.(config, key)
      // One minute more than the longest conversation, for pages that disappear without a word.
      if (text) conversations.keepText(conversation, text, speech.open(conversation.id, {
        language: spoken, voice: current.pokkaVoices[spoken]!, temperature: current.speechTemperature, speed: current.speechSpeed,
      }), current.maxDurationSeconds + 60)
    } catch (error) {
      if (!(error instanceof ProviderError)) throw error
      metrics.providerErrors.inc({ provider: provider.id })
      return reply.code(502).send({ code: 'provider_error', message: error.message })
    }
    metrics.connectSeconds.observe({ provider: provider.id }, (performance.now() - started) / 1000)
    conversations.add(conversation)
    usage.startSession({
      id: conversation.id, account: account.id, product: input.product, provider: provider.id, model: choice.model,
    })
    metrics.sessions.inc({ product: input.product, provider: provider.id })
    return { sessionId: conversation.id, provider: provider.id, connection }
  }))

  const inConversation = (handler: (request: FastifyRequest, reply: FastifyReply, conversation: Conversation, token: string) => unknown) =>
    signedIn(async (request, reply, account, token) => {
      const conversation = conversations.get(params(request).id!, account.id)
      return conversation ? handler(request, reply, conversation, token) : notFound(reply)
    })

  app.post('/voice/api/sessions/:id/tool-calls', inConversation(async (request, reply, conversation, token) => {
    const calls = body(request).calls as ToolCall[]
    const valid = Array.isArray(calls) && calls.length > 0 && calls.length <= 20 && calls.every((call) =>
      isObject(call) && typeof call.callId === 'string' && typeof call.name === 'string' && typeof call.arguments === 'string')
    if (!valid) return reply.code(400).send({ message: 'Invalid tool calls.' })
    return conversations.runToolCalls(conversation, calls, token)
  }))

  app.post('/voice/api/sessions/:id/confirmations/:confirmation', inConversation(async (request, reply, conversation, token) => {
    // A widget script from before `by` existed only confirms by a press.
    const { confirm, by = 'button' } = body(request)
    if (typeof confirm !== 'boolean' || !DECIDERS.includes(by as Decider))
      return reply.code(400).send({ message: 'Invalid confirmation.' })
    const result = await conversations.confirm(conversation, params(request).confirmation!, confirm, by as Decider, token)
    if (result === 'press') return reply.code(409).send({ code: 'press_required', message: 'Only a press confirms this.' })
    return result ?? notFound(reply)
  }))

  // Sound of the composed mode. Seven requests a second leave no trace of their own.
  app.post(AUDIO_ROUTE, { bodyLimit: MAX_PIECE_BYTES }, async (request, reply) => {
    const account = await verify(request.headers.authorization)
    if (!account) return reply.code(401).send({ code: 'unauthorized', message: 'Sign in again.' })
    const session = conversations.get(params(request).id!, account.id)?.speech
    if (!session) return notFound(reply)
    const piece = Number((request.query as Record<string, unknown>).piece)
    if (!isPiece(request.body) || !Number.isInteger(piece) || piece < 1 || piece > 1_000_000)
      return reply.code(400).send({ message: 'Invalid sound.' })
    if (!session.allows(request.body.length)) return reply.code(429).send({ message: 'Too much sound at once.' })
    return session.hear(piece, request.body)
  })

  /** Passes the sound on as it is made. A closed request stops the work on it. */
  async function sendSound(request: FastifyRequest, reply: FastifyReply, speak: (signal: AbortSignal) => AsyncGenerator<Uint8Array> | null) {
    const controller = new AbortController()
    const gone = () => { if (!reply.raw.writableFinished) controller.abort() }
    reply.raw.on('close', gone)
    try {
      const sound = speak(controller.signal)
      if (!sound) return reply.code(429).send({ code: 'busy', message: 'Something else is being spoken.' })
      // Until the first sound a failure can still be told.
      const first = await sound.next()
      reply.hijack()
      reply.raw.writeHead(200, {
        'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no',
      })
      const rest = async function* () {
        if (!first.done) yield first.value
        yield* sound
      }
      // A failure from here on breaks the connection, which tells it to the widget.
      await pipeline(Readable.from(rest(), { objectMode: false }), reply.raw)
    } catch (error) {
      if (!reply.sent) throw error
      if (!controller.signal.aborted) request.log.warn({ trace: traceId(), error: (error as Error).name }, 'speech failed')
      reply.raw.destroy()
    } finally {
      reply.raw.off('close', gone)
    }
  }

  app.post('/voice/api/sessions/:id/speech', inConversation(async (request, reply, conversation) => {
    const session = conversation.speech
    if (!session) return notFound(reply)
    const { text } = body(request)
    if (typeof text !== 'string' || text.trim() === '' || text.length > MAX_SENTENCE)
      return reply.code(400).send({ message: 'Invalid sentence.' })
    return sendSound(request, reply, (signal) => session.speak(text, signal))
  }))

  const limitReached = () => {
    const current = settings.get()
    return usage.limitReached(current.timeZone, current.dailyLimitUsd)
  }

  function recordUsage(conversation: Conversation, seq: number, tokens: Usage) {
    const provider = settings.provider(conversation.provider)!
    const price = settings.prices(provider)[conversation.model]!
    const amount = usage.record(conversation.id, seq, tokens, price, settings.get().timeZone)
    if (amount === 0) return
    metrics.cost.inc({ provider: provider.id, product: conversation.product }, amount)
    for (const [kind, count] of Object.entries(tokens)) metrics.tokens.inc({ provider: provider.id, kind }, count)
  }

  app.post('/voice/api/sessions/:id/turns', { bodyLimit: MAX_TURN_BYTES }, inConversation(async (request, reply, conversation) => {
    if (!conversation.textTurns)
      return reply.code(409).send({ code: 'no_turns', message: 'This provider answers in the browser.' })
    const input = turnInput(body(request).input)
    if (!input) return reply.code(400).send({ message: 'Invalid turn.' })

    // One turn at a time: a new one stops the one that is still running.
    const previous = conversation.turn
    const controller = new AbortController()
    const finished = Promise.withResolvers<void>()
    conversation.turn = { controller, done: finished.promise }
    const gone = () => { if (!reply.raw.writableFinished) controller.abort() }
    reply.raw.on('close', gone)
    try {
      previous?.controller.abort()
      await previous?.done
      const { text } = conversation
      if (!text) return notFound(reply)
      const onlyResults = input.every((entry) => entry.type === 'result' && text.outstanding.has(entry.callId))
      if (!onlyResults && limitReached())
        return reply.code(409).send({ code: 'limit_reached', message: 'The daily spending limit is used up.' })
      // Nothing was accepted yet, so the widget sends its input again.
      if (controller.signal.aborted) return reply.code(409).send({ code: 'replaced', message: 'A newer turn has started.' })

      reply.hijack()
      reply.raw.writeHead(200, {
        'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store',
        // The products' nginx would otherwise hold the answer back.
        'X-Accel-Buffering': 'no',
      })
      reply.raw.flushHeaders()
      const send = (event: TurnEvent) => { if (!reply.raw.destroyed) reply.raw.write(`data: ${JSON.stringify(event)}\n\n`) }
      const calls: ToolCall[] = []
      try {
        for await (const output of text.respond(input, conversations.tools(conversation), controller.signal)) {
          if (output.type === 'text') send(output)
          else if (output.type === 'usage') recordUsage(conversation, ++conversation.turns, output.usage)
          else calls.push(...output.calls)
        }
        if (!controller.signal.aborted) send({ type: 'done', calls, limitReached: limitReached() })
      } catch (error) {
        metrics.providerErrors.inc({ provider: conversation.provider })
        if (!(error instanceof ProviderError)) request.log.error({ trace: traceId(), error: (error as Error).name }, 'turn failed')
        send({ type: 'error', message: error instanceof ProviderError ? error.message : 'Something went wrong.' })
        conversations.forget(conversation)
      }
      reply.raw.end()
    } finally {
      reply.raw.off('close', gone)
      if (conversation.turn?.controller === controller) conversation.turn = undefined
      finished.resolve()
    }
  }))

  app.post('/voice/api/sessions/:id/usage', inConversation(async (request, reply, conversation) => {
    const seq = body(request).seq
    const tokens = parseUsage(body(request).usage)
    if (!tokens || !Number.isInteger(seq) || (seq as number) < 0 || (seq as number) > 10_000)
      return reply.code(400).send({ message: 'Invalid usage report.' })
    if (conversation.textTurns) return reply.code(409).send({ code: 'measured', message: 'The usage is measured by voiceBuddy.' })
    recordUsage(conversation, seq as number, tokens)
    return { limitReached: limitReached() }
  }))

  app.post('/voice/api/sessions/:id/end', inConversation(async (request, reply, conversation) => {
    const { durationSeconds, reason, code } = body(request)
    if (!Number.isInteger(durationSeconds) || !END_REASONS.includes(String(reason)))
      return reply.code(400).send({ message: 'Invalid end report.' })
    if (usage.endSession(conversation.id, Math.max(0, Math.min(durationSeconds as number, 3600)), String(reason))) {
      metrics.sessionEnds.inc({ product: conversation.product, provider: conversation.provider, reason: String(reason) })
      // The code comes from the browser, so nothing outside the fixed list reaches the log.
      if (reason === 'error' || reason === 'connection') request.log.warn({
        trace: traceId(), product: conversation.product, provider: conversation.provider, reason,
        code: FAILURE_CODES.includes(code as FailureCode) ? code : 'unknown',
      }, 'conversation failed')
    }
    // Usage of the last response may still arrive, so the conversation only loses its pending actions.
    conversations.end(conversation)
    return {}
  }))

  // Settings web service.

  const view = async (): Promise<SettingsView> => ({
    settings: settings.get(),
    providers: providers.map((provider) => ({
      id: provider.id,
      name: provider.name,
      models: provider.models(),
      voices: provider.voices(),
      speech: provider.speech,
      credential: provider.credential,
      key: settings.keyStatus(provider.id),
      prices: settings.prices(provider),
    })),
    products: await Promise.all([...products.urls.keys()].map(async (name) => ({
      name, enabled: settings.productEnabled(name), reachable: await products.reachable(name),
    }))),
    speechReady: await speech.ready(),
  })

  app.get('/api/settings', signedIn(view))
  app.put('/api/settings', signedIn(async (request, _reply, account) => {
    settings.update(request.body, who(account))
    return view()
  }))
  app.put('/api/settings/keys/:provider', signedIn(async (request, _reply, account) => {
    settings.setKey(params(request).provider!, body(request).key, who(account))
    return view()
  }))
  app.delete('/api/settings/keys/:provider', signedIn(async (request, _reply, account) => {
    settings.deleteKey(params(request).provider!, who(account))
    return view()
  }))
  app.put('/api/settings/prices/:provider/:model', signedIn(async (request, _reply, account) => {
    settings.setPrice(params(request).provider!, params(request).model!, request.body, who(account))
    return view()
  }))
  app.put('/api/settings/products/:name', signedIn(async (request, reply, account) => {
    if (!products.urls.has(params(request).name!)) return notFound(reply)
    settings.setProduct(params(request).name!, body(request).enabled, who(account))
    return view()
  }))
  // Tests the key of the provider that the page shows, which may not be saved as the choice yet.
  app.post('/api/settings/test', signedIn(async (request, reply) => {
    const asked = (request.body ?? {}) as { provider?: unknown; model?: unknown }
    let choice = active(settings.get(), providers)
    if (asked.provider !== undefined) {
      const named = providers.find((entry) => entry.id === asked.provider)
      if (!named || !named.models().includes(String(asked.model))) return reply.code(400).send({ message: 'Unknown provider or model.' })
      choice = { ...choice, provider: named.id, model: String(asked.model) }
    }
    const provider = settings.provider(choice.provider)!
    const key = settings.key(provider.id)
    if (!key) return { ok: false, message: `No ${provider.credential.name} is saved.` }
    try {
      await provider.testKey(key, choice.model)
      return { ok: true, message: `${provider.name} accepts the ${provider.credential.name} and the model ${choice.model}.` }
    } catch (error) {
      if (!(error instanceof ProviderError)) throw error
      metrics.providerErrors.inc({ provider: provider.id })
      return { ok: false, message: error.message }
    }
  }))
  // Speaks a fixed text with the voice that the page shows, which may not be saved yet.
  const sampling = new Set<string>()
  app.post('/api/settings/speech-sample', signedIn(async (request, reply, account) => {
    const { language: asked, voice: chosen, temperature: wanted, speed: pace } = body(request)
    const language = String(asked)
    const voice = checkVoice(language, chosen)
    const temperature = checkTemperature(wanted)
    const speed = checkSpeed(pace)
    if (sampling.has(account.id)) return reply.code(429).send({ code: 'busy', message: 'A sample is already being played.' })
    sampling.add(account.id)
    try {
      return await sendSound(request, reply, (signal) => speech.speak(SAMPLES[language]!, { language, voice, temperature, speed }, signal))
    } finally {
      sampling.delete(account.id)
    }
  }))
  app.get('/api/usage', signedIn(async () => {
    const current = settings.get()
    return usage.view(current.timeZone, current.dailyLimitUsd)
  }))

  // Single sign-on of the settings web service (root capability homebuddy-single-sign-on). Of authBuddy,
  // this host forwards the exchange, the renewal, and the sign-out, and nothing else: passwords are entered
  // at the auth host only. Nothing that passes here is logged or traced.
  app.register(async (auth) => {
    // The body goes on as it came. A renewal and a sign-out have none, also when they name a content type.
    auth.removeAllContentTypeParsers()
    auth.addContentTypeParser('*', { parseAs: 'buffer', bodyLimit: MAX_SIGN_IN_BYTES }, (_request, received, done) => done(null, received))

    auth.post('/api/auth/:action', async (request, reply) => {
      const action = params(request).action!
      if (!SIGN_IN_ACTIONS.includes(action)) return notFound(reply)
      const received = Buffer.isBuffer(request.body) && request.body.length > 0 ? request.body : undefined
      // Traefik sets X-Forwarded-For itself; the address of this connection is added, as a proxy does.
      const headers: Record<string, string> = {
        'X-Forwarded-For': [request.headers['x-forwarded-for'], request.socket.remoteAddress].filter(Boolean).join(', '),
      }
      const { origin } = request.headers
      if (origin !== undefined) headers.Origin = origin
      const cookie = renewalCookie(request.headers.cookie)
      if (cookie) headers.Cookie = cookie
      if (received) headers['Content-Type'] = request.headers['content-type'] ?? 'application/json'
      let response: Response
      let answer: Buffer
      try {
        response = await fetch(`${dependencies.authUrl}/auth/${action}`, {
          method: 'POST', headers, body: received && new Uint8Array(received),
          // The cookie goes to this address only.
          redirect: 'manual',
          signal: AbortSignal.timeout(dependencies.authTimeoutMs ?? 10_000),
        })
        answer = Buffer.from(await response.arrayBuffer())
      } catch {
        // Not 401: that would tell the page that the user is signed out.
        return reply.code(503).header('Cache-Control', 'no-store').send({ message: 'Sign-in is temporarily unavailable.' })
      }
      for (const name of ['content-type', 'cache-control', 'retry-after']) {
        const value = response.headers.get(name)
        if (value !== null) reply.header(name, value)
      }
      const cookies = response.headers.getSetCookie()
      if (cookies.length) reply.header('set-cookie', cookies)
      return reply.code(response.status).send(answer.length ? answer : undefined)
    })
  })

  const directory = (url: string | undefined) => url && existsSync(url) ? url : undefined
  const widget = directory(dependencies.staticDirs?.widget)
  const web = directory(dependencies.staticDirs?.web)
  if (widget) app.register(fastifyStatic, { root: widget, prefix: '/voice/', index: false })
  if (web) {
    app.register(fastifyStatic, { root: web, prefix: '/', decorateReply: !widget })
    // The settings page also answers where authBuddy sends the browser back to.
    app.get('/auth/callback', (_request, reply) => reply.sendFile('index.html', web))
  }

  return { app, settings, usage, conversations }
}

export const staticDirs = () => ({
  web: fileURLToPath(new URL('../../web/dist', import.meta.url)),
  widget: fileURLToPath(new URL('../../widget/dist', import.meta.url)),
})
