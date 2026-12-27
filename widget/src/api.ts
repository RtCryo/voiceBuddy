import type {
  ConfirmResponse, SessionRequest, SessionResponse, ToolCall, ToolCallsResponse, Usage, VoiceConfig,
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

/** The voice API on the product's own origin. The token goes nowhere else. */
export function voiceApi(getToken: () => string | null | undefined, send: typeof fetch = (...args) => fetch(...args)) {
  async function call<T>(path: string, body?: object, keepalive = false): Promise<T> {
    const token = getToken()
    if (!token) throw new ApiError(401, 'unauthorized', 'Sign in again.')
    const response = await send(`/voice/api${path}`, {
      method: body ? 'POST' : 'GET',
      headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      keepalive,
    })
    const json = await response.json().catch(() => ({})) as { code?: string; message?: string }
    if (!response.ok) throw new ApiError(response.status, json.code ?? '', json.message ?? 'Voice control is not available.')
    return json as T
  }
  return {
    config: () => call<VoiceConfig>('/config'),
    openSession: (request: SessionRequest) => call<SessionResponse>('/sessions', request),
    toolCalls: (session: string, calls: ToolCall[]) => call<ToolCallsResponse>(`/sessions/${session}/tool-calls`, { calls }),
    confirm: (session: string, confirmation: string, confirm: boolean) =>
      call<ConfirmResponse>(`/sessions/${session}/confirmations/${confirmation}`, { confirm }),
    usage: (session: string, seq: number, usage: Usage) =>
      call<{ limitReached: boolean }>(`/sessions/${session}/usage`, { seq, usage }),
    end: (session: string, durationSeconds: number, reason: string) =>
      call<object>(`/sessions/${session}/end`, { durationSeconds, reason }, true),
  }
}

export type VoiceApi = ReturnType<typeof voiceApi>
