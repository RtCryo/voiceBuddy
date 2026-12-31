import type { AddressInfo } from 'node:net'
import { Writable } from 'node:stream'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createMetrics } from '../src/metrics.ts'
import { claudeProvider } from '../src/providers/claude.ts'
import { openAiProvider } from '../src/providers/openai.ts'
import { simulatedProvider } from '../src/providers/simulated.ts'
import { SpeechService } from '../src/speech.ts'
import { fakeProduct, fakeSpeech, testApp, token } from './support.ts'

const command = [process.execPath, fileURLToPath(new URL('./fake-claude.mjs', import.meta.url))]
const cleanups: (() => unknown)[] = []
afterEach(async () => { for (const cleanup of cleanups.splice(0)) await cleanup() })

async function start(options: { log?: Writable; language?: string } = {}) {
  const calendar = await fakeProduct([])
  const service = await fakeSpeech()
  const metrics = createMetrics()
  let now = 0
  const app = await testApp({ calendarbuddy: calendar.url }, {
    providers: [claudeProvider({ command })], metrics, speech: new SpeechService(service.url, metrics, () => now),
    ...(options.log ? { log: { level: 'trace', stream: options.log } as never } : {}),
  })
  cleanups.push(() => app.app.close(), () => calendar.close(), () => service.close())
  await app.app.listen({ port: 0, host: '127.0.0.1' })
  const origin = `http://127.0.0.1:${(app.app.server.address() as AddressInfo).port}`
  await app.request('PUT', '/api/settings/keys/claude', { key: 'sk-ant-oat-hidden' })
  const open = () => app.request('POST', '/voice/api/sessions',
    { product: 'calendarbuddy', contract: 1, offer: { type: 'text-turns', language: options.language ?? 'ru-RU' } })
  const post = async (path: string, body: object | Uint8Array<ArrayBuffer>, settings: { as?: string | null; signal?: AbortSignal } = {}) => {
    const sound = body instanceof Uint8Array
    const bearer = settings.as === undefined ? await token() : settings.as
    return fetch(origin + path, {
      method: 'POST', signal: settings.signal, body: sound ? body : JSON.stringify(body),
      headers: {
        'Content-Type': sound ? 'application/octet-stream' : 'application/json',
        ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}),
      },
    })
  }
  return { ...app, service, metrics, open, post, pass: (ms: number) => { now += ms } }
}

async function conversation(options: Parameters<typeof start>[0] = {}) {
  const app = await start(options)
  const session = await app.open()
  expect(session.status).toBe(200)
  const id = session.body.sessionId as string
  return { ...app, id, base: `/voice/api/sessions/${id}` }
}

const sound = (bytes = 4800) => new Uint8Array(bytes).fill(1)
const answer = async (response: Response) => await response.json() as { code?: string; fieldErrors?: object }
const read = async (response: Response) => [...new Uint8Array(await response.arrayBuffer())]

