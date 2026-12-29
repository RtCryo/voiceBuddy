// Listens all the time, also while speaking, and decides what the user said and when. The rules are
// the same for every recognition.

import type { BrowserVoices } from '../../../shared/voices.ts'
import type { Recognizer, Result } from './recognizer.ts'
import { Speaker, type SpeakerEnvironment } from './speaker.ts'
import { withoutEcho, withoutLateEcho, wordsOf } from './text.ts'

export type DialogueEvents = {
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
/** A turn ends this long after the last new word even if a recognition that lags still hears sound. */
export const MAX_WAIT_MS = 3000
/** The microphone still delivers the assistant's words for a moment after it stops. */
const ECHO_TAIL_MS = 1200
/** The text of a recognition that lags behind arrives later. */
const LAGGING_ECHO_TAIL_MS = 2500
/** How many of the last words decide whether something new was said. */
const NEWS_WORDS = 6
/** A lone word during an answer is mostly noise and is forgotten after this time. */
const NOISE_MS = 1500
const STOP_WORDS = new Set([
  'stop', 'wait', 'enough', 'stopp', 'halt', 'warte', 'moment', 'стоп', 'стой', 'хватит', 'подожди', 'погоди',
])

/**
 * Whether the words say something that the assistant did not. A recognition writes some of the
 * assistant's words differently ("15:15 Uhr" becomes "15 Uhr und 15 Minuten"), so single foreign words
 * do not make it the user's speech: more than half of the last words must be new, or one a stop word.
 */
function bringsNews(heard: string, spoken: string) {
  const own = new Set(wordsOf(spoken))
  const last = wordsOf(heard).slice(-NEWS_WORDS)
  const fresh = last.filter((word) => !own.has(word))
  return fresh.some((word) => STOP_WORDS.has(word)) || fresh.length * 2 > last.length
}

export class Dialogue {
  readonly #language: string
  readonly #events: DialogueEvents
  readonly #recognizer: Recognizer
  readonly #speaker: Speaker
  #active = false

  /** Results of the running recognition, and how many of them are used up. */
  #results: Result[] = []
  #used = 0
  /** A result used before it was final: words added to it later are new. */
  #early?: { index: number; words: number }
  /** Words from before a restart of the recognition. */
  #carried = ''
  #heard = ''
  #changedAt = 0
  /** The recognition completes the words of a turn. */
  #finishing = false
  #turnTimer?: ReturnType<typeof setTimeout>
  #noiseTimer?: ReturnType<typeof setTimeout>

  #echo = ''
  /** The microphone picked up the assistant's own words, so it delivers the loudspeaker. */
  #echoHeard = false
  #stoppedAnswer = false
  #interruptedSentence?: string

  constructor(
    language: string, events: DialogueEvents, recognizer: Recognizer, env: SpeakerEnvironment, preferred: BrowserVoices = {},
  ) {
    this.#language = language
    this.#events = events
    this.#recognizer = recognizer
    this.#speaker = new Speaker(language, {
      speaking: (active) => events.speaking(active),
      failed: (error) => events.failed(error),
    }, env, preferred)
  }

  /** Resolves when the recognition listens. Rejects with an error code, for example `not-allowed`. */
  async start(): Promise<void> {
    this.#active = true
    this.#speaker.prepare()
    try {
      await this.#recognizer.start(this.#language, {
        results: (results) => this.#result(results),
        restarted: () => {
          this.#carried = this.#pending()
          this.#results = []
          this.#used = 0
          this.#early = undefined
        },
        failed: (error) => {
          if (!this.#active) return
          this.stop()
          this.#events.failed(error)
        },
      })
    } catch (error) {
      this.stop()
      throw error
    }
  }

  stop() {
    this.#active = false
    clearTimeout(this.#turnTimer)
    clearTimeout(this.#noiseTimer)
    this.#recognizer.stop()
    this.#speaker.stop()
  }

  /** Adds text of the answer. Complete sentences are spoken at once. */
  say(text: string) {
    this.#speaker.say(text)
  }

  /** The answer is complete: speaks what is left. */
  finish() {
    this.#speaker.finish()
  }

  #pending() {
    const added = this.#early
      ? (this.#results[this.#early.index]?.text ?? '').split(/\s+/).filter(Boolean).slice(this.#early.words) : []
    return [this.#carried, ...added, ...this.#results.slice(this.#used).map(({ text }) => text)]
      .join(' ').replace(/\s+/g, ' ').trim()
  }

  #result(results: Result[]) {
    if (!this.#active) return
    this.#results = results
    clearTimeout(this.#noiseTimer)
    const heard = this.#pending()
    if (!heard) return
    const speaking = this.#speaker.sentence !== undefined
    const tail = this.#recognizer.quietFor ? LAGGING_ECHO_TAIL_MS : ECHO_TAIL_MS
    if (speaking || Date.now() - this.#speaker.silentSince < tail) this.#echo = this.#speaker.recent
    const late = !speaking && !this.#echoHeard
    let words = this.#echo ? (late ? withoutLateEcho : withoutEcho)(heard, this.#echo) : heard
    if (words && this.#echo && (speaking || this.#echoHeard) && !bringsNews(words, this.#echo)) words = ''
    if (speaking && words !== heard) this.#echoHeard = true
    if (!words) {
      if (this.#finishing) return
      if (results.at(-1)?.final) this.#consume()
      // Without final results while it listens, only time tells that the echo is over.
      else if (this.#recognizer.finish) this.#noiseTimer = setTimeout(() => this.#consume(), NOISE_MS)
      return
    }
    // The turn has ended already; these are its words in their final form.
    if (this.#finishing) {
      this.#heard = words
      return
    }
    // Noise must not stop an answer, whether it is being spoken or still awaited.
    if (this.#speaker.answering || (!this.#heard && this.#events.busy())) {
      const own = new Set(wordsOf(this.#echo))
      const spoken = wordsOf(words)
      if (spoken.length < 2 && !spoken.some((word) => STOP_WORDS.has(word) && !own.has(word))) {
        this.#noiseTimer = setTimeout(() => this.#consume(), NOISE_MS)
        return
      }
      this.#stoppedAnswer = true
      this.#interruptedSentence = this.#speaker.sentence
      this.#speaker.silence()
      this.#events.interrupted()
    }
    if (words === this.#heard) return
    this.#heard = words
    this.#changedAt = Date.now()
    this.#events.userSpeaking(true)
    clearTimeout(this.#turnTimer)
    this.#turnTimer = setTimeout(() => this.#pause(), PAUSE_MS)
  }

  /** The text has not changed for a while. */
  #pause() {
    const quiet = this.#recognizer.quietFor?.()
    if (quiet !== undefined && quiet < PAUSE_MS && Date.now() - this.#changedAt < MAX_WAIT_MS) {
      this.#turnTimer = setTimeout(() => this.#pause(), PAUSE_MS - quiet)
      return
    }
    const finishing = this.#recognizer.finish?.()
    if (!finishing) return this.#endOfTurn()
    this.#finishing = true
    void finishing.then(() => {
      this.#finishing = false
      if (this.#active) this.#endOfTurn()
    })
  }

  #endOfTurn() {
    // The final result of the browser comes late, so unchanged words count without waiting for it.
    const words = this.#heard
    const onlyStop = this.#stoppedAnswer && wordsOf(words).every((word) => STOP_WORDS.has(word))
    this.#consume()
    this.#stoppedAnswer = false
    // "Stop" alone needs no answer. The next turn still says what was interrupted.
    if (onlyStop) return this.#events.userSpeaking(false)
    // An answer to earlier words may have begun in the meantime.
    if (this.#speaker.answering) {
      this.#interruptedSentence = this.#speaker.sentence
      this.#speaker.silence()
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
}
