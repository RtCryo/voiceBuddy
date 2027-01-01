import { vi } from 'vitest'
import type { Heard, HeardText } from '../../shared/speech.ts'
import type { Confirmation, ConfirmResponse, ToolCallsResponse, VoiceConfig } from '../../shared/types.ts'
import type { VoiceApi } from '../src/api.ts'
import type { Dependencies } from '../src/conversation.ts'
import { simulatedConnection } from '../src/provider/simulated.ts'
import type { Microphone } from '../src/speech/microphone.ts'

export const config: VoiceConfig = {
  enabled: true, configured: true, limitReached: false, provider: 'simulated', providerName: 'Simulated provider',
  speech: 'provider', speechReady: true, language: 'auto',
  silenceTimeoutSeconds: 30, maxDurationSeconds: 600,
}

export const confirmation: Confirmation = {
  id: 'conf-1', kind: 'critical', title: 'Delete 2 appointments', items: [{ text: 'Dentist', details: 'Mon' }, { text: 'Call' }],
  danger: true, expiresInSeconds: 60,
}

export const answer = (response: Partial<ToolCallsResponse> = {}): ToolCallsResponse =>
  ({ results: [{ callId: 'c1', output: { ok: true } }], changed: [], ...response })

/** Lets pending promises and zero-delay timers run. */
export const flush = () => vi.advanceTimersByTimeAsync(0)

export function fakes() {
  const track = { stop: vi.fn() }
  const api = {
    config: vi.fn(async () => config),
    openSession: vi.fn(async () => ({ sessionId: 's1', provider: 'simulated', connection: { type: 'simulated-token', token: 't' } as const })),
    toolCalls: vi.fn(async () => answer()),
    confirm: vi.fn(async (_session: string, _id: string, yes: boolean) =>
      
      ({ outcome: yes ? 'done' : 'cancelled', results: [], changed: yes ? ['calendarbuddy'] : [] }) satisfies ConfirmResponse as ConfirmResponse),
    usage: vi.fn(async () => ({ limitReached: false })),
    end: vi.fn(async () => ({})),
    turn: vi.fn(async function* () {} as unknown as VoiceApi['turn']),
    hear: vi.fn(async (_session: string, piece: number): Promise<Heard> => ({ examined: piece, open: false, texts: [] })),
    speak: vi.fn(async () => new ReadableStream<Uint8Array<ArrayBuffer>>()),
  } satisfies VoiceApi
  const audio = { close: vi.fn(async () => {}) }
  let consented = true
  let connection: ReturnType<typeof simulatedConnection> | undefined
  const deps = {
    api: api as VoiceApi,
    connect: vi.fn(async (_provider: string, events, _options) => (connection = simulatedConnection(events))),
    getMedia: vi.fn(async () => ({ getTracks: () => [track], getAudioTracks: () => [track] }) as unknown as MediaStream),
    supported: vi.fn(() => true),
    audio: vi.fn(() => audio as unknown as AudioContext),
    consent: { given: () => consented, give: () => { consented = true } },
  } satisfies Omit<Dependencies, 'render'>
  return {
    api, deps, track, audio,
    get connection() { return connection! },
    withoutConsent: () => { consented = false },
  }
}

/** A context whose clock is that of the test. */
export function fakeAudio() {
  const sources: { at: number; seconds: number; stop: ReturnType<typeof vi.fn> }[] = []
  const context = {
    get currentTime() { return performance.now() / 1000 },
    outputLatency: 0,
    destination: {},
    createAnalyser: () => ({ fftSize: 0, frequencyBinCount: 0, connect() {}, getByteFrequencyData() {} }),
    createBuffer: (_channels: number, length: number, rate: number) => {
      const samples = new Float32Array(length)
      return { duration: length / rate, getChannelData: () => samples }
    },
    createBufferSource: () => {
      const source = {
        buffer: undefined as unknown as { duration: number }, connect: vi.fn(), stop: vi.fn(),
        start: (at: number) => { sources.push({ at, seconds: source.buffer.duration, stop: source.stop }) },
      }
      return source
    },
  }
  return { context: context as unknown as AudioContext, sources }
}

export type Sentence = {
  text: string
  signal: AbortSignal
  send(seconds: number): void
  end(): void
  fail(error: unknown): void
}

/** The speaking half of the service. With `seconds`, each sentence sounds that long and is ready at once. */
export function fakeVoice(options: { seconds?: number } = {}) {
  const sentences: Sentence[] = []
  const speak = vi.fn(async (text: string, signal: AbortSignal) => {
    let controller!: ReadableStreamDefaultController<Uint8Array>
    const stream = new ReadableStream<Uint8Array>({ start(own) { controller = own } })
    const sentence: Sentence = {
      text, signal,
      send: (seconds) => controller.enqueue(new Uint8Array(Math.round(seconds * 24_000) * 2)),
      end: () => controller.close(),
      fail: (error) => controller.error(error),
    }
    signal.addEventListener('abort', () => { try { controller.error(new DOMException('', 'AbortError')) } catch { /* closed */ } })
    sentences.push(sentence)
    if (options.seconds) {
      sentence.send(options.seconds)
      sentence.end()
    }
    return stream
  })
  return { speak, sentences, get texts() { return sentences.map(({ text }) => text) } }
}

/** A microphone that delivers a block every 40 ms of the test's clock. */
export function fakeMicrophone() {
  let timer: ReturnType<typeof setInterval>
  let events: Parameters<Microphone>[0]
  const stop = vi.fn(() => clearInterval(timer))
  const open = vi.fn<Microphone>(async (listener) => {
    events = listener
    let count = 0
    timer = setInterval(() => events.block(new Int16Array(640).fill(++count)), 40)
    return { stop }
  })
  return { open, stop, lose: () => events.lost() }
}

/** The hearing half of the service: the test says what it has recognized. */
export function fakeEar() {
  const pieces: { number: number; sound: Uint8Array; at: number }[] = []
  let texts: HeardText[] = []
  let open = false
  let phrase = 0
  const state = { examined: undefined as number | undefined, error: undefined as unknown }
  const hear = vi.fn(async (number: number, sound: Uint8Array, _signal: AbortSignal): Promise<Heard> => {
    pieces.push({ number, sound, at: performance.now() })
    if (state.error) throw state.error
    const heard = { examined: state.examined ?? number, open, texts }
    texts = []
    return heard
  })
  return {
    hear, pieces, state,
    /** The level rises: a phrase begins. */
    begins(options: { again?: boolean } = {}) {
      if (!options.again) phrase++
      open = true
      return (pieces.at(-1)?.number ?? 0) + 1
    },
    ends() { open = false },
    /** Adds a text to the next answer. */
    text(text: string, began: number, options: { final?: boolean; nearby?: boolean; echo?: boolean } = {}) {
      const { final = true, nearby = false, echo = false } = options
      texts.push({ phrase, began, nearby, echo, text, final })
      if (final) open = false
    },
  }
}
