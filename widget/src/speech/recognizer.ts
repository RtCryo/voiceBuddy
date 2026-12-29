// What the dialogue rules need of a speech recognition. The browser's and TinyASR implement it.

export type Result = { text: string; final: boolean }

export type RecognizerEvents = {
  /** All results since the recognition started. The list grows; only results that are not final change. */
  results(results: Result[]): void
  /** The recognition started again by itself, so the list begins anew. */
  restarted(): void
  /** It cannot listen any more, and has stopped itself. */
  failed(error: string): void
}

export interface Recognizer {
  /** Resolves when it listens. Rejects with an error code, for example `not-allowed`. */
  start(language: string, events: RecognizerEvents): Promise<void>
  stop(): void
  /**
   * Completes the words of a turn and delivers them as a final result before it resolves. Without it,
   * the results delivered so far are used.
   */
  finish?(): Promise<void>
  /**
   * For a recognition whose text lags behind the speech: milliseconds since it last heard sound. An
   * unchanged text alone then does not mean that the user has finished.
   */
  quietFor?(): number
}
