import {
  type Heard, HEARING_RATE, MAX_PIECE_BYTES, MAX_SENTENCES_AT_ONCE,
} from '../../shared/speech.ts'
import type { Metrics } from './metrics.ts'

/** `unavailable`: nothing answers. `failed`: the service answered, but could not do it. */
export class SpeechError extends Error {
  readonly code: 'speech-unavailable' | 'speech-failed'
  constructor(code: SpeechError['code']) {
    super(code === 'speech-unavailable'
      ? 'Speech on the homeBuddy computer is not available at the moment.'
      : 'Speech on the homeBuddy computer failed.')
    this.code = code
  }
}

const asFailure = (error: unknown) => error instanceof SpeechError ? error : new SpeechError('speech-unavailable')

export type Voice = { language: string; voice: string; temperature: number; speed: number }

const READY_TIMEOUT_MS = 1000
const READY_KEPT_MS = 5000
/** Shorter than the widget waits, so that it learns the reason. */
const HEAR_TIMEOUT_MS = 4000
const FORGET_TIMEOUT_MS = 5000

/** The sound that a conversation may send at once, such as after a weak network, and per second. */
const BURST_BYTES = 20 * HEARING_RATE * 2
const BYTES_PER_SECOND = 1.5 * HEARING_RATE * 2
/** A tiny piece counts like this many bytes, which limits the number of requests as well. */
const MIN_COST = 2400

/** The client of the speech service, which only voiceBuddy can reach (openspec: server-speech). */
export class SpeechService {
  readonly #url: string
  readonly #metrics: Metrics
  readonly #now: () => number
  #ready?: { at: number; answer: Promise<boolean> }

  constructor(url: string, metrics: Metrics, now: () => number = () => performance.now()) {
    this.#url = url
    this.#metrics = metrics
    this.#now = now
  }

  /** Whether the service can hear and speak. The answer is up to five seconds old. */
  ready(): Promise<boolean> {
    if (!this.#ready || this.#now() - this.#ready.at >= READY_KEPT_MS) {
      const answer = fetch(`${this.#url}/healthz`, { signal: AbortSignal.timeout(READY_TIMEOUT_MS) })
        .then(async (response) => {
          await response.body?.cancel()
          return response.ok
        }, () => false)
      this.#ready = { at: this.#now(), answer }
    }
    return this.#ready.answer
  }

  open(id: string, voice: Voice) {
    return new SpeechSession(this, id, voice, this.#metrics, this.#now)
  }

  async hear(id: string, piece: number, pcm: Buffer, signal: AbortSignal): Promise<Heard> {
    const limited = AbortSignal.any([signal, AbortSignal.timeout(HEAR_TIMEOUT_MS)])
    try {
      const response = await this.#post(`/audio/${id}?piece=${piece}`, new Uint8Array(pcm), limited)
      return await response.json() as Heard
    } catch (error) {
      const failure = asFailure(error)
      const outcome = signal.aborted ? 'cancelled' : failure.code === 'speech-failed' ? 'error' : 'unavailable'
      this.#metrics.speechRequests.inc({ operation: 'recognition', outcome })
      throw failure
    }
  }

  /** Speaks a text. The sound comes as it is made; aborting frees the service. */
  async *speak(text: string, voice: Voice, signal: AbortSignal): AsyncGenerator<Uint8Array> {
    const started = this.#now()
    let first = true
    // The caller may also just stop reading.
    let outcome = 'cancelled'
    try {
      const response = await this.#post('/speech', JSON.stringify({ text, ...voice }), signal)
      for await (const sound of response.body!) {
        if (first) this.#metrics.speechSeconds.observe({ operation: 'speech' }, (this.#now() - started) / 1000)
        first = false
        yield sound
      }
      outcome = 'success'
    } catch (error) {
      const failure = asFailure(error)
      if (!signal.aborted) outcome = failure.code === 'speech-failed' ? 'error' : 'unavailable'
      throw failure
    } finally {
      this.#metrics.speechRequests.inc({ operation: 'speech', outcome })
    }
  }

  forget(id: string) {
    // A service that does not answer forgets the conversation by itself after a minute.
    fetch(`${this.#url}/audio/${id}`, { method: 'DELETE', signal: AbortSignal.timeout(FORGET_TIMEOUT_MS) })
      .then((response) => response.body?.cancel()).catch(() => {})
  }

  async #post(path: string, body: string | Uint8Array<ArrayBuffer>, signal: AbortSignal) {
    const response = await fetch(this.#url + path, { method: 'POST', body, signal })
    if (response.ok) return response
    await response.body?.cancel()
    throw new SpeechError('speech-failed')
  }
}

/** The speech of one conversation, with the voice that the settings had when it was opened. */
export class SpeechSession {
  readonly #service: SpeechService
  readonly #id: string
  readonly #voice: Voice
  readonly #metrics: Metrics
  readonly #now: () => number
  readonly #closed = new AbortController()
  #sentences = 0
  #allowance = BURST_BYTES
  #allowedAt: number
  /** Since when a finished phrase waits for its text. */
  #waiting?: number

