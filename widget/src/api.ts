import type {
  ConfirmResponse, FailureCode, SessionRequest, SessionResponse, ToolCall, ToolCallsResponse, TurnEvent, TurnInput, Usage, VoiceConfig,
} from '../../shared/types.ts'

export class ApiError extends Error {
  readonly status: number
  readonly code: string
  constructor(status: number, code: string, message: string) {
    super(message)
    this.status = status
    this.code = code
  }
}

/** Reads the events of a turn. EventSource could send neither the token nor a body. */
async function* turnEvents(body: ReadableStream<Uint8Array>): AsyncGenerator<TurnEvent> {
  const reader = body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) return
      const parts = (buffer + decoder.decode(value, { stream: true })).split('\n\n')
      buffer = parts.pop()!
      for (const part of parts) if (part.startsWith('data: ')) yield JSON.parse(part.slice(6)) as TurnEvent
    }
  } finally {
    void reader.cancel().catch(() => {})
  }
}

/** The voice API on the product's own origin. The token goes nowhere else. */
export function voiceApi(getToken: () => string | null | undefined, send: typeof fetch = (...args) => fetch(...args)) {
  async function request(path: string, body?: object, options: RequestInit = {}): Promise<Response> {
    const token = getToken()
    if (!token) throw new ApiError(401, 'unauthorized', 'Sign in again.')
    const response = await send(`/voice/api${path}`, {
      method: body ? 'POST' : 'GET',
      headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      ...options,
    })
    if (response.ok) return response
    const json = await response.json().catch(() => ({})) as { code?: string; message?: string }
    throw new ApiError(response.status, json.code ?? '', json.message ?? 'Voice control is not available.')
  }
  const call = async <T>(path: string, body?: object, options?: RequestInit) =>
    await (await request(path, body, options)).json().catch(() => ({})) as T
  return {
    config: () => call<VoiceConfig>('/config'),
    openSession: (request: SessionRequest) => call<SessionResponse>('/sessions', request),
    toolCalls: (session: string, calls: ToolCall[]) => call<ToolCallsResponse>(`/sessions/${session}/tool-calls`, { calls }),
    confirm: (session: string, confirmation: string, confirm: boolean) =>
      call<ConfirmResponse>(`/sessions/${session}/confirmations/${confirmation}`, { confirm }),
    usage: (session: string, seq: number, usage: Usage) =>
      call<{ limitReached: boolean }>(`/sessions/${session}/usage`, { seq, usage }),
    end: (session: string, durationSeconds: number, reason: string, code?: FailureCode) =>
      call<object>(`/sessions/${session}/end`, { durationSeconds, reason, code }, { keepalive: true }),
    turn: async (session: string, input: TurnInput[], signal: AbortSignal) =>
      turnEvents((await request(`/sessions/${session}/turns`, { input }, { signal })).body!),
  }
}

export type VoiceApi = ReturnType<typeof voiceApi>
