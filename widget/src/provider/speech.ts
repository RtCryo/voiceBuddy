// The Web Speech API. TypeScript has no types for its recognition half.

import { automaticVoice, type BrowserVoices, preferredVoice } from '../../../shared/voices.ts'

type Result = { readonly isFinal: boolean; readonly 0: { readonly transcript: string } }

export type Recognition = {
  lang: string
  continuous: boolean
  interimResults: boolean
  processLocally?: boolean
  onstart: (() => void) | null
  onresult: ((event: { results: ArrayLike<Result> }) => void) | null
  onerror: ((event: { error: string }) => void) | null
  onend: (() => void) | null
  start(): void
  abort(): void
}

export type RecognitionClass = {
  new (): Recognition
  available?(options: { langs: string[]; processLocally: boolean }): Promise<string>
}

export type SpeechEnvironment = {
  Recognition: RecognitionClass
  synthesis: Pick<SpeechSynthesis, 'speak' | 'cancel' | 'getVoices'>
  Utterance: new (text: string) => SpeechSynthesisUtterance
}

export type SpeechEvents = {
  /** The user has finished. `interrupted` is the sentence of the assistant that was cut off. */
  turn(words: string, interrupted?: string): void
  /** An answer is being fetched or its actions are running. */
  busy(): boolean
  /** The user stopped the assistant; a turn may follow. */
  interrupted(): void
  userSpeaking(active: boolean): void
  speaking(active: boolean): void
  /** Hearing or speaking is no longer possible. */
  failed(error: string): void
}

/** The end of a turn. A shorter pause split sentences in the trials. */
export const PAUSE_MS = 800
/** The microphone still delivers the assistant's words for a moment after it stops. */
const ECHO_TAIL_MS = 1200
/** A lone word during an answer is mostly noise and is forgotten after this time. */
const NOISE_MS = 1500
const RESTART_MS = 150
/**
 * Waits before the next attempts after a `network` error, so that a short outage is bridged. The
 * error after the last wait is final. A recognized word starts the list again.
 */
const NETWORK_WAITS_MS = [500, 1000, 2000, 4000]
const STOP_WORDS = new Set([
  'stop', 'wait', 'enough', 'stopp', 'halt', 'warte', 'moment', 'стоп', 'стой', 'хватит', 'подожди', 'погоди',
])
const FATAL = ['not-allowed', 'service-not-allowed', 'audio-capture', 'language-not-supported', 'network']

const wordsOf = (text: string): string[] => text.toLowerCase().normalize('NFC').match(/[\p{L}\p{N}]+/gu) ?? []

