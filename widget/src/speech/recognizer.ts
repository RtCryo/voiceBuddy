// What the dialogue rules need of a speech recognition.

import type { FailureCode } from '../../../shared/types.ts'

export type Result = {
  /** Counts the phrases of the conversation. */
  phrase: number
  /** When the phrase was noticed, in the time of `performance.now()`. */
  startedAt: number
  /** Spoken near the device, over its loudspeaker. */
  nearby: boolean
  /** Follows a nearby voice at once and is much quieter, so it is the loudspeaker if that was heard. */
  echo: boolean
  text: string
  /** Until then, each result replaces the previous one of its phrase. */
  final: boolean
}

export type RecognizerEvents = {
  result(result: Result): void
  /**
   * Somebody seems to be speaking, or the text of a finished phrase is still to come. It comes much
   * earlier than the text, and may turn out to be noise or the loudspeaker.
   */
  open(active: boolean): void
  /** It cannot listen any more, and has stopped itself. */
  failed(code: FailureCode): void
}

export interface Recognizer {
  /** Opens the recording. Its sound is kept until `send`. */
  start(events: RecognizerEvents): Promise<void>
  /** From now on the sound is recognized. */
  send(): void
  /** Resolves when everything that was recorded until now has been examined and its results delivered. */
  examined(): Promise<void>
  stop(): void
}
