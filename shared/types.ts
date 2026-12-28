// Types shared by the server, the widget, and the settings UI.

export type JsonSchema = Record<string, unknown>

export type ToolDefinition = { name: string; description: string; parameters: JsonSchema }

export type ToolCall = { callId: string; name: string; arguments: string }

export type ToolCallResult = { callId: string; output: unknown }

export type Confirmation = {
  id: string
  title: string
  items: { text: string; details?: string }[]
  danger: boolean
  expiresInSeconds: number
}

export type ToolCallsResponse = {
  results: ToolCallResult[]
  tools?: ToolDefinition[]
  confirmation?: Confirmation
  changed: string[]
}

export type ConfirmResponse = {
  outcome: 'done' | 'cancelled'
  results: { ok: boolean; output: unknown }[]
  changed: string[]
}

/** Tokens of one response, normalized across providers. Input counts include the cached ones. */
export type Usage = {
  audioIn: number
  textIn: number
  audioCached: number
  textCached: number
  audioOut: number
  textOut: number
}

export type Connection =
  | { type: 'webrtc-sdp'; sdp: string }
  | { type: 'simulated-token'; token: string }

export type Offer = { type: 'webrtc-sdp'; sdp: string } | { type: 'simulated-token' }

export type VoiceConfig = {
  enabled: boolean
  configured: boolean
  limitReached: boolean
  provider: string
  providerName: string
  silenceTimeoutSeconds: number
  maxDurationSeconds: number
}

export type PageAction = { name: string; description: string; parameters: JsonSchema }

export type SessionRequest = {
  product: string
  contract: number
  page?: unknown
  pageActions?: PageAction[]
  offer: Offer
}

export type SessionResponse = { sessionId: string; provider: string; connection: Connection }

/** Tools that voiceBuddy adds to every conversation and that the widget runs itself. */
export const END_TOOL = 'end_conversation'
export const CANCEL_TOOL = 'cancel_actions'

export type Settings = {
  version: number
  enabled: boolean
  provider: string
  model: string
  voice: string
  language: string
  silenceTimeoutSeconds: number
  maxDurationSeconds: number
  dailyLimitUsd: number
  timeZone: string
  changedBy: string | null
  changedAt: string | null
}

export type Price = {
  audioIn: number
  audioCached: number
  audioOut: number
  textIn: number
  textCached: number
  textOut: number
}

export type SettingsView = {
  settings: Settings
  providers: {
    id: string
    name: string
    models: string[]
    voices: string[]
    key: { set: boolean; last4: string | null }
    prices: Record<string, Price>
  }[]
  products: { name: string; enabled: boolean; reachable: boolean }[]
}

export type UsageView = {
  todayUsd: number
  monthUsd: number
  dailyLimitUsd: number
  days: { day: string; product: string; usd: number; conversations: number }[]
}
