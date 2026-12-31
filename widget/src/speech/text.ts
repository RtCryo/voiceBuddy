// Rules about words that the dialogue and the speaker share.

export const wordsOf = (text: string): string[] =>
  text.toLowerCase().normalize('NFC').replaceAll('ё', 'е').match(/[\p{L}\p{N}]+/gu) ?? []

/** Longer sentences are spoken in parts, so that the first sound does not wait for all of them. */
const LONG_SENTENCE = 200

/** Splits a long sentence after a comma or the like, or between words. */
function parts(sentence: string): string[] {
  if (sentence.length <= LONG_SENTENCE) return [sentence]
  const start = sentence.slice(0, LONG_SENTENCE)
  const clause = [...start.matchAll(/[,;:–—]\s/g)].at(-1)
  const end = clause && clause.index > LONG_SENTENCE / 4 ? clause.index + 1 : start.lastIndexOf(' ')
  const cut = end > 0 ? end : LONG_SENTENCE
  return [sentence.slice(0, cut).trim(), ...parts(sentence.slice(cut).trim())]
}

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
  return { sentences: sentences.flatMap(parts).filter((sentence) => wordsOf(sentence).length), rest }
}

const wordSet = (words: string) => new Set(wordsOf(words))

/**
 * Words with which a user agrees, in all five languages, because the recognition may write a short word of
 * one language in another, such as "Yeah" for "Ja".
 */
const AGREEMENTS = wordSet(`
  yes yeah yep yup sure ok okay right correct fine good great perfect exactly absolutely agreed alright confirm save go mhm
  ja jawohl jo jap genau richtig stimmt passt korrekt gut klar gern gerne mach speichern speicher speichere bitte
  einverstanden perfekt super sicher natürlich ordnung bestätigen bestätige eintragen trag
  да ага угу верно правильно точно конечно хорошо ок окей ладно давай давайте сохрани сохраняй сохраните сохранить
  сохраняем запиши записывай записать подтверждаю подтверди согласен согласна отлично именно нормально норм идет пойдет
  годится добавь добавляй создай создавай порядке так супер прекрасно замечательно
  так вірно звісно звичайно добре гаразд збережи зберігай зберегти записуй підтверджую згоден згодна чудово авжеж порядку
  додай додавай
  oui ouais accord exactement exact parfait bien juste volontiers enregistre enregistrez enregistrer confirme confirmé
  entendu ça vas
`)

/** With one of these, a sentence is not taken for agreement, whatever else it holds. */
const AGAINST = wordSet(`
  no not nope never don isn doesn but cancel
  nein nicht kein keine aber abbrechen abbruch lösche
  нет не неверно неправильно но отмени отмена отменить
  ні але скасуй скасувати
  non pas mais annule annuler
`)

/**
 * What a turn says about an open review. `yes`: it clearly agrees, with a word that the assistant has not
 * just said itself, or `exactly` that word. `no`: it holds a refusal, a "but", or a stop word. `other`: neither.
 */
export function answerOf(heard: string, spoken: string, exactly = false): 'yes' | 'no' | 'other' {
  const words = wordsOf(heard)
  if (words.some((word) => AGAINST.has(word) || isStopWord(word, false))) return 'no'
  const own = wordsOf(spoken)
  return words.some((word) => AGREEMENTS.has(word) && !own.some((other) => exactly ? word === other : alike(word, other))) ? 'yes' : 'other'
}

const phraseList = (phrases: string) => phrases.trim().split(/\s*[\n,]\s*/).map((phrase) => wordsOf(phrase))