describe('readiness', () => {
  it('is asked for again after five seconds', async () => {
    const service = await fakeSpeech()
    cleanups.push(() => service.close())
    let now = 0
    const client = new SpeechService(service.url, createMetrics(), () => now)
    expect(await client.ready()).toBe(true)
    service.state.status = 503
    now = 4999
    expect(await client.ready()).toBe(true)
    expect(service.of('/healthz')).toHaveLength(1)
    now = 5000
    expect(await client.ready()).toBe(false)
    service.state.status = 200
    now = 10_000
    expect(await client.ready()).toBe(true)
  })

  it('is missing when nothing answers within a second', async () => {
    const silent = (await import('node:http')).createServer(() => {})
    await new Promise<void>((resolve) => silent.listen(0, '127.0.0.1', resolve))
    cleanups.push(() => { silent.close(); silent.closeAllConnections() })
    const started = performance.now()
    expect(await new SpeechService(`http://127.0.0.1:${(silent.address() as AddressInfo).port}`, createMetrics()).ready()).toBe(false)
    expect(performance.now() - started).toBeLessThan(2000)
    expect(await new SpeechService('http://127.0.0.1:1', createMetrics()).ready()).toBe(false)
  })

  it('is told to the widget and the settings page, and refuses a conversation', async () => {
    const app = await start()
    expect((await app.request('GET', '/voice/api/config')).body.speechReady).toBe(true)
    app.service.state.status = 503
    app.pass(5000)
    expect((await app.request('GET', '/voice/api/config')).body.speechReady).toBe(false)
    expect((await app.request('GET', '/api/settings')).body.speechReady).toBe(false)
    expect(await app.open()).toMatchObject({ status: 503, body: { code: 'speech-unavailable' } })
  })

  it('does not matter to a provider with speech of its own', async () => {
    const calendar = await fakeProduct([])
    const app = await testApp({ calendarbuddy: calendar.url }, { providers: [simulatedProvider(), claudeProvider({ command })] })
    cleanups.push(() => app.app.close(), () => calendar.close())
    await app.request('PUT', '/api/settings/keys/simulated', { key: 'sk-good-key' })
    expect((await app.request('GET', '/voice/api/config')).body).toMatchObject({ speech: 'provider', speechReady: true })
    const session = await app.request('POST', '/voice/api/sessions',
      { product: 'calendarbuddy', contract: 1, offer: { type: 'simulated-token' } })
    expect(session.status).toBe(200)
    expect((await app.request('POST', `/voice/api/sessions/${session.body.sessionId}/speech`, { text: 'Hallo' })).status).toBe(404)
  })

  it('refuses a language that the service does not know', async () => {
    const app = await start({ language: 'es-ES' })
    expect(await app.open()).toMatchObject({ status: 409, body: { code: 'language' } })
  })
})

describe('sound of the user', () => {
  it('goes to the service with its number, and the text comes back', async () => {
    const app = await conversation()
    const heard = { examined: 6, open: true, texts: [{ phrase: 1, nearby: false, echo: false, text: 'Запиши Мишу', final: false }] }
    app.service.state.heard = heard
    const response = await app.post(`${app.base}/audio?piece=7`, sound())
    expect([response.status, await response.json()]).toEqual([200, heard])
    const [request] = app.service.of('/audio')
    expect(request).toMatchObject({ method: 'POST', url: `/audio/${app.id}?piece=7` })
    expect(request!.body).toHaveLength(4800)
  })

  it('is refused for others, when it is no sound, and after the end', async () => {
    const app = await conversation()
    const url = `${app.base}/audio?piece=1`
    expect((await app.post(url, sound(), { as: null })).status).toBe(401)
    expect((await app.post(url, sound(), { as: await token('account-2') })).status).toBe(404)
    expect((await app.post(url, sound(8_002))).status).toBe(413)
    expect((await app.post(url, sound(3))).status).toBe(400)
    expect((await app.post(url, { text: 'x' })).status).toBe(400)
    for (const piece of ['0', '-1', '1.5', 'x', '']) expect((await app.post(`${app.base}/audio?piece=${piece}`, sound())).status).toBe(400)
    expect(app.service.of('/audio')).toHaveLength(0)
    await app.post(`${app.base}/end`, { durationSeconds: 1, reason: 'button' })
    expect((await app.post(url, sound())).status).toBe(404)
    await vi.waitFor(() => expect(app.service.of('/audio').map(({ method, url: path }) => [method, path])).toEqual([['DELETE', `/audio/${app.id}`]]))
  })

  it('is limited to a rate that a microphone never reaches', async () => {
    const app = await conversation()
    let piece = 0
    const send = async () => (await app.post(`${app.base}/audio?piece=${++piece}`, sound(8_000))).status
    for (let count = 0; count < 80; count++) expect(await send()).toBe(200)
    expect(await send()).toBe(429)
    app.pass(500)
    expect(await send()).toBe(200)
  })

  it('names the failure of the service', async () => {
    const app = await conversation()
    app.service.state.status = 500
    const failed = await app.post(`${app.base}/audio?piece=1`, sound())
    expect([failed.status, (await answer(failed)).code]).toEqual([502, 'speech-failed'])
    await app.service.close()
    const gone = await app.post(`${app.base}/audio?piece=1`, sound())
    expect([gone.status, (await answer(gone)).code]).toEqual([503, 'speech-unavailable'])
  })
})

