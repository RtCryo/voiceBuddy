import { Writable } from 'node:stream'
import { describe, expect, it } from 'vitest'
import { openDatabase } from '../src/db.ts'
import { claudeProvider } from '../src/providers/claude.ts'
import { openAiProvider } from '../src/providers/openai.ts'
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
    for (const [field, value] of [
      ['dailyLimitUsd', -1], ['timeZone', 'Mars/Base'], ['realtime', { ...settings.realtime, model: 'other' }], ['silenceTimeoutSeconds', 1],
    ] as const) {
      const response = await request('PUT', '/api/settings', { ...settings, [field]: value })
      expect(response.status).toBe(400)
      expect(Object.keys(response.body.fieldErrors)).toEqual([field === 'realtime' ? 'model' : field])
    }
    expect((await request('GET', '/api/settings')).body.settings.version).toBe(1)
  })

  it('saves a voice per language the temperature, and the speed, and keeps them when a request lacks them', async () => {
    const { request } = await testApp({})
    const { settings } = (await request('GET', '/api/settings')).body
    const defaults = { en: 'en-us-f', ru: 'ru-f', uk: 'uk', de: 'de', fr: 'fr' }
    expect(settings).toMatchObject({ pokkaVoices: defaults, speechTemperature: 0.3, speechSpeed: 1 })
    const saved = await request('PUT', '/api/settings', { ...settings, pokkaVoices: { ru: 'ru' }, speechTemperature: 1.5, speechSpeed: 0.7 })
    expect(saved.body.settings).toMatchObject({ pokkaVoices: { ...defaults, ru: 'ru' }, speechTemperature: 1.5, speechSpeed: 0.7 })
    const { pokkaVoices: _, speechTemperature: __, speechSpeed: ___, ...older } = settings
    const kept = await request('PUT', '/api/settings', { ...older, version: 2, dailyLimitUsd: 2 })
    expect(kept.body.settings).toMatchObject({ version: 3, dailyLimitUsd: 2, pokkaVoices: { ru: 'ru' }, speechTemperature: 1.5, speechSpeed: 0.7 })
  })

  it('names the field of a voice, temperature, or speed that is not offered', async () => {
    const { request } = await testApp({})
    const { settings } = (await request('GET', '/api/settings')).body
    for (const [field, value] of [
      ...[null, 'ru', [], { ru: 'de' }, { ru: ['ru'] }, { es: 'es' }, { constructor: 'ru' }].map((voices) => ['pokkaVoices', voices] as const),
      ...[null, '0.3', -0.1, 1.51].map((temperature) => ['speechTemperature', temperature] as const),
      ...[null, '1', 0.69, 1.51].map((speed) => ['speechSpeed', speed] as const),
    ]) {
      const response = await request('PUT', '/api/settings', { ...settings, [field]: value })
      expect(response.status, JSON.stringify(value)).toBe(400)
      expect(Object.keys(response.body.fieldErrors)).toEqual([field])
    }
    expect((await request('GET', '/api/settings')).body.settings.version).toBe(1)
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

describe('modes', () => {
  const providers = () => [openAiProvider(globalThis.fetch), claudeProvider()]
  const store = (data?: object) => {
    const db = openDatabase(':memory:')
    if (data) db.prepare('UPDATE settings SET data = ? WHERE id = 1').run(JSON.stringify(data))
    const written = () => JSON.parse(String(db.prepare('SELECT data FROM settings WHERE id = 1').get()!.data)) as Record<string, unknown>
    return { settings: new SettingsStore(db, new SecretBox('a-test-secret-of-enough-length'), providers()), written }
  }

  it('starts all in one with OpenAI, also from an empty document', () => {
    expect(store().settings.get()).toMatchObject({
      mode: 'realtime',
      realtime: { provider: 'openai', model: 'gpt-realtime-2.1-mini', voice: 'marin' },
      composed: { assistant: 'claude', model: 'claude-haiku-5-5' },
    })
  })

  it('takes over the choice of a version without modes', () => {
    const openai = store({ provider: 'openai', model: 'gpt-realtime-2.1', voice: 'cedar' }).settings.get()
    expect(openai).toMatchObject({ mode: 'realtime', realtime: { provider: 'openai', model: 'gpt-realtime-2.1', voice: 'cedar' } })
    expect(openai).not.toHaveProperty('provider')
    const claude = store({ provider: 'claude', model: 'claude-sonnet-5-6', voice: 'device', language: 'de' }).settings.get()
    expect(claude).toMatchObject({
      mode: 'composed', language: 'de',
      composed: { assistant: 'claude', model: 'claude-sonnet-5-6' },
      realtime: { provider: 'openai' },
    })
  })

  it('keeps both modes, and writes the fields a previous release reads', () => {
    const { settings, written } = store()
    const first = settings.get()
    const composed = settings.update({ ...first, mode: 'composed', composed: { ...first.composed, model: 'claude-opus-5-6' } }, 'a')
    expect(written()).toMatchObject({
      provider: 'claude', model: 'claude-opus-5-6', voice: 'device', mode: 'composed', browserVoices: {},
      composed: { recognition: 'browser', assistant: 'claude', model: 'claude-opus-5-6', speech: 'browser' },
    })
    const back = settings.update({ ...composed, mode: 'realtime', realtime: { ...composed.realtime, voice: 'cedar' } }, 'a')
    expect(back.composed.model).toBe('claude-opus-5-6')
    expect(written()).toMatchObject({ provider: 'openai', model: 'gpt-realtime-2.1-mini', voice: 'cedar' })
  })

  it('keeps the recognition and browser voices of the previous release, but does not use them', () => {
    const browserVoices = { de: ['Microsoft Katja'] }
    const { settings, written } = store({
      mode: 'composed', browserVoices,
      composed: { recognition: 'tinyasr', assistant: 'claude', model: 'claude-haiku-5-5', speech: 'browser' },
    })
    const first = settings.get()
    expect(first).not.toHaveProperty('browserVoices')
    expect(first.composed).toEqual({ assistant: 'claude', model: 'claude-haiku-5-5' })
    // An older page still sends the fields, valid or not.
    settings.update({ ...first, dailyLimitUsd: 3, browserVoices: 7, composed: { ...first.composed, recognition: 'cloud', speech: 1 } }, 'a')
    expect(written()).toMatchObject({ dailyLimitUsd: 3, browserVoices, composed: { recognition: 'tinyasr', speech: 'browser' } })
  })

  it('speaks as before with settings that were stored without a speed', () => {
    const { settings } = store({ mode: 'composed', speechTemperature: 0.9 })
    expect(settings.get()).toMatchObject({ speechTemperature: 0.9, speechSpeed: 1 })
  })

  it('asks a page from before the update to reload', () => {
    const { settings } = store()
    const { mode: _, realtime, composed: __, ...rest } = settings.get()
    expect(() => settings.update({ ...rest, ...realtime }, 'a')).toThrow(expect.objectContaining({ field: 'mode' }))
    expect(settings.get().version).toBe(1)
  })

  it('refuses a language that the speech service lacks only for Claude', () => {
    const { settings } = store()
    const first = settings.get()
    expect(() => settings.update({ ...first, mode: 'composed', language: 'es' }, 'a'))
      .toThrow(expect.objectContaining({ field: 'language' }))
    expect(settings.update({ ...first, language: 'es' }, 'a').language).toBe('es')
    expect(settings.update({ ...settings.get(), mode: 'composed', language: 'uk' }, 'a').language).toBe('uk')
  })

  it('names the invalid field of the composed mode', () => {
    const { settings } = store()
    const first = settings.get()
    for (const [field, value] of [['assistant', 'openai'], ['model', 'other']]) {
      expect(() => settings.update({ ...first, composed: { ...first.composed, [field!]: value } }, 'a'))
        .toThrow(expect.objectContaining({ field }))
    }
  })

  it('tests the key of a named provider, also before it is the selected one', async () => {
    const { request } = await testApp({}, { providers: providers() })
    expect((await request('POST', '/api/settings/test', { provider: 'claude', model: 'claude-haiku-5-5' })).body)
      .toEqual({ ok: false, message: 'No subscription token is saved.' })
    expect((await request('POST', '/api/settings/test', {})).body.message).toBe('No API key is saved.')
    for (const body of [{ provider: 'nobody', model: 'x' }, { provider: 'claude', model: 'other' }])
      expect((await request('POST', '/api/settings/test', body)).status).toBe(400)
  })

  it('gives the widget the provider of the mode', async () => {
    const { request } = await testApp({}, { providers: providers() })
    const { settings } = (await request('GET', '/api/settings')).body
    expect((await request('GET', '/voice/api/config')).body).toMatchObject({ provider: 'openai', speech: 'provider', speechReady: true })
    await request('PUT', '/api/settings', { ...settings, mode: 'composed' })
    expect((await request('GET', '/voice/api/config')).body)
      .toMatchObject({ provider: 'claude', speech: 'service', speechReady: false, configured: false })
  })
})
