import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import fastifyStatic from '@fastify/static'
import Fastify, { type FastifyReply, type FastifyRequest, LogController } from 'fastify'
import type { PageAction, SessionRequest, SettingsView, ToolCall, VoiceConfig } from '../../shared/types.ts'
import type { Account, Verify } from './auth.ts'
import { type Conversation, Conversations, RESERVED_TOOLS } from './conversations.ts'
import type { Database } from './db.ts'
import { type Products, ProductUnauthorized } from './mcp.ts'
import type { Metrics } from './metrics.ts'
import { instructions } from './providers/instructions.ts'
import { ProviderError } from './providers/types.ts'
import type { SecretBox } from './secrets.ts'
import { SettingsError, SettingsStore, VersionConflict } from './settings.ts'
import { span, traceId } from './tracing.ts'
import { parseUsage, UsageStore } from './usage.ts'
import type { ProviderAdapter } from './providers/types.ts'

export type Dependencies = {
  db: Database
  box: SecretBox
  verify: Verify
  providers: ProviderAdapter[]
  products: Products
  metrics: Metrics
  authUrl: string
  now?: () => Date
  log?: boolean
  staticDirs?: { web?: string; widget?: string }
}

const END_REASONS = ['button', 'requested', 'silence', 'duration', 'hidden', 'signed_out', 'limit', 'connection', 'error']
const TOOL_NAME = /^[a-z][a-z0-9_]{0,63}$/

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

function sessionRequest(body: unknown): SessionRequest | null {
  if (!isObject(body) || typeof body.product !== 'string' || body.contract !== 1 || !isObject(body.offer)) return null
  const offer = body.offer
  if (!(offer.type === 'simulated-token' || (offer.type === 'webrtc-sdp' && typeof offer.sdp === 'string'))) return null
  const actions = (body.pageActions ?? []) as PageAction[]
  const valid = Array.isArray(actions) && actions.length <= 10 && actions.every((action) => isObject(action)
    && typeof action.name === 'string' && TOOL_NAME.test(action.name) && !action.name.includes('__') && !RESERVED_TOOLS.includes(action.name)
    && typeof action.description === 'string' && isObject(action.parameters))
  return valid ? body as SessionRequest : null
}