/** Answers that need no model to understand them. Longer ones come first, so "не сохраняй" is not half a yes. */
const CLEAR = ([
  ['no', phraseList(`
    no, nope, cancel, cancel it, don't save, don't save it, do not save, do not save it
    nein, nee, nicht speichern, abbrechen, abbruch, bitte nicht
    нет, не надо, не нужно, не сохраняй, не сохраняйте, не сохранять, не записывай, отмени, отмените, отменить, отменяй, отмена
    ні, не треба, не потрібно, не зберігай, не зберігайте, не зберігати, скасуй, скасуйте, скасувати
    non, annule, annulez, annuler, n'enregistre pas, n'enregistrez pas, ne pas enregistrer
  `)],
  ['yes', phraseList(`
    yes, yeah, yep, yup, sure, ok, okay, correct, right, that's right, that is right, all right, confirm, save, save it, i confirm
    ja, jawohl, jo, jap, genau, richtig, stimmt, das stimmt, passt, passt so, korrekt, alles richtig, alles korrekt
    speichern, speicher, speichere, bestätigen, bestätige, ich bestätige, in ordnung, einverstanden
    да, ага, угу, верно, все верно, правильно, все правильно, точно, конечно, хорошо, ок, окей, ладно, все так
    сохрани, сохраняй, сохраните, сохранить, подтверждаю, подтверди, я подтверждаю, согласен, согласна
    так, вірно, все вірно, правильно, звісно, добре, гаразд, збережи, зберігай, збережіть, зберегти, підтверджую, згоден, згодна
    oui, ouais, d'accord, exact, c'est exact, c'est bien ça, c'est ça, correct, enregistre, enregistrez, enregistrer, je confirme, confirme, confirmé
  `)],
  // Says neither.
  [undefined, phraseList('please, thanks, thank you, bitte, danke, спасибо, пожалуйста, будь ласка, дякую, merci, s\'il te plaît, s\'il vous plaît')],
] as const).flatMap(([answer, phrases]) => phrases.map((phrase) => ({ answer, phrase })))
  .sort((a, b) => b.phrase.length - a.phrase.length)

/**
 * A clear answer to a review: nothing but agreements, or nothing but refusals. Everything else, such as a
 * correction or "да нет", is for the model.
 */
export function decisionOf(heard: string): 'yes' | 'no' | undefined {
  const words = wordsOf(heard)
  let decision: 'yes' | 'no' | undefined
  for (let at = 0; at < words.length;) {
    const found = CLEAR.find(({ phrase }) => phrase.every((word, index) => word === words[at + index]))
    if (!found || (decision && found.answer && found.answer !== decision)) return
    decision ??= found.answer
    at += found.phrase.length
  }
  return decision
}

/**
 * What follows the assistant's question in a phrase in which the microphone picked up both. Empty unless
 * the question is there up to its last word, because a rest of it may be misheard as anything.
 */
export function afterQuestion(heard: string, spoken: string) {
  const own = wordsOf(spoken)
  const words = wordsOf(heard)
  const last = own.at(-1)
  if (last === undefined || words.filter((word) => !isNeutral(word) && own.some((other) => alike(word, other))).length < 2) return ''
  const end = words.findLastIndex((word) => alike(word, last))
  return end < 0 ? '' : words.slice(end + 1).join(' ')
}

/** Of all languages, because the recognition may write a lone "Стоп" as "Stop". */
const STOP_WORDS = new Set([
  'stop', 'wait', 'enough',
  'stopp', 'halt', 'warte', 'moment',
  'стоп', 'стой', 'хватит', 'подожди', 'погоди',
  'стій', 'досить', 'зачекай', 'почекай',
  'arrête', 'attends', 'attendez',
])

function distance(a: string, b: string) {
  let row = Array.from({ length: b.length + 1 }, (_, index) => index)
  for (let i = 1; i <= a.length; i++) {
    const next = [i]
    for (let j = 1; j <= b.length; j++)
      next[j] = Math.min(next[j - 1]! + 1, row[j]! + 1, row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1))
    row = next
  }
  return row[b.length]!
}

/** Whether one word may be the other one as the recognition garbled it: "стамодей" for "стоматолога". */
export const alike = (a: string, b: string) => a === b || (Math.min(a.length, b.length) >= 4
  && (a.slice(0, 4) === b.slice(0, 4) || distance(a, b) <= Math.max(a.length, b.length) * 0.4))

