// Rules about words that the dialogue and the speaker share.

export const wordsOf = (text: string): string[] => text.toLowerCase().normalize('NFC').match(/[\p{L}\p{N}]+/gu) ?? []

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
