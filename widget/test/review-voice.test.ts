// The time of a review with the real connections, for the last second in both voice modes.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Confirmation } from '../../shared/types.ts'
import { ConversationController } from '../src/conversation.ts'
import { claudeConnection } from '../src/provider/claude.ts'
import { openAiConnection } from '../src/provider/openai.ts'
import type { ConnectionEvents, ConnectionOptions, ProviderConnection } from '../src/provider/types.ts'
import { answer, config, fakeAudio, fakeEar, fakeMicrophone, fakes, flush } from './support.ts'

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms)

const review: Confirmation = { id: 'rev-1', kind: 'review', title: 'New appointment', items: [{ text: 'Meeting' }], danger: false, expiresInSeconds: 600 }

async function conversation(speech: 'provider' | 'service', connect: (events: ConnectionEvents, options: ConnectionOptions) => ProviderConnection) {
  const world = fakes()
  world.api.config.mockResolvedValue({ ...config, speech, language: 'de' })
  world.api.openSession.mockResolvedValue({
    sessionId: 's1', provider: 'x',
    connection: speech === 'service' ? { type: 'text-turns' } : { type: 'webrtc-sdp', sdp: 'v=0' },
  } as never)
  const controller = new ConversationController(
    { contract: 1, product: 'calendarbuddy', getToken: () => 'token' },
    { ...world.deps, connect: async (_provider, events, options) => connect(events, options), render: () => {} },
  )
  await controller.press()
  await flush()
  return { world, controller }
}

describe('the last second with the speech service', () => {
  async function open() {
    const ear = fakeEar()
    const microphone = fakeMicrophone()
    const audio = fakeAudio()
    let events!: ConnectionEvents
    const turns: unknown[] = []
    const { world, controller } = await conversation('service', (handlers, options) => {
      events = handlers
      return claudeConnection(handlers, {
        ...options, audio: audio.context, hear: ear.hear,
        turn: async (input) => {
          turns.push(input)
          // An answer that asks and says nothing aloud.
          return (async function* () { yield { type: 'done' as const, calls: [], limitReached: false } })()
        },
      }, () => microphone.open)
    })
    await pass(200)
    world.api.toolCalls.mockResolvedValueOnce(answer({ confirmation: review }))
    events.toolCalls([{ callId: 'c1', name: 'calendarbuddy__create_appointment', arguments: '{}' }])
    await pass(0)
    expect(controller.view.confirmation).toEqual(review)
    return { ear, world, controller, turns }
  }

  it('stores after 15 silent seconds', async () => {
    const { world, controller } = await open()
    await pass(14_900)
    expect(world.api.confirm).not.toHaveBeenCalled()
    await pass(500)
    expect(world.api.confirm).toHaveBeenCalledExactlyOnceWith('s1', 'rev-1', true, 'timeout')
    expect(controller.view.message).toBe('Saved.')
  })

  it('stops for a no whose text comes two seconds later', async () => {
    const { ear, world, controller, turns } = await open()
    await pass(14_500)
    const began = ear.begins()
    await pass(2000)
    expect(world.api.confirm).not.toHaveBeenCalled()
    expect(controller.view.countdown).toBe('waiting')
    ear.text('нет', began)
    await pass(300)
    expect(world.api.confirm).toHaveBeenCalledExactlyOnceWith('s1', 'rev-1', false, 'speech')
    expect(JSON.stringify(turns)).not.toContain('нет')
  })

  it('no longer stores after a lone stop during the question', async () => {
    const { ear, world, controller } = await open()
    const began = ear.begins()
    await pass(300)
    ear.text('Стоп', began, { final: false })
    await pass(200)
    ear.text('Стоп', began)
    await pass(60_000)
    expect(controller.view.countdown).toBe('manual')
    expect(world.api.confirm).not.toHaveBeenCalled()
  })

  it('stores nothing when a lone stop is recognized while it shows that it saves', async () => {
    const { ear, world, controller } = await open()
    await pass(14_000)
    const answered = Promise.withResolvers<void>()
    const real = ear.hear.getMockImplementation()!
    ear.hear.mockImplementationOnce(async (...args) => { await answered.promise; return real(...args) })
    await pass(1500)
    expect(controller.view.countdown).toBe('saving')
    const began = ear.begins()
    // Its text is in the very answer that the countdown waits for. Nobody speaks, so it is also a turn,
    // which the assistant here does not answer with a cancellation.
    ear.text('Стоп', began)
    answered.resolve()
    await pass(60_000)
    expect(world.api.confirm).not.toHaveBeenCalled()
    expect(controller.view.confirmation).toEqual(review)
  })

  it('waits for sound that is still on its way', async () => {
    const { ear, world } = await open()
    await pass(14_000)
    // The service answers late: what was recorded from here on is not examined.
    const answered = Promise.withResolvers<void>()
    const real = ear.hear.getMockImplementation()!
    ear.hear.mockImplementationOnce(async (...args) => { await answered.promise; return real(...args) })
    await pass(2000)
    expect(world.api.confirm).not.toHaveBeenCalled()
    ear.begins()
    answered.resolve()
    await pass(1000)
    expect(world.api.confirm).not.toHaveBeenCalled()
  })

  it('stores nothing when the service stops answering', async () => {
    const { ear, world, controller } = await open()
    await pass(14_000)
    ear.hear.mockImplementation((_piece, _sound, signal) => new Promise((_done, reject) => {
      signal.addEventListener('abort', () => reject(new DOMException('', 'AbortError')))
    }))
    await pass(10_000)
    expect(world.api.confirm).not.toHaveBeenCalledWith('s1', 'rev-1', true, expect.anything())
    expect(controller.view.message).toContain('Nothing was saved.')
  })
})