export function buildApp(dependencies: Dependencies) {
  const { db, box, verify, providers, products, metrics } = dependencies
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
    if (route && route !== '/healthz') request.log.info({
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
    const status = (error as { statusCode?: number }).statusCode ?? 500
    if (status >= 500) request.log.error({ trace: traceId(), error: (error as Error).name }, 'request failed')
    return reply.code(status).send({ message: status < 500 ? (error as Error).message : 'Something went wrong.' })
  })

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

  app.get('/healthz', async () => ({ status: 'ok' }))

  // Voice API, used by the widget through each product's /voice/ proxy.

  app.get('/voice/api/config', signedIn(async (): Promise<VoiceConfig> => {
    const current = settings.get()
    return {
      enabled: current.enabled,
      configured: settings.key(current.provider) !== null,
      limitReached: usage.limitReached(current.timeZone, current.dailyLimitUsd),
      provider: current.provider,
      providerName: settings.provider(current.provider)?.name ?? current.provider,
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
    const provider = settings.provider(current.provider)
    const key = provider && settings.key(provider.id)
    if (!provider || !key) return refuse('not_configured', 'Voice control is not set up yet.')
    if (usage.limitReached(current.timeZone, current.dailyLimitUsd))
      return refuse('limit_reached', 'The daily spending limit is used up.')

    const conversation = await conversations.prepare({
      account: account.id, product: input.product, provider: provider.id, model: current.model,
      pageActions: input.pageActions ?? [],
    }, token)
    const started = performance.now()
    let connection
    try {
      connection = await provider.openSession({
        model: current.model,
        voice: current.voice,
        instructions: instructions({
          language: current.language, context: conversations.contexts(conversation),
          unavailable: conversation.unavailable, page: input.page,
        }),
        tools: conversations.tools(conversation),
        safetyId: box.accountHash(account.id),
      }, input.offer, key)
    } catch (error) {
      if (!(error instanceof ProviderError)) throw error
      metrics.providerErrors.inc({ provider: provider.id })
      return reply.code(502).send({ code: 'provider_error', message: error.message })
    }
    metrics.connectSeconds.observe({ provider: provider.id }, (performance.now() - started) / 1000)
    conversations.add(conversation)
    usage.startSession({
      id: conversation.id, account: account.id, product: input.product, provider: provider.id, model: current.model,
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
    const confirm = body(request).confirm
    if (typeof confirm !== 'boolean') return reply.code(400).send({ message: 'Invalid confirmation.' })
    const result = await conversations.confirm(conversation, params(request).confirmation!, confirm, token)
    return result ?? notFound(reply)
  }))

  app.post('/voice/api/sessions/:id/usage', inConversation(async (request, reply, conversation) => {
    const seq = body(request).seq
    const tokens = parseUsage(body(request).usage)
    if (!tokens || !Number.isInteger(seq) || (seq as number) < 0 || (seq as number) > 10_000)
      return reply.code(400).send({ message: 'Invalid usage report.' })
    const current = settings.get()
    const provider = settings.provider(conversation.provider)!
    const price = settings.prices(provider)[conversation.model]!
    const amount = usage.record(conversation.id, seq as number, tokens, price, current.timeZone)
    if (amount > 0) {
      metrics.cost.inc({ provider: provider.id, product: conversation.product }, amount)
      for (const [kind, count] of Object.entries(tokens)) metrics.tokens.inc({ provider: provider.id, kind }, count)
    }
    return { limitReached: usage.limitReached(current.timeZone, current.dailyLimitUsd) }
  }))

  app.post('/voice/api/sessions/:id/end', inConversation(async (request, reply, conversation) => {
    const { durationSeconds, reason } = body(request)
    if (!Number.isInteger(durationSeconds) || !END_REASONS.includes(String(reason)))
      return reply.code(400).send({ message: 'Invalid end report.' })
    if (usage.endSession(conversation.id, Math.max(0, Math.min(durationSeconds as number, 3600)), String(reason))) {
      metrics.sessionEnds.inc({ product: conversation.product, provider: conversation.provider, reason: String(reason) })
    }
    // Usage of the last response may still arrive, so the conversation only loses its pending actions.
    conversation.pending = undefined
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
      key: settings.keyStatus(provider.id),
      prices: settings.prices(provider),
    })),
    products: await Promise.all([...products.urls.keys()].map(async (name) => ({
      name, enabled: settings.productEnabled(name), reachable: await products.reachable(name),
    }))),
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
  app.post('/api/settings/test', signedIn(async () => {
    const current = settings.get()
    const provider = settings.provider(current.provider)!
    const key = settings.key(provider.id)
    if (!key) return { ok: false, message: 'No API key is saved.' }
    try {
      await provider.testKey(key, current.model)
      return { ok: true, message: `${provider.name} accepts the key and the model ${current.model}.` }
    } catch (error) {
      if (!(error instanceof ProviderError)) throw error
      metrics.providerErrors.inc({ provider: provider.id })
      return { ok: false, message: error.message }
    }
  }))
  app.get('/api/usage', signedIn(async () => {
    const current = settings.get()
    return usage.view(current.timeZone, current.dailyLimitUsd)
  }))

  // Sign-in of the settings web service, forwarded to authBuddy with the client address.
  app.post('/api/auth/:action', async (request, reply) => {
    const action = params(request).action
    if (action !== 'login' && action !== 'register') return notFound(reply)
    const forwarded = [request.headers['x-forwarded-for'], request.socket.remoteAddress].filter(Boolean).join(', ')
    try {
      const response = await fetch(`${dependencies.authUrl}/auth/${action}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': forwarded },
        body: JSON.stringify(request.body ?? {}),
        signal: AbortSignal.timeout(10_000),
      })
      return reply.code(response.status)
        .type(response.headers.get('content-type') ?? 'application/json')
        .send(await response.text())
    } catch {
      return reply.code(503).send({ message: 'Sign-in is temporarily unavailable.' })
    }
  })

  const directory = (url: string | undefined) => url && existsSync(url) ? url : undefined
  const widget = directory(dependencies.staticDirs?.widget)
  const web = directory(dependencies.staticDirs?.web)
  if (widget) app.register(fastifyStatic, { root: widget, prefix: '/voice/', index: false })
  if (web) app.register(fastifyStatic, { root: web, prefix: '/', decorateReply: !widget })

  return { app, settings, usage, conversations }
}

export const staticDirs = () => ({
  web: fileURLToPath(new URL('../../web/dist', import.meta.url)),
  widget: fileURLToPath(new URL('../../widget/dist', import.meta.url)),
})
