import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { api, requestSound } from './api.ts'
import { browser } from './browser.ts'
import { challengeFor } from './pkce.ts'
import * as session from './session.ts'
import { fakeFetch, grant } from './testing.ts'

let auth: ReturnType<typeof fakeFetch>
let replace: ReturnType<typeof vi.spyOn>
let reload: ReturnType<typeof vi.spyOn>

const tick = (ms: number) => vi.advanceTimersByTimeAsync(ms)
const redirected = async () => {
  await vi.waitFor(() => expect(replace).toHaveBeenCalled())
  return new URL(replace.mock.calls[0]![0] as string)
}
const count = (action: string) => auth.of(`POST /api/auth/${action}`).length
const authCalls = () => auth.calls.filter((call) => call.key.includes('/api/auth/'))
const stored = () => JSON.parse(sessionStorage.getItem(session.SIGN_IN_KEY)!) as { state: string; verifier: string; returnPath: string }

beforeEach(() => {
  vi.useFakeTimers()
  session.resetSession()
  localStorage.clear()
  sessionStorage.clear()
  window.history.replaceState(null, '', '/')
  auth = fakeFetch()
  vi.spyOn(browser, 'hostname').mockReturnValue('voice.localhost')
  vi.spyOn(browser, 'origin').mockReturnValue('https://voice.localhost')
  replace = vi.spyOn(browser, 'replace').mockImplementation(() => {})
  reload = vi.spyOn(browser, 'reload').mockImplementation(() => {})
})

afterEach(() => {
  session.resetSession()
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

async function started() {
  session.start()
  await tick(0)
}

describe('starting', () => {
  it('opens with a token from a renewal that carries no body and keeps the cookie on its own host', async () => {
    await started()

    expect(session.getState()).toMatchObject({ phase: 'open', email: 'ada@example.test' })
    expect(auth.calls).toHaveLength(1)
    expect(auth.calls[0]!.key).toBe('POST /api/auth/refresh')
    expect(auth.calls[0]!.init).toMatchObject({ method: 'POST', credentials: 'same-origin', body: undefined })
    await expect(session.tokenFor()).resolves.toBe('token-1')
  })

  it('goes to authBuddy after 401', async () => {
    auth.routes['POST /api/auth/refresh'] = () => ({ status: 401 })
    await started()

    const target = await redirected()
    expect(target.origin + target.pathname).toBe('https://auth.localhost/api/auth/authorize')
    expect(session.getState().phase).toBe('redirecting')
  })

  it.each([429, 500, 502, 503])('says that signing in is unavailable after %i and tries again', async (status) => {
    auth.routes['POST /api/auth/refresh'] = () => ({ status })
    await started()
    expect(session.getState().phase).toBe('unavailable')
    expect(replace).not.toHaveBeenCalled()

    auth.routes['POST /api/auth/refresh'] = () => grant('back')
    await tick(1_000)

    expect(session.getState().phase).toBe('open')
    await expect(session.tokenFor()).resolves.toBe('back')
  })

  it('tries again at growing intervals up to 30 seconds while there is no answer', async () => {
    auth.routes['POST /api/auth/refresh'] = () => 'no answer'
    await started()
    expect(session.getState().phase).toBe('unavailable')

    for (const [attempt, delay] of [1, 2, 4, 8, 16, 30, 30].entries()) {
      await tick(delay * 1_000 - 1)
      expect(count('refresh')).toBe(attempt + 1)
      await tick(1)
      expect(count('refresh')).toBe(attempt + 2)
    }
  })

  it('treats a renewal that never answers as no answer', async () => {
    vi.stubGlobal('fetch', vi.fn((_path: string, init: RequestInit) => new Promise((_resolve, reject) => {
      init.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))
    })))
    await started()
    await tick(10_000)

    expect(session.getState().phase).toBe('unavailable')
  })

  it.each([
    ['403', { status: 403 }],
    ['404', { status: 404 }],
    ['an answer without a token', { status: 200, body: { email: 'ada@example.test' } }],
  ])('shows an error without a redirect or a new attempt after %s', async (_name, answer) => {
    auth.routes['POST /api/auth/refresh'] = () => answer
    await started()
    await tick(120_000)

    expect(session.getState().phase).toBe('error')
    expect(replace).not.toHaveBeenCalled()
    expect(auth.calls).toHaveLength(1)

    auth.routes['POST /api/auth/refresh'] = () => grant('again')
    session.retry()
    await tick(0)
    expect(session.getState().phase).toBe('open')
  })

  it('starts once however often it is asked', async () => {
    session.start()
    session.start()
    await tick(0)

    expect(auth.calls).toHaveLength(1)
  })
})

