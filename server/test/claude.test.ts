import { type AddressInfo, connect, createServer as createTcpServer } from 'node:net'
import { Writable } from 'node:stream'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ToolDefinition, TurnInput } from '../../shared/types.ts'
import { createMetrics } from '../src/metrics.ts'
import { ClaudeBridge } from '../src/providers/claude-bridge.ts'
import { claudeProvider } from '../src/providers/claude.ts'
import type { TextConversation, TurnOutput } from '../src/providers/types.ts'
import { SpeechService } from '../src/speech.ts'
import { calendarTools, fakeProduct, fakeSpeech, testApp, token } from './support.ts'

const command = [process.execPath, fileURLToPath(new URL('./fake-claude.mjs', import.meta.url))]
const tool = (name: string): ToolDefinition => ({ name, description: name, parameters: { type: 'object' } })
const tools = [tool('calendarbuddy__find_appointments'), tool('calendarbuddy__create_appointment'), tool('open_product')]
const say = (text: string): TurnInput => ({ type: 'text', text })
const cleanups: (() => unknown)[] = []
afterEach(async () => { for (const cleanup of cleanups.splice(0)) await cleanup() })

function open(language = 'en', key = 'token-value') {
  const conversation = claudeProvider({ command }).openConversation!(
    { model: 'claude-haiku-5-5', voice: 'device', instructions: 'Be brief.', tools, safetyId: '', language }, key)
  cleanups.push(() => conversation.close())
  return conversation
}

async function turn(conversation: TextConversation, input: TurnInput[], options: {
  tools?: ToolDefinition[]; signal?: AbortSignal; onText?: () => void
} = {}) {
  const all: TurnOutput[] = []
  for await (const output of conversation.respond(input, options.tools ?? tools, options.signal ?? new AbortController().signal)) {
    all.push(output)
    if (output.type === 'text') options.onText?.()
  }
  return {
    text: all.flatMap((output) => output.type === 'text' ? [output.text] : []).join(''),
    usage: all.flatMap((output) => output.type === 'usage' ? [output.usage] : []),
    calls: all.flatMap((output) => output.type === 'calls' ? output.calls : []),
  }
}

