import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { DEFAULT_VOICES, MAX_SENTENCE, MAX_SPEED, MAX_TEMPERATURE, MIN_SPEED, SPEECH_VOICES } from '../../shared/speech.ts'
import { conversationLanguage, primaryLanguage } from '../../shared/voices.ts'
import { SAMPLES } from '../src/speech.ts'

describe('language tag', () => {
  it('uses the region of the browser where it fits', () => {
    expect(conversationLanguage('auto', 'ru')).toBe('ru-RU')
    expect(conversationLanguage('auto', 'en-GB')).toBe('en-GB')
    expect(conversationLanguage('de', 'de-AT')).toBe('de-AT')
    expect(conversationLanguage('de', 'en-US')).toBe('de-DE')
    expect(primaryLanguage('uk-UA')).toBe('uk')
  })
})

describe('voices', () => {
  it('are the same in the speech service, with a sample for each language', () => {
    const python = readFileSync(new URL('../../speech/service/voices.py', import.meta.url), 'utf8')
    const service = [...python.matchAll(/^ {4}"(\w+)": \((.*)\),$/gm)]
      .map(([, language, voices]) => [language, [...voices!.matchAll(/"([^"]+)"/g)].map(([, voice]) => voice)])
    expect(Object.fromEntries(service)).toEqual(SPEECH_VOICES)
    expect(python).toContain(`MAX_TEMPERATURE = ${MAX_TEMPERATURE}\n`)
    expect(python).toContain(`MIN_SPEED = ${MIN_SPEED}\n`)
    expect(python).toContain(`MAX_SPEED = ${MAX_SPEED}\n`)
    expect(python).toContain(`MAX_TEXT = ${MAX_SENTENCE}\n`)
    expect(Object.keys(SAMPLES)).toEqual(Object.keys(SPEECH_VOICES))
  })

  it('have the documented defaults', () => {
    expect(DEFAULT_VOICES).toEqual({ en: 'en-us-f', ru: 'ru-f', uk: 'uk', de: 'de', fr: 'fr' })
  })
})
