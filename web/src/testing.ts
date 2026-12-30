/** A stand-in for authBuddy and voiceBuddy behind `fetch`, for the tests. */
import { vi } from 'vitest'

export type Answer = { status: number; body?: unknown } | 'no answer'
export type Call = { key: string; body: unknown; raw?: string; token?: string; init: RequestInit }
type Route = (call: Call) => Answer | Promise<Answer>

export const grant = (token: string, accountId = 'account-1', email = 'ada@example.test') =>
  ({ status: 200, body: { token, accountId, email, expiresInSeconds: 900 } })

/** Every renewal hands out a new token: token-1, token-2, and so on. */
export function fakeFetch() {
  let issued = 0
  const routes: Record<string, Route> = {
    'POST /api/auth/refresh': () => grant(`token-${++issued}`),
    'POST /api/auth/token': () => grant(`token-${++issued}`),
    'POST /api/auth/logout': () => ({ status: 204 }),
  }
  const calls: Call[] = []
  vi.stubGlobal('fetch', async (path: string, init: RequestInit) => {
    const raw = init.body as string | undefined
    const call = {
      key: `${init.method} ${path}`, raw, body: raw ? JSON.parse(raw) as unknown : undefined, init,
      token: (init.headers as Record<string, string> | undefined)?.Authorization?.slice('Bearer '.length),
    }
    calls.push(call)
    const answer = await routes[call.key]!(call)
    if (answer === 'no answer') throw new TypeError('Failed to fetch')
    const { status, body } = answer
    return new Response(status === 204 ? null : body instanceof Uint8Array ? body.slice() : JSON.stringify(body ?? {}), { status })
  })
  return { routes, calls, of: (key: string) => calls.filter((call) => call.key === key) }
}