describe('renewal', () => {
  it('follows when less than one minute is left', async () => {
    await started()
    await tick(14 * 60_000 - 1)
    expect(authCalls()).toHaveLength(1)

    await tick(1)

    expect(authCalls()).toHaveLength(2)
    await expect(session.tokenFor()).resolves.toBe('token-2')
  })

  it('follows when the page becomes visible again', async () => {
    await started()

    session.resume()
    await tick(0)

    expect(authCalls()).toHaveLength(2)
  })

  it('follows a sleep during which the monotonic clock and the timers stood still', async () => {
    await started()
    vi.setSystemTime(Date.now() + 60 * 60_000)

    await expect(session.tokenFor()).resolves.toBe('token-2')
  })

  it('is one request for ten callers', async () => {
    await started()
    vi.setSystemTime(Date.now() + 15 * 60_000)

    const tokens = await Promise.all(Array.from({ length: 10 }, () => session.tokenFor()))

    expect(new Set(tokens)).toEqual(new Set(['token-2']))
    expect(authCalls()).toHaveLength(2)
  })

  it('keeps the page and a still valid token while authBuddy cannot be reached', async () => {
    await started()
    auth.routes['POST /api/auth/refresh'] = () => 'no answer'
    await tick(14 * 60_000)

    await expect(session.tokenFor()).resolves.toBe('token-1')
    expect(session.getState().phase).toBe('open')

    await tick(2 * 60_000)
    const refused = session.tokenFor().catch((error: Error) => error.message)
    await expect(refused).resolves.toBe('Sign-in is temporarily unavailable. Please try again.')
    expect(session.getState().phase).toBe('open')
    expect(replace).not.toHaveBeenCalled()

    auth.routes['POST /api/auth/refresh'] = () => grant('back')
    await tick(30_000)
    await expect(session.tokenFor()).resolves.toBe('back')
  })

  it('goes to authBuddy when an open page is refused', async () => {
    window.history.replaceState(null, '', '/#/costs')
    await started()
    auth.routes['POST /api/auth/refresh'] = () => ({ status: 401 })
    await tick(14 * 60_000)

    await redirected()
    expect(stored().returnPath).toBe('#/costs')
    await expect(session.tokenFor()).rejects.toThrow('Your sign-in has ended.')
  })

  it('sends the browser away once however many callers are refused', async () => {
    await started()
    auth.routes['POST /api/auth/refresh'] = () => ({ status: 401 })
    vi.setSystemTime(Date.now() + 15 * 60_000)

    const results = await Promise.allSettled([session.tokenFor(), session.tokenFor(), session.tokenFor()])
    await redirected()

    expect(results.every((result) => result.status === 'rejected')).toBe(true)
    expect(replace).toHaveBeenCalledOnce()
  })
})

describe('a page restored from the back/forward cache', () => {
  it('waits for a renewal that starts after it was restored', async () => {
    await started()
    const answers: ((value: ReturnType<typeof grant>) => void)[] = []
    auth.routes['POST /api/auth/refresh'] = () => new Promise((resolve) => { answers.push(resolve) })
    void session.renew()
    await tick(0)

    session.cover()
    session.restore()
    await tick(0)
    answers[0]!(grant('from-before'))
    await tick(0)
    expect(session.getState().covered).toBe('renewing')

    answers[1]!(grant('after'))
    await tick(0)
    expect(session.getState().covered).toBe(false)
    await expect(session.tokenFor()).resolves.toBe('after')
  })
})

