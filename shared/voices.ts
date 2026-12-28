// How a voice of the browser is chosen. The settings page and the widget share these rules, so the
// sample and the conversation cannot differ.

/** Preferred voices per primary language, as `voiceURI`s: `{ "de": ["Microsoft Katja"] }`. */
export type BrowserVoices = Record<string, string[]>

/** What the rules need of a `SpeechSynthesisVoice`. */
export type Voice = { readonly voiceURI: string; readonly lang: string; readonly localService: boolean }

export const MAX_LANGUAGES = 20
export const MAX_VOICES = 20

/** The language as a tag with a region, which recognition and voices expect. */
export function recognitionLanguage(setting: string, browser: string) {
  if (setting === 'auto' || browser.split('-')[0] === setting) return new Intl.Locale(browser).region ? browser : withRegion(browser)
  return withRegion(setting)
}
const withRegion = (language: string) => {
  const locale = new Intl.Locale(language).maximize()
  return `${locale.language}-${locale.region}`
}

// Android writes `de_DE`.
const normalized = (tag: string) => tag.replace('_', '-').toLowerCase()
export const primaryLanguage = (tag: string) => normalized(tag).split('-')[0]!

/**
 * The voices of a language, best first. A voice on the device comes before an online one, because it
 * does not send the answer to another company; then the same region comes first.
 */
export function voicesOf<V extends Voice>(voices: readonly V[], language: string): V[] {
  const rank = (voice: V) => (voice.localService ? 0 : 2) + (normalized(voice.lang) === normalized(language) ? 0 : 1)
  return voices.filter((voice) => primaryLanguage(voice.lang) === primaryLanguage(language)).sort((a, b) => rank(a) - rank(b))
}

export const automaticVoice = <V extends Voice>(voices: readonly V[], language: string): V | undefined =>
  voicesOf(voices, language)[0]

/** The first preferred voice that this browser offers. */
export function preferredVoice<V extends Voice>(voices: readonly V[], language: string, preferred: BrowserVoices): V | undefined {
  const offered = voicesOf(voices, language)
  for (const uri of preferred[primaryLanguage(language)] ?? []) {
    const voice = offered.find(({ voiceURI }) => voiceURI === uri)
    if (voice) return voice
  }
  return undefined
}

/**
 * Prefers one voice of this browser, or none for the automatic choice. Entries that this browser does
 * not offer belong to other devices and stay in front, so these devices keep their voice.
 */
export function chooseVoice(preferred: BrowserVoices, voices: readonly Voice[], language: string, uri: string | null): BrowserVoices {
  const key = primaryLanguage(language)
  const offered = new Set(voicesOf(voices, language).map(({ voiceURI }) => voiceURI))
  const others = (preferred[key] ?? []).filter((entry) => !offered.has(entry))
  // The oldest entries are dropped when a list is full.
  const list = (uri === null ? others : [...others, uri]).slice(-MAX_VOICES)
  return Object.fromEntries(Object.entries({ ...preferred, [key]: list })
    .filter(([, entries]) => entries.length).slice(-MAX_LANGUAGES))
}
