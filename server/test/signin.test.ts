import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type IncomingHttpHeaders, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Writable } from 'node:stream'
import { InMemorySpanExporter, NodeTracerProvider, SimpleSpanProcessor } from '@opentelemetry/sdk-trace-node'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { calendarTools, fakeProduct, testApp, token } from './support.ts'

const spans = new InMemorySpanExporter()
const tracing = new NodeTracerProvider({ spanProcessors: [new SimpleSpanProcessor(spans)] })
beforeAll(() => tracing.register())
afterAll(() => tracing.shutdown())

const COOKIE = '__Secure-homebuddy-renewal'
const ORIGIN = 'https://voice.localhost'

type Seen = { method: string; url: string; headers: IncomingHttpHeaders; body: string }
/** A stand-in for authBuddy. `answer` decides what it says. */
let auth: ReturnType<typeof createServer>
let authUrl: string
let seen: Seen[]
let answer: (response: ServerResponse) => void

beforeEach(async () => {
  seen = []
  spans.reset()
  answer = (response) => response.writeHead(200, { 'Content-Type': 'application/json' }).end('{}')
  auth = createServer(async (request, response) => {
    let body = ''
    for await (const chunk of request) body += chunk
    seen.push({ method: request.method!, url: request.url!, headers: request.headers, body })
    answer(response)
  })
  await new Promise<void>((resolve) => auth.listen(0, '127.0.0.1', resolve))
  authUrl = `http://127.0.0.1:${(auth.address() as AddressInfo).port}`
})
afterEach(() => new Promise((resolve) => { auth.close(resolve); auth.closeAllConnections() }))

async function start(extra: Parameters<typeof testApp>[1] = {}) {
  let log = ''
  const stream = new Writable({ write(chunk, _encoding, done) { log += chunk; done() } })
  const app = await testApp({}, { authUrl, log: { level: 'trace', stream } as never, ...extra })
  const post = (action: string, headers: Record<string, string> = {}, payload?: string) =>
    app.app.inject({ method: 'POST', url: `/api/auth/${action}`, headers, payload })
  return { ...app, post, log: () => log }
}

const browser = (more: Record<string, string> = {}) => ({
  origin: ORIGIN, 'x-forwarded-for': '192.168.1.20', cookie: `other=1; ${COOKIE}=renewal-secret; theme=dark`,
  authorization: 'Bearer user-token-secret', ...more,
})

describe('forwarding of single sign-on', () => {
  it('passes a renewal without a body on with the origin, the client address, and the renewal cookie only', async () => {
    const app = await start()
    // A renewal has no body, also when it names the JSON content type.
    for (const headers of [browser(), browser({ 'content-type': 'application/json' })]) {
      const response = await app.post('refresh', headers)
      expect(response.statusCode).toBe(200)
    }
    for (const request of seen) {
      expect([request.method, request.url, request.body]).toEqual(['POST', '/auth/refresh', ''])
      expect(request.headers.origin).toBe(ORIGIN)
      expect(request.headers.cookie).toBe(`${COOKIE}=renewal-secret`)
      expect(request.headers['x-forwarded-for']).toMatch(/^192\.168\.1\.20, /)
      expect(request.headers.authorization).toBeUndefined()
      expect(request.headers['content-type']).toBeUndefined()
    }
  })

  it('sends neither a cookie nor an origin that the browser did not send', async () => {
    const app = await start()
    await app.post('logout', { cookie: 'other=1' })
    expect(seen[0]!.url).toBe('/auth/logout')
    expect(seen[0]!.headers.cookie).toBeUndefined()
    expect(seen[0]!.headers.origin).toBeUndefined()
  })

  it('passes the body of an exchange on as it is and returns status, body, and every cookie', async () => {
    const granted = '{"token":"granted-token-secret","email":"ada@example.test","accountId":"account-1","expiresInSeconds":900}'
    const cookies = [`${COOKIE}=new-renewal-secret; Path=/api/auth/; HttpOnly; Secure; SameSite=Strict`, 'second=2; Path=/api/auth/']
    answer = (response) => response.writeHead(200, {
      'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'Set-Cookie': cookies,
    }).end(granted)
    const app = await start()
    const body = '{"clientId":"voicebuddy","code":"code-secret","codeVerifier":"verifier-secret","redirectUri":"https://voice.localhost/auth/callback"}'
    const response = await app.post('token', browser({ 'content-type': 'application/json' }), body)
    expect(seen[0]).toMatchObject({ url: '/auth/token', body })
    expect(seen[0]!.headers['content-type']).toBe('application/json')
    expect(response.statusCode).toBe(200)
    expect(response.body).toBe(granted)
    expect(response.headers['set-cookie']).toEqual(cookies)
    expect(response.headers['cache-control']).toBe('no-store')
    expect(response.headers['content-type']).toBe('application/json')
  })

  it.each([
    [204, {}], [400, {}], [401, {}], [403, {}], [429, { 'Retry-After': '7' }], [500, {}], [503, {}],
  ])('returns authBuddy\'s %i', async (status, headers: Record<string, string>) => {
    answer = (response) => response.writeHead(status, headers).end(status === 204 ? undefined : 'why')
    const app = await start()
    const response = await app.post('refresh', browser())
    expect(response.statusCode).toBe(status)
    expect(response.body).toBe(status === 204 ? '' : 'why')
    expect(response.headers['retry-after']).toBe(headers['Retry-After'])
  })

  it('does not follow a redirect with the cookie', async () => {
    answer = (response) => response.writeHead(307, { Location: `${authUrl}/elsewhere` }).end()
    const app = await start()
    const response = await app.post('refresh', browser())
    expect(response.statusCode).toBe(307)
    expect(response.headers.location).toBeUndefined()
    expect(seen).toHaveLength(1)
  })

  it('answers 503, never 401, when authBuddy does not answer in time or cannot be reached', async () => {
    answer = () => {}
    const slow = await start({ authTimeoutMs: 100 })
    expect((await slow.post('refresh', browser())).statusCode).toBe(503)
    const down = await start({ authUrl: 'http://127.0.0.1:1' })
    const response = await down.post('logout', browser())
    expect(response.statusCode).toBe(503)
    expect(response.headers['set-cookie']).toBeUndefined()
  })

  it('refuses a body that is larger than an exchange needs', async () => {
    const app = await start()
    expect((await app.post('token', { 'content-type': 'application/json' }, 'x'.repeat(20_000))).statusCode).toBe(413)
    expect(seen).toHaveLength(0)
  })

  it('serves nothing else of authBuddy', async () => {
    const app = await start()
    const credentials = '{"email":"ada@example.test","password":"password-secret"}'
    for (const action of ['login', 'register', 'session', 'authorize', 'token/', 'refresh/x', 'users', '', 'REFRESH']) {
      const response = await app.post(action, { 'content-type': 'application/json' }, credentials)
      expect([action, response.statusCode]).toEqual([action, 404])
    }
    for (const method of ['GET', 'PUT', 'DELETE', 'PATCH', 'OPTIONS'] as const) {
      for (const action of ['token', 'refresh', 'logout', 'authorize?code=code-secret']) {
        const response = await app.app.inject({ method, url: `/api/auth/${action}` })
        expect([method, action, response.statusCode]).toEqual([method, action, 404])
      }
    }
    expect(seen).toHaveLength(0)
    expect(app.log()).not.toMatch(/password-secret|code-secret/)
  })

  it('leaves the parsing of the other APIs as it was', async () => {
    const app = await start()
    expect((await app.request('PUT', '/api/settings/keys/simulated', { key: 'sk-good-key' })).status).toBe(200)
  })

  it('writes no cookie, code, verifier, or token into logs or spans', async () => {
    answer = (response) => response.writeHead(200, { 'Set-Cookie': `${COOKIE}=new-renewal-secret` })
      .end('{"token":"granted-token-secret"}')
    const app = await start()
    const headers = browser({ 'content-type': 'application/json' })
    await app.post('token', headers, '{"code":"code-secret","codeVerifier":"verifier-secret"}')
    await app.post('refresh', headers)
    await app.post('logout', headers)
    answer = (response) => response.destroy()
    expect((await app.post('refresh', headers)).statusCode).toBe(503)
    await app.post('token', headers, 'x'.repeat(20_000))
    const written = app.log() + JSON.stringify(spans.getFinishedSpans().map((span) => [span.name, span.attributes, span.events, span.status]))
    // The requests are logged by their route, so the log is not empty.
    expect(app.log()).toContain('/api/auth/:action')
    expect(written).not.toMatch(/secret/)
  })
})

