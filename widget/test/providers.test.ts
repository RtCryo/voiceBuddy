import { describe, expect, it, vi } from 'vitest'
import { claudeConnection } from '../src/provider/claude.ts'
import type { Connection, Offer } from '../../shared/types.ts'
import { openAiConnection } from '../src/provider/openai.ts'
import { simulatedConnection } from '../src/provider/simulated.ts'
import type { ConnectionEvents, ProviderConnection } from '../src/provider/types.ts'
import { fakeAudio, fakeMicrophone } from './support.ts'

const events = () => ({
  state: vi.fn(), userSpeaking: vi.fn(), said: vi.fn(), decided: vi.fn((_startedAt: number, _confirm: boolean) => false), objected: vi.fn(), toolCalls: vi.fn(), usage: vi.fn(), limit: vi.fn(), error: vi.fn(),
}) satisfies ConnectionEvents

function fakePeer() {
  const sent: Record<string, unknown>[] = []
  const channel = {
    readyState: 'open', onmessage: null as null | ((message: { data: string }) => void), onclose: null as null | (() => void),
    send: (text: string) => { sent.push(JSON.parse(text)) }, close: vi.fn(),
  }
  const peer = {
    ontrack: null, onconnectionstatechange: null as null | (() => void), connectionState: 'new', localDescription: null as null | { sdp: string },
    addTrack: vi.fn(), createDataChannel: () => channel as unknown as RTCDataChannel,
    createOffer: async () => ({ type: 'offer', sdp: 'v=0 offer' }) as never,
    setLocalDescription: async () => { peer.localDescription = { sdp: 'v=0 offer' } },
    setRemoteDescription: vi.fn(async () => {}), close: vi.fn(),
  }
  return { peer, channel, sent, receive: (event: object) => channel.onmessage!({ data: JSON.stringify(event) }) }
}

const media = { getAudioTracks: () => [{}], getTracks: () => [] } as unknown as MediaStream

describe.each<[string, (events: ConnectionEvents) => ProviderConnection, Connection]>([
  ['openai', (handlers) => openAiConnection(handlers, () => fakePeer().peer as never), { type: 'webrtc-sdp', sdp: 'v=0 answer' }],
  ['claude', (handlers) => claudeConnection(handlers, {
    language: 'de-DE', audio: fakeAudio().context, awaitingAnswer: () => false, turn: vi.fn(), hear: vi.fn(async (examined) => ({ examined, open: false, texts: [] })), speak: vi.fn(),
  }, () => fakeMicrophone().open), { type: 'text-turns' }],
  ['simulated', simulatedConnection, { type: 'simulated-token', token: 't' }],
])('browser contract: %s', (_name, create, connection) => {
  it('connects with an offer of its type and closes quietly', async () => {
    const handlers = events()
    const provider = create(handlers)
    let offered: Offer | undefined
    await provider.connect(media, async (offer) => { offered = offer; return connection })
    expect(offered!.type).toBe(connection.type)
    provider.close()
    expect(handlers.error).not.toHaveBeenCalled()
  })

  it('refuses an answer of another type', async () => {
    const other: Connection = connection.type === 'webrtc-sdp' ? { type: 'simulated-token', token: 't' } : { type: 'webrtc-sdp', sdp: 'x' }
    await expect(create(events()).connect(media, async () => other)).rejects.toThrow()
  })
})

