// Speaks answers with the voices of the speech service, sentence by sentence and without gaps.

import { MAX_SENTENCES_AT_ONCE, MAX_SPEECH_WAIT_MS, SPEAKING_RATE } from '../../../shared/speech.ts'
import type { FailureCode } from '../../../shared/types.ts'
import { takeSentences } from './text.ts'

export type Speak = (text: string, signal: AbortSignal) => Promise<ReadableStream<Uint8Array>>

export type SpeakerEvents = {
  /** From the request of the first sentence to the end of the last one. */
  speaking(active: boolean): void
  failed(code: FailureCode): void
}

/** Room for the first pieces to arrive one after the other. */
const START_SECONDS = 0.1
const RETRY_MS = 200
/** How many sentences are kept for the comparison with what the microphone hears. */
const KEPT_SENTENCES = 20

type Item = {
  text: string
  controller: AbortController
  /** Sound that has arrived but has no time yet. */
  sound: AudioBuffer[]
  sources: AudioBufferSourceNode[]
  begun: boolean
  complete: boolean
  scheduled: boolean
  timers: ReturnType<typeof setTimeout>[]
}

export class Speaker {
  readonly #context: AudioContext
  readonly #speak: Speak
  readonly #output: AudioNode
  readonly #events: SpeakerEvents
  #active = true
  #buffer = ''
  #queue: string[] = []
  /** The sentence that is heard or awaited, and the next one. */
  #items: Item[] = []
  /** The time of the context at which everything that has a time has been played. */
  #end = 0
  #heard: { text: string; until: number }[] = []
  #slow?: ReturnType<typeof setTimeout>

  constructor(context: AudioContext, speak: Speak, events: SpeakerEvents, output: AudioNode = context.destination) {
    this.#context = context
    this.#speak = speak
    this.#output = output
    this.#events = events
  }

  /** The sentence that is being heard. */
  get sentence(): string | undefined {
    return this.#heard.findLast(({ until }) => until === Infinity)?.text
  }

  get answering() {
    return this.#items.length > 0 || this.#queue.length > 0
  }

  /** When the last sentence ended. */
  get silentSince() {
    return this.#heard.at(-1)?.until ?? -Infinity
  }

  /** The sentences that were heard at this time or later, which the microphone may have picked up. */
  heardSince(time: number) {
    return this.#heard.filter(({ until }) => until > time).map(({ text }) => text).join(' ')
  }

  /** Adds text of the answer. Complete sentences are spoken at once. */
  say(text: string) {
    this.#add(text, false)
  }

  /** The answer is complete: speaks what is left. */
  finish() {
    this.#add('', true)
  }

  stop() {
    this.#active = false
    this.silence()
  }