/** Splits off complete sentences; a period after a digit ("3. Januar") does not end one. */
export function takeSentences(buffer: string, all: boolean) {
  const sentences: string[] = []
  let rest = buffer
  for (;;) {
    const end = /(?<!\d)[.!?…]+["»“”)]*\s+|\n+/.exec(rest)
    if (!end) break
    sentences.push(rest.slice(0, end.index + end[0].length).trim())
    rest = rest.slice(end.index + end[0].length)
  }
  if (all) {
    sentences.push(rest.trim())
    rest = ''
  }
  return { sentences: sentences.filter((sentence) => wordsOf(sentence).length), rest }
}

/** Drops the leading words that the assistant itself is saying. */
export function withoutEcho(heard: string, spoken: string) {
  const own = new Set(wordsOf(spoken))
  const parts = heard.split(/\s+/).filter(Boolean)
  while (parts.length && wordsOf(parts[0]!).every((word) => own.has(word))) parts.shift()
  return parts.join(' ')
}

/**
 * Drops the leading words that repeat the end of what was spoken. The microphone delivers the last
 * words late; a reply that only reuses words from earlier in the sentence stays.
 */
export function withoutLateEcho(heard: string, spoken: string) {
  const own = wordsOf(spoken)
  const parts = heard.split(/\s+/).filter(Boolean)
  for (let count = parts.length; count > 0; count--) {
    const start = wordsOf(parts.slice(0, count).join(' '))
    if (start.length <= own.length && start.every((word, index) => word === own[own.length - start.length + index]))
      return parts.slice(count).join(' ')
  }
  return heard
}

/** Listens all the time, also while speaking, and decides what the user said and when. */
export class BrowserSpeech {
  readonly #language: string
  readonly #events: SpeechEvents
  readonly #env: SpeechEnvironment
  /** Empty after a preferred voice failed: the rest of the conversation uses the automatic one. */
  #preferred: BrowserVoices
  #recognition?: Recognition
  #active = false
  #networkErrors = 0
  #restartWait = RESTART_MS
  #speechErrors = 0

  /** Results of the running recognition, and how many of them are used up. */
  #results: { text: string; final: boolean }[] = []
  #used = 0
  /** A result used before it was final: words added to it later are new. */
  #early?: { index: number; words: number }
  /** Words from before a restart of the recognition. */
  #carried = ''
  #heard = ''
  #turnTimer?: ReturnType<typeof setTimeout>
  #noiseTimer?: ReturnType<typeof setTimeout>

  #buffer = ''
  #queue: string[] = []
  #sentence?: string
  /** Kept here because Chrome drops the events of a collected utterance. */
  #utterance?: SpeechSynthesisUtterance
  #recent: string[] = []
  #echo = ''
  /** The microphone picked up the assistant's own words, so it delivers the loudspeaker. */
  #echoHeard = false
  #silentSince = -Infinity
  #stoppedAnswer = false
  #interruptedSentence?: string

  constructor(language: string, events: SpeechEvents, env: SpeechEnvironment, preferred: BrowserVoices = {}) {
    this.#language = language
    this.#events = events
    this.#env = env
    this.#preferred = preferred
  }

  /** Resolves when the browser listens. Rejects with an error code, for example `not-allowed`. */
  async start(): Promise<void> {
    this.#active = true
    // Some browsers load their voices only when asked, and not at once.
    this.#env.synthesis.getVoices()
    const { Recognition } = this.#env
    const local = await Recognition.available?.({ langs: [this.#language], processLocally: true }).catch(() => '') === 'available'
    if (!this.#active) return
    const recognition = this.#recognition = new Recognition()
    recognition.lang = this.#language
    recognition.continuous = true
    recognition.interimResults = true
    if (local) recognition.processLocally = true
    recognition.onresult = (event) => this.#result(event.results)
    return new Promise((resolve, reject) => {
      let listening = false
      recognition.onstart = () => {
        listening = true
        resolve()
      }
      recognition.onerror = ({ error }) => {
        // The browser ends the recognition after an error, and onend starts it again.
        if (!this.#active || !FATAL.includes(error)) return
        if (error === 'network') {
          const wait = NETWORK_WAITS_MS[this.#networkErrors++]
          if (wait !== undefined) {
            this.#restartWait = wait
            return
          }
        }
        this.stop()
        if (listening) this.#events.failed(error)
        else reject(error)
      }
      recognition.onend = () => {
        if (!this.#active) return
        this.#carried = this.#pending()
        this.#results = []
        this.#used = 0
        this.#early = undefined
        setTimeout(() => { if (this.#active) this.#restart() }, this.#restartWait)
        this.#restartWait = RESTART_MS
      }
      recognition.start()
    })
  }

  #restart() {
    try { this.#recognition!.start() } catch { /* already running */ }
  }

  stop() {
    this.#active = false
    clearTimeout(this.#turnTimer)
    clearTimeout(this.#noiseTimer)
    this.#recognition?.abort()
    this.silence()
  }

  #pending() {
    const added = this.#early
      ? (this.#results[this.#early.index]?.text ?? '').split(/\s+/).filter(Boolean).slice(this.#early.words) : []
    return [this.#carried, ...added, ...this.#results.slice(this.#used).map(({ text }) => text)]
      .join(' ').replace(/\s+/g, ' ').trim()
  }

  get #answering() {
    return this.#sentence !== undefined || this.#queue.length > 0
  }

  #result(results: ArrayLike<Result>) {
    if (!this.#active) return
    this.#results = Array.from(results, (result) => ({ text: result[0].transcript, final: result.isFinal }))
    this.#networkErrors = 0
    clearTimeout(this.#noiseTimer)
    const heard = this.#pending()
    if (!heard) return
    if (this.#sentence !== undefined || Date.now() - this.#silentSince < ECHO_TAIL_MS) this.#echo = this.#recent.join(' ')
    const late = this.#sentence === undefined && !this.#echoHeard
    const words = this.#echo ? (late ? withoutLateEcho : withoutEcho)(heard, this.#echo) : heard
    if (this.#sentence !== undefined && words !== heard) this.#echoHeard = true
    if (!words) {
      if (this.#results.at(-1)?.final) this.#consume()
      return
    }
    // Noise must not stop an answer, whether it is being spoken or still awaited.
    if (this.#answering || (!this.#heard && this.#events.busy())) {
      const own = new Set(wordsOf(this.#echo))
      const spoken = wordsOf(words)
      if (spoken.length < 2 && !spoken.some((word) => STOP_WORDS.has(word) && !own.has(word))) {
        this.#noiseTimer = setTimeout(() => this.#consume(), NOISE_MS)
        return
      }
      this.#stoppedAnswer = true
      this.#interruptedSentence = this.#sentence
      this.silence()
      this.#events.interrupted()
    }
    if (words === this.#heard) return
    this.#heard = words
    this.#events.userSpeaking(true)
    clearTimeout(this.#turnTimer)
    this.#turnTimer = setTimeout(() => this.#endOfTurn(), PAUSE_MS)
  }

  #endOfTurn() {
    // The final result comes late, so unchanged words count without waiting for it.
    const words = this.#heard
    const onlyStop = this.#stoppedAnswer && wordsOf(words).every((word) => STOP_WORDS.has(word))
    this.#consume()
    this.#stoppedAnswer = false
    // "Stop" alone needs no answer. The next turn still says what was interrupted.
    if (onlyStop) return this.#events.userSpeaking(false)
    // An answer to earlier words may have begun in the meantime.
    if (this.#answering) {
      this.#interruptedSentence = this.#sentence
      this.silence()
    }
    const interrupted = this.#interruptedSentence
    this.#interruptedSentence = undefined
    this.#echoHeard = false
    this.#events.turn(words, interrupted)
  }

  #consume() {
    clearTimeout(this.#turnTimer)
    this.#carried = ''
    this.#used = this.#results.length
    const last = this.#results.at(-1)
    this.#early = last && !last.final
      ? { index: this.#used - 1, words: last.text.split(/\s+/).filter(Boolean).length } : undefined
    this.#echo = ''
    this.#heard = ''
  }

  /** Adds text of the answer. Complete sentences are spoken at once. */
  say(text: string) {
    this.#speak(text, false)
  }

  /** The answer is complete: speaks what is left. */
  finish() {
    this.#speak('', true)
  }

  #speak(text: string, all: boolean) {
    const { sentences, rest } = takeSentences(this.#buffer + text, all)
    this.#buffer = rest
    this.#queue.push(...sentences)
    if (sentences.length && this.#sentence === undefined) this.#next()
  }

  #next() {
    const sentence = this.#active ? this.#queue.shift() : undefined
    if (sentence === undefined) return
    this.#sentence = sentence
    this.#recent = [...this.#recent, sentence].slice(-3)
    const utterance = this.#utterance = new this.#env.Utterance(sentence)
    const voices = this.#env.synthesis.getVoices()
    const voice = preferredVoice(voices, this.#language, this.#preferred) ?? automaticVoice(voices, this.#language)
    if (voice) utterance.voice = voice
    utterance.lang = this.#language
    const over = (failed: boolean) => {
      if (this.#utterance !== utterance) return
      if (failed) this.#preferred = {}
      this.#speechErrors = failed ? this.#speechErrors + 1 : 0
      this.#sentence = undefined
      this.#silentSince = Date.now()
      if (this.#speechErrors === 2) return this.#events.failed('no-voice')
      if (this.#queue.length) this.#next()
      else this.#events.speaking(false)
    }
    utterance.onend = () => over(false)
    utterance.onerror = () => over(true)
    this.#events.speaking(true)
    this.#env.synthesis.speak(utterance)
  }

  /** Stops speaking at once and drops the rest of the answer. */
  silence() {
    const speaking = this.#sentence !== undefined
    this.#queue = []
    this.#buffer = ''
    this.#sentence = undefined
    this.#utterance = undefined
    if (!speaking) return
    this.#silentSince = Date.now()
    this.#env.synthesis.cancel()
    this.#events.speaking(false)
  }
}
