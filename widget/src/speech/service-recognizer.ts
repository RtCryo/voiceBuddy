// The speech service as a recognition: the microphone's sound goes there in numbered pieces, and each
// answer brings the texts that are ready (openspec: server-speech).

import { type Heard, MAX_PIECE_BYTES, MAX_SPEECH_WAIT_MS } from '../../../shared/speech.ts'
import type { FailureCode } from '../../../shared/types.ts'
import type { Microphone } from './microphone.ts'
import type { Recognizer, RecognizerEvents } from './recognizer.ts'

export type Hear = (piece: number, sound: Uint8Array<ArrayBuffer>, signal: AbortSignal) => Promise<Heard>

const PIECE_MS = 150
const BLOCK_MS = 40
/** The sound from before the session is open, or from a gap in the network. */
const MAX_WAITING_MS = 10_000
const RETRY_MS = 250
/** More than the longest phrase and the wait for its text. */
const KEPT_PIECES = 1000

type Block = { samples: Int16Array<ArrayBuffer>; at: number }
/** `last`: the number of its last block. */
type Piece = { recordedAt: number; answeredAt: number; last: number }

export class ServiceRecognizer implements Recognizer {
  readonly #open: Microphone
  readonly #hear: Hear
  readonly #speaking: () => boolean
  readonly #controller = new AbortController()
  #events!: RecognizerEvents
  #recording?: { stop(): void }
  #blocks: Block[] = []
  #recorded = 0
  #pieces = new Map<number, Piece>()
  #examined = 0
  #spokenAt = 0
  #waiting: { block: number; done(): void }[] = []

  /** `speaking`: whether the assistant is heard now, so that nobody waits for a text. */
  constructor(open: Microphone, hear: Hear, speaking: () => boolean = () => false) {
    this.#open = open
    this.#hear = hear
    this.#speaking = speaking
  }

  async start(events: RecognizerEvents) {
    this.#events = events
    const recording = await this.#open({
      block: (samples) => {
        if (this.#stopped) return
        this.#recorded++
        this.#blocks.push({ samples, at: performance.now() })
        if (this.#blocks.length * BLOCK_MS > MAX_WAITING_MS) this.#blocks.shift()
      },
      lost: () => this.#fail('audio-capture'),
    })
    if (this.#stopped) recording.stop()
    else this.#recording = recording
  }

  send() {
    void this.#run()
  }

  examined() {
    if (this.#stopped || this.#examined >= this.#recorded) return Promise.resolve()
    return new Promise<void>((done) => { this.#waiting.push({ block: this.#recorded, done }) })
  }

  stop() {
    if (this.#stopped) return
    this.#controller.abort()
    this.#recording?.stop()
    this.#blocks = []
    for (const { done } of this.#waiting.splice(0)) done()
  }

  get #stopped() {
    return this.#controller.signal.aborted
  }

  #fail(code: FailureCode) {
    if (this.#stopped) return
    this.stop()
    this.#events.failed(code)
  }

  async #run() {
    for (let number = 1; !this.#stopped; number++) {
      const started = performance.now()
      while (!this.#blocks.length) {
        await wait(BLOCK_MS)
        if (this.#stopped) return
      }
      const taken = this.#take()
      const heard = await this.#deliver(number, taken.sound)
      if (!heard || this.#stopped) return
      this.#pieces.set(number, { recordedAt: taken.recordedAt, answeredAt: performance.now(), last: taken.last })
      this.#pieces.delete(number - KEPT_PIECES)
      this.#answer(number, heard)
      // What has gathered meanwhile goes at once if it is more than one piece.
      const left = PIECE_MS - (performance.now() - started)
      if (left > 0 && this.#blocks.length * BLOCK_MS < PIECE_MS) await wait(left)
    }
  }

  #take() {
    const blocks: Block[] = []
    let bytes = 0
    while (this.#blocks.length && bytes + this.#blocks[0]!.samples.byteLength <= MAX_PIECE_BYTES) {
      const block = this.#blocks.shift()!
      blocks.push(block)
      bytes += block.samples.byteLength
    }
    const sound = new Uint8Array(bytes)
    let at = 0
    for (const { samples } of blocks) {
      sound.set(new Uint8Array(samples.buffer, samples.byteOffset, samples.byteLength), at)
      at += samples.byteLength
    }
    return { sound, recordedAt: blocks.at(-1)!.at, last: this.#recorded - this.#blocks.length }
  }

  /** Sends one piece until it has arrived. The service uses a piece that arrives twice only once. */
  async #deliver(number: number, sound: Uint8Array<ArrayBuffer>): Promise<Heard | void> {
    const late = new AbortController()
    const timer = setTimeout(() => late.abort(), MAX_SPEECH_WAIT_MS)
    const signal = AbortSignal.any([this.#controller.signal, late.signal])
    for (;;) {
      try {
        const heard = await this.#hear(number, sound, signal)
        clearTimeout(timer)
        return heard
      } catch (error) {
        if (this.#stopped) return clearTimeout(timer)
        const { status, code } = error as { status?: number; code?: unknown }
        if (code === 'speech-unavailable' || code === 'speech-failed') return void this.#fail(code)
        // Without a status the network failed; 429 asks for patience.
        if (signal.aborted || (status !== undefined && status !== 429)) return void this.#fail('connection-lost')
        await wait(RETRY_MS)
        if (this.#stopped) return clearTimeout(timer)
      }
    }
  }

  #answer(number: number, heard: Heard) {
    if (heard.open) this.#events.open(true)
    for (const { phrase, began, nearby, echo, text, final } of heard.texts) {
      if (this.#stopped) return
      this.#events.result({ phrase, startedAt: this.#pieces.get(began)?.recordedAt ?? 0, nearby, echo, text, final })
    }
    if (this.#stopped) return
    if (!heard.open) this.#events.open(false)
    this.#examined = this.#pieces.get(heard.examined)?.last ?? this.#examined
    this.#waiting = this.#waiting.filter(({ block, done }) => {
      if (block > this.#examined) return true
      done()
      return false
    })
    // A phrase that ended in the next piece still waits for its text.
    const late = heard.examined < number ? this.#pieces.get(heard.examined + 1) : undefined
    const now = performance.now()
    if (this.#speaking()) this.#spokenAt = now
    if (late && now - Math.max(late.answeredAt, this.#spokenAt) > MAX_SPEECH_WAIT_MS) this.#fail('speech-slow')
  }
}

const wait = (ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms) })
