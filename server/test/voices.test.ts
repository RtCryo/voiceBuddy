import { describe, expect, it } from 'vitest'
import { automaticVoice, chooseVoice, preferredVoice, recognitionLanguage, voicesOf } from '../../shared/voices.ts'

const voice = (voiceURI: string, lang: string, localService = true) => ({ voiceURI, lang, localService })
const uris = (voices: { voiceURI: string }[]) => voices.map(({ voiceURI }) => voiceURI)
const computer = [
  voice('online', 'de-DE', false), voice('austrian', 'de-AT'), voice('katja', 'de_DE'), voice('david', 'en-US'),
]

describe('language tag', () => {
  it('uses the region of the browser where it fits', () => {
    expect(recognitionLanguage('auto', 'ru')).toBe('ru-RU')
    expect(recognitionLanguage('auto', 'en-GB')).toBe('en-GB')
    expect(recognitionLanguage('de', 'de-AT')).toBe('de-AT')
    expect(recognitionLanguage('de', 'en-US')).toBe('de-DE')
  })
})

describe('voices of a language', () => {
  it('match by primary language, on the device first, then the same region', () => {
    expect(uris(voicesOf(computer, 'de-DE'))).toEqual(['katja', 'austrian', 'online'])
    expect(uris(voicesOf(computer, 'de-AT'))).toEqual(['austrian', 'katja', 'online'])
    expect(voicesOf(computer, 'ru-RU')).toEqual([])
  })

  it('give the automatic choice, which is online only without a voice on the device', () => {
    expect(automaticVoice(computer, 'de-DE')!.voiceURI).toBe('katja')
    expect(automaticVoice([voice('near', 'de-CH', false), computer[0]!], 'de-DE')!.voiceURI).toBe('online')
    expect(automaticVoice([], 'de-DE')).toBeUndefined()
  })
})

describe('preferred voice', () => {
  it('is the first one that the browser offers for the language', () => {
    expect(preferredVoice(computer, 'de-DE', { de: ['anna', 'online', 'katja'] })!.voiceURI).toBe('online')
    expect(preferredVoice(computer, 'de-DE', { de: ['anna', 'david'], en: ['david'] })).toBeUndefined()
    expect(preferredVoice(computer, 'de-DE', {})).toBeUndefined()
    expect(preferredVoice([], 'de-DE', { de: ['katja'] })).toBeUndefined()
  })
})

describe('choosing a voice', () => {
  it('keeps entries of other devices in front, and other languages', () => {
    const before = { de: ['katja', 'anna'], en: ['david'] }
    expect(chooseVoice(before, computer, 'de-DE', 'online')).toEqual({ de: ['anna', 'online'], en: ['david'] })
    expect(before.de).toEqual(['katja', 'anna'])
  })

  it('only removes for the automatic choice', () => {
    expect(chooseVoice({ de: ['anna', 'katja'] }, computer, 'de-DE', null)).toEqual({ de: ['anna'] })
    expect(chooseVoice({ de: ['katja'] }, computer, 'de-DE', null)).toEqual({})
  })

  it('drops the oldest entry when a list is full', () => {
    const others = Array.from({ length: 20 }, (_, index) => `other-${index}`)
    expect(chooseVoice({ de: others }, computer, 'de-DE', 'katja').de).toEqual([...others.slice(1), 'katja'])
    const languages = Object.fromEntries(Array.from({ length: 20 }, (_, index) => [`x${String.fromCharCode(97 + index)}`, ['one']]))
    const full = chooseVoice(languages, computer, 'de-DE', 'katja')
    expect(Object.keys(full)).toHaveLength(20)
    expect(full).toMatchObject({ de: ['katja'], xt: ['one'] })
    expect(full.xa).toBeUndefined()
  })
})