describe('the callback page', () => {
  it('is the settings page at the address that authBuddy sends the browser to', async () => {
    const web = mkdtempSync(join(tmpdir(), 'voicebuddy-web-'))
    const widget = mkdtempSync(join(tmpdir(), 'voicebuddy-widget-'))
    writeFileSync(join(web, 'index.html'), '<!doctype html><title>settings</title>')
    try {
      for (const staticDirs of [{ web }, { web, widget }]) {
        const app = await start({ staticDirs })
        const response = await app.app.inject({ url: '/auth/callback' })
        expect(response.statusCode).toBe(200)
        expect(response.headers['content-type']).toContain('text/html')
        expect(response.body).toContain('<title>settings</title>')
        expect((await app.app.inject({ url: '/auth/other' })).statusCode).toBe(404)
        await app.app.close()
      }
    } finally {
      for (const directory of [web, widget]) rmSync(directory, { recursive: true, force: true })
    }
  })
})

describe('a conversation that outlasts its token', () => {
  it('goes on with the renewed token of the same account, which reaches the product', async () => {
    const calendar = await fakeProduct(calendarTools())
    const app = await testApp({ calendarbuddy: calendar.url })
    await app.request('PUT', '/api/settings/keys/simulated', { key: 'sk-good-key' })
    const first = await token('account-1', ['voicebuddy', 'calendarbuddy'], '15m')
    const renewed = await token('account-1', ['voicebuddy', 'calendarbuddy'], '30m')
    const opened = await app.request('POST', '/voice/api/sessions',
      { product: 'calendarbuddy', contract: 1, offer: { type: 'simulated-token' } }, first)
    const session = `/voice/api/sessions/${opened.body.sessionId}`
    const asked = await app.request('POST', `${session}/tool-calls`,
      { calls: [{ callId: 'a', name: 'calendarbuddy__delete_appointments', arguments: '{"id":1}' }] }, first)
    calendar.state.seenTokens.length = 0
    const confirmed = await app.request('POST', `${session}/confirmations/${asked.body.confirmation.id}`, { confirm: true }, renewed)
    expect(confirmed.status).toBe(200)
    expect(new Set(calendar.state.seenTokens)).toEqual(new Set([`Bearer ${renewed}`]))
    // The token is checked with every request, also within a conversation.
    const expired = await token('account-1', ['voicebuddy', 'calendarbuddy'], '-5m')
    expect((await app.request('POST', `${session}/end`, { durationSeconds: 1, reason: 'button' }, expired)).status).toBe(401)
    await calendar.close()
  })
})
