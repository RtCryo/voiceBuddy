import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { describe, expect, it } from 'vitest'
import { directFetch, openAiProvider } from '../src/providers/openai.ts'

// The contract tests replace fetch; only a real request shows what goes over the wire.
describe('OpenAI session request on the wire', () => {
  it('is a multipart form with the offer and the session', async () => {
    let contentType = ''
    let body = ''
    const server = createServer((request, response) => {
      contentType = request.headers['content-type'] ?? ''
      request.on('data', (chunk) => { body += chunk })
      request.on('end', () => response.end('answer'))
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const local = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
    const provider = openAiProvider((url, init) => directFetch(url.replace('https://api.openai.com', local), init))
    try {
      await provider.openSession(
        { model: 'gpt-realtime-2.1-mini', voice: 'marin', instructions: 'Hi', tools: [], safetyId: 'id', language: 'auto' },
        { type: 'webrtc-sdp', sdp: 'v=0 offer' }, 'test-key')
    } finally {
      server.close()
    }
    expect(contentType).toMatch(/^multipart\/form-data; boundary=/)
    expect(body).toContain('name="sdp"')
    expect(body).toContain('v=0 offer')
    expect(body).toContain('name="session"')
  })
})
