import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import axe from 'axe-core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SettingsView, UsageView } from '../../shared/types.ts'
import { App } from './App.tsx'

const view: SettingsView = {
  settings: {
    version: 3, enabled: true, mode: 'realtime',
    realtime: { provider: 'openai', model: 'gpt-realtime-2.1-mini', voice: 'marin' },
    composed: { recognition: 'browser', assistant: 'claude', model: 'claude-haiku-5-5', speech: 'browser' },
    browserVoices: {}, language: 'auto',
    silenceTimeoutSeconds: 30, maxDurationSeconds: 600, dailyLimitUsd: 1, timeZone: 'Europe/Berlin',
    changedBy: 'ada@example.test', changedAt: '2026-12-27T10:00:00Z',
  },
  providers: [{
    id: 'openai', name: 'OpenAI', models: ['gpt-realtime-2.1-mini'], voices: ['marin'], key: { set: false, last4: null },
    speech: 'provider', credential: { name: 'API key', instruction: 'Create the key on the OpenAI platform.', url: 'https://platform.openai.com/api-keys' },
    prices: { 'gpt-realtime-2.1-mini': { audioIn: 10, audioCached: 0.3, audioOut: 20, textIn: 0.6, textCached: 0.06, textOut: 2.4 } },
  }, {
    id: 'claude', name: 'Claude (Anthropic)', models: ['claude-haiku-5-5'], voices: ['device'], key: { set: false, last4: null },
    speech: 'browser', credential: { name: 'subscription token', instruction: 'Run "claude setup-token".', url: 'https://code.claude.com/docs/en/authentication' },
    prices: { 'claude-haiku-5-5': { audioIn: 0, audioCached: 0, audioOut: 0, textIn: 0.1, textCached: 0.01, textOut: 0.5 } },
  }],
  products: [{ name: 'calendarbuddy', enabled: true, reachable: false }],
}
const usage: UsageView = { todayUsd: 0.056, monthUsd: 0.2, dailyLimitUsd: 1, days: [{ day: '2026-12-27', product: 'calendarbuddy', usd: 0.056, conversations: 1 }] }

type Route = (body: unknown) => [number, unknown]
let routes: Record<string, Route>
const requests: { key: string; body: unknown; authorization?: string }[] = []

beforeEach(() => {
  requests.length = 0
  routes = {
    'GET /api/settings': () => [200, view],
    'GET /api/usage': () => [200, usage],
    'POST /api/auth/login': () => [200, { token: 'signed-token' }],
  }
  vi.stubGlobal('fetch', async (path: string, init: RequestInit) => {
    const key = `${init.method} ${path}`
    const body = init.body ? JSON.parse(String(init.body)) : undefined
    requests.push({ key, body, authorization: (init.headers as Record<string, string>).Authorization })
    const [status, answer] = routes[key]!(body)
    return new Response(JSON.stringify(answer), { status })
  })
})
afterEach(() => { cleanup(); sessionStorage.clear(); window.location.hash = ''; vi.unstubAllGlobals() })

const violations = async () => (await axe.run(document.body, { rules: { 'color-contrast': { enabled: false } } }))
  .violations.map((violation) => violation.id)

async function signedIn() {
  sessionStorage.setItem('voicebuddy.token', 'signed-token')
  render(<App />)
  await screen.findByText('OpenAI API key')
}

/** Follows a link of the sidebar and waits for its page. */
async function open(page: 'Voice model' | 'Conversation' | 'Products' | 'Costs') {
  fireEvent.click(screen.getByRole('link', { name: new RegExp(`^${page}`) }))
  await screen.findByRole('heading', { level: 1, name: page })
}