describe('API requests', () => {
  const settings = () => auth.of('GET /api/settings')

  it('carry the token and are repeated once after one common renewal', async () => {
    await started()
    const answer = ({ token }: { token?: string }) => ({ status: token === 'token-1' ? 401 : 200, body: 'ok' })
    auth.routes['GET /api/settings'] = answer
    auth.routes['GET /api/usage'] = answer
    auth.routes['PUT /api/settings'] = answer

    const answers = await Promise.all([api('GET', '/api/settings'), api('PUT', '/api/settings', { n: 1 }), api('GET', '/api/usage')])

    expect(answers).toEqual(['ok', 'ok', 'ok'])
    expect(count('refresh')).toBe(2)
    expect(auth.of('PUT /api/settings').map((call) => [call.token, call.raw]))
      .toEqual([['token-1', '{"n":1}'], ['token-2', '{"n":1}']])
  })

  it('are repeated with the new token without another renewal when it arrived meanwhile', async () => {
    await started()
    let answerSlow!: () => void
    const slow = new Promise<void>((resolve) => { answerSlow = resolve })
    auth.routes['GET /api/settings'] = async ({ token }) => {
      if (token !== 'token-1') return { status: 200 }
      await slow
      return { status: 401 }
    }
    const pending = api('GET', '/api/settings')
    await tick(14 * 60_000)

    answerSlow()
    await pending

    expect(count('refresh')).toBe(2)
    expect(settings().map((call) => call.token)).toEqual(['token-1', 'token-2'])
  })

  it('show an error when the repeated request is refused too, without a loop or a redirect', async () => {
    await started()
    auth.routes['GET /api/settings'] = () => ({ status: 401 })

    await expect(api('GET', '/api/settings')).rejects.toThrow('voiceBuddy did not accept your sign-in.')

    expect(settings()).toHaveLength(2)
    expect(count('refresh')).toBe(2)
    expect(replace).not.toHaveBeenCalled()
    expect(session.getState().phase).toBe('open')
  })

  it('are not repeated when the renewal cannot be reached', async () => {
    await started()
    auth.routes['POST /api/auth/refresh'] = () => ({ status: 503 })
    auth.routes['GET /api/settings'] = () => ({ status: 401 })

    await expect(api('GET', '/api/settings')).rejects.toThrow('Sign-in is temporarily unavailable. Please try again.')
    expect(settings()).toHaveLength(1)
  })

  it('are not sent without a token', async () => {
    await started()
    auth.routes['POST /api/auth/refresh'] = () => ({ status: 401 })
    vi.setSystemTime(Date.now() + 15 * 60_000)

    await expect(requestSound('/api/settings/speech-sample', {}, new AbortController().signal)).rejects.toThrow('Your sign-in has ended.')

    expect(auth.calls.filter((call) => !call.key.includes('/api/auth/'))).toHaveLength(0)
  })
})

describe('another account', () => {
  it('reloads the page before any request carries the new token', async () => {
    await started()
    auth.routes['POST /api/auth/refresh'] = () => grant('other-token', 'account-2', 'sam@example.test')
    auth.routes['PUT /api/settings'] = () => ({ status: 401 })
    auth.routes['GET /api/usage'] = () => ({ status: 200 })
    let settled = false

    void api('PUT', '/api/settings', { n: 1 }).finally(() => { settled = true })
    await tick(1_000)
    void api('GET', '/api/usage').finally(() => { settled = true })
    await tick(60 * 60_000)

    expect(reload).toHaveBeenCalledOnce()
    expect(auth.calls.filter((call) => !call.key.includes('/api/auth/')).map((call) => [call.key, call.token]))
      .toEqual([['PUT /api/settings', 'token-1']])
    expect(settled).toBe(false)
    expect(session.getState().email).toBe('ada@example.test')
    expect(count('refresh')).toBe(2)
  })

  it('is noticed by a page restored from the back/forward cache', async () => {
    await started()
    auth.routes['POST /api/auth/refresh'] = () => grant('other-token', 'account-2')

    session.cover()
    session.restore()
    await tick(0)

    expect(reload).toHaveBeenCalledOnce()
    expect(session.getState().covered).toBe('renewing')
  })
})

