import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import axe from 'axe-core'
import { StrictMode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SettingsView, UsageView } from '../../shared/types.ts'
import { App } from './App.tsx'
import { browser } from './browser.ts'
import { resetSession, SIGN_IN_KEY } from './session.ts'
import { type Answer, type Call, fakeFetch, grant } from './testing.ts'

const view: SettingsView = {
  settings: {
    version: 3, enabled: true, mode: 'realtime',
    realtime: { provider: 'openai', model: 'gpt-realtime-2.1-mini', voice: 'marin' },
    composed: { assistant: 'claude', model: 'claude-haiku-5-5' },
    pokkaVoices: { en: 'en-us-f', ru: 'ru-f', uk: 'uk', de: 'de', fr: 'fr' }, speechTemperature: 0.3, speechSpeed: 1, language: 'auto',
    silenceTimeoutSeconds: 30, maxDurationSeconds: 600, dailyLimitUsd: 1, timeZone: 'Europe/Berlin',
    changedBy: 'ada@example.test', changedAt: '2026-12-27T10:00:00Z',
  },
  providers: [{
    id: 'openai', name: 'OpenAI', models: ['gpt-realtime-2.1-mini'], voices: ['marin'], key: { set: false, last4: null },
    speech: 'provider', credential: { name: 'API key', instruction: 'Create the key on the OpenAI platform.', url: 'https://platform.openai.com/api-keys' },
    prices: { 'gpt-realtime-2.1-mini': { audioIn: 10, audioCached: 0.3, audioOut: 20, textIn: 0.6, textCached: 0.06, textOut: 2.4 } },
  }, {
    id: 'claude', name: 'Claude (Anthropic)', models: ['claude-haiku-5-5'], voices: ['device'], key: { set: false, last4: null },
    speech: 'service', credential: { name: 'subscription token', instruction: 'Run "claude setup-token".', url: 'https://code.claude.com/docs/en/authentication' },
    prices: { 'claude-haiku-5-5': { audioIn: 0, audioCached: 0, audioOut: 0, textIn: 0.1, textCached: 0.01, textOut: 0.5 } },
  }],
  products: [{ name: 'calendarbuddy', enabled: true, reachable: false }],
  speechReady: true,
}
const usage: UsageView = { todayUsd: 0.056, monthUsd: 0.2, dailyLimitUsd: 1, days: [{ day: '2026-12-27', product: 'calendarbuddy', usd: 0.056, conversations: 1 }] }

type Route = (body: unknown) => [number, unknown]
let routes: Record<string, Route>
let backend: ReturnType<typeof fakeFetch>
let requests: Call[]
let replace: ReturnType<typeof vi.spyOn>
let reload: ReturnType<typeof vi.spyOn>