/** In a phrase spoken nearby, a word that resembles a stop word counts as one: "Scope" for "Стоп". */
export const isStopWord = (word: string, nearby: boolean) =>
  STOP_WORDS.has(word) || (nearby && [...STOP_WORDS].some((stop) => alike(word, stop)))

/** Numbers are written in digits or in words, and short words are misheard, so neither tells who spoke. */
const isNeutral = (word: string) => word.length <= 2 || /\d/.test(word)

type Kind = 'stop' | 'neutral' | 'own' | 'foreign'

/**
 * What the user said over the assistant: the text from the first two foreign words that stand close
 * together, or from a stop word. Empty if there is neither.
 */
export function news(heard: string, spoken: string, { final, nearby }: { final: boolean; nearby: boolean }) {
  const own = wordsOf(spoken)
  const parts = heard.split(/\s+/).filter((part) => wordsOf(part).length)
  const kinds = parts.map((part): Kind => {
    const words = wordsOf(part)
    if (words.some((word) => isStopWord(word, false) && !own.includes(word))) return 'stop'
    if (words.every(isNeutral)) return 'neutral'
    if (words.every((word) => own.some((other) => alike(word, other)))) return 'own'
    return words.some((word) => isStopWord(word, nearby)) ? 'stop' : 'foreign'
  })
  // The last word of an unfinished phrase is often cut off.
  if (!final && kinds.at(-1) === 'foreign') kinds[kinds.length - 1] = 'neutral'
  const speech = (from: number) => kinds.findIndex((kind, index) => index >= from && kind === 'foreign'
    && kinds.slice(index + 1, index + 4).some((other) => other === 'foreign' || other === 'stop'))

  const start = speech(0)
  const stop = kinds.indexOf('stop')
  if (stop < 0 || (start >= 0 && start < stop)) return start < 0 ? '' : parts.slice(start).join(' ')
  // After a stop word the loudspeaker may still be heard; its words alone must not become a turn. In a
  // command, a word that only resembles one of the assistant's stays: "перенеси" after "перенести".
  const command = speech(stop + 1) >= 0 || kinds.slice(stop + 1).every((kind) => kind === 'foreign')
  return command ? parts.slice(stop).join(' ') : parts[stop]!
}

/** Whether at least two words, and half of all, are the assistant's: the microphone hears the loudspeaker. */
export function repeats(heard: string, spoken: string) {
  const own = wordsOf(spoken)
  const words = wordsOf(heard)
  const count = words.filter((word) => !isNeutral(word) && own.some((other) => alike(word, other))).length
  return count >= 2 && count * 2 >= words.length
}

/**
 * Drops the leading words that repeat the end of what was spoken. The microphone delivers the last
 * words late; a reply that only reuses words from earlier in the sentence stays.
 */
export function withoutLateEcho(heard: string, spoken: string) {
  const own = wordsOf(spoken)
  const parts = heard.split(/\s+/).filter(Boolean)
  // The recognition writes "6" or "шесть", which counts beside a longer word that is the same.
  const number = (a: string, b: string) => /\d/.test(a) !== /\d/.test(b)
  // A short word may lose a letter, "вс" for "все". An answer is never taken for such a word.
  const garbled = (a: string, b: string) => Math.max(a.length, b.length) <= 3 && Math.min(a.length, b.length) >= 2
    && distance(a, b) <= 1 && !AGREEMENTS.has(a) && !AGAINST.has(a) && !isStopWord(a, false)
  for (let count = parts.length; count > 0; count--) {
    const start = wordsOf(parts.slice(0, count).join(' '))
    if (!start.length || start.length > own.length) continue
    const end = own.slice(-start.length)
    const sure = start.some((word, index) => word.length >= 4 && alike(word, end[index]!))
    if (start.every((word, index) => alike(word, end[index]!) || (sure && (number(word, end[index]!) || garbled(word, end[index]!)))))
      return parts.slice(count).join(' ')
  }
  return heard
}
