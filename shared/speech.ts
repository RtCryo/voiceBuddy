// What voiceBuddy, its settings page, and the widget know about the speech service
// (openspec: server-speech). speech/service/voices.py holds the same voices.

/** The languages that the service recognizes and speaks, each with its voices. The first one is the default. */
export const SPEECH_VOICES: Readonly<Record<string, readonly string[]>> = {
  en: ['en-us-f', 'en-us-m'], ru: ['ru-f', 'ru'], uk: ['uk'], de: ['de'], fr: ['fr'],
}

export const DEFAULT_VOICES: Readonly<Record<string, string>> =
  Object.fromEntries(Object.entries(SPEECH_VOICES).map(([language, voices]) => [language, voices[0]!]))

export const DEFAULT_TEMPERATURE = 0.3
export const MAX_TEMPERATURE = 1.5
/** How fast the voices speak, as a factor of their own speed. The pitch stays the same. */
export const DEFAULT_SPEED = 1
export const MIN_SPEED = 0.7
export const MAX_SPEED = 1.5

export const knowsLanguage = (language: string) => Object.hasOwn(SPEECH_VOICES, language)

/** The user's sound: 16-bit mono at this rate. */
export const HEARING_RATE = 16_000
/**
 * The largest piece of sound in one request, a quarter of a second. A product's nginx keeps a body of up to
 * 8 KiB in memory and writes a larger one to a temporary file, where sound must never be.
 */
export const MAX_PIECE_BYTES = 8_000

/** The assistant's sound: 16-bit mono at this rate. */
export const SPEAKING_RATE = 24_000
export const MAX_SENTENCE = 1000
/** How many sentences of one conversation may be spoken by the service at the same time. */
export const MAX_SENTENCES_AT_ONCE = 2

/** Longer waiting for a text or a sentence ends the conversation. */
export const MAX_SPEECH_WAIT_MS = 5000

export type HeardText = {
  /** Counts the phrases of the conversation. */
  phrase: number
  /** The piece of sound in which the phrase was noticed. */
  began: number
  /** Spoken near the device, much louder than what was heard before, such as its loudspeaker. */
  nearby: boolean
  /** Follows a nearby voice at once and is much quieter, so it is the loudspeaker that goes on. */
  echo: boolean
  text: string
  /** A provisional text is replaced by the next one of its phrase. */
  final: boolean
}

/** The answer to one piece of sound. */
export type Heard = {
  /** The last piece up to which every finished phrase has its text in this answer or an earlier one. */
  examined: number
  /** Somebody seems to be speaking, or a finished phrase still waits for its text. */
  open: boolean
  texts: HeardText[]
}