describe('settings web service', () => {
  it('signs in with the homeBuddy account', async () => {
    render(<App />)
    expect(await violations()).toEqual([])
    fireEvent.change(screen.getByLabelText('Email address'), { target: { value: 'ada@example.test' } })
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'test-password' } })
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }))
    await screen.findByText('OpenAI API key')
    expect(requests.find((request) => request.key === 'GET /api/settings')!.authorization).toBe('Bearer signed-token')
  })

  it('shows status, products, costs, and who changed the settings, without accessibility violations', async () => {
    await signedIn()
    expect(screen.getByText('Voice control is not set up: no API key is saved.')).toBeTruthy()
    expect(screen.getByRole('link', { name: /^Voice model\s*\(not ready\)/ })).toBeTruthy()
    expect(screen.getByText(/Last changed by ada@example.test/)).toBeTruthy()
    expect(await violations()).toEqual([])
    await open('Conversation')
    expect(await violations()).toEqual([])
    await open('Products')
    expect(screen.getByText('Not reachable')).toBeTruthy()
    expect(await violations()).toEqual([])
    await open('Costs')
    expect(screen.getByText('Daily limit')).toBeTruthy()
    expect(screen.getByRole('cell', { name: '$0.056' })).toBeTruthy()
    expect(screen.getByText(/Prices used for estimates/)).toBeTruthy()
    expect(await violations()).toEqual([])
  })

  it('loads the costs again when their page is opened, also by the former address', async () => {
    await signedIn()
    routes['GET /api/usage'] = () => [200, { ...usage, todayUsd: 0.5 }]
    act(() => { window.location.hash = '#/usage' })
    await screen.findByText('$0.50')
    expect(screen.getByRole('heading', { level: 1, name: 'Costs' })).toBeTruthy()
  })

  it('takes the token next to the selected model, before the mode is saved, and tests that one', async () => {
    const saved = { ...view, providers: [view.providers[0], { ...view.providers[1], key: { set: true, last4: 'wxyz' } }] }
    routes['PUT /api/settings/keys/claude'] = () => [200, saved]
    routes['POST /api/settings/test'] = () => [200, { ok: true, message: 'Claude accepts the subscription token.' }]
    await signedIn()
    change('Mode', 'composed')
    const field = screen.getByLabelText('Subscription token')
    fireEvent.change(field, { target: { value: 'token-wxyz' } })
    // Enter saves the token and not the form around it.
    fireEvent.keyDown(field, { key: 'Enter' })
    await screen.findByText(/The saved subscription token ends in wxyz/)
    expect(requests.some((request) => request.key === 'PUT /api/settings')).toBe(false)
    expect(valueOf('Mode')).toBe('composed')
    fireEvent.click(screen.getByRole('button', { name: 'Test subscription token' }))
    await screen.findByText('Claude accepts the subscription token.')
    expect(requests.at(-1)!.body).toEqual({ provider: 'claude', model: 'claude-haiku-5-5' })
  })

  it('sends the key once and clears the field', async () => {
    routes['PUT /api/settings/keys/openai'] = () => [200, { ...view, providers: [{ ...view.providers[0], key: { set: true, last4: 'wxyz' } }] }]
    await signedIn()
    const field = screen.getByLabelText<HTMLInputElement>('API key')
    fireEvent.change(field, { target: { value: 'sk-test-wxyz' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save API key' }))
    await screen.findByText(/The saved API key ends in wxyz/)
    expect(screen.getByLabelText<HTMLInputElement>('Replace the API key').value).toBe('')
    expect(document.body.textContent).not.toContain('sk-test')
  })

  const change = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } })
  const valueOf = (label: string) => screen.getByLabelText<HTMLSelectElement>(label).value

  it('explains what Claude needs before the settings are saved', async () => {
    routes['PUT /api/settings'] = (body) => [200, { ...view, settings: { ...body as SettingsView['settings'], version: 4 } }]
    await signedIn()
    expect(screen.queryByText(/may send the audio to its manufacturer/)).toBeNull()
    fireEvent.change(screen.getByLabelText('Mode'), { target: { value: 'composed' } })
    expect(screen.getByText(/may send the audio to its manufacturer/)).toBeTruthy()
    expect(screen.getByText(/Run "claude setup-token"/)).toBeTruthy()
    expect(await violations()).toEqual([])
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await screen.findByText('Saved. It applies to the next conversation.')
    expect(requests.at(-1)!.body).toMatchObject({ mode: 'composed', composed: { assistant: 'claude', model: 'claude-haiku-5-5' } })
    expect(screen.getByLabelText('Subscription token')).toBeTruthy()
  })

  it('keeps the choices of each mode while switching, before saving', async () => {
    await signedIn()
    expect(screen.queryByLabelText('Speech recognition')).toBeNull()
    change('Mode', 'composed')
    change('Speech recognition', 'tinyasr')
    change('Mode', 'realtime')
    expect(valueOf('Model')).toBe('gpt-realtime-2.1-mini')
    expect(screen.queryByLabelText('Speech recognition')).toBeNull()
    change('Mode', 'composed')
    expect(valueOf('Speech recognition')).toBe('tinyasr')
    expect(valueOf('Assistant')).toBe('claude')
    // The token belongs to the selected mode.
    expect(screen.getByText('Claude (Anthropic) subscription token')).toBeTruthy()
    expect(screen.queryByText('OpenAI API key')).toBeNull()
    expect(requests.some((request) => request.key.startsWith('PUT'))).toBe(false)
  })

  it('explains TinyASR before saving', async () => {
    await signedIn()
    change('Mode', 'composed')
    change('Speech recognition', 'tinyasr')
    expect(screen.getByText(/the audio stays on the device/).textContent).toMatch(/loads about 3\d MB/)
    expect(screen.queryByText(/may send the audio to its manufacturer/)).toBeNull()
    expect(await violations()).toEqual([])
  })

  it('reports a language that the recognition lacks at the field', async () => {
    const composed = { ...view.settings.composed, recognition: 'tinyasr' as const }
    routes['GET /api/settings'] = () => [200, { ...view, settings: { ...view.settings, mode: 'composed', composed } }]
    routes['PUT /api/settings'] = () => [400, { message: 'Invalid', fieldErrors: { language: 'TinyASR does not know this language' } }]
    sessionStorage.setItem('voicebuddy.token', 'signed-token')
    render(<App />)
    await screen.findByLabelText('Speech recognition')
    await open('Conversation')
    expect(screen.getByText(/only the language of the browser is recognized and spoken/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await screen.findByText('TinyASR does not know this language')
    expect(screen.getByLabelText('Language').getAttribute('aria-invalid')).toBe('true')
    expect(requests.at(-1)!.body).toMatchObject({ composed: { recognition: 'tinyasr' } })
  })

  it('marks the invalid field', async () => {
    routes['PUT /api/settings'] = () => [400, { message: 'Enter an amount from 0 to 1000', fieldErrors: { dailyLimitUsd: 'Enter an amount from 0 to 1000' } }]
    await signedIn()
    await open('Costs')
    fireEvent.change(screen.getByLabelText('Daily spending limit (USD)'), { target: { value: '-1' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(screen.getByLabelText('Daily spending limit (USD)').getAttribute('aria-invalid')).toBe('true'))
  })

  it('returns to sign-in when the token expired', async () => {
    routes['GET /api/settings'] = () => [401, {}]
    sessionStorage.setItem('voicebuddy.token', 'old')
    render(<App />)
    await screen.findByRole('button', { name: 'Sign in' })
    expect(sessionStorage.getItem('voicebuddy.token')).toBeNull()
  })
})

const katja = { voiceURI: 'katja', name: 'Microsoft Katja', lang: 'de-DE', localService: true }
const online = { voiceURI: 'online', name: 'Google Deutsch', lang: 'de-DE', localService: false }
const david = { voiceURI: 'david', name: 'Microsoft David', lang: 'en-US', localService: true }

describe('voices of the browser', () => {
  /** The speech functions of the browser, driven by hand. */
  function fakeSynthesis(voices: object[]) {
    const spoken: { text: string; voice?: { name: string }; lang?: string; onend(): void; onerror(): void }[] = []
    const speech = Object.assign(new EventTarget(), {
      getVoices: () => voices,
      speak: vi.fn((utterance: typeof spoken[number]) => { spoken.push(utterance) }),
      // Like a browser: the sample that is stopped ends with an error.
      cancel: vi.fn(() => spoken.at(-1)?.onerror()),
    })
    vi.stubGlobal('speechSynthesis', speech)
    vi.stubGlobal('SpeechSynthesisUtterance', class { readonly text: string; constructor(text: string) { this.text = text } })
    const deliver = (later: object[]) => act(() => { voices = later; speech.dispatchEvent(new Event('voiceschanged')) })
    return { speech, spoken, deliver }
  }

  const field = () => screen.getByLabelText<HTMLSelectElement>('Voice')
  const options = () => within(field()).getAllByRole('option').map((option) => option.textContent)
  const choose = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } })
  const listen = () => fireEvent.click(screen.getByRole('button', { name: 'Listen' }))

  async function claude(change: Partial<SettingsView['settings']> = {}) {
    const settings = { ...view.settings, mode: 'composed' as const, language: 'de', ...change }
    routes['GET /api/settings'] = () => [200, { ...view, settings }]
    routes['PUT /api/settings'] = (body) => [200, { ...view, settings: { ...body as SettingsView['settings'], version: 4 } }]
    sessionStorage.setItem('voicebuddy.token', 'signed-token')
    render(<App />)
    await screen.findByLabelText('Voice')
  }
  async function saved() {
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await screen.findByText('Saved. It applies to the next conversation.')
    return (requests.findLast((request) => request.key === 'PUT /api/settings')!.body as SettingsView['settings'])
  }

  it('are grouped, name the automatic choice, and are saved next to those of other devices', async () => {
    fakeSynthesis([online, david, katja])
    await claude({ browserVoices: { de: ['anna'] } })
    expect(field().value).toBe('')
    expect(options()).toEqual(['Automatic (Microsoft Katja)', 'Microsoft Katja', 'Google Deutsch'])
    expect(within(screen.getByRole('group', { name: 'On this device' })).getAllByRole('option')).toHaveLength(1)
    expect(within(screen.getByRole('group', { name: 'Online' })).getByRole('option').textContent).toBe('Google Deutsch')
    expect(screen.queryByText(/This voice works online/)).toBeNull()
    choose('Voice', 'online')
    expect(screen.getByText(/the text of the answers may be sent to its maker/)).toBeTruthy()
    expect(await violations()).toEqual([])
    expect(await saved()).toMatchObject({ mode: 'composed', browserVoices: { de: ['anna', 'online'] } })
    expect(field().value).toBe('online')
    choose('Voice', '')
    expect((await saved()).browserVoices).toEqual({ de: ['anna'] })
  })

  it('say when the automatic choice is online', async () => {
    fakeSynthesis([online])
    await claude()
    expect(options()[0]).toBe('Automatic (Google Deutsch)')
    expect(screen.getByText(/This voice works online/)).toBeTruthy()
  })

  it('follow the saved language, and that of the browser', async () => {
    fakeSynthesis([katja, david])
    const browserVoices = { de: ['katja'], en: ['david'] }
    await claude({ browserVoices })
    expect(field().value).toBe('katja')
    cleanup()
    await claude({ browserVoices, language: 'en' })
    expect(options()).toEqual(['Automatic (Microsoft David)', 'Microsoft David'])
    expect(field().value).toBe('david')
    cleanup()
    // jsdom's browser language is en-US.
    await claude({ browserVoices, language: 'auto' })
    expect(field().value).toBe('david')
  })

  it('may arrive late without losing the selection', async () => {
    const { deliver } = fakeSynthesis([])
    await claude({ browserVoices: { de: ['online'] } })
    expect(field().disabled).toBe(true)
    deliver([katja, online])
    expect(field().disabled).toBe(false)
    expect(field().value).toBe('online')
  })

  it('may be missing for a language, and the stored ones stay', async () => {
    fakeSynthesis([david])
    await claude({ browserVoices: { de: ['anna'] } })
    expect(screen.getByText('This browser has no voice for German.')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Listen' })).toBeNull()
    expect(await violations()).toEqual([])
    fireEvent.click(screen.getByLabelText('Voice control is on'))
    expect(await saved()).toMatchObject({ enabled: false, browserVoices: { de: ['anna'] } })
  })

  it('may be missing altogether', async () => {
    await claude({ browserVoices: { de: ['anna'] } })
    expect(screen.getByText('This browser cannot speak.')).toBeTruthy()
    expect((await saved()).browserVoices).toEqual({ de: ['anna'] })
  })

  it('show the error of the field', async () => {
    fakeSynthesis([katja])
    await claude()
    routes['PUT /api/settings'] = () => [400, { message: 'Invalid', fieldErrors: { browserVoices: 'Name each voice once' } }]
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await screen.findByText('Name each voice once')
    expect(field().getAttribute('aria-invalid')).toBe('true')
  })

  it('are not listed for a provider that speaks itself', async () => {
    fakeSynthesis([katja])
    await signedIn()
    expect(options()).toEqual(['marin'])
    expect(screen.queryByRole('button', { name: 'Listen' })).toBeNull()
  })

  it('are explained before saving', async () => {
    fakeSynthesis([katja])
    await signedIn()
    expect(screen.queryByText(/voices of the browser you are using now/)).toBeNull()
    choose('Mode', 'composed')
    expect(screen.getByText(/voices of the browser you are using now/)).toBeTruthy()
    expect(screen.getByText(/applies to every device that has it/)).toBeTruthy()
  })

  it('play a sample in the selected voice and language without saving', async () => {
    const { spoken } = fakeSynthesis([katja, online, david])
    await claude()
    choose('Voice', 'online')
    listen()
    expect(spoken[0]).toMatchObject({ voice: online, lang: 'de-DE' })
    expect(spoken[0]!.text).toContain(new Intl.DateTimeFormat('de-DE', { dateStyle: 'full' }).format(new Date()))
    cleanup()
    await claude({ language: 'en' })
    listen()
    expect(spoken[1]).toMatchObject({ voice: david, lang: 'en-US' })
    expect(requests.some((request) => request.key.startsWith('PUT'))).toBe(false)
  })

  it('stop the sample when the selection changes or the page is hidden or left', async () => {
    const { speech } = fakeSynthesis([katja, online])
    await claude()
    const stops = (action: () => void) => {
      speech.cancel.mockClear()
      listen()
      expect(speech.cancel).not.toHaveBeenCalled()
      action()
      expect(speech.cancel).toHaveBeenCalledOnce()
      expect(screen.queryByText('This voice could not be played.')).toBeNull()
    }
    stops(() => choose('Voice', 'online'))
    // The automatic choice stands for the same voice, but it is another selection.
    choose('Voice', 'katja')
    stops(() => choose('Voice', ''))
    stops(() => {
      const hidden = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
      fireEvent(document, new Event('visibilitychange'))
      hidden.mockRestore()
    })
    stops(() => fireEvent(window, new Event('pagehide')))
    stops(() => cleanup())
    expect(speech.speak).toHaveBeenCalledTimes(5)
  })

  it('say when the sample cannot be played', async () => {
    const { speech, spoken } = fakeSynthesis([katja, online])
    await claude()
    listen()
    // Pressing again starts over and is no failure.
    listen()
    expect(speech.cancel).toHaveBeenCalledOnce()
    expect(screen.queryByRole('alert')).toBeNull()
    act(() => spoken[1]!.onerror())
    expect(screen.getByRole('alert').textContent).toBe('This voice could not be played.')
    expect(await violations()).toEqual([])
    choose('Voice', 'online')
    expect(screen.queryByRole('alert')).toBeNull()
  })
})