  constructor(service: SpeechService, id: string, voice: Voice, metrics: Metrics, now: () => number) {
    this.#service = service
    this.#id = id
    this.#voice = voice
    this.#metrics = metrics
    this.#now = now
    this.#allowedAt = now()
  }

  /** Whether this much sound may come now. It is counted if so. */
  allows(bytes: number) {
    const now = this.#now()
    this.#allowance = Math.min(BURST_BYTES, this.#allowance + (now - this.#allowedAt) / 1000 * BYTES_PER_SECOND)
    this.#allowedAt = now
    const cost = Math.max(bytes, MIN_COST)
    if (cost > this.#allowance) return false
    this.#allowance -= cost
    return true
  }

  async hear(piece: number, pcm: Buffer): Promise<Heard> {
    const heard = await this.#service.hear(this.#id, piece, pcm, this.#closed.signal)
    const now = this.#now()
    if (heard.texts.some((text) => text.final)) {
      this.#metrics.speechRequests.inc({ operation: 'recognition', outcome: 'success' })
      this.#metrics.speechSeconds.observe({ operation: 'recognition' }, (now - (this.#waiting ?? now)) / 1000)
      this.#waiting = undefined
    }
    if (heard.examined < piece) this.#waiting ??= now
    else this.#waiting = undefined
    return heard
  }

  /** Null when enough sentences are being spoken already. */
  speak(text: string, signal: AbortSignal): AsyncGenerator<Uint8Array> | null {
    if (this.#sentences >= MAX_SENTENCES_AT_ONCE) return null
    this.#sentences++
    return this.#speak(text, AbortSignal.any([signal, this.#closed.signal]))
  }

  async *#speak(text: string, signal: AbortSignal) {
    try {
      yield* this.#service.speak(text, this.#voice, signal)
    } finally {
      this.#sentences--
    }
  }

  close() {
    if (this.#closed.signal.aborted) return
    this.#closed.abort()
    this.#service.forget(this.#id)
  }
}

/** 16-bit sound of a permitted size. */
export const isPiece = (body: unknown): body is Buffer =>
  Buffer.isBuffer(body) && body.length > 0 && body.length % 2 === 0 && body.length <= MAX_PIECE_BYTES

/** What the settings page plays. It holds nothing of the user. */
export const SAMPLES: Readonly<Record<string, string>> = {
  en: 'Hello! The dentist is on Thursday at half past four. Shall I add it to the calendar?',
  ru: 'Привет! Стоматолог в четверг в половине пятого. Добавить его в календарь?',
  uk: 'Привіт! Стоматолог у четвер о пів на п’яту. Додати його до календаря?',
  de: 'Hallo! Der Zahnarzt ist am Donnerstag um halb fünf. Soll ich ihn in den Kalender eintragen?',
  fr: 'Bonjour ! Le dentiste est jeudi à seize heures trente. Je l’ajoute au calendrier ?',
}
