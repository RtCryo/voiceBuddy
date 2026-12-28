// FormData comes from the same package as fetch: undici sends a foreign one as the text "[object FormData]".
import { Agent, buildConnector, FormData, fetch as undiciFetch } from 'undici'
import type { Price, ToolDefinition } from '../../../shared/types.ts'
import { type ProviderAdapter, ProviderError } from './types.ts'

export type Fetch = (url: string, init: {
  method?: string
  headers: Record<string, string>
  body?: FormData
  signal: AbortSignal
}) => Promise<{ ok: boolean; status: number; text(): Promise<string> }>

/**
 * A fetch that connects to the egress relay but speaks TLS for the real host, so the certificate is
 * verified end to end and the relay sees no content.
 */
export function relayFetch(relay: string): Fetch {
  const [hostname, port] = relay.split(':')
  const connect = buildConnector({})
  const dispatcher = new Agent({
    connect: (options, callback) =>
      connect({ ...options, hostname: hostname!, port: port!, servername: 'api.openai.com' }, callback),
  })
  return (url, init) => undiciFetch(url, { ...init, dispatcher } as never)
}

export const directFetch: Fetch = (url, init) => undiciFetch(url, init as never)

const API = 'https://api.openai.com/v1'

/** What OpenAI names as wrong with a request. It goes to the user's screen, never to a log. */
function rejection(body: string): string {
  try {
    const { error } = JSON.parse(body) as { error: string | { message?: unknown; param?: unknown } }
    const { message, param } = typeof error === 'string' ? { message: error, param: undefined } : error
    const detail = [param, message].filter((part) => typeof part === 'string' && part).join(': ')
    return detail ? ` (${detail.slice(0, 300)})` : ''
  } catch {
    return ''
  }
}

const price = (audio: [number, number, number], text: [number, number, number]): Price => ({
  audioIn: audio[0], audioCached: audio[1], audioOut: audio[2],
  textIn: text[0], textCached: text[1], textOut: text[2],
})

export const asOpenAiTool = (tool: ToolDefinition) => ({ type: 'function', ...tool })

export function openAiProvider(fetch: Fetch): ProviderAdapter {
  async function call(path: string, key: string, init: { method?: string; headers?: Record<string, string>; body?: FormData }) {
    let response
    try {
      response = await fetch(`${API}${path}`, {
        ...init,
        headers: { ...init.headers, Authorization: `Bearer ${key}` },
        signal: AbortSignal.timeout(20_000),
      })
    } catch {
      throw new ProviderError('OpenAI could not be reached')
    }
    if (response.ok) return response.text()
    if (response.status === 401) throw new ProviderError('OpenAI rejected the API key')
    if (response.status === 429) throw new ProviderError('OpenAI reports a rate or spending limit')
    const detail = [400, 403, 404].includes(response.status) ? rejection(await response.text().catch(() => '')) : ''
    if (response.status === 403 || response.status === 404)
      throw new ProviderError(`The API key has no access to this model, status ${response.status}${detail}`)
    throw new ProviderError(`OpenAI answered with status ${response.status}${detail}`)
  }

  return {
    id: 'openai',
    name: 'OpenAI',
    connectionType: 'webrtc-sdp',
    speech: 'provider',
    credential: {
      name: 'API key', instruction: 'Create the key on the OpenAI platform.', url: 'https://platform.openai.com/api-keys',
    },
    models: () => ['gpt-realtime-2.1-mini', 'gpt-realtime-2.1'],
    voices: () => ['marin', 'cedar', 'alloy', 'ash', 'ballad', 'coral', 'echo', 'sage', 'shimmer', 'verse'],
    defaultPrices: () => ({
      'gpt-realtime-2.1-mini': price([10, 0.3, 20], [0.6, 0.06, 2.4]),
      'gpt-realtime-2.1': price([32, 0.4, 64], [4, 0.4, 24]),
    }),
    async testKey(key, model) {
      await call(`/models/${encodeURIComponent(model)}`, key, {})
    },
    async openSession(config, offer, key) {
      if (offer.type !== 'webrtc-sdp') throw new ProviderError('OpenAI needs a WebRTC offer')
      const form = new FormData()
      form.set('sdp', offer.sdp)
      form.set('session', JSON.stringify({
        type: 'realtime',
        model: config.model,
        instructions: config.instructions,
        tools: config.tools.map(asOpenAiTool),
        audio: {
          input: {
            turn_detection: { type: 'semantic_vad', create_response: true, interrupt_response: true },
            transcription: null,
          },
          output: { voice: config.voice },
        },
        truncation: { type: 'retention_ratio', retention_ratio: 0.8, token_limits: { post_instructions: 8000 } },
        max_output_tokens: 1024,
      }))
      const sdp = await call('/realtime/calls', key, {
        method: 'POST',
        headers: { 'OpenAI-Safety-Identifier': config.safetyId },
        body: form,
      })
      return { type: 'webrtc-sdp', sdp }
    },
  }
}
