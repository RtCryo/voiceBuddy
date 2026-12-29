import { ASR_LANGUAGES } from '../../shared/asr.ts'
import type { ComposedSettings, Mode, Price, RealtimeSettings, Settings } from '../../shared/types.ts'
import { type BrowserVoices, MAX_LANGUAGES, MAX_VOICES } from '../../shared/voices.ts'
import type { Database } from './db.ts'
import type { ProviderAdapter } from './providers/types.ts'
import type { SecretBox } from './secrets.ts'

export class SettingsError extends Error {
  readonly field: string
  constructor(field: string, message: string) {
    super(message)
    this.field = field
  }
}

export class VersionConflict extends Error {}

type Values = Omit<Settings, 'version' | 'changedBy' | 'changedAt'>

/** The fields a version without modes stored. They are still written, so that it keeps working after a rollback. */
type Legacy = { provider?: string; model?: string; voice?: string }

/** The provider, model, and voice of the mode that is selected. */
export function active(settings: Pick<Values, 'mode' | 'realtime' | 'composed'>, providers: ProviderAdapter[]) {
  if (settings.mode === 'realtime') return settings.realtime
  const { assistant, model } = settings.composed
  return { provider: assistant, model, voice: providers.find((entry) => entry.id === assistant)?.voices()[0] ?? '' }
}

const PRICE_FIELDS = ['audioIn', 'audioCached', 'audioOut', 'textIn', 'textCached', 'textOut'] as const

/** Checks the form only: which voices exist is known to each browser alone. */
function browserVoices(input: unknown): BrowserVoices {
  const fail = (message: string): never => { throw new SettingsError('browserVoices', message) }
  if (typeof input !== 'object' || input === null || Array.isArray(input)) return fail('Send the voices per language')
  const languages = Object.entries(input as Record<string, unknown>)
  if (languages.length > MAX_LANGUAGES) fail(`Choose voices for at most ${MAX_LANGUAGES} languages`)
  return Object.fromEntries(languages.map(([language, voices]) => {
    if (!/^[a-z]{2,3}$/.test(language)) fail('Use language codes of two or three letters')
    if (!Array.isArray(voices) || voices.length > MAX_VOICES) return fail(`Choose at most ${MAX_VOICES} voices per language`)
    if (!voices.every((voice) => typeof voice === 'string' && voice.length >= 1 && voice.length <= 200))
      fail('A voice is a text of 1 to 200 characters')
    if (new Set(voices).size !== voices.length) fail('Name each voice once')
    return [language, voices as string[]]
  }))
}

export class SettingsStore {
  readonly #db: Database
  readonly #box: SecretBox
  readonly providers: ProviderAdapter[]

  constructor(db: Database, box: SecretBox, providers: ProviderAdapter[]) {
    this.#db = db
    this.#box = box
    this.providers = providers
  }

  provider(id: string): ProviderAdapter | undefined {
    return this.providers.find((provider) => provider.id === id)
  }