describe('OpenAI connection', () => {
  async function connected() {
    vi.stubGlobal('Audio', class { autoplay = false; srcObject = null })
    const fake = fakePeer()
    const handlers = events()
    const provider = openAiConnection(handlers, () => fake.peer as never)
    await provider.connect(media, async () => ({ type: 'webrtc-sdp', sdp: 'v=0 answer' }))
    return { ...fake, handlers, provider }
  }

  it('translates speech, tool calls, and usage', async () => {
    const test = await connected()
    test.receive({ type: 'input_audio_buffer.speech_started' })
    test.receive({ type: 'output_audio_buffer.started' })
    test.receive({ type: 'output_audio_buffer.cleared' })
    test.receive({
      type: 'response.done',
      response: {
        output: [{ type: 'message' }, { type: 'function_call', call_id: 'c1', name: 'a__b', arguments: '{"x":1}' }],
        usage: {
          input_token_details: { text_tokens: 10, audio_tokens: 20, cached_tokens_details: { text_tokens: 1, audio_tokens: 2 } },
          output_token_details: { text_tokens: 3, audio_tokens: 4 },
        },
      },
    })
    expect(test.handlers.userSpeaking).toHaveBeenCalledWith(true)
    expect(test.handlers.state.mock.calls).toEqual([['speaking'], ['listening']])
    expect(test.handlers.toolCalls).toHaveBeenCalledWith([{ callId: 'c1', name: 'a__b', arguments: '{"x":1}' }])
    expect(test.handlers.usage).toHaveBeenCalledWith({ audioIn: 20, textIn: 10, audioCached: 2, textCached: 1, audioOut: 4, textOut: 3 })
  })

  it('requests a reply only when no response is running', async () => {
    const test = await connected()
    test.receive({ type: 'response.created' })
    test.provider.requestReply()
    expect(test.sent).toEqual([])
    test.receive({ type: 'response.done', response: { output: [] } })
    expect(test.sent).toEqual([{ type: 'response.create' }])
  })

  it('sends results, notes, and tools in the provider format', async () => {
    const test = await connected()
    test.provider.sendToolResult('c1', { ok: true })
    test.provider.notify('Done.')
    test.provider.updateTools([{ name: 'a__b', description: 'B', parameters: {} }])
    expect(test.sent).toMatchObject([
      { item: { type: 'function_call_output', call_id: 'c1', output: '{"ok":true}' } },
      { item: { role: 'system', content: [{ type: 'input_text', text: 'Done.' }] } },
      { type: 'session.update', session: { tools: [{ type: 'function', name: 'a__b' }] } },
    ])
  })

  it('reports a lost connection', async () => {
    const test = await connected()
    test.channel.onclose!()
    expect(test.handlers.error).toHaveBeenCalledWith('connection-lost')
  })
})

describe('OpenAI connection and a review', () => {
  async function connected() {
    vi.stubGlobal('Audio', class { autoplay = false; srcObject = null })
    const fake = fakePeer()
    const handlers = events()
    const provider = openAiConnection(handlers, () => fake.peer as never)
    await provider.connect(media, async () => ({ type: 'webrtc-sdp', sdp: 'v=0 answer' }))
    return { ...fake, handlers, provider }
  }
  const call = (name: string) => ({ type: 'function_call', call_id: name, name, arguments: '{}' })

  it('counts the user as speaking from the first sound until the answer is there', async () => {
    const test = await connected()
    test.receive({ type: 'input_audio_buffer.speech_started' })
    expect(test.handlers.userSpeaking).toHaveBeenLastCalledWith(true)
    test.receive({ type: 'input_audio_buffer.speech_stopped' })
    expect(test.handlers.userSpeaking).toHaveBeenLastCalledWith(true)
    expect(test.handlers.said).not.toHaveBeenCalled()
    test.receive({ type: 'input_audio_buffer.committed' })
    expect(test.handlers.said).toHaveBeenCalledExactlyOnceWith(expect.any(Number))
    test.receive({ type: 'response.created' })
    test.receive({ type: 'response.done', response: { status: 'completed', output: [] } })
    expect(test.handlers.userSpeaking).toHaveBeenLastCalledWith(false)
    test.provider.requestReply()
    expect(test.handlers.userSpeaking).toHaveBeenLastCalledWith(true)
  })

  it('drops an agreement that the user has spoken over, and no other call', async () => {
    const test = await connected()
    test.receive({ type: 'response.done', response: { status: 'cancelled', output: [call('confirm_actions'), call('cancel_actions')] } })
    expect(test.handlers.toolCalls).toHaveBeenLastCalledWith([expect.objectContaining({ name: 'cancel_actions' })])
    test.receive({ type: 'response.done', response: { status: 'completed', output: [call('confirm_actions')] } })
    expect(test.handlers.toolCalls).toHaveBeenLastCalledWith([expect.objectContaining({ name: 'confirm_actions' })])
  })

  it('gives a report of speech a moment to arrive, and waits without a connection', async () => {
    vi.useFakeTimers()
    const test = await connected()
    const examined = vi.fn()
    test.peer.connectionState = 'disconnected'
    void test.provider.examined!().then(examined)
    await vi.advanceTimersByTimeAsync(5000)
    expect(examined).not.toHaveBeenCalled()
    test.peer.connectionState = 'connected'
    await vi.advanceTimersByTimeAsync(1000)
    expect(examined).toHaveBeenCalled()
    vi.useRealTimers()
  })
})
