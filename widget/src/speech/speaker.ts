// Reads answers aloud with the speech synthesis of the browser, sentence by sentence.

import { automaticVoice, type BrowserVoices, preferredVoice } from '../../../shared/voices.ts'
import { takeSentences } from './text.ts'

export type SpeakerEnvironment = {
  synthesis: Pick<SpeechSynthesis, 'speak' | 'cancel' | 'getVoices'>
  Utterance: new (text: string) => SpeechSynthesisUtterance
}

export type SpeakerEvents = {
  speaking(active: boolean): void
  failed(error: string): void
}

export class Speaker {
  readonly #language: string
  readonly #events: SpeakerEvents
  readonly #env: SpeakerEnvironment
  /** Empty after a preferred voice failed: the rest of the conversation uses the automatic one. */
  #preferred: BrowserVoices
  #active = true
  #errors = 0
  #buffer = ''
  #queue: string[] = []
  #sentence?: string
  /** Kept here because Chrome drops the events of a collected utterance. */
  #utterance?: SpeechSynthesisUtterance
  #recent: string[] = []
  #silentSince = -Infinity

  constructor(language: string, events: SpeakerEvents, env: SpeakerEnvironment, preferred: BrowserVoices = {}) {
    this.#language = language
    this.#events = events
    this.#env = env
    this.#preferred = preferred
  }

  /** The sentence that is being spoken. */
  get sentence() {
    return this.#sentence
  }

  get answering() {
    return this.#sentence !== undefined || this.#queue.length > 0
  }

  /** The last sentences, which the microphone may pick up. */
  get recent() {
    return this.#recent.join(' ')
  }

  get silentSince() {
    return this.#silentSince
  }

  prepare() {
    // Some browsers load their voices only when asked, and not at once.
    this.#env.synthesis.getVoices()
  }

  /** Adds text of the answer. Complete sentences are spoken at once. */
  say(text: string) {
    this.#speak(text, false)
  }

  /** The answer is complete: speaks what is left. */
  finish() {
    this.#speak('', true)
  }

  stop() {
    this.#active = false
    this.silence()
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
      this.#errors = failed ? this.#errors + 1 : 0
      this.#sentence = undefined
      this.#silentSince = Date.now()
      if (this.#errors === 2) return this.#events.failed('no-voice')
      if (this.#queue.length) this.#next()
      else this.#events.speaking(false)
    }
    utterance.onend = () => over(false)
    utterance.onerror = () => over(true)
    this.#events.speaking(true)
    this.#env.synthesis.speak(utterance)
  }
}
