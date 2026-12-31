import {
  DEFAULT_SPEED, DEFAULT_TEMPERATURE, DEFAULT_VOICES, knowsLanguage, MAX_SPEED, MAX_TEMPERATURE, MIN_SPEED, SPEECH_VOICES,
} from '../../shared/speech.ts'
import type { ComposedSettings, Mode, Price, RealtimeSettings, Settings } from '../../shared/types.ts'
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

/**
 * What the last version without the speech service stored about the browser's recognition and voices. It has
 * no effect any more and is only written back, so that this version finds it after a rollback.
 */
type BrowserSpeech = { browserVoices: unknown; recognition: unknown }
type Stored = Partial<Values> & Legacy & { browserVoices?: unknown; composed?: ComposedSettings & { recognition?: unknown } }

/** The provider, model, and voice of the mode that is selected. */
export function active(settings: Pick<Values, 'mode' | 'realtime' | 'composed'>, providers: ProviderAdapter[]) {
  if (settings.mode === 'realtime') return settings.realtime
  const { assistant, model } = settings.composed
  return { provider: assistant, model, voice: providers.find((entry) => entry.id === assistant)?.voices()[0] ?? '' }
}

const PRICE_FIELDS = ['audioIn', 'audioCached', 'audioOut', 'textIn', 'textCached', 'textOut'] as const

/** Throws unless the speech service offers the voice for the language. */
export function checkVoice(language: string, voice: unknown): string {
  if (!knowsLanguage(language) || !SPEECH_VOICES[language]!.includes(voice as string))
    throw new SettingsError('pokkaVoices', 'Unknown voice for this language')
  return voice as string
}

export function checkTemperature(value: unknown): number {
  if (typeof value !== 'number' || !(value >= 0 && value <= MAX_TEMPERATURE))
    throw new SettingsError('speechTemperature', `Enter a number from 0 to ${MAX_TEMPERATURE}`)
  return value
}

export function checkSpeed(value: unknown): number {
  if (typeof value !== 'number' || !(value >= MIN_SPEED && value <= MAX_SPEED))
    throw new SettingsError('speechSpeed', `Enter a number from ${MIN_SPEED} to ${MAX_SPEED}`)
  return value
}

/** Languages that are not named keep their voice. */
function pokkaVoices(input: unknown, current: Values['pokkaVoices']): Values['pokkaVoices'] {
  if (typeof input !== 'object' || input === null || Array.isArray(input))
    throw new SettingsError('pokkaVoices', 'Send one voice per language')
  return { ...current, ...Object.fromEntries(Object.entries(input).map(([language, voice]) => [language, checkVoice(language, voice)])) }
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
    return this.provider(provider)?.speech === 'service' ? 'composed' : 'realtime'
  }

  #defaults(): Values {
    const first = (speech: ProviderAdapter['speech']) => this.providers.find((entry) => entry.speech === speech)
    const own = first('provider')
    const text = first('service')
    return {
      enabled: true,
      mode: this.#modeOf(this.providers[0]!.id),
      realtime: { provider: own?.id ?? '', model: own?.models()[0] ?? '', voice: own?.voices()[0] ?? '' },
      composed: { assistant: text?.id ?? '', model: text?.models()[0] ?? '' },
      pokkaVoices: { ...DEFAULT_VOICES },
      speechTemperature: DEFAULT_TEMPERATURE,
      speechSpeed: DEFAULT_SPEED,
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
    const { provider, model, voice, browserVoices: _, ...stored } = JSON.parse(row.data) as Stored
    const defaults = this.#defaults()
    const { assistant, model: assistantModel } = stored.composed ?? defaults.composed
    const values: Values = { ...defaults, ...stored, composed: { assistant, model: assistantModel } }
    // Stored without modes: the old choice becomes that of its mode.
    if (stored.mode === undefined && provider !== undefined) {
      values.mode = this.#modeOf(provider)
      if (values.mode === 'realtime') values.realtime = { provider, model: model!, voice: voice! }
      else values.composed = { assistant: provider, model: model! }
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

  #browserSpeech(): BrowserSpeech {
    const { data } = this.#db.prepare('SELECT data FROM settings WHERE id = 1').get() as { data: string }
    const stored = JSON.parse(data) as Stored
    return { browserVoices: stored.browserVoices ?? {}, recognition: stored.composed?.recognition ?? 'browser' }
  }

  #save(version: unknown, values: Values, changedBy: string) {
    const { browserVoices, recognition } = this.#browserSpeech()
    const data = {
      ...values, ...active(values, this.providers), browserVoices,
      composed: { ...values.composed, recognition, speech: 'browser' },
    }
    const result = this.#db.prepare(
      'UPDATE settings SET version = version + 1, data = ?, changed_by = ?, changed_at = ? WHERE id = 1 AND version = ?',
    ).run(JSON.stringify(data), changedBy, new Date().toISOString(), Number(version))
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
    const voices = input.pokkaVoices === undefined ? current.pokkaVoices : pokkaVoices(input.pokkaVoices, current.pokkaVoices)
    const temperature = input.speechTemperature === undefined ? current.speechTemperature : checkTemperature(input.speechTemperature)
    const speed = input.speechSpeed === undefined ? current.speechSpeed : checkSpeed(input.speechSpeed)
    const language = String(input.language)
    if (language !== 'auto' && !/^[a-z]{2}$/.test(language)) fail('language', 'Choose automatic or a language code')
    if (mode === 'composed' && language !== 'auto' && !knowsLanguage(language))
      fail('language', 'homeBuddy cannot recognize and speak this language. Choose another one for Claude.')
    const limit = input.dailyLimitUsd
    if (typeof limit !== 'number' || !(limit >= 0 && limit <= 1000)) fail('dailyLimitUsd', 'Enter an amount from 0 to 1000')
    const timeZone = String(input.timeZone)
    try { new Intl.DateTimeFormat('en', { timeZone }) } catch { fail('timeZone', 'Unknown time zone') }
    return {
      enabled: input.enabled as boolean,
      mode,
      realtime,
      composed,
      pokkaVoices: voices,
      speechTemperature: temperature,
      speechSpeed: speed,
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
    if (!this.providers.some((entry) => entry.speech === 'service')) return current
    const fail = (field: string, message: string): never => { throw new SettingsError(field, message) }
    const source = (input ?? {}) as Record<string, unknown>
    const assistant = this.provider(String(source.assistant))
    if (!assistant || assistant.speech !== 'service') return fail('assistant', 'Unknown assistant')
    const model = String(source.model)
    if (!assistant.models().includes(model)) fail('model', 'Unknown model for this provider')
    return { assistant: assistant.id, model }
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