describe('speech of the assistant', () => {
  it('arrives as it is made, in the language, voice, temperature, and speed of the opening', async () => {
    const app = await conversation()
    const { settings } = (await app.request('GET', '/api/settings')).body
    await app.request('PUT', '/api/settings', { ...settings, pokkaVoices: { ru: 'ru' }, speechTemperature: 1, speechSpeed: 1.3 })
    const { promise, resolve } = Promise.withResolvers<void>()
    app.service.state.finish = promise
    const response = await app.post(`${app.base}/speech`, { text: 'Готово.', voice: 'de', temperature: 9 })
    expect(response.status).toBe(200)
    expect(response.headers.get('x-accel-buffering')).toBe('no')
    expect(response.headers.get('cache-control')).toBe('no-store')
    const reader = response.body!.getReader()
    expect((await reader.read()).value).toEqual(new Uint8Array([1, 0]))
    resolve()
    expect((await reader.read()).value).toEqual(new Uint8Array([2, 0]))
    expect((await reader.read()).done).toBe(true)
    expect(JSON.parse(app.service.of('/speech')[0]!.body.toString()))
      .toEqual({ text: 'Готово.', language: 'ru', voice: 'ru-f', temperature: 0.3, speed: 1 })

    const next = await app.open()
    await read(await app.post(`/voice/api/sessions/${next.body.sessionId}/speech`, { text: 'Готово.' }))
    expect(JSON.parse(app.service.of('/speech')[1]!.body.toString())).toMatchObject({ voice: 'ru', temperature: 1, speed: 1.3 })
  })

  it('is refused for others, without a valid sentence, and after the end', async () => {
    const app = await conversation()
    const url = `${app.base}/speech`
    expect((await app.post(url, { text: 'Hi' }, { as: null })).status).toBe(401)
    expect((await app.post(url, { text: 'Hi' }, { as: await token('account-2') })).status).toBe(404)
    for (const text of ['', ' ', 'x'.repeat(1001), 7, undefined]) expect((await app.post(url, { text })).status).toBe(400)
    await app.post(`${app.base}/end`, { durationSeconds: 1, reason: 'button' })
    expect((await app.post(url, { text: 'Hi' })).status).toBe(404)
    expect(app.service.of('/speech')).toHaveLength(0)
  })

  it('is made for two sentences at once, and a closed request makes room', async () => {
    const app = await conversation()
    app.service.state.finish = new Promise(() => {})
    const controller = new AbortController()
    const first = await app.post(`${app.base}/speech`, { text: 'One' }, { signal: controller.signal })
    const second = await app.post(`${app.base}/speech`, { text: 'Two' })
    expect([first.status, second.status, (await app.post(`${app.base}/speech`, { text: 'Three' })).status]).toEqual([200, 200, 429])
    controller.abort()
    await vi.waitFor(() => expect(app.service.state.cancelled).toBe(1))
    await vi.waitFor(async () => expect((await app.post(`${app.base}/speech`, { text: 'Four' })).status).toBe(200))
    await app.post(`${app.base}/end`, { durationSeconds: 1, reason: 'button' })
    await vi.waitFor(() => expect(app.service.state.cancelled).toBe(3))
    await expect(second.arrayBuffer()).rejects.toThrow()
  })

  it('names the failure of the service', async () => {
    const app = await conversation()
    app.service.state.status = 500
    const failed = await app.post(`${app.base}/speech`, { text: 'Hi' })
    expect([failed.status, (await answer(failed)).code]).toEqual([502, 'speech-failed'])
  })
})