describe('the last second with OpenAI', () => {
  async function open() {
    vi.stubGlobal('Audio', class { autoplay = false; srcObject = null })
    const channel = {
      readyState: 'open', onmessage: null as null | ((message: { data: string }) => void), onclose: null,
      send: vi.fn(), close: vi.fn(),
    }
    const peer = {
      ontrack: null, onconnectionstatechange: null, connectionState: 'connected', localDescription: { sdp: 'v=0' },
      addTrack: vi.fn(), createDataChannel: () => channel, createOffer: async () => ({ type: 'offer', sdp: 'v=0' }),
      setLocalDescription: async () => {}, setRemoteDescription: async () => {}, close: vi.fn(),
    }
    const receive = (type: string, rest: object = {}) => channel.onmessage!({ data: JSON.stringify({ type, ...rest }) })
    const { world, controller } = await conversation('provider', (events) => openAiConnection(events, () => peer as never))
    world.api.toolCalls.mockResolvedValueOnce(answer({ confirmation: review }))
    receive('response.done', { response: { output: [{ type: 'function_call', call_id: 'c1', name: 'calendarbuddy__create_appointment', arguments: '{}' }] } })
    await flush()
    // The question of the assistant.
    receive('response.done', { response: { output: [] } })
    expect(controller.view.confirmation).toEqual(review)
    return { world, controller, receive }
  }

  it('stores after the time and a moment for late reports', async () => {
    const { world } = await open()
    await pass(15_900)
    expect(world.api.confirm).not.toHaveBeenCalled()
    await pass(200)
    expect(world.api.confirm).toHaveBeenCalledExactlyOnceWith('s1', 'rev-1', true, 'timeout')
  })

  it('never stores by time once the user has spoken, and asks nothing itself', async () => {
    const { world, controller, receive } = await open()
    await pass(3000)
    receive('input_audio_buffer.speech_started')
    receive('input_audio_buffer.speech_stopped')
    receive('input_audio_buffer.committed')
    receive('response.done', { response: { output: [] } })
    await pass(120_000)
    expect(world.api.confirm).not.toHaveBeenCalled()
    expect(controller.view).toMatchObject({ confirmation: review, countdown: 'manual' })
  })

  it.each([14_500, 15_500])('stores nothing when the beginning of speech is reported after %i ms', async (at) => {
    const { world, controller, receive } = await open()
    await pass(at)
    receive('input_audio_buffer.speech_started')
    await pass(5000)
    expect(world.api.confirm).not.toHaveBeenCalled()
    expect(controller.view.countdown).toBe('waiting')
    receive('input_audio_buffer.speech_stopped')
    await pass(5000)
    expect(world.api.confirm).not.toHaveBeenCalled()
  })
})
