import type { Heard } from '../../shared/speech.ts'
import type {
  ConfirmResponse, Decider, FailureCode, SessionRequest, SessionResponse, ToolCall, ToolCallsResponse, TurnEvent, TurnInput, Usage, VoiceConfig,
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
  async function request(path: string, body?: object | Uint8Array<ArrayBuffer>, options: RequestInit = {}): Promise<Response> {
    const token = getToken()
    if (!token) throw new ApiError(401, 'unauthorized', 'Sign in again.')
    const sound = body instanceof Uint8Array
    const response = await send(`/voice/api${path}`, {
      method: body ? 'POST' : 'GET',
      headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': sound ? 'application/octet-stream' : 'application/json' } : {}) },
      body: sound ? body : body && JSON.stringify(body),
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
    /** `by`: who decided, if it was not a press. */
    confirm: (session: string, confirmation: string, confirm: boolean, by?: Decider) =>
      call<ConfirmResponse>(`/sessions/${session}/confirmations/${confirmation}`, { confirm, by }),
    usage: (session: string, seq: number, usage: Usage) =>
      call<{ limitReached: boolean }>(`/sessions/${session}/usage`, { seq, usage }),
    end: (session: string, durationSeconds: number, reason: string, code?: FailureCode) =>
      call<object>(`/sessions/${session}/end`, { durationSeconds, reason, code }, { keepalive: true }),
    turn: async (session: string, input: TurnInput[], signal: AbortSignal) =>
      turnEvents((await request(`/sessions/${session}/turns`, { input }, { signal })).body!),
    /** Sends a piece of the user's sound. Here an unreadable answer is a failure. */
    hear: async (session: string, piece: number, sound: Uint8Array<ArrayBuffer>, signal: AbortSignal) =>
      await (await request(`/sessions/${session}/audio?piece=${piece}`, sound, { signal })).json() as Heard,
    /** The sound of a sentence, as it is made. */
    speak: async (session: string, text: string, signal: AbortSignal) =>
      (await request(`/sessions/${session}/speech`, { text }, { signal })).body!,
  }
}

export type VoiceApi = ReturnType<typeof voiceApi>
