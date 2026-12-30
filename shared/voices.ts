// Rules for languages that the settings page, the widget, and the server share.

/** The language as a tag with a region. An automatic language is that of the browser. */
export function conversationLanguage(setting: string, browser: string) {
  if (setting === 'auto' || browser.split('-')[0] === setting) return new Intl.Locale(browser).region ? browser : withRegion(browser)
  return withRegion(setting)
}
const withRegion = (language: string) => {
  const locale = new Intl.Locale(language).maximize()
  return `${locale.language}-${locale.region}`
}

export const primaryLanguage = (tag: string) => tag.split('-')[0]!.toLowerCase()

export const languageName = (language: string) => new Intl.DisplayNames('en', { type: 'language' }).of(language) ?? language