  /** Stops speaking at once, cancels the requests, and drops the rest of the answer. */
  silence() {
    const { answering } = this
    clearTimeout(this.#slow)
    this.#queue = []
    this.#buffer = ''
    this.#end = 0
    for (const { controller, sources, timers } of this.#items.splice(0)) {
      controller.abort()
      for (const timer of timers) clearTimeout(timer)
      for (const source of sources) source.stop()
    }
    this.#nothingHeard()
    if (answering) this.#events.speaking(false)
  }

  #nothingHeard() {
    const now = performance.now()
    for (const entry of this.#heard) if (entry.until === Infinity) entry.until = now
  }

  #add(text: string, all: boolean) {
    if (!this.#active) return
    const { answering } = this
    const { sentences, rest } = takeSentences(this.#buffer + text, all)
    this.#buffer = rest
    this.#queue.push(...sentences)
    if (!answering && this.answering) this.#events.speaking(true)
    this.#request()
  }

  /** Requests the first sentence at once, and the next one when the sound before it has begun to arrive. */
  #request() {
    while (this.#queue.length && this.#items.length < MAX_SENTENCES_AT_ONCE && this.#items.every((item) => item.begun)) {
      const item: Item = {
        text: this.#queue.shift()!, controller: new AbortController(), sound: [], sources: [],
        begun: false, complete: false, scheduled: false, timers: [],
      }
      this.#items.push(item)
      void this.#load(item)
    }
    this.#watch()
  }

  async #load(item: Item) {
    const { signal } = item.controller
    try {
      const reader = (await this.#ask(item.text, signal)).getReader()
      let rest = new Uint8Array(0)
      for (;;) {
        const { done, value } = await reader.read()
        if (signal.aborted) return
        if (done) break
        // A piece may end in the middle of a sample.
        const bytes = new Uint8Array(rest.length + value.length)
        bytes.set(rest)
        bytes.set(value, rest.length)
        const samples = new Int16Array(bytes.buffer, 0, bytes.length >> 1)
        rest = bytes.slice(samples.length * 2)
        if (!samples.length) continue
        item.sound.push(this.#sound(samples))
        item.begun = true
        this.#schedule()
        this.#request()
      }
      item.begun = item.complete = true
      this.#schedule()
      this.#request()
    } catch (error) {
      if (signal.aborted) return
      const { code } = error as { code?: unknown }
      this.#fail(code === 'speech-unavailable' ? code : 'speech-failed')
    }
  }

  /** A weak network or a request that is just being cancelled deserves another try. */
  async #ask(text: string, signal: AbortSignal) {
    for (;;) {
      try {
        return await this.#speak(text, signal)
      } catch (error) {
        const { status } = error as { status?: number }
        if (signal.aborted || (status !== undefined && status !== 429)) throw error
        await new Promise((resolve) => { setTimeout(resolve, RETRY_MS) })
        if (signal.aborted) throw error
      }
    }
  }

  #sound(samples: Int16Array) {
    const buffer = this.#context.createBuffer(1, samples.length, SPEAKING_RATE)
    const channel = buffer.getChannelData(0)
    for (let index = 0; index < samples.length; index++) channel[index] = samples[index]! / 32768
    return buffer
  }

  /** Gives all sound a time whose turn it is: a sentence follows when the one before is complete. */
  #schedule() {
    const context = this.#context
    for (const item of this.#items) {
      for (const buffer of item.sound.splice(0)) {
        if (this.#end <= context.currentTime) this.#end = context.currentTime + START_SECONDS
        const source = context.createBufferSource()
        source.buffer = buffer
        source.connect(this.#output)
        source.start(this.#end)
        if (!item.sources.length) this.#at(item, this.#end, () => { this.#heard = [...this.#heard, { text: item.text, until: Infinity }].slice(-KEPT_SENTENCES) })
        item.sources.push(source)
        this.#end += buffer.duration
      }
      if (!item.complete) break
      if (item.scheduled) continue
      item.scheduled = true
      this.#at(item, this.#end, () => this.#over(item))
    }
  }

  /** Runs when the sound of this time is heard, which is a little after the context has played it. */
  #at(item: Item, time: number, run: () => void) {
    const delay = this.#context.outputLatency || 0
    item.timers.push(setTimeout(run, Math.max(0, time - this.#context.currentTime + delay) * 1000))
  }

  #over(item: Item) {
    const entry = this.#heard.findLast(({ text, until }) => text === item.text && until === Infinity)
    if (entry) entry.until = performance.now()
    this.#items = this.#items.filter((other) => other !== item)
    this.#request()
    if (!this.answering) this.#events.speaking(false)
  }

  /** Fails when a sentence keeps the user waiting while nothing else is heard. */
  #watch() {
    clearTimeout(this.#slow)
    if (this.#items.every((item) => item.complete)) return
    const left = Math.max(0, this.#end - this.#context.currentTime) * 1000
    this.#slow = setTimeout(() => this.#fail('speech-slow'), left + MAX_SPEECH_WAIT_MS)
  }

  #fail(code: FailureCode) {
    this.stop()
    this.#events.failed(code)
  }
}
