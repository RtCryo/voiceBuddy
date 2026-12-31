// Listens all the time, also while speaking, and decides what the user said and when.

import type { FailureCode } from '../../../shared/types.ts'
import type { Recognizer, Result } from './recognizer.ts'
import type { Speaker } from './speaker.ts'
import { afterQuestion, alike, answerOf, decisionOf, isStopWord, news, repeats, withoutLateEcho, wordsOf } from './text.ts'

export type DialogueEvents = {
  /**
   * The user has finished. `interrupted` is the sentence of the assistant that was cut off. `answer` is
   * what the words say about an open review.
   */
  turn(words: string, startedAt: number, interrupted: string | undefined, answer: ReturnType<typeof answerOf>): void
  /** Whether an answer to a review is awaited. Then a single word counts, however short. */
  awaiting(): boolean
  /** An answer is being fetched or its actions are running. */
  busy(): boolean
  /** The user stopped the assistant; a turn may follow. */
  interrupted(): void
  /**
   * The user seems to have said a lone stop word, or something about an open review that no turn carries.
   * It may have been a refusal, so time must not store anything. `unclear`: it was no stop word, so the
   * user has to be asked what was meant.
   */
  objected(unclear: boolean): void
  /** Somebody seems to be speaking. It may be noise or the loudspeaker. */
  hearing(active: boolean): void
  /** Hearing is no longer possible. */
  failed(code: FailureCode): void
}

/** A phrase that begins this soon after the assistant may still be its echo. */
const ECHO_TAIL_MS = 500
/** Short answers that would otherwise count for nothing beside the assistant's voice. */
const REPLIES = new Set(['да', 'нет', 'так', 'ні', 'ja', 'nein', 'yes', 'no', 'oui', 'non'])

/** A refusal can store nothing, so it is heard also where an agreement would not be. */
const REFUSALS = new Set([
  'нет', 'не', 'ні', 'no', 'not', 'nein', 'nicht', 'non',
  'отмени', 'отмена', 'скасуй', 'cancel', 'abbrechen', 'annuler', 'annule',
])

export class Dialogue {
  readonly #events: DialogueEvents
  readonly #recognizer: Recognizer
  readonly #speaker: Speaker
  #active = false
  /** The microphone picked up the assistant's own words, so it hears the loudspeaker. */
  #echoHeard = false
  /** The phrase that stopped an answer. */
  #stoppedBy?: number
  /** The phrase whose provisional text was a lone stop word, until its final text is there. */
  #stopping?: number
  #interruptedSentence?: string

  constructor(events: DialogueEvents, recognizer: Recognizer, speaker: Speaker) {
    this.#events = events
    this.#recognizer = recognizer
    this.#speaker = speaker
  }

  async start(): Promise<void> {
    this.#active = true
    await this.#recognizer.start({
      result: (result) => this.#result(result),
      open: (active) => {
        if (!this.#active) return
        // The final text of a stop never came.
        if (!active && this.#stopping !== undefined) {
          this.#stopping = undefined
          this.#events.objected(false)
        }
        this.#events.hearing(active)
      },
      failed: (code) => {
        if (!this.#active) return
        this.stop()
        this.#events.failed(code)
      },
    })
  }

  stop() {
    this.#active = false
    this.#recognizer.stop()
    this.#speaker.stop()
  }

