import { createServer } from 'node:net'
import type { AddressInfo } from 'node:net'
import { describe, expect, it } from 'vitest'
import { instructions } from '../src/providers/instructions.ts'
import { claudeProvider } from '../src/providers/claude.ts'
import { type Fetch, openAiProvider, relayFetch } from '../src/providers/openai.ts'
import { simulatedProvider } from '../src/providers/simulated.ts'
import { type ProviderAdapter, ProviderError, type SessionConfig } from '../src/providers/types.ts'
import type { Offer } from '../../shared/types.ts'

const config: SessionConfig = {
  model: 'gpt-realtime-2.1-mini', voice: 'marin', instructions: 'Help.', safetyId: 'hash', language: 'auto',
  tools: [{ name: 'a__b', description: 'B', parameters: { type: 'object' } }],
}

const requests: { url: string; headers: Record<string, string>; body?: FormData }[] = []
const fetchStub = (status = 201): Fetch => async (url, init) => {
  requests.push({ url, headers: init.headers, body: init.body })
  return { ok: status < 300, status, text: async () => 'v=0 answer' }
}

describe.each<[ProviderAdapter, Offer, string]>([
  [openAiProvider(fetchStub()), { type: 'webrtc-sdp', sdp: 'v=0 offer' }, 'sk-good'],
  [claudeProvider(), { type: 'text-turns', language: 'de-DE' }, 'sk-good'],
  [simulatedProvider(), { type: 'simulated-token' }, 'sk-good'],
])('provider contract: %s', (provider, offer, key) => {
  it('describes its models, voices, and a price for every model', () => {
    for (const model of provider.models()) expect(provider.defaultPrices()[model]).toBeDefined()
    expect(provider.voices().length).toBeGreaterThan(0)
  })

  it('opens a connection of its type without returning the key', async () => {
    const connection = await provider.openSession(config, offer, key)
    expect(connection.type).toBe(provider.connectionType)
    expect(JSON.stringify(connection)).not.toContain(key)
  })

  it('refuses an offer of another type', async () => {
    const other: Offer = offer.type === 'webrtc-sdp' ? { type: 'simulated-token' } : { type: 'webrtc-sdp', sdp: 'x' }
    await expect(provider.openSession(config, other, key)).rejects.toThrow(ProviderError)
  })
})

describe('OpenAI adapter', () => {
  it('relays the offer with the documented session configuration', async () => {
    requests.length = 0
    await openAiProvider(fetchStub()).openSession(config, { type: 'webrtc-sdp', sdp: 'v=0 offer' }, 'sk-good')
    const [request] = requests
    expect(request!.url).toBe('https://api.openai.com/v1/realtime/calls')
    expect(request!.headers['OpenAI-Safety-Identifier']).toBe('hash')
    expect(request!.body!.get('sdp')).toBe('v=0 offer')
    expect(JSON.parse(String(request!.body!.get('session')))).toMatchObject({
      model: 'gpt-realtime-2.1-mini', max_output_tokens: 1024,
      tools: [{ type: 'function', name: 'a__b' }],
      audio: { input: { turn_detection: { type: 'semantic_vad', interrupt_response: true }, transcription: null }, output: { voice: 'marin' } },
      truncation: { retention_ratio: 0.8, token_limits: { post_instructions: 8000 } },
    })
  })

  it('names a rejected key without repeating it', async () => {
    await expect(openAiProvider(fetchStub(401)).testKey('sk-hidden', 'gpt-realtime-2.1-mini'))
      .rejects.toThrow('OpenAI rejected the API key')
  })

  it('passes on why OpenAI refuses access to a model', async () => {
    const refused: Fetch = async () => ({
      ok: false, status: 403, text: async () => JSON.stringify({ error: { message: 'Missing scopes: api.model.read' } }),
    })
    await expect(openAiProvider(refused).testKey('sk-hidden', 'gpt-realtime-2.1-mini'))
      .rejects.toThrow('The API key has no access to this model, status 403 (Missing scopes: api.model.read)')
  })

  it('connects to the relay and asks it for the real host', async () => {
    const received: Buffer[] = []
    const relay = createServer((socket) => socket.once('data', (data: Buffer) => { received.push(data); socket.destroy() }))
    await new Promise<void>((resolve) => relay.listen(0, '127.0.0.1', resolve))
    const fetch = relayFetch(`127.0.0.1:${(relay.address() as AddressInfo).port}`)
    await expect(fetch('https://api.openai.com/v1/models/x', { headers: {}, signal: AbortSignal.timeout(3000) })).rejects.toThrow()
    // The TLS client hello carries the server name in clear text.
    expect(Buffer.concat(received).includes('api.openai.com')).toBe(true)
    relay.close()
  })
})

describe('instructions', () => {
  it('fixes the language when one is set', () => {
    const base = { context: [], unavailable: [], page: null }
    expect(instructions({ ...base, language: 'de' })).toContain('Always answer in German')
    expect(instructions({ ...base, language: 'de-DE' })).toContain('Always answer in German.')
    expect(instructions({ ...base, language: 'auto' })).toContain('the language of the user')
  })
})