describe('sample', () => {
  const sample = { language: 'ru', voice: 'ru', temperature: 1.2, speed: 0.8 }

  it('speaks a fixed text with the values of the request', async () => {
    const app = await start()
    expect(await read(await app.post('/api/settings/speech-sample', { ...sample, text: 'My own words' }))).toEqual([1, 0, 2, 0])
    const { text, ...voice } = JSON.parse(app.service.of('/speech')[0]!.body.toString())
    expect(voice).toEqual(sample)
    expect(text).toContain('Стоматолог')
    expect((await app.request('GET', '/api/settings')).body.settings.version).toBe(1)
  })

  it('is refused without a sign-in, with other values, and twice at once', async () => {
    const app = await start()
    const url = '/api/settings/speech-sample'
    expect((await app.post(url, sample, { as: null })).status).toBe(401)
    for (const [change, field] of [
      [{ voice: 'de' }, 'pokkaVoices'], [{ language: 'es' }, 'pokkaVoices'], [{ temperature: 2 }, 'speechTemperature'], [{ temperature: '1' }, 'speechTemperature'],
      [{ speed: 0.6 }, 'speechSpeed'], [{ speed: 1.6 }, 'speechSpeed'], [{ speed: undefined }, 'speechSpeed'],
    ] as const) {
      const response = await app.post(url, { ...sample, ...change })
      expect([response.status, Object.keys((await answer(response)).fieldErrors!)]).toEqual([400, [field]])
    }
    const { promise, resolve } = Promise.withResolvers<void>()
    app.service.state.finish = promise
    const first = await app.post(url, sample)
    expect((await app.post(url, sample)).status).toBe(429)
    const other = await app.post(url, sample, { as: await token('account-2') })
    expect(other.status).toBe(200)
    resolve()
    await Promise.all([read(first), read(other)])
    await vi.waitFor(async () => expect((await app.post(url, sample)).status).toBe(200))
  })

  it('works while OpenAI is selected', async () => {
    const service = await fakeSpeech()
    const metrics = createMetrics()
    const app = await testApp({}, { providers: [openAiProvider(globalThis.fetch)], metrics, speech: new SpeechService(service.url, metrics) })
    cleanups.push(() => app.app.close(), () => service.close())
    const response = await app.app.inject({
      method: 'POST', url: '/api/settings/speech-sample', payload: sample, headers: { authorization: `Bearer ${await token()}` },
    })
    expect(response.statusCode).toBe(200)
  })
})

describe('metrics and logs', () => {
  it('count the work without words, accounts, or conversations', async () => {
    let log = ''
    const app = await conversation({ log: new Writable({ write(chunk, _encoding, done) { log += chunk; done() } }) })
    app.service.state.heard = { examined: 0, open: true, texts: [] }
    await app.post(`${app.base}/audio?piece=1`, sound())
    app.pass(700)
    app.service.state.heard = { examined: 2, open: false, texts: [{ phrase: 1, nearby: false, echo: false, text: 'Secret dentist', final: true }] }
    await app.post(`${app.base}/audio?piece=2`, sound())
    await read(await app.post(`${app.base}/speech`, { text: 'Secret answer' }))
    app.service.state.status = 500
    await app.post(`${app.base}/speech`, { text: 'Secret failure' })
    await app.post(`${app.base}/audio?piece=3`, sound())
    const text = await app.metrics.registry.metrics()
    for (const line of [
      'speech_requests_total{operation="recognition",outcome="success"} 1', 'speech_requests_total{operation="recognition",outcome="error"} 1',
      'speech_requests_total{operation="speech",outcome="success"} 1', 'speech_requests_total{operation="speech",outcome="error"} 1',
      'speech_seconds_sum{operation="recognition"} 0.7', 'speech_seconds_count{operation="speech"} 1',
    ]) expect(text).toContain(`voicebuddy_${line}`)
    for (const place of [text, log]) {
      expect(place).not.toMatch(/Secret|dentist/)
      expect(place).not.toContain(app.id)
    }
    // Sound that arrived is no line of its own, only the failure is.
    expect(log.match(/sessions\/:id\/audio/g)).toHaveLength(1)
  })
})