  #result(result: Result) {
    if (!this.#active) return
    const stopping = result.final && result.phrase === this.#stopping
    if (stopping) this.#stopping = undefined
    const reply = this.#reply(result)
    const words = reply ?? this.#withoutAssistant(result)
    if (!words) return stopping ? this.#events.objected(false) : this.#dropped(result)
    const list = wordsOf(words)
    const onlyStop = list.every((word) => isStopWord(word, result.nearby))
    if (this.#speaker.answering || this.#events.busy()) {
      // Noise must not stop an answer, whether it is being spoken or still awaited.
      if (!reply && list.length < 2 && !onlyStop) return stopping ? this.#events.objected(false) : this.#dropped(result)
      if (!result.final && onlyStop) this.#stopping = result.phrase
      this.#stoppedBy = result.phrase
      this.#interruptedSentence = this.#speaker.sentence ?? this.#interruptedSentence
      this.#speaker.silence()
      this.#events.interrupted()
    }
    if (!result.final) return
    // "Stop" alone needs no answer, nor does repeating it. The next turn still says what was interrupted.
    if (onlyStop && (this.#stoppedBy === result.phrase || this.#interruptedSentence || this.#speaker.heardSince(result.startedAt)))
      return this.#events.objected(false)
    const interrupted = this.#interruptedSentence
    this.#interruptedSentence = undefined
    // In silence "stop" is a turn, but the assistant may only ask back, and time would go on.
    if (onlyStop) this.#events.objected(false)
    // An answer after the question began later than their common phrase.
    const startedAt = this.#follows(result) ? this.#speaker.silentSince : result.startedAt
    this.#events.turn(words, startedAt, interrupted, this.#answer(words, result))
  }

  /** The clear answer after the question of the assistant, in a phrase that holds both. */
  #follows({ text, startedAt, nearby }: Result): string | undefined {
    const during = this.#speaker.heardSince(startedAt)
    // While the assistant is still heard, the question is not over.
    if (!during || nearby || this.#speaker.answering || !this.#events.awaiting()) return
    const after = afterQuestion(text, during)
    return decisionOf(after) && after
  }

  /**
   * What a turn says about an open review. A phrase that began while the assistant was heard, and was not
   * spoken nearby, may be the assistant's own voice, so it agrees only with what follows the whole question.
   */
  #answer(words: string, result: Result) {
    const { startedAt, nearby } = result
    if (this.#follows(result)) return answerOf(words, '')
    const during = this.#speaker.heardSince(startedAt)
    // "Подтверждаю" is no echo of "Подтвердите" once the assistant is silent.
    const answer = answerOf(words, this.#speaker.heardSince(startedAt - ECHO_TAIL_MS), nearby || !during)
    return answer === 'yes' && !nearby && during ? 'other' : answer
  }

  /**
   * A short answer to an open review: a single word, or a refusal. The word is the whole phrase, or the only
   * word of a phrase spoken nearby that is not the assistant's. Nothing that the assistant has just said
   * counts, so that its own voice cannot agree to anything. Returns `''` for that, and nothing where the
   * usual rules decide.
   */
  #reply(result: Result): string | undefined {
    const { text, startedAt, nearby, echo, final } = result
    if (!final || !this.#events.awaiting()) return
    const spoken = wordsOf(this.#speaker.heardSince(startedAt - ECHO_TAIL_MS))
    if (echo && spoken.length) return
    const words = wordsOf(text)
    const during = !nearby && this.#speaker.heardSince(startedAt)
    // Nearby or after the question, a word that only resembles one of it is the user's.
    const foreign = words.filter((word) => !spoken.some((own) => during ? alike(word, own) : word === own
      || (!decisionOf(word) && alike(word, own))))
    if (words.length === 1 && !foreign.length) return ''
    if (during) {
      const after = this.#follows(result)
      if (after) return after
      // A wrong refusal costs a repetition, a wrong agreement stores something.
      const decision = decisionOf(foreign.join(' '))
      if (decision === 'yes') return ''
      if (decision) return foreign.length === words.length ? text : foreign.join(' ')
      if (words.length === 1 && !REFUSALS.has(words[0]!) && !isStopWord(words[0]!, false)) return ''
    }
    // "No, leave it" has too few words of its own for the usual rules, and time would store the record.
    if ((nearby || foreign.length === words.length) && foreign.some((word) => REFUSALS.has(word)))
      return foreign.length === words.length ? text : foreign.join(' ')
    if (foreign.length !== 1 || (words.length > 1 && !nearby) || isStopWord(foreign[0]!, nearby)) return
    return words.length === 1 ? text : foreign[0]
  }

  /**
   * A phrase that makes no turn while a review is open, also one that the service could turn into no word.
   * It counts as the user's if it was spoken nearby or began while the assistant was silent, if it holds a
   * refusal or a stop word of its own, if it is nothing but a clear answer, or if all of it may be the user's on a device whose microphone has
   * not picked up the assistant.
   */
  #dropped({ text, startedAt, nearby, echo, final }: Result) {
    if (!final || !this.#events.awaiting()) return
    const spoken = wordsOf(this.#speaker.heardSince(startedAt - ECHO_TAIL_MS))
    if (echo && spoken.length) return
    const words = wordsOf(text)
    const foreign = words.filter((word) => !spoken.some((own) => alike(word, own)))
    const against = (word: string) => REFUSALS.has(word) || isStopWord(word, nearby)
    // Nearby, the loudspeaker is silenced, so the words are the user's even if the assistant said them.
    const refused = (nearby ? words : foreign).some(against)
    const silent = !this.#speaker.heardSince(startedAt)
    const own = !this.#echoHeard && foreign.length === words.length
      && (!words.length || foreign.some((word) => word.length > 2))
    if (refused || nearby || silent || own || (foreign.length === words.length && decisionOf(text)))
      this.#events.objected(!words.length || !words.every((word) => isStopWord(word, nearby)))
  }

  /** The words of the user in a text that may also contain those of the loudspeaker. */
  #withoutAssistant(result: Result) {
    const { text, startedAt } = result
    const spoken = this.#speaker.heardSince(startedAt - ECHO_TAIL_MS)
    if (!spoken) return text
    // What is left of an answer that the user stopped is too short to be recognized well.
    if (result.echo) return ''
    const speaking = this.#speaker.sentence !== undefined
    if (speaking && repeats(text, spoken)) this.#echoHeard = true
    const during = speaking || this.#speaker.silentSince > startedAt
    if (!during || !(speaking || this.#echoHeard || result.nearby)) return withoutLateEcho(text, spoken)
    const own = new Set(wordsOf(spoken))
    if (!speaking && wordsOf(text).every((word) => REPLIES.has(word) && !own.has(word))) return text
    return news(text, spoken, result)
  }
}
