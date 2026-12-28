import { Writable } from 'node:stream'
import { describe, expect, it } from 'vitest'
import { openDatabase } from '../src/db.ts'
import { SecretBox } from '../src/secrets.ts'
import { SettingsStore } from '../src/settings.ts'
import { simulatedProvider } from '../src/providers/simulated.ts'
import { testApp, token } from './support.ts'

const KEY = 'sk-test-SECRETSECRET-wxyz'

describe('database', () => {
  it('applies migrations once', () => {
    const path = `${process.env.TEMP ?? '/tmp'}/voicebuddy-migration-${process.pid}.sqlite`
    openDatabase(path).close()
    const again = openDatabase(path)
    expect(again.prepare('PRAGMA user_version').get()).toMatchObject({ user_version: 1 })
    again.close()
  })
})

describe('sign-in', () => {
  it('answers 401 without a valid token of the voicebuddy audience', async () => {
    const { request } = await testApp({})
    for (const url of ['/api/settings', '/api/usage', '/voice/api/config']) {
      expect((await request('GET', url, undefined, null)).status).toBe(401)
      expect((await request('GET', url, undefined, await token('a', ['calendarbuddy']))).status).toBe(401)
      expect((await request('GET', url, undefined, await token('a', ['voicebuddy'], '-5m'))).status).toBe(401)
    }
  })
})

describe('settings', () => {
  it('starts with the documented defaults', async () => {
    const { request } = await testApp({})
    expect((await request('GET', '/api/settings')).body.settings).toMatchObject({
      enabled: true, language: 'auto', silenceTimeoutSeconds: 30, maxDurationSeconds: 600,
      dailyLimitUsd: 1, timeZone: 'Europe/Berlin', version: 1, changedBy: null,
    })
  })

  it('names the invalid field and changes nothing', async () => {
    const { request } = await testApp({})
    const { settings } = (await request('GET', '/api/settings')).body
    for (const [field, value] of [['dailyLimitUsd', -1], ['timeZone', 'Mars/Base'], ['model', 'other'], ['silenceTimeoutSeconds', 1]] as const) {
      const response = await request('PUT', '/api/settings', { ...settings, [field]: value })
      expect(response.status).toBe(400)
      expect(Object.keys(response.body.fieldErrors)).toEqual([field])
    }
    expect((await request('GET', '/api/settings')).body.settings.version).toBe(1)
  })

  it('saves the preferred browser voices and gives them to the widget', async () => {
    const { request, db } = await testApp({})
    // Stored by a version without the field.
    db.prepare('UPDATE settings SET data = ? WHERE id = 1').run(JSON.stringify({ language: 'de' }))
    const { settings } = (await request('GET', '/api/settings')).body
    expect(settings).toMatchObject({ language: 'de', browserVoices: {} })
    const browserVoices = { de: ['Microsoft Katja', 'com.apple.Anna'], fil: ['v'.repeat(200)] }
    expect((await request('PUT', '/api/settings', { ...settings, browserVoices })).body.settings.browserVoices).toEqual(browserVoices)
    expect((await request('GET', '/api/settings')).body.settings.browserVoices).toEqual(browserVoices)
    expect((await request('GET', '/voice/api/config')).body.browserVoices).toEqual(browserVoices)

    const { browserVoices: _, ...older } = settings
    const kept = await request('PUT', '/api/settings', { ...older, version: 2, dailyLimitUsd: 2 })
    expect(kept.body.settings).toMatchObject({ version: 3, dailyLimitUsd: 2, browserVoices })
  })

  it('accepts browser voices up to the limits and names the field beyond them', async () => {
    const { request } = await testApp({})
    const { settings } = (await request('GET', '/api/settings')).body
    const voices = (count: number) => Array.from({ length: count }, (_, index) => `voice-${index}`)
    const languages = (count: number) =>
      Object.fromEntries(voices(count).map((voice, index) => [`x${String.fromCharCode(97 + index)}`, [voice]]))
    for (const browserVoices of [
      null, 'katja', [], languages(21), { DE: ['a'] }, { d: ['a'] }, { 'de-DE': ['a'] }, { germ: ['a'] },
      { de: 'katja' }, { de: voices(21) }, { de: [''] }, { de: ['v'.repeat(201)] }, { de: [1] }, { de: ['a', 'a'] },
    ]) {
      const response = await request('PUT', '/api/settings', { ...settings, browserVoices })
      expect(response.status, JSON.stringify(browserVoices)).toBe(400)
      expect(Object.keys(response.body.fieldErrors)).toEqual(['browserVoices'])
    }
    expect((await request('GET', '/api/settings')).body.settings).toMatchObject({ version: 1, browserVoices: {} })
    expect((await request('PUT', '/api/settings', { ...settings, browserVoices: { ...languages(19), de: voices(20) } })).status).toBe(200)
  })

  it('refuses a lost update and records who changed', async () => {
    const { request } = await testApp({})
    const { settings } = (await request('GET', '/api/settings')).body
    const first = await request('PUT', '/api/settings', { ...settings, dailyLimitUsd: 2 })
    expect(first.body.settings).toMatchObject({ version: 2, changedBy: 'account-1@example.test' })
    expect((await request('PUT', '/api/settings', { ...settings, dailyLimitUsd: 3 })).status).toBe(409)
  })

  it('never returns or logs the key, and stores it encrypted', async () => {
    let log = ''
    const stream = new Writable({ write(chunk, _encoding, done) { log += chunk; done() } })
    const { request, db } = await testApp({}, { log: { level: 'trace', stream } as never })
    const bearer = await token()
    const saved = await request('PUT', '/api/settings/keys/simulated', { key: KEY }, bearer)
    expect(saved.body.providers[0].key).toEqual({ set: true, last4: 'wxyz' })
    expect((await request('POST', '/api/settings/test', {}, bearer)).body.ok).toBe(true)
    expect(saved.raw + (await request('GET', '/api/settings', undefined, bearer)).raw).not.toContain('SECRET')
    const stored = db.prepare('SELECT * FROM provider_keys').get() as { ciphertext: Uint8Array }
    expect(Buffer.from(stored.ciphertext).toString()).not.toContain('SECRET')
    expect(log).toContain('/api/settings')
    expect(log).not.toContain('SECRET')
    expect(log).not.toContain(bearer)
    await request('DELETE', '/api/settings/keys/simulated')
    expect((await request('GET', '/api/settings')).body.providers[0].key.set).toBe(false)
  })

  it('treats a key that can no longer be decrypted as not set', () => {
    const db = openDatabase(':memory:')
    new SettingsStore(db, new SecretBox('the-first-secret-value'), [simulatedProvider()]).setKey('simulated', KEY, 'x')
    const later = new SettingsStore(db, new SecretBox('the-second-secret-value'), [simulatedProvider()])
    expect(later.keyStatus('simulated')).toEqual({ set: false, last4: null })
  })
})