describe('the way to authBuddy', () => {
  it('computes S256 as in the example of RFC 7636, appendix B', async () => {
    await expect(challengeFor('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk'))
      .resolves.toBe('E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM')
  })

  it.each([
    ['voice.localhost', 'https://auth.localhost'],
    ['voice.homebuddy.home.arpa', 'https://auth.homebuddy.home.arpa'],
  ])('derives the auth host of %s', (host, expected) => {
    expect(session.authOrigin(host)).toBe(expected)
  })

  it('names client, callback, state, and challenge, and stores only what the callback needs', async () => {
    window.history.replaceState(null, '', '/#/products')
    auth.routes['POST /api/auth/refresh'] = () => ({ status: 401 })
    await started()

    const target = await redirected()
    const flow = stored()
    expect(Object.fromEntries(target.searchParams)).toEqual({
      client_id: 'voicebuddy',
      redirect_uri: 'https://voice.localhost/auth/callback',
      state: flow.state,
      code_challenge: await challengeFor(flow.verifier),
      code_challenge_method: 'S256',
    })
    expect(flow.verifier).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(target.href).not.toContain(flow.verifier)
    expect(flow.returnPath).toBe('#/products')
    expect(Object.keys(sessionStorage)).toEqual([session.SIGN_IN_KEY])
  })

  it.each([
    ['/', '#/'],
    ['/#/', '#/'],
    ['/#/conversation', '#/conversation'],
    ['/#/products', '#/products'],
    ['/#/costs', '#/costs'],
    ['/#/usage', '#/costs'],
    ['/#/unknown', '#/'],
    ['/#//example.com', '#/'],
    ['/#https://example.com', '#/'],
  ])('returns from %s to %s', async (address, returnPath) => {
    window.history.replaceState(null, '', address)
    auth.routes['POST /api/auth/refresh'] = () => ({ status: 401 })
    await started()

    await redirected()
    expect(stored().returnPath).toBe(returnPath)
  })

  it('shows an error when storage is blocked instead of leaving without a state', async () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked') })
    auth.routes['POST /api/auth/refresh'] = () => ({ status: 401 })
    await started()
    await vi.waitFor(() => expect(session.getState().phase).toBe('error'))

    expect(replace).not.toHaveBeenCalled()
  })
})

describe('the callback', () => {
  function arrive(fragment: string, flow: object | null = { state: 's1', verifier: 'v1', returnPath: '#/costs' }) {
    if (flow) sessionStorage.setItem(session.SIGN_IN_KEY, JSON.stringify(flow))
    window.history.replaceState(null, '', `/auth/callback${fragment}`)
    return session.completeSignIn()
  }

  it('removes the code from the address first, exchanges it, and forgets state and verifier', async () => {
    let addressAtExchange = ''
    auth.routes['POST /api/auth/token'] = () => {
      addressAtExchange = window.location.href
      return grant('fresh')
    }

    await expect(arrive('#code=code-one&state=s1')).resolves.toEqual({ ok: true, returnPath: '#/costs' })

    expect(addressAtExchange).not.toContain('code-one')
    expect(window.location.hash).toBe('')
    expect(sessionStorage.getItem(session.SIGN_IN_KEY)).toBeNull()
    expect(JSON.stringify({ ...sessionStorage })).not.toMatch(/code-one|v1|fresh/)
    expect(auth.calls[0]!.body).toEqual({
      clientId: 'voicebuddy',
      code: 'code-one',
      codeVerifier: 'v1',
      redirectUri: 'https://voice.localhost/auth/callback',
    })
    await expect(session.tokenFor()).resolves.toBe('fresh')
  })

  it('exchanges a code once even when asked twice', async () => {
    const first = arrive('#code=code-one&state=s1')
    const second = session.completeSignIn()

    await expect(second).resolves.toEqual(await first)
    expect(count('token')).toBe(1)
  })

  it('exchanges nothing when the back button leads here again, and opens the same page', async () => {
    await arrive('#code=code-one&state=s1')
    session.resetSession()

    await expect(arrive('#code=c2&state=s1', null)).resolves.toEqual({ ok: true, returnPath: '#/costs' })
    session.resetSession()
    await expect(arrive('#code=c3&state=other', null)).resolves.toMatchObject({ ok: false })

    expect(count('token')).toBe(1)
    expect(window.location.hash).toBe('')
  })

  it.each([
    ['a missing state', '#code=code-one', undefined],
    ['a wrong state', '#code=code-one&state=other', undefined],
    ['a missing code', '#state=s1', undefined],
    ['nothing stored', '#code=code-one&state=s1', null],
  ])('exchanges nothing with %s', async (_name, fragment, flow) => {
    await expect(arrive(fragment, flow)).resolves.toMatchObject({ ok: false })

    expect(authCalls()).toHaveLength(0)
    expect(sessionStorage).toHaveLength(0)
    expect(window.location.hash).toBe('')
  })

  it.each([
    ['a refusal', { status: 400 }],
    ['an outage', { status: 503 }],
    ['no answer', 'no answer' as const],
  ])('fails after %s and repeats nothing', async (_name, answer) => {
    auth.routes['POST /api/auth/token'] = () => answer

    await expect(arrive('#code=code-one&state=s1')).resolves.toEqual({ ok: false, returnPath: '#/costs' })
    await tick(120_000)

    expect(authCalls()).toHaveLength(1)
    expect(replace).not.toHaveBeenCalled()
  })

  it('does not follow a stored destination outside the workspace', async () => {
    await expect(arrive('#code=code-one&state=s1', { state: 's1', verifier: 'v1', returnPath: 'https://example.com' }))
      .resolves.toEqual({ ok: true, returnPath: '#/' })
  })
})