describe('Claude conversation', () => {
  it('answers with text and the measured usage', async () => {
    const answer = await turn(open(), [say('hello')])
    expect(answer.text).toBe('You said hello.')
    expect(answer.usage).toEqual([{ audioIn: 0, audioCached: 0, audioOut: 0, textIn: 115, textCached: 100, textOut: 20 }])
  })

  it('passes all calls on together and continues with their results', async () => {
    const conversation = open()
    const first = await turn(conversation, [say('two tools')])
    expect(first.text).toBe('Let me look. ')
    expect(first.calls.map((call) => call.name)).toEqual(['calendarbuddy__find_appointments', 'calendarbuddy__create_appointment'])
    expect(first.calls[0]!.arguments).toBe('{"id":7}')
    const second = await turn(conversation, first.calls.map((call, index) => ({ type: 'result', callId: call.callId, output: { index } })))
    expect(second.text).toContain('Results: {"index":0} {"index":1}')
    expect(conversation.outstanding.size).toBe(0)
  })

  it('names a call without a result, and answers words that came with results', async () => {
    const conversation = open()
    const { calls } = await turn(conversation, [say('two tools')])
    const next = await turn(conversation, [{ type: 'result', callId: calls[0]!.callId, output: 'done' }, say('history')])
    expect(JSON.parse(next.text)).toEqual(['two tools', '"done"', '{"error":"This call was not completed."}', 'history'])
  })

  it('stops when aborted and goes on with the same conversation', async () => {
    const conversation = open()
    const controller = new AbortController()
    const cut = await turn(conversation, [say('long')], { signal: controller.signal, onText: () => controller.abort() })
    expect(cut).toMatchObject({ text: 'Once. ', calls: [], usage: [{ textIn: 115 }] })
    const next = await turn(conversation, [{ type: 'note', text: 'Interrupted.' }, say('history')])
    expect(JSON.parse(next.text)).toEqual(['long', '[Screen event] Interrupted.', 'history'])
  })

  it('leaves a call of a name that was not offered to Claude Code, which has Claude try again', async () => {
    const conversation = open()
    const offered = [...tools, tool('cancel_actions')]
    const first = await turn(conversation, [say('invented name')], { tools: offered })
    expect(first.calls.map((call) => call.name)).toEqual(['cancel_actions'])
    const second = await turn(conversation, [{ type: 'result', callId: first.calls[0]!.callId, output: {} }], { tools: offered })
    expect(second.text).toContain('Results: {}')
  })

  it('offers exactly the loaded tools before the results are read', async () => {
    const conversation = open()
    const { calls } = await turn(conversation, [say('other product')])
    const next = await turn(conversation, [{ type: 'result', callId: calls[0]!.callId, output: {} }], { tools: [tool('shop__list')] })
    expect(next.text).toContain('Tools: shop__list')
    expect(next.text).not.toContain('open_product')
  })

  it('says briefly that it cannot help and continues', async () => {
    const conversation = open('de-DE')
    expect((await turn(conversation, [say('refuse')])).text).toBe('Dabei kann ich leider nicht helfen.')
    expect((await turn(conversation, [say('hello')])).text).toBe('You said hello.')
  })

  it('names the reason of a failure without the token', async () => {
    await expect(turn(open(), [say('sign-in')])).rejects.toThrow('Claude rejected the sign-in token')
    await expect(turn(open(), [say('crash')])).rejects.toThrow('Claude Code stopped unexpectedly.')
    const missing = claudeProvider({ command: ['no-such-program'] })
    await expect(missing.testKey('token-value', 'claude-haiku-5-5')).rejects.toThrow('Claude Code is not installed')
    await expect(missing.testKey('sk-ant-api03-hidden', 'claude-haiku-5-5')).rejects.toThrow('This is an API key.')
    await expect(claudeProvider({ command }).testKey('token-value', 'claude-haiku-5-5')).resolves.toBeUndefined()
  })

  it('gives Claude Code the token but none of the server\'s secrets', async () => {
    vi.stubEnv('VOICEBUDDY_SECRETS_KEY', 'secret')
    vi.stubEnv('ANTHROPIC_API_KEY', 'other-key')
    try {
      const { text } = await turn(open(), [say('environment')])
      expect(text).toContain('CLAUDE_CODE_OAUTH_TOKEN')
      expect(text).not.toMatch(/VOICEBUDDY_SECRETS_KEY|ANTHROPIC_API_KEY/)
      expect((await turn(open(), [say('arguments')])).text).not.toContain('token-value')
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it('limits the number of processes', () => {
    const provider = claudeProvider({ command })
    const start = () => provider.openConversation!({ model: 'm', voice: 'device', instructions: '', tools: [], safetyId: '', language: 'en' }, 'token')
    for (let count = 0; count < 3; count++) { const one = start(); cleanups.push(() => one.close()) }
    expect(start).toThrow('Too many conversations')
  })
})

describe('Claude Code that cannot be started', () => {
  it('frees its place, so that later conversations still try', async () => {
    const provider = claudeProvider({ command: ['\0'] })
    const config = { model: 'claude-haiku-5-5', voice: 'device', instructions: '', tools: [], safetyId: '', language: 'en' }
    for (let count = 0; count < 5; count++) {
      const turn = provider.openConversation!(config, 'sk-ant-oat-hidden')
        .respond([{ type: 'text', text: 'hi' }], [], new AbortController().signal)[Symbol.asyncIterator]()
      await expect(turn.next()).rejects.toThrow('could not be started')
    }
  })
})

describe('Claude bridge', () => {
  it('leads to the relay for the API host and refuses every other host', async () => {
    const relay = createTcpServer((socket) => { socket.on('error', () => {}); socket.end('relay') })
    await new Promise<void>((resolve) => relay.listen(0, '127.0.0.1', resolve))
    cleanups.push(() => relay.close())
    const proxy = new URL((await new ClaudeBridge(`127.0.0.1:${(relay.address() as AddressInfo).port}`).proxy())!)
    const ask = (host: string) => new Promise<string>((resolve) => {
      let answer = ''
      const socket = connect(Number(proxy.port), proxy.hostname, () => socket.write(`CONNECT ${host} HTTP/1.1\r\nHost: ${host}\r\n\r\n`))
      socket.on('data', (data) => { answer += data })
      socket.on('error', () => {})
      socket.on('close', () => resolve(answer))
    })
    expect(await ask('api.anthropic.com:443')).toMatch(/^HTTP\/1\.1 200 .*relay$/s)
    expect(await ask('example.com:443')).toMatch(/^HTTP\/1\.1 403/)
    expect(await new ClaudeBridge().proxy()).toBeUndefined()
  })
})

async function start(options: { log?: Writable } = {}) {
  const calendar = await fakeProduct(calendarTools())
  const metrics = createMetrics()
  const service = await fakeSpeech()
  const app = await testApp({ calendarbuddy: calendar.url }, {
    providers: [claudeProvider({ command })], metrics, speech: new SpeechService(service.url, metrics), ...(options.log ? { log: { level: 'trace', stream: options.log } as never } : {}),
  })
  cleanups.push(() => app.app.close(), () => calendar.close(), () => service.close())
  await app.request('PUT', '/api/settings/keys/claude', { key: 'sk-ant-oat-hidden' })
  const bearer = await token()
  const session = await app.request('POST', '/voice/api/sessions',
    { product: 'calendarbuddy', contract: 1, offer: { type: 'text-turns', language: 'de-DE' } }, bearer)
  const base = `/voice/api/sessions/${session.body.sessionId}`
  const send = async (input: unknown, as = bearer) => {
    const response = await app.app.inject({ method: 'POST', url: `${base}/turns`, payload: { input }, headers: { authorization: `Bearer ${as}` } })
    const events = response.body.split('\n\n').filter((part) => part.startsWith('data: ')).map((part) => JSON.parse(part.slice(6)))
    return { status: response.statusCode, headers: response.headers, events, body: response.body }
  }
  return { ...app, calendar, metrics, bearer, session, base, send }
}

describe('conversation turns', () => {
  it('accepts long reports of the screen and long results, but not long speech', async () => {
    const app = await start()
    expect((await app.send([say('x'.repeat(8001))])).status).toBe(400)
    expect((await app.send([{ type: 'note', text: 'x'.repeat(300_000) }])).status).toBe(200)
    expect((await app.send([{ type: 'result', callId: 'none', output: 'x'.repeat(500_000) }, say('hi')])).status).toBe(200)
  })

  it('streams the text first and all calls at the end, and runs nothing itself', async () => {
    const app = await start()
    expect(app.session.body).toMatchObject({ provider: 'claude', connection: { type: 'text-turns' } })
    expect(app.session.raw).not.toContain('sk-ant')
    const first = await app.send([say('two tools')])
    expect(first.headers).toMatchObject({ 'content-type': 'text/event-stream', 'x-accel-buffering': 'no' })
    expect(first.events.map((event) => event.type)).toEqual(['text', 'done'])
    expect(app.calendar.calls.map((call) => call.name)).toEqual(['get_context'])
    const run = await app.request('POST', `${app.base}/tool-calls`, { calls: first.events[1].calls }, app.bearer)
    const second = await app.send(run.body.results.map((result: object) => ({ type: 'result', ...result })))
    expect(second.events[0].text).toContain('{"ok":"create_appointment"}')
    expect(second.events.at(-1)).toEqual({ type: 'done', calls: [], limitReached: false })
  })

  it('records the usage itself and refuses reports', async () => {
    const app = await start()
    await app.send([say('hello')])
    // 15 uncached, 100 cached, 20 out at the default prices of Haiku.
    const expected = (15 * 0.1 + 100 * 0.01 + 20 * 0.5) / 1e6
    const today = async () => (await app.request('GET', '/api/usage')).body.todayUsd
    expect(await today()).toBeCloseTo(expected, 12)
    const usage = { audioIn: 0, textIn: 9, audioCached: 0, textCached: 0, audioOut: 0, textOut: 9 }
    expect((await app.request('POST', `${app.base}/usage`, { seq: 9, usage }, app.bearer)).status).toBe(409)
    expect(await today()).toBeCloseTo(expected, 12)
  })

  it('says when the limit is reached and then takes only outstanding results', async () => {
    const app = await start()
    const { settings } = (await app.request('GET', '/api/settings')).body
    await app.request('PUT', '/api/settings', { ...settings, dailyLimitUsd: 0.000001 })
    const { events } = await app.send([say('two tools')])
    expect(events.at(-1).limitReached).toBe(true)
    const refused = await app.send([say('hello')])
    expect(refused).toMatchObject({ status: 409 })
    expect(refused.body).toContain('limit_reached')
    const results = events.at(-1).calls.map((call: { callId: string }) => ({ type: 'result', callId: call.callId, output: 1 }))
    expect((await app.send(results)).events.at(-1).type).toBe('done')
  })

  it('lets a new turn replace the running one', async () => {
    const app = await start()
    const first = app.send([say('long')])
    await vi.waitFor(async () => expect((await app.request('GET', '/api/usage')).status).toBe(200))
    await new Promise((resolve) => setTimeout(resolve, 300))
    const second = await app.send([say('history')])
    expect(JSON.parse(second.events[0].text)).toEqual(['long', 'history'])
    expect((await first).events.map((event) => event.type)).toEqual(['text'])
  })

  it('stops the generation when the widget disconnects', async () => {
    const app = await start()
    const address = await app.app.listen({ port: 0, host: '127.0.0.1' })
    const controller = new AbortController()
    const response = await fetch(`${address}${app.base}/turns`, {
      method: 'POST', signal: controller.signal, body: JSON.stringify({ input: [say('long')] }),
      headers: { Authorization: `Bearer ${app.bearer}`, 'Content-Type': 'application/json' },
    })
    await response.body!.getReader().read()
    controller.abort()
    await vi.waitFor(async () => expect((await app.request('GET', '/api/usage')).body.todayUsd).toBeGreaterThan(0))
    expect(JSON.parse((await app.send([say('history')])).events[0].text)).toEqual(['long', 'history'])
  })

  it('ends the conversation with the reason when Claude fails', async () => {
    const app = await start()
    const { events } = await app.send([say('sign-in')])
    expect(events).toEqual([{ type: 'error', message: expect.stringContaining('rejected the sign-in token') }])
    expect((await app.send([say('hello')])).status).toBe(404)
  })

  it('refuses invalid input, other accounts, and other kinds of providers', async () => {
    const app = await start()
    for (const input of [[], [say(' ')], [{ type: 'other' }], 'text']) expect((await app.send(input)).status).toBe(400)
    expect((await app.send([say('hello')], await token('account-2'))).status).toBe(404)
    const calendar = await fakeProduct(calendarTools())
    cleanups.push(() => calendar.close())
    const other = await testApp({ calendarbuddy: calendar.url })
    await other.request('PUT', '/api/settings/keys/simulated', { key: 'sk-good-key' })
    const { body } = await other.request('POST', '/voice/api/sessions', { product: 'calendarbuddy', contract: 1, offer: { type: 'simulated-token' } })
    expect((await other.request('POST', `/voice/api/sessions/${body.sessionId}/turns`, { input: [say('hello')] })).status).toBe(409)
  })

  it('forgets the words at the end, or a minute after the longest conversation', async () => {
    const ended = await start()
    await ended.request('POST', `${ended.base}/end`, { durationSeconds: 1, reason: 'button' }, ended.bearer)
    expect((await ended.send([say('hello')])).status).toBe(404)

    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      const app = await testApp({}, { providers: [claudeProvider({ command })] })
      cleanups.push(() => app.app.close())
      const close = vi.fn()
      const silence = vi.fn()
      const conversation = { textTurns: false } as never
      app.conversations.keepText(conversation, { outstanding: new Set(), respond: null as never, close }, { close: silence } as never, 660)
      vi.advanceTimersByTime(659_000)
      expect(close).not.toHaveBeenCalled()
      vi.advanceTimersByTime(1000)
      expect(close).toHaveBeenCalledOnce()
      expect(silence).toHaveBeenCalledOnce()
      expect((conversation as { text?: unknown }).text).toBeUndefined()
    } finally {
      vi.useRealTimers()
    }
  })

  it('leaves no words in logs, metrics, or the database', async () => {
    let log = ''
    const app = await start({ log: new Writable({ write(chunk, _encoding, done) { log += chunk; done() } }) })
    await app.send([say('Secret dentist')])
    await app.send([say('crash')])
    const database = ['sessions', 'usage_events', 'settings'].map((table) => JSON.stringify(app.db.prepare(`SELECT * FROM ${table}`).all())).join('')
    for (const place of [log, await app.metrics.registry.metrics(), database]) {
      expect(place).not.toMatch(/Secret|dentist|crash|sk-ant/)
    }
    expect(log).toContain('/voice/api/sessions/:id/turns')
  })
})

describe('configuration', () => {
  it('tells the widget and the settings page what Claude needs', async () => {
    const app = await start()
    expect((await app.request('GET', '/voice/api/config')).body).toMatchObject({ provider: 'claude', speech: 'service', speechReady: true, language: 'auto' })
    const { providers } = (await app.request('GET', '/api/settings')).body
    expect(providers[0]).toMatchObject({ speech: 'service', voices: ['device'], credential: { name: 'subscription token' } })
  })
})
