import { renewAfterRefusal, tokenFor } from './session.ts'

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
  const content = body === undefined ? undefined : JSON.stringify(body)
  const send = async (token: string) => {
    const headers: Record<string, string> = { Authorization: `Bearer ${token}` }
    if (content !== undefined) headers['Content-Type'] = 'application/json'
    return fetch(path, { method, headers, signal, body: content })
  }
  const token = await tokenFor()
  let response = await send(token)
  if (response.status === 401) {
    // Once: the server checks the token before it stores anything, so nothing happens twice.
    await renewAfterRefusal(token)
    response = await send(await tokenFor())
    if (response.status === 401) throw new RequestError(401, 'voiceBuddy did not accept your sign-in. Try again later.')
  }
  if (response.ok) return response
  const json = await response.json().catch(() => ({}))
  throw new RequestError(response.status, json.message ?? 'Something went wrong. Try again.', json.fieldErrors)
}

export const api = async <T>(method: string, path: string, body?: unknown) =>
  await (await request(method, path, body)).json().catch(() => ({})) as T

export const requestSound = async (path: string, body: unknown, signal: AbortSignal) =>
  (await request('POST', path, body, signal)).arrayBuffer()
