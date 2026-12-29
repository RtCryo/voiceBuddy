import { vi } from 'vitest'
import type { Confirmation, ConfirmResponse, ToolCallsResponse, VoiceConfig } from '../../shared/types.ts'
import type { VoiceApi } from '../src/api.ts'
import type { Dependencies } from '../src/conversation.ts'
import type { ToWorker } from '../src/speech/messages.ts'
import { type AsrWorker, type Hardware, tinyAsrRecognizer } from '../src/speech/tinyasr-recognizer.ts'
import { simulatedConnection } from '../src/provider/simulated.ts'
import type { SpeechEnvironment } from '../src/provider/claude.ts'
import type { Recognition } from '../src/speech/web-speech.ts'

export const config: VoiceConfig = {
  enabled: true, configured: true, limitReached: false, provider: 'simulated', providerName: 'Simulated provider',
  speech: 'provider', recognition: 'browser', language: 'auto', browserVoices: {},
  silenceTimeoutSeconds: 30, maxDurationSeconds: 600,
}

export const confirmation: Confirmation = {
  id: 'conf-1', title: 'Delete 2 appointments', items: [{ text: 'Dentist', details: 'Mon' }, { text: 'Call' }],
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
  } satisfies VoiceApi
  let consented = true
  let connection: ReturnType<typeof simulatedConnection> | undefined
  const deps = {
    api: api as VoiceApi,
    connect: vi.fn(async (_provider: string, events, _options) => (connection = simulatedConnection(events))),
    getMedia: vi.fn(async () => ({ getTracks: () => [track], getAudioTracks: () => [track] }) as unknown as MediaStream),
    speech: { supported: vi.fn(() => true), unlock: vi.fn(), online: vi.fn(() => false) },
    onDevice: vi.fn(() => ({ load: vi.fn(), discard: vi.fn() }) as unknown as ReturnType<Dependencies['onDevice']>),
    consent: { given: () => consented, give: () => { consented = true } },
  } satisfies Omit<Dependencies, 'render'>
  return {
    api, deps, track,
    get connection() { return connection! },
    withoutConsent: () => { consented = false },
  }
}

/** The browser's speech functions, driven by hand. */
export function fakeSpeech(options: { denied?: string; local?: boolean } = {}) {
  const recognitions: Recognition[] = []
  const spoken: SpeechSynthesisUtterance[] = []
  let starts = 0
  class FakeRecognition implements Recognition {
    lang = ''
    continuous = false
    interimResults = false
    processLocally?: boolean
    onstart: Recognition['onstart'] = null
    onresult: Recognition['onresult'] = null
    onerror: Recognition['onerror'] = null
    onend: Recognition['onend'] = null
    static available = vi.fn(async () => options.local ? 'available' : 'downloadable')
    constructor() { recognitions.push(this) }
    start() {
      starts++
      queueMicrotask(() => {
        if (options.denied) this.onerror?.({ error: options.denied })
        else this.onstart?.()
      })
    }
    abort = vi.fn()
  }
  const synthesis = {
    speak: vi.fn((utterance: SpeechSynthesisUtterance) => { spoken.push(utterance) }),
    cancel: vi.fn(),
    getVoices: () => [
      { name: 'remote', voiceURI: 'remote', lang: 'de-DE', localService: false }, { name: 'device', voiceURI: 'device', lang: 'de_DE', localService: true },
      { name: 'other', voiceURI: 'other', lang: 'en-US', localService: true },
    ] as SpeechSynthesisVoice[],
  }
  class Utterance {
    voice?: SpeechSynthesisVoice
    lang = ''
    onend?: () => void
    onerror?: () => void
    readonly text: string
    constructor(text: string) { this.text = text }
  }
  return {
    env: { Recognition: FakeRecognition, synthesis, Utterance: Utterance as never } satisfies SpeechEnvironment,
    synthesis,
    spoken,
    get recognition() { return recognitions.at(-1)! },
    get starts() { return starts },
    get texts() { return spoken.map((utterance) => utterance.text) },
    /** Results of the running recognition; a trailing "…" means not final. */
    hear(...results: string[]) {
      this.recognition.onresult!({
        results: results.map((text) => ({ isFinal: !text.endsWith('…'), 0: { transcript: text.replace('…', '') } })),
      })
    },
    /** The sentence that is being spoken ends. */
    spokenToEnd() { spoken.at(-1)!.onend!({} as never) },
  }
}

/** TinyASR with a worker and a microphone driven by hand. */
export function fakeTinyAsr(options: { denied?: string; failed?: 'model-unavailable' | 'recognition-slow' } = {}) {
  const sent: ToWorker[] = []
  let heard: string[] = []
  /** Where the running session of the engine began: a session holds what was said since the last turn. */
  let from = { result: 0, words: 0 }
  let deliver: ((samples: Float32Array) => void) | undefined
  const split = (text: string) => text.split(' ').filter(Boolean)
  const running = () => heard.slice(from.result).flatMap((text, index) => split(text).slice(index ? 0 : from.words)).join(' ')
  const worker: AsrWorker = {
    onmessage: null,
    onerror: null,
    terminate: vi.fn(),
    postMessage(message) {
      sent.push(message)
      if (message.type === 'load')
        worker.onmessage!({ data: options.failed ? { type: 'failed', code: options.failed } : { type: 'ready' } })
      if (message.type === 'turn') {
        const text = running()
        if (heard.length) from = { result: heard.length - 1, words: split(heard.at(-1)!).length }
        worker.onmessage!({ data: { type: 'final', text } })
      }
    },
  }
  const microphone = { stop: vi.fn() }
  const hardware = {
    worker: () => worker,
    microphone: vi.fn(async (block: (samples: Float32Array) => void) => {
      if (options.denied) throw Object.assign(new Error(), { name: options.denied })
      deliver = block
      return microphone
    }),
    release: vi.fn(),
  } satisfies Hardware
  const files = { wasm: new ArrayBuffer(1), model: new ArrayBuffer(1), vad: new ArrayBuffer(1) }
  return {
    recognizer: tinyAsrRecognizer(files, hardware),
    sent, worker, hardware, microphone,
    record: (samples: Float32Array) => deliver!(samples),
    /** The same calls as for the browser's recognition; the engine reports one text per session. */
    hear(...results: string[]) {
      heard = results.map((text) => text.replace('…', ''))
      worker.onmessage!({ data: { type: 'text', text: running() } })
    },
  }
}
