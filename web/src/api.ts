const TOKEN_KEY = 'voicebuddy.token'

export const token = {
  get: () => sessionStorage.getItem(TOKEN_KEY),
  set: (value: string) => sessionStorage.setItem(TOKEN_KEY, value),
  clear: () => sessionStorage.removeItem(TOKEN_KEY),
  /** For display only; the server verifies the token. */
  email: (): string => {
    try {
      const payload = sessionStorage.getItem(TOKEN_KEY)!.split('.')[1]!.replace(/-/g, '+').replace(/_/g, '/')
      const bytes = Uint8Array.from(atob(payload), (char) => char.charCodeAt(0))
      return String((JSON.parse(new TextDecoder().decode(bytes)) as { email?: unknown }).email ?? '')
    } catch {
      return ''
    }
  },
}

export class RequestError extends Error {
  readonly status: number
  readonly fieldErrors: Record<string, string>
  constructor(status: number, message: string, fieldErrors: Record<string, string> = {}) {
    super(message)
    this.status = status
    this.fieldErrors = fieldErrors
  }
}

async function request(method: string, path: string, body?: unknown, signal?: AbortSignal) {
  const headers: Record<string, string> = {}
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  const bearer = token.get()
  if (bearer) headers.Authorization = `Bearer ${bearer}`
  const response = await fetch(path, { method, headers, signal, body: body === undefined ? undefined : JSON.stringify(body) })
  if (response.ok) return response
  const json = await response.json().catch(() => ({}))
  throw new RequestError(response.status, json.message ?? 'Something went wrong. Try again.', json.fieldErrors)
}

export const api = async <T>(method: string, path: string, body?: unknown) =>
  await (await request(method, path, body)).json().catch(() => ({})) as T

export const requestSound = async (path: string, body: unknown, signal: AbortSignal) =>
  (await request('POST', path, body, signal)).arrayBuffer()
