import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import axe from 'axe-core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SettingsView, UsageView } from '../../shared/types.ts'
import { App } from './App.tsx'

const view: SettingsView = {
  settings: {
    version: 3, enabled: true, provider: 'openai', model: 'gpt-realtime-2.1-mini', voice: 'marin', language: 'auto',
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

  it('shows status, costs, and who changed the settings, without accessibility violations', async () => {
    await signedIn()
    expect(screen.getByText('Voice control is not set up: no API key is saved.')).toBeTruthy()
    expect(screen.getByText(/Last changed by ada@example.test/)).toBeTruthy()
    expect(screen.getByText('Not reachable')).toBeTruthy()
    expect(await violations()).toEqual([])
    fireEvent.click(screen.getByRole('link', { name: 'Usage' }))
    await screen.findByText('Daily limit')
    expect(screen.getByRole('cell', { name: '$0.056' })).toBeTruthy()
    expect(await violations()).toEqual([])
  })

  it('loads the costs again when the usage view is opened', async () => {
    await signedIn()
    routes['GET /api/usage'] = () => [200, { ...usage, todayUsd: 0.5 }]
    fireEvent.click(screen.getByRole('link', { name: 'Usage' }))
    await screen.findByText('$0.50')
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

  it('explains what Claude needs before the settings are saved', async () => {
    routes['PUT /api/settings'] = (body) => [200, { ...view, settings: { ...body as SettingsView['settings'], version: 4 } }]
    await signedIn()
    expect(screen.queryByText(/may send the audio to its manufacturer/)).toBeNull()
    fireEvent.change(screen.getByLabelText('Provider'), { target: { value: 'claude' } })
    expect(screen.getByText(/may send the audio to its manufacturer/)).toBeTruthy()
    expect(screen.getByText(/only the language of the browser is recognized/)).toBeTruthy()
    expect(screen.getByText(/Run "claude setup-token"/)).toBeTruthy()
    expect(await violations()).toEqual([])
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await screen.findByText('Claude (Anthropic) subscription token')
    expect(requests.at(-1)!.body).toMatchObject({ provider: 'claude', model: 'claude-haiku-5-5', voice: 'device' })
    expect(screen.getByLabelText('Subscription token')).toBeTruthy()
  })

  it('marks the invalid field', async () => {
    routes['PUT /api/settings'] = () => [400, { message: 'Enter an amount from 0 to 1000', fieldErrors: { dailyLimitUsd: 'Enter an amount from 0 to 1000' } }]
    await signedIn()
    const field = screen.getByLabelText(/Daily spending limit/)
    fireEvent.change(field, { target: { value: '-1' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(screen.getByLabelText(/Daily spending limit/).getAttribute('aria-invalid')).toBe('true'))
  })

  it('returns to sign-in when the token expired', async () => {
    routes['GET /api/settings'] = () => [401, {}]
    sessionStorage.setItem('voicebuddy.token', 'old')
    render(<App />)
    await screen.findByRole('button', { name: 'Sign in' })
    expect(sessionStorage.getItem('voicebuddy.token')).toBeNull()
  })
})