beforeEach(() => {
  routes = {
    'GET /api/settings': () => [200, view],
    'GET /api/usage': () => [200, usage],
  }
  backend = fakeFetch()
  requests = backend.calls
  // The routes of voiceBuddy, which a test may replace at any time.
  const forwarded = fetch
  vi.stubGlobal('fetch', (path: string, init: RequestInit) => {
    const route = routes[`${init.method} ${path}`]
    if (route) backend.routes[`${init.method} ${path}`] = (call): Answer => {
      const [status, body] = route(call.body)
      return { status, body }
    }
    return forwarded(path, init)
  })
  replace = vi.spyOn(browser, 'replace').mockImplementation(() => {})
  reload = vi.spyOn(browser, 'reload').mockImplementation(() => {})
})
afterEach(() => {
  cleanup()
  resetSession()
  sessionStorage.clear()
  localStorage.clear()
  window.history.replaceState(null, '', '/')
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const violations = async () => (await axe.run(document.body, { rules: { 'color-contrast': { enabled: false } } }))
  .violations.map((violation) => violation.id)

async function signedIn() {
  render(<App />)
  await screen.findByLabelText('OpenAI API key')
}

/** Follows a link of the sidebar and waits for its page. */
async function open(page: 'Voice model' | 'Conversation' | 'Products' | 'Costs') {
  fireEvent.click(screen.getByRole('link', { name: new RegExp(`^${page}`) }))
  await screen.findByRole('heading', { level: 1, name: page })
}

describe('settings web service', () => {
  it('shows status, products, costs, and who changed the settings, without accessibility violations', async () => {
    await signedIn()
    expect(screen.getByText(/Voice control is not set up: no API key is saved\./)).toBeTruthy()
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
    mode('Claude')
    const field = screen.getByLabelText('Subscription token')
    fireEvent.change(field, { target: { value: 'token-wxyz' } })
    // Enter saves the token and not the form around it.
    fireEvent.keyDown(field, { key: 'Enter' })
    await screen.findByText('Saved, ends in wxyz')
    expect(requests.some((request) => request.key === 'PUT /api/settings')).toBe(false)
    expect(screen.getByRole<HTMLInputElement>('radio', { name: 'Claude' }).checked).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'Test subscription token' }))
    await screen.findByText('Claude accepts the subscription token.')
    expect(requests.at(-1)!.body).toEqual({ provider: 'claude', model: 'claude-haiku-5-5' })
  })

  it('sends the key once and clears the field', async () => {
    routes['PUT /api/settings/keys/openai'] = () => [200, { ...view, providers: [{ ...view.providers[0], key: { set: true, last4: 'wxyz' } }] }]
    await signedIn()
    const field = screen.getByLabelText<HTMLInputElement>('API key')
    fireEvent.change(field, { target: { value: 'sk-test-wxyz' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save key' }))
    await screen.findByText('Saved, ends in wxyz')
    expect(screen.queryByLabelText('New API key')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Replace API key' }))
    expect(screen.getByLabelText<HTMLInputElement>('New API key').value).toBe('')
    expect(document.activeElement).toBe(screen.getByLabelText('New API key'))
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.getByText('Saved, ends in wxyz')).toBeTruthy()
    expect(document.body.textContent).not.toContain('sk-test')
  })

  const mode = (name: 'OpenAI' | 'Claude') => fireEvent.click(screen.getByRole('radio', { name }))
  const change = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } })
  const valueOf = (label: string) => screen.getByLabelText<HTMLSelectElement>(label).value

  it('explains what Claude needs before the settings are saved', async () => {
    routes['PUT /api/settings'] = (body) => [200, { ...view, settings: { ...body as SettingsView['settings'], version: 4 } }]
    await signedIn()
    expect(within(screen.getByRole('group', { name: 'Mode' })).getAllByRole('radio').map((option) => option.getAttribute('value'))).toEqual(['realtime', 'composed'])
    expect(screen.queryByText(/Only text goes to Claude/)).toBeNull()
    mode('Claude')
    expect(screen.getByText(/Only text goes to Claude/)).toBeTruthy()
    expect(screen.getByText(/Run "claude setup-token"/)).toBeTruthy()
    expect(await violations()).toEqual([])
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await screen.findByText('Saved. It applies to the next conversation.')
    expect(requests.at(-1)!.body).toMatchObject({ mode: 'composed', composed: { assistant: 'claude', model: 'claude-haiku-5-5' } })
    expect(screen.getByLabelText('Subscription token')).toBeTruthy()
  })

  it('shows the key and the model of the selected mode, and saves nothing by switching', async () => {
    await signedIn()
    mode('Claude')
    expect(valueOf('Model')).toBe('claude-haiku-5-5')
    expect(screen.getByLabelText('Claude (Anthropic) subscription token')).toBeTruthy()
    expect(screen.queryByLabelText('OpenAI API key')).toBeNull()
    mode('OpenAI')
    expect(valueOf('Model')).toBe('gpt-realtime-2.1-mini')
    expect(requests.some((request) => request.key.startsWith('PUT'))).toBe(false)
  })

  it('reports a language that the recognition lacks at the field', async () => {
    routes['GET /api/settings'] = () => [200, { ...view, settings: { ...view.settings, mode: 'composed' } }]
    routes['PUT /api/settings'] = () => [400, { message: 'Invalid', fieldErrors: { language: 'homeBuddy does not know this language' } }]
    render(<App />)
    await screen.findByLabelText('Model')
    await open('Conversation')
    // jsdom's browser language is en-US.
    expect(screen.getByText('Follows the browser: here English.')).toBeTruthy()
    change('Language', 'ru')
    expect(screen.queryByText(/Follows the browser/)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await screen.findByText('homeBuddy does not know this language')
    expect(screen.getByLabelText('Language').getAttribute('aria-invalid')).toBe('true')
  })

  it('marks the invalid field', async () => {
    routes['PUT /api/settings'] = () => [400, { message: 'Enter an amount from 0 to 1000', fieldErrors: { dailyLimitUsd: 'Enter an amount from 0 to 1000' } }]
    await signedIn()
    await open('Costs')
    fireEvent.change(screen.getByLabelText('Daily spending limit (USD)'), { target: { value: '-1' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(screen.getByLabelText('Daily spending limit (USD)').getAttribute('aria-invalid')).toBe('true'))
  })

  it('has no form for signing in and shows nothing of the settings before authBuddy confirms', async () => {
    let answer!: (value: Answer) => void
    backend.routes['POST /api/auth/refresh'] = () => new Promise<Answer>((resolve) => { answer = resolve })
    render(<App />)
    expect(screen.getByRole('status').textContent).toBe('Signing you in…')
    expect(screen.queryByLabelText('Password')).toBeNull()
    expect(screen.queryByRole('navigation')).toBeNull()
    expect(requests).toHaveLength(1)
    expect(await violations()).toEqual([])
    await act(async () => answer(grant('signed-token')))
    await screen.findByLabelText('OpenAI API key')
    expect(backend.of('GET /api/settings')[0]!.token).toBe('signed-token')
  })
})

describe('speech of Claude', () => {
  const choose = (label: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } })
  const voice = () => screen.getByLabelText<HTMLSelectElement>('Voice')

  async function claude(change: Partial<SettingsView['settings']> = {}, speechReady = true) {
    const settings = { ...view.settings, mode: 'composed' as const, language: 'ru', ...change }
    routes['GET /api/settings'] = () => [200, { ...view, speechReady, settings }]
    routes['PUT /api/settings'] = (body) => [200, { ...view, speechReady, settings: { ...body as SettingsView['settings'], version: 4 } }]
    window.history.replaceState(null, '', '/#/conversation')
    render(<App />)
    await screen.findByLabelText('Temperature')
  }
  async function saved() {
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await screen.findByText('Saved. It applies to the next conversation.')
    return (requests.findLast((request) => request.key === 'PUT /api/settings')!.body as SettingsView['settings'])
  }

  /** Plays the sample by hand. */
  function fakeSound() {
    const sources: { onended?: () => void; start: ReturnType<typeof vi.fn> }[] = []
    const close = vi.fn(async () => {})
    vi.stubGlobal('AudioContext', class {
      destination = {}
      close = close
      createBuffer = (_channels: number, length: number) => ({ getChannelData: () => new Float32Array(length) })
      createBufferSource = () => {
        const source = { connect: vi.fn(), start: vi.fn() }
        sources.push(source)
        return source
      }
    })
    return { sources, close }
  }

  it('starts with the defaults, and saves a voice next to those of other languages', async () => {
    await claude()
    expect(voice().value).toBe('ru-f')
    expect(within(voice()).getAllByRole('option').map((option) => option.textContent)).toEqual(['Female', 'Male'])
    expect(screen.getByLabelText<HTMLInputElement>('Temperature').value).toBe('0.3')
    expect(await violations()).toEqual([])
    choose('Voice', 'ru')
    choose(/^Temperature/, '1.2')
    const speed = screen.getByLabelText<HTMLInputElement>('Speed')
    expect([speed.type, speed.value, speed.min, speed.max, speed.step]).toEqual(['range', '1', '0.7', '1.5', '0.1'])
    choose(/^Speed/, '1.3')
    expect(screen.getByText('1.3')).toBeTruthy()
    expect(await saved()).toMatchObject({ pokkaVoices: { ...view.settings.pokkaVoices, ru: 'ru' }, speechTemperature: 1.2, speechSpeed: 1.3 })
  })

  it('names the only voice of a language without a list', async () => {
    await claude({ language: 'de' })
    expect(screen.queryByLabelText('Voice')).toBeNull()
    expect(screen.getByText('Male')).toBeTruthy()
    expect(screen.getByText('The only German voice.')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Listen' })).toBeTruthy()
    expect(await violations()).toEqual([])
  })

  it('shows the voice for the language of the browser when it is automatic', async () => {
    // jsdom's browser language is en-US.
    await claude({ language: 'auto' })
    expect(voice().value).toBe('en-us-f')
    cleanup()
    vi.spyOn(navigator, 'language', 'get').mockReturnValue('es-ES')
    await claude({ language: 'auto' })
    expect(screen.getByText(/cannot recognize and speak Spanish/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Listen' })).toBeNull()
    vi.restoreAllMocks()
  })

  it('plays a sample with the shown values without saving them', async () => {
    const { sources, close } = fakeSound()
    routes['POST /api/settings/speech-sample'] = () => [200, new Uint8Array([1, 0, 2, 0])]
    await claude()
    choose('Voice', 'ru')
    choose(/^Temperature/, '0.9')
    choose(/^Speed/, '1.4')
    fireEvent.click(screen.getByRole('button', { name: 'Listen' }))
    await waitFor(() => expect(sources[0]?.start).toHaveBeenCalled())
    expect(requests.at(-1)!.body).toEqual({ language: 'ru', voice: 'ru', temperature: 0.9, speed: 1.4 })
    act(() => sources[0]!.onended!())
    expect(close).toHaveBeenCalledOnce()
    fireEvent.click(await screen.findByRole('button', { name: 'Listen' }))
    await waitFor(() => expect(sources[1]?.start).toHaveBeenCalled())
    fireEvent.click(screen.getByRole('button', { name: 'Stop' }))
    expect(close).toHaveBeenCalledTimes(2)
    fireEvent.click(screen.getByRole('button', { name: 'Listen' }))
    await waitFor(() => expect(sources[2]?.start).toHaveBeenCalled())
    // Another value stops what is being played.
    choose('Voice', 'ru-f')
    expect(close).toHaveBeenCalledTimes(3)
    expect(screen.getByRole('button', { name: 'Listen' })).toBeTruthy()
    expect(requests.some((request) => request.key.startsWith('PUT'))).toBe(false)
  })

  it('says why a sample cannot be played', async () => {
    fakeSound()
    routes['POST /api/settings/speech-sample'] = () => [503, { message: 'Speech is not available.' }]
    await claude()
    fireEvent.click(screen.getByRole('button', { name: 'Listen' }))
    expect((await screen.findByRole('alert')).textContent).toBe('Speech is not available.')
  })

  it('can be saved while the service does not answer', async () => {
    await claude({}, false)
    expect(screen.getByText(/Speech is not available at the moment/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Listen' })).toBeNull()
    expect(await violations()).toEqual([])
    choose('Voice', 'ru')
    expect((await saved()).pokkaVoices.ru).toBe('ru')
  })

  it('shows the errors at their fields', async () => {
    await claude()
    routes['PUT /api/settings'] = () => [400, { message: 'Invalid', fieldErrors: { pokkaVoices: 'Unknown voice', speechTemperature: 'Too hot', speechSpeed: 'Too fast' } }]
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await screen.findByText('Unknown voice')
    expect(voice().getAttribute('aria-invalid')).toBe('true')
    expect(screen.getByLabelText(/^Temperature/).getAttribute('aria-invalid')).toBe('true')
    expect(screen.getByLabelText(/^Speed/).getAttribute('aria-invalid')).toBe('true')
    expect(screen.getByText('Too fast')).toBeTruthy()
  })

  it('has no temperature, speed, or sample while OpenAI is selected', async () => {
    await signedIn()
    await open('Conversation')
    expect(within(voice()).getAllByRole('option').map((option) => option.textContent)).toEqual(['Marin'])
    expect(screen.queryByLabelText(/^Temperature/)).toBeNull()
    expect(screen.queryByLabelText(/^Speed/)).toBeNull()
    expect(screen.queryByRole('button', { name: 'Listen' })).toBeNull()
  })
})

describe('shell', () => {
  const nav = () => screen.getByRole('navigation', { name: 'Main navigation' })
  const link = (name: string) => within(nav()).getByRole('link', { name: new RegExp(`^${name}`) })
  const shell = () => document.querySelector('.app-shell')!

  it('has the sidebar with four sections, the email, and sign-out, and no top bar, breadcrumb, or footer', async () => {
    render(<App />)
    await screen.findByLabelText('OpenAI API key')
    expect(within(nav()).getAllByRole('link').map((entry) => entry.getAttribute('title')))
      .toEqual(['Voice model (not ready)', 'Conversation', 'Products', 'Costs'])
    expect(link('Voice model').getAttribute('aria-current')).toBe('page')
    expect(screen.getByRole('link', { name: 'voiceBuddy home' })).toBeTruthy()
    expect(screen.getByText('ada@example.test').getAttribute('title')).toBe('ada@example.test')
    expect(screen.queryByRole('banner')).toBeNull()
    expect(screen.queryByRole('contentinfo')).toBeNull()
    expect(screen.queryByRole('navigation', { name: 'Breadcrumb' })).toBeNull()
    await open('Products')
    expect(link('Products').getAttribute('aria-current')).toBe('page')
    expect(link('Voice model').getAttribute('aria-current')).toBeNull()
  })

  it('signs out of all products and shows nothing of the account any more', async () => {
    await signedIn()
    const button = screen.getByRole('button', { name: 'Sign out' })
    expect(button.getAttribute('title')).toBe('Sign out')
    fireEvent.click(button)
    fireEvent.click(button)
    await waitFor(() => expect(replace).toHaveBeenCalledExactlyOnceWith('https://auth.localhost/'))
    expect(backend.of('POST /api/auth/logout')).toHaveLength(1)
    expect(screen.queryByLabelText('OpenAI API key')).toBeNull()
    expect(screen.queryByText('ada@example.test')).toBeNull()
  })

  it.each([['authBuddy is unavailable', { status: 503 }], ['there is no answer', 'no answer' as const]])(
    'says that the user is still signed in when %s, keeps the input, and tries again', async (_name, failure) => {
      backend.routes['POST /api/auth/logout'] = () => failure
      await signedIn()
      const key = screen.getByLabelText<HTMLInputElement>('API key')
      fireEvent.change(key, { target: { value: 'sk-half-typed' } })
      fireEvent.click(screen.getByRole('button', { name: 'Sign out' }))
      const alert = await screen.findByRole('alert')
      expect(alert.textContent).toContain('You are still signed in. Signing out did not succeed.')
      expect(alert.closest('.page-message')).toBeTruthy()
      expect(key.value).toBe('sk-half-typed')
      expect(replace).not.toHaveBeenCalled()
      expect(await violations()).toEqual([])

      backend.routes['POST /api/auth/logout'] = () => ({ status: 204 })
      fireEvent.click(within(alert).getByRole('button', { name: 'Try again' }))
      await waitFor(() => expect(replace).toHaveBeenCalledOnce())
    })

  it('collapses the sidebar, keeps the link names, and remembers the choice', async () => {
    await signedIn()
    expect(shell().className).toBe('app-shell')
    fireEvent.click(screen.getByRole('button', { name: 'Collapse sidebar' }))
    expect(shell().classList.contains('collapsed')).toBe(true)
    expect(localStorage.getItem('voicebuddy.sidebar-collapsed')).toBe('yes')
    expect(screen.getByRole('link', { name: /^Voice model ?\(not ready\)$/ }).getAttribute('title')).toBe('Voice model (not ready)')
    expect(screen.getByRole('link', { name: 'Costs' }).getAttribute('title')).toBe('Costs')
    expect(await violations()).toEqual([])

    cleanup()
    await signedIn()
    fireEvent.click(screen.getByRole('button', { name: 'Expand sidebar' }))
    expect(shell().className).toBe('app-shell')
    expect(localStorage.getItem('voicebuddy.sidebar-collapsed')).toBe('no')
  })

  it('works expanded and collapsible when the browser has no storage', async () => {
    const read = Storage.prototype.getItem
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(function (this: Storage, key: string) {
      if (this === localStorage) throw new Error('blocked')
      return read.call(this, key)
    })
    const write = Storage.prototype.setItem
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, key: string, value: string) {
      if (this === localStorage) throw new Error('blocked')
      write.call(this, key, value)
    })
    await signedIn()
    expect(shell().className).toBe('app-shell')
    fireEvent.click(screen.getByRole('button', { name: 'Collapse sidebar' }))
    expect(shell().classList.contains('collapsed')).toBe(true)
    vi.restoreAllMocks()
  })

  it('announces at Voice model whether a conversation could start, and nothing while that is unknown', async () => {
    let answer!: (value: Response) => void
    const fetched = fetch
    vi.stubGlobal('fetch', (path: string, init: RequestInit) => path === '/api/settings'
      ? new Promise<Response>((resolve) => { answer = resolve }) : fetched(path, init))
    render(<App />)
    await screen.findByRole('navigation')
    expect(link('Voice model').getAttribute('title')).toBe('Voice model')
    expect(screen.getByRole('link', { name: 'Voice model' })).toBeTruthy()
    expect(document.querySelector('.nav-state')).toBeNull()
    const ready = { ...view, providers: [{ ...view.providers[0]!, key: { set: true, last4: 'wxyz' } }, view.providers[1]] }
    await act(async () => answer(new Response(JSON.stringify(ready))))
    expect(screen.getByRole('link', { name: /^Voice model ?\(ready\)$/ })).toBeTruthy()
    expect(document.querySelector('.nav-state')!.className).toBe('nav-state ready')
  })
})

describe('messages', () => {
  const status = () => screen.getByRole('status')
  const save = () => fireEvent.click(screen.getByRole('button', { name: 'Save' }))

  it('reports each save beside the form, not above it', async () => {
    routes['PUT /api/settings'] = () => [200, view]
    await signedIn()
    save()
    await waitFor(() => expect(status().textContent).toBe('Saved. It applies to the next conversation.'))
    expect(status().closest('.page-message')).toBeTruthy()
    expect(document.querySelector('.stack .notice')).toBeNull()
    save()
    expect(status().textContent).toBe('')
    await waitFor(() => expect(status().textContent).toBe('Saved. It applies to the next conversation.'))
    await open('Conversation')
    expect(status().textContent).toBe('')
  })

  it('reports that somebody else saved first and shows their values', async () => {
    await signedIn()
    routes['PUT /api/settings'] = () => [409, { message: 'Somebody else changed the settings.' }]
    routes['GET /api/settings'] = () => [200, { ...view, settings: { ...view.settings, version: 4, enabled: false } }]
    save()
    expect((await screen.findByRole('alert')).textContent).toBe('Somebody else changed the settings.')
    await waitFor(() => expect(screen.getByLabelText<HTMLInputElement>('Voice control is on').checked).toBe(false))
    expect(screen.getByRole('alert').closest('.page-message')).toBeTruthy()
  })

  it('reports a key that the provider rejects', async () => {
    routes['GET /api/settings'] = () => [200, { ...view, providers: [{ ...view.providers[0], key: { set: true, last4: 'wxyz' } }, view.providers[1]] }]
    routes['POST /api/settings/test'] = () => [200, { ok: false, message: 'OpenAI does not accept the API key.' }]
    await signedIn()
    fireEvent.click(screen.getByRole('button', { name: 'Test API key' }))
    expect((await screen.findByRole('alert')).textContent).toBe('OpenAI does not accept the API key.')
  })

  it('keeps the error of a field at the field and connects them', async () => {
    routes['PUT /api/settings'] = () => [400, { message: 'Invalid', fieldErrors: { mode: 'Choose a mode' } }]
    await signedIn()
    save()
    const error = await screen.findByText('Choose a mode')
    expect(error.closest('.field')).toBeTruthy()
    expect(screen.getByRole('group', { name: 'Mode' }).getAttribute('aria-describedby')).toBe(error.id)
    expect(screen.getByRole('alert').textContent).toBe('Invalid')
  })

  it('offers to load again when the settings cannot be loaded', async () => {
    routes['GET /api/settings'] = () => [503, { message: 'voiceBuddy is not available.' }]
    render(<App />)
    expect((await screen.findByRole('alert')).textContent).toContain('voiceBuddy is not available.')
    expect(screen.queryByText('Loading…')).toBeNull()
    expect(await violations()).toEqual([])
    routes['GET /api/settings'] = () => [200, view]
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    await screen.findByLabelText('OpenAI API key')
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('moves to the upper edge only while it would cover Save', async () => {
    routes['PUT /api/settings'] = () => [200, view]
    await signedIn()
    // jsdom lays nothing out: place Save at the lower end of the window, and the message across it.
    let top = window.innerHeight - 50
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      if (this.matches('button[type="submit"]')) return new DOMRect(20, top, 80, 46)
      return new DOMRect(0, 0, 300, 60)
    })
    save()
    await screen.findByText('Saved. It applies to the next conversation.')
    const box = document.querySelector('.page-message')!
    expect(box.classList.contains('at-top')).toBe(true)
    top = 200
    act(() => { window.dispatchEvent(new Event('scroll')) })
    expect(box.classList.contains('at-top')).toBe(false)
    vi.restoreAllMocks()
  })
})

describe('signing in through authBuddy', () => {
  const sections = [['#/', 'Voice model'], ['#/conversation', 'Conversation'], ['#/products', 'Products'], ['#/costs', 'Costs']] as const
  const heading = (name: string) => screen.findByRole('heading', { level: 1, name })
  const signedOut = () => { backend.routes['POST /api/auth/refresh'] = () => ({ status: 401 }) }
  const flow = () => JSON.parse(sessionStorage.getItem(SIGN_IN_KEY)!) as { state: string; returnPath: string }
  /** The page as authBuddy sends the browser back to it. */
  const back = (fragment: string, stored: object | null = { state: 's1', verifier: 'v1', returnPath: '#/costs' }) => {
    if (stored) sessionStorage.setItem(SIGN_IN_KEY, JSON.stringify(stored))
    window.history.replaceState(null, '', `/auth/callback${fragment}`)
    return render(<StrictMode><App /></StrictMode>)
  }

  it.each(sections)('opens the requested section %s after signing in', async (hash, title) => {
    window.history.replaceState(null, '', `/${hash}`)
    signedOut()
    render(<App />)
    await waitFor(() => expect(replace).toHaveBeenCalledOnce())
    expect(new URL(replace.mock.calls[0]![0] as string).origin).toBe('https://auth.localhost')
    expect(screen.queryByRole('navigation')).toBeNull()
    const stored = flow()
    expect(stored.returnPath).toBe(hash)

    cleanup()
    resetSession()
    backend.routes['POST /api/auth/refresh'] = () => grant('after')
    back(`#code=c1&state=${stored.state}`, null)
    await heading(title)
    expect(window.location.pathname + window.location.hash).toBe(`/${hash}`)
    expect(backend.of('POST /api/auth/token')).toHaveLength(1)
  })

  it('opens Voice model and no other site for a return path that is none of the sections', async () => {
    back('#code=c1&state=s1', { state: 's1', verifier: 'v1', returnPath: 'https://example.com/' })
    await heading('Voice model')
    expect(window.location.pathname + window.location.hash).toBe('/#/')
    expect(replace).not.toHaveBeenCalled()
  })

  it.each([
    ['the state does not match', '#code=c1&state=other', undefined],
    ['the code has expired', '#code=c1&state=s1', { status: 400 }],
    ['there is no answer', '#code=c1&state=s1', 'no answer' as const],
  ])('explains that signing in did not work when %s, and waits for the user', async (_name, fragment, answer) => {
    if (answer) backend.routes['POST /api/auth/token'] = () => answer
    back(fragment)
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain('Signing in did not work')
    expect(window.location.hash).toBe('')
    expect(replace).not.toHaveBeenCalled()
    expect(backend.of('POST /api/auth/token').length).toBe(answer ? 1 : 0)
    expect(await violations()).toEqual([])

    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(replace).toHaveBeenCalledOnce())
    expect(flow().returnPath).toBe('#/costs')
  })

  it('does not use a code twice when the back button leads to the callback again', async () => {
    back('#code=c1&state=s1')
    await heading('Costs')
    cleanup()
    resetSession()
    back('#code=c2&state=s1', null)
    await heading('Costs')
    expect(backend.of('POST /api/auth/token')).toHaveLength(1)
    expect(screen.queryByText('Signing in did not work')).toBeNull()
  })

  it('says that signing in is temporarily unavailable and opens by itself when authBuddy is back', async () => {
    backend.routes['POST /api/auth/refresh'] = () => ({ status: 503 })
    render(<App />)
    expect((await screen.findByRole('alert')).textContent).toContain('Sign-in is temporarily unavailable')
    expect(replace).not.toHaveBeenCalled()
    expect(await violations()).toEqual([])
    backend.routes['POST /api/auth/refresh'] = () => grant('back')
    await screen.findByLabelText('OpenAI API key', {}, { timeout: 3000 })
  })

  /** A Claude token that is being typed, beside a changed setting. */
  async function typing() {
    await signedIn()
    fireEvent.click(screen.getByRole('radio', { name: 'Claude' }))
    const key = screen.getByLabelText<HTMLInputElement>('Subscription token')
    fireEvent.change(key, { target: { value: 'sk-half-typed' } })
    return key
  }
  const stored = () => JSON.stringify([{ ...localStorage }, { ...sessionStorage }])
  const later = (minutes: number) => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(Date.now() + minutes * 60_000)
  }

  it('saves unsaved settings after 40 minutes without a sign-in page, a reload, or lost input', async () => {
    routes['PUT /api/settings'] = (body) => [200, { ...view, settings: { ...body as SettingsView['settings'], version: 4 } }]
    const key = await typing()
    later(40)
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')) })
    expect(key.value).toBe('sk-half-typed')
    expect(stored()).not.toMatch(/sk-half|token-/)
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await screen.findByText('Saved. It applies to the next conversation.')
    expect(backend.of('PUT /api/settings')[0]).toMatchObject({ token: 'token-2', body: { mode: 'composed' } })
    expect(replace).not.toHaveBeenCalled()
    expect(reload).not.toHaveBeenCalled()
  })

  it('keeps the page and its input while authBuddy cannot be reached', async () => {
    const key = await typing()
    backend.routes['POST /api/auth/refresh'] = () => ({ status: 503 })
    later(40)
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')) })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect((await screen.findByRole('alert')).textContent).toBe('Sign-in is temporarily unavailable. Please try again.')
    expect(key.value).toBe('sk-half-typed')
    expect(backend.of('PUT /api/settings')).toHaveLength(0)
    expect(stored()).not.toContain('sk-half')
  })

  it('loads again for another account before anything is sent with its token', async () => {
    await signedIn()
    const before = requests.length
    backend.routes['POST /api/auth/refresh'] = () => grant('theirs', 'account-2')
    routes['PUT /api/settings'] = () => [401, {}]
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(reload).toHaveBeenCalledOnce())
    expect(requests.slice(before).map((call) => call.key)).toEqual(['PUT /api/settings', 'POST /api/auth/refresh'])
    expect(requests.some((call) => call.token === 'theirs')).toBe(false)
  })

  const transition = (type: 'pagehide' | 'pageshow') => act(async () => {
    window.dispatchEvent(Object.assign(new Event(type), { persisted: true }))
  })

  it('hides a page kept for the back button until a renewal succeeds, and keeps its input', async () => {
    const key = await typing()
    await transition('pagehide')
    expect(key.closest('[hidden]')).toBeTruthy()
    let answer!: (value: Answer) => void
    backend.routes['POST /api/auth/refresh'] = () => new Promise<Answer>((resolve) => { answer = resolve })
    await transition('pageshow')
    expect(key.closest('[hidden]')).toBeTruthy()
    await act(async () => answer(grant('restored')))
    expect(key.closest('[hidden]')).toBeNull()
    expect(key.value).toBe('sk-half-typed')
  })

  it('shows no data of the account on a page restored after signing out', async () => {
    await signedIn()
    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }))
    await waitFor(() => expect(replace).toHaveBeenCalledOnce())
    signedOut()
    await transition('pageshow')
    expect(screen.queryByLabelText('OpenAI API key')).toBeNull()
    await waitFor(() => expect(replace).toHaveBeenCalledTimes(2))
    expect(screen.queryByRole('navigation')).toBeNull()
  })
})