  /** The mode of a provider: one with speech of its own is all in one. */
  #modeOf(provider: string): Mode {
    return this.provider(provider)?.speech === 'browser' ? 'composed' : 'realtime'
  }

  #defaults(): Values {
    const first = (speech: ProviderAdapter['speech']) => this.providers.find((entry) => entry.speech === speech)
    const own = first('provider')
    const text = first('browser')
    return {
      enabled: true,
      mode: this.#modeOf(this.providers[0]!.id),
      realtime: { provider: own?.id ?? '', model: own?.models()[0] ?? '', voice: own?.voices()[0] ?? '' },
      composed: { recognition: 'browser', assistant: text?.id ?? '', model: text?.models()[0] ?? '', speech: 'browser' },
      browserVoices: {},
      language: 'auto',
      silenceTimeoutSeconds: 30,
      maxDurationSeconds: 600,
      dailyLimitUsd: 1,
      timeZone: 'Europe/Berlin',
    }
  }

  get(): Settings {
    const row = this.#db.prepare('SELECT version, data, changed_by, changed_at FROM settings WHERE id = 1').get() as
      { version: number; data: string; changed_by: string | null; changed_at: string | null }
    const { provider, model, voice, ...stored } = JSON.parse(row.data) as Partial<Values> & Legacy
    const values: Values = { ...this.#defaults(), ...stored }
    // Stored without modes: the old choice becomes that of its mode.
    if (stored.mode === undefined && provider !== undefined) {
      values.mode = this.#modeOf(provider)
      if (values.mode === 'realtime') values.realtime = { provider, model: model!, voice: voice! }
      else values.composed = { ...values.composed, assistant: provider, model: model! }
    }
    return { ...values, version: row.version, changedBy: row.changed_by, changedAt: row.changed_at }
  }

  /** Replaces the settings if nobody changed them since `input.version` was read. */
  update(input: unknown, changedBy: string): Settings {
    const source = (input ?? {}) as Record<string, unknown>
    const values = this.#validate(source)
    this.#save(source.version, values, changedBy)
    return this.get()
  }

  #save(version: unknown, values: Values, changedBy: string) {
    const result = this.#db.prepare(
      'UPDATE settings SET version = version + 1, data = ?, changed_by = ?, changed_at = ? WHERE id = 1 AND version = ?',
    ).run(JSON.stringify({ ...values, ...active(values, this.providers) }), changedBy, new Date().toISOString(), Number(version))
    if (result.changes !== 1) throw new VersionConflict()
  }

  /** Records who changed something outside the settings row (keys, prices, products). */
  touch(changedBy: string) {
    this.#db.prepare('UPDATE settings SET changed_by = ?, changed_at = ? WHERE id = 1')
      .run(changedBy, new Date().toISOString())
  }

  #validate(input: Record<string, unknown>): Values {
    const fail = (field: string, message: string): never => { throw new SettingsError(field, message) }
    const whole = (field: string, min: number, max: number) => {
      const value = input[field]
      if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max)
        fail(field, `Enter a whole number from ${min} to ${max}`)
      return value as number
    }
    // A page opened before the modes would save its old fields.
    if (input.mode === undefined) fail('mode', 'Reload the page: the settings have changed.')
    if (typeof input.enabled !== 'boolean') fail('enabled', 'Choose on or off')
    const current = this.get()
    const mode = input.mode as Mode
    if ((mode !== 'realtime' && mode !== 'composed') || !this.providers.some((entry) => this.#modeOf(entry.id) === mode))
      fail('mode', 'Unknown mode')
    const realtime = this.#realtime(input.realtime, current.realtime)
    const composed = this.#composed(input.composed, current.composed)
    // A page opened before an update does not know the field and must not delete it.
    const preferred = input.browserVoices === undefined ? this.get().browserVoices : browserVoices(input.browserVoices)
    const language = String(input.language)
    if (language !== 'auto' && !/^[a-z]{2}$/.test(language)) fail('language', 'Choose automatic or a language code')
    if (mode === 'composed' && composed.recognition === 'tinyasr' && language !== 'auto' && !(language in ASR_LANGUAGES))
      fail('language', 'TinyASR does not know this language')
    const limit = input.dailyLimitUsd
    if (typeof limit !== 'number' || !(limit >= 0 && limit <= 1000)) fail('dailyLimitUsd', 'Enter an amount from 0 to 1000')
    const timeZone = String(input.timeZone)
    try { new Intl.DateTimeFormat('en', { timeZone }) } catch { fail('timeZone', 'Unknown time zone') }
    return {
      enabled: input.enabled as boolean,
      mode,
      realtime,
      composed,
      browserVoices: preferred,
      language,
      silenceTimeoutSeconds: whole('silenceTimeoutSeconds', 5, 300),
      maxDurationSeconds: whole('maxDurationSeconds', 30, 3600),
      dailyLimitUsd: limit as number,
      timeZone,
    }
  }

  /** Checks the choices of the all-in-one mode. Without such a provider they stay as they are. */
  #realtime(input: unknown, current: RealtimeSettings): RealtimeSettings {
    if (!this.providers.some((entry) => entry.speech === 'provider')) return current
    const fail = (field: string, message: string): never => { throw new SettingsError(field, message) }
    const source = (input ?? {}) as Record<string, unknown>
    const provider = this.provider(String(source.provider))
    if (!provider || provider.speech !== 'provider') return fail('provider', 'Unknown provider')
    const model = String(source.model)
    if (!provider.models().includes(model)) fail('model', 'Unknown model for this provider')
    const voice = String(source.voice)
    if (!provider.voices().includes(voice)) fail('voice', 'Unknown voice for this provider')
    return { provider: provider.id, model, voice }
  }

  /** Checks the choices of the composed mode. Without an assistant they stay as they are. */
  #composed(input: unknown, current: ComposedSettings): ComposedSettings {
    if (!this.providers.some((entry) => entry.speech === 'browser')) return current
    const fail = (field: string, message: string): never => { throw new SettingsError(field, message) }
    const source = (input ?? {}) as Record<string, unknown>
    const { recognition, speech } = source
    if (recognition !== 'browser' && recognition !== 'tinyasr') return fail('recognition', 'Unknown speech recognition')
    if (speech !== 'browser') fail('speech', 'Unknown voice of the answers')
    const assistant = this.provider(String(source.assistant))
    if (!assistant || assistant.speech !== 'browser') return fail('assistant', 'Unknown assistant')
    const model = String(source.model)
    if (!assistant.models().includes(model)) fail('model', 'Unknown model for this provider')
    return { recognition, assistant: assistant.id, model, speech: 'browser' }
  }

  prices(provider: ProviderAdapter): Record<string, Price> {
    const result = provider.defaultPrices()
    for (const row of this.#db.prepare('SELECT model, data FROM model_prices WHERE provider = ?').all(provider.id)) {
      result[String(row.model)] = JSON.parse(String(row.data)) as Price
    }
    return result
  }

  setPrice(providerId: string, model: string, input: unknown, changedBy: string) {
    const provider = this.provider(providerId)
    if (!provider?.models().includes(model)) throw new SettingsError('model', 'Unknown model')
    const source = (input ?? {}) as Record<string, unknown>
    const price = {} as Price
    for (const field of PRICE_FIELDS) {
      const value = source[field]
      if (typeof value !== 'number' || !(value >= 0 && value <= 10_000))
        throw new SettingsError(field, 'Enter a price from 0 to 10000')
      price[field] = value
    }
    this.#db.prepare('INSERT INTO model_prices (provider, model, data) VALUES (?, ?, ?) '
      + 'ON CONFLICT (provider, model) DO UPDATE SET data = excluded.data').run(providerId, model, JSON.stringify(price))
    this.touch(changedBy)
  }

  setKey(providerId: string, key: unknown, changedBy: string) {
    if (!this.provider(providerId)) throw new SettingsError('provider', 'Unknown provider')
    const value = typeof key === 'string' ? key.trim() : ''
    if (!/^[\x21-\x7e]{8,500}$/.test(value)) throw new SettingsError('key', 'Enter the key without spaces')
    const sealed = this.#box.seal(value, providerId)
    this.#db.prepare('INSERT INTO provider_keys (provider, iv, tag, ciphertext, last4) VALUES (?, ?, ?, ?, ?) '
      + 'ON CONFLICT (provider) DO UPDATE SET iv = excluded.iv, tag = excluded.tag, '
      + 'ciphertext = excluded.ciphertext, last4 = excluded.last4')
      .run(providerId, sealed.iv, sealed.tag, sealed.ciphertext, value.slice(-4))
    this.touch(changedBy)
  }

  deleteKey(providerId: string, changedBy: string) {
    this.#db.prepare('DELETE FROM provider_keys WHERE provider = ?').run(providerId)
    this.touch(changedBy)
  }

  /** The decrypted key, or null when none is stored or it can no longer be decrypted. */
  key(providerId: string): string | null {
    const row = this.#db.prepare('SELECT iv, tag, ciphertext FROM provider_keys WHERE provider = ?').get(providerId) as
      { iv: Uint8Array; tag: Uint8Array; ciphertext: Uint8Array } | undefined
    return row ? this.#box.open(row, providerId) : null
  }

  keyStatus(providerId: string): { set: boolean; last4: string | null } {
    if (this.key(providerId) === null) return { set: false, last4: null }
    const row = this.#db.prepare('SELECT last4 FROM provider_keys WHERE provider = ?').get(providerId) as { last4: string }
    return { set: true, last4: row.last4 }
  }

  productEnabled(name: string): boolean {
    const row = this.#db.prepare('SELECT enabled FROM products WHERE name = ?').get(name)
    return row ? row.enabled === 1 : true
  }

  setProduct(name: string, enabled: unknown, changedBy: string) {
    if (typeof enabled !== 'boolean') throw new SettingsError('enabled', 'Choose on or off')
    this.#db.prepare('INSERT INTO products (name, enabled) VALUES (?, ?) '
      + 'ON CONFLICT (name) DO UPDATE SET enabled = excluded.enabled').run(name, enabled ? 1 : 0)
    this.touch(changedBy)
  }
}