describe('tokens in browser storage', () => {
  const everything = () => JSON.stringify([{ ...localStorage }, { ...sessionStorage }, document.cookie])

  it('are removed at the start and never written before, during, or after signing in', async () => {
    sessionStorage.setItem('voicebuddy.token', 'old-token')
    localStorage.setItem('voicebuddy.token', 'old-token')
    localStorage.setItem('voicebuddy.sidebar-collapsed', 'yes')

    auth.routes['POST /api/auth/refresh'] = () => ({ status: 401 })
    await started()
    await redirected()
    expect(everything()).not.toContain('token')
    expect(localStorage.getItem('voicebuddy.sidebar-collapsed')).toBe('yes')

    const flow = stored()
    session.resetSession()
    window.history.replaceState(null, '', `/auth/callback#code=code-one&state=${flow.state}`)
    sessionStorage.setItem('voicebuddy.token', 'old-token')
    await session.completeSignIn()

    expect(everything()).not.toContain('token')
    expect(everything()).not.toContain('code-one')
    await expect(session.tokenFor()).resolves.toBe('token-1')
  })
})

describe('signing out', () => {
  it('discards the session and opens authBuddy after 204', async () => {
    await started()

    await session.signOut()

    expect(replace).toHaveBeenCalledExactlyOnceWith('https://auth.localhost/')
    expect(session.getState()).toMatchObject({ phase: 'redirecting', email: null })
    await expect(session.tokenFor()).rejects.toThrow()
    await tick(60 * 60_000)
    expect(auth.calls.map((call) => call.key)).toEqual(['POST /api/auth/refresh', 'POST /api/auth/logout'])
  })

  it.each([
    ['503', { status: 503 }],
    ['403', { status: 403 }],
    ['no answer', 'no answer' as const],
  ])('stays signed in after %s and can try again', async (_name, answer) => {
    await started()
    auth.routes['POST /api/auth/logout'] = () => answer

    await session.signOut()

    expect(session.getState()).toMatchObject({ phase: 'open', signOut: 'failed' })
    expect(replace).not.toHaveBeenCalled()
    await expect(session.tokenFor()).resolves.toBe('token-1')

    auth.routes['POST /api/auth/logout'] = () => ({ status: 204 })
    await session.signOut()
    expect(replace).toHaveBeenCalledExactlyOnceWith('https://auth.localhost/')
  })

  it('is one request for two clicks', async () => {
    await started()

    await Promise.all([session.signOut(), session.signOut()])

    expect(count('logout')).toBe(1)
  })

  it('ignores a renewal that answers after signing out', async () => {
    await started()
    let answer!: (value: ReturnType<typeof grant>) => void
    auth.routes['POST /api/auth/refresh'] = () => new Promise((resolve) => { answer = resolve })
    const renewal = session.renew()
    await tick(0)

    await session.signOut()
    answer(grant('too-late'))

    await expect(renewal).resolves.toBe('discarded')
    await expect(session.tokenFor()).rejects.toThrow()
  })

  it('does not start a new sign-in when a renewal is refused while signing out', async () => {
    await started()
    let confirm!: (value: { status: number }) => void
    auth.routes['POST /api/auth/logout'] = () => new Promise((resolve) => { confirm = resolve })
    const leaving = session.signOut()
    await tick(0)
    auth.routes['POST /api/auth/refresh'] = () => ({ status: 401 })

    await expect(session.renew()).resolves.toBe('discarded')
    confirm({ status: 204 })
    await leaving

    expect(replace).toHaveBeenCalledExactlyOnceWith('https://auth.localhost/')
  })
})
