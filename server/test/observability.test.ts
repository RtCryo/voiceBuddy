import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { Writable } from 'node:stream'
import { describe, expect, it } from 'vitest'
import { createMetrics } from '../src/metrics.ts'
import { calendarTools, fakeProduct, testApp, token } from './support.ts'

describe('metrics and logs', () => {
  it('logs why a conversation failed, but no text that the browser sends', async () => {
    const calendar = await fakeProduct([])
    let log = ''
    const stream = new Writable({ write(chunk, _encoding, done) { log += chunk; done() } })
    const app = await testApp({ calendarbuddy: calendar.url }, { log: { level: 'info', stream } as never })
    await app.request('PUT', '/api/settings/keys/simulated', { key: 'sk-good-key' })
    const end = async (report: object) => {
      const { body } = await app.request('POST', '/voice/api/sessions',
        { product: 'calendarbuddy', contract: 1, offer: { type: 'simulated-token' } })
      for (let count = 0; count < 2; count++)
        await app.request('POST', `/voice/api/sessions/${body.sessionId}/end`, { durationSeconds: 3, ...report })
    }
    await end({ reason: 'error', code: 'speech-unavailable' })
    await end({ reason: 'connection', code: 'Dentist at ten' })
    await end({ reason: 'error', code: { text: 'Dentist' } })
    await end({ reason: 'button', code: 'speech-unavailable' })
    const failed = log.trim().split('\n').map((line) => JSON.parse(line)).filter((line) => line.msg === 'conversation failed')
    expect(failed.map(({ level, product, provider, reason, code }) => ({ level, product, provider, reason, code }))).toEqual([
      { level: 40, product: 'calendarbuddy', provider: 'simulated', reason: 'error', code: 'speech-unavailable' },
      { level: 40, product: 'calendarbuddy', provider: 'simulated', reason: 'connection', code: 'unknown' },
      { level: 40, product: 'calendarbuddy', provider: 'simulated', reason: 'error', code: 'unknown' },
    ])
    expect(log).not.toContain('Dentist')
  })

  it('count by bounded labels and hold no content', async () => {
    const calendar = await fakeProduct(calendarTools())
    let log = ''
    const stream = new Writable({ write(chunk, _encoding, done) { log += chunk; done() } })
    const metrics = createMetrics()
    const app = await testApp({ calendarbuddy: calendar.url }, { metrics, log: { level: 'trace', stream } as never })
    const bearer = await token()
    await app.request('PUT', '/api/settings/keys/simulated', { key: 'sk-hidden-key-value' }, bearer)
    const session = await app.request('POST', '/voice/api/sessions',
      { product: 'calendarbuddy', contract: 1, offer: { type: 'simulated-token' }, page: 'Secret page' }, bearer)
    await app.request('POST', `/voice/api/sessions/${session.body.sessionId}/tool-calls`, {
      calls: [{ callId: 'a', name: 'calendarbuddy__create_appointment', arguments: '{"title":"Secret dentist"}' }],
    }, bearer)
    const text = await metrics.registry.metrics()
    expect(text).toContain('voicebuddy_sessions_total{product="calendarbuddy",provider="simulated"} 1')
    expect(text).toContain('voicebuddy_tool_calls_total{product="calendarbuddy",outcome="success"} 1')
    for (const secret of ['Secret', 'sk-hidden', bearer, 'account-1', session.body.sessionId]) {
      expect(text).not.toContain(secret)
    }
    for (const secret of ['Secret', 'sk-hidden', bearer, 'account-1']) expect(log).not.toContain(secret)
    expect((await app.app.inject({ url: '/metrics' })).statusCode).toBe(404)
    await calendar.close()
  })
})

describe('sign-in forwarding', () => {
  it('passes the client address on and offers only sign-in and registration', async () => {
    let forwarded = ''
    const auth = createServer((request, response) => {
      forwarded = String(request.headers['x-forwarded-for'])
      response.writeHead(request.url === '/auth/login' ? 401 : 404, { 'Content-Type': 'application/json' }).end('{}')
    })
    await new Promise<void>((resolve) => auth.listen(0, '127.0.0.1', resolve))
    const app = await testApp({}, { authUrl: `http://127.0.0.1:${(auth.address() as AddressInfo).port}` })
    const response = await app.app.inject({
      method: 'POST', url: '/api/auth/login', payload: {}, headers: { 'x-forwarded-for': '192.168.1.20' },
    })
    expect(response.statusCode).toBe(401)
    expect(forwarded).toMatch(/^192\.168\.1\.20, /)
    expect((await app.request('POST', '/api/auth/users', {})).status).toBe(404)
    auth.close()
  })
})
