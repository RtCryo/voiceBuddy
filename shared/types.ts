// Types shared by the server, the widget, and the settings UI.

import type { BrowserVoices } from './voices.ts'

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
  | { type: 'text-turns' }

/** `language` is the language the browser recognizes, as a BCP 47 tag such as `de-DE`. */
export type Offer =
  | { type: 'webrtc-sdp'; sdp: string }
  | { type: 'simulated-token' }
  | { type: 'text-turns'; language: string }

/** What the widget sends to a provider whose model voiceBuddy calls. */
export type TurnInput =
  | { type: 'text'; text: string }
  | { type: 'result'; callId: string; output: unknown }
  /** Something that happened on screen. */
  | { type: 'note'; text: string }

export type TurnEvent =
  | { type: 'text'; text: string }
  | { type: 'done'; calls: ToolCall[]; limitReached: boolean }
  | { type: 'error'; message: string }

/** Whether the provider hears and speaks itself or relies on the speech functions of the browser. */
export type Speech = 'provider' | 'browser'

/** `realtime`: one model hears, understands, and speaks. `composed`: three steps, set separately. */
export type Mode = 'realtime' | 'composed'
/** How speech becomes text in the composed mode: by the browser, or by TinyASR on the device. */
export type Recognition = 'browser' | 'tinyasr'

export type RealtimeSettings = { provider: string; model: string; voice: string }
export type ComposedSettings = { recognition: Recognition; assistant: string; model: string; speech: 'browser' }

/** What a provider signs in with, and how to get it. */
export type Credential = { name: string; instruction: string; url: string }

export type VoiceConfig = {
  enabled: boolean
  configured: boolean
  limitReached: boolean
  provider: string
  providerName: string
  speech: Speech
  /** For a provider with `speech: 'browser'`. */
  recognition: Recognition
  /** `auto` or a language code. */
  language: string
  /** For a provider with `speech: 'browser'`. */
  browserVoices: BrowserVoices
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
  mode: Mode
  /** Both modes are kept, so switching loses nothing. */
  realtime: RealtimeSettings
  composed: ComposedSettings
  /** Preferred voices of the browsers, used by a provider with `speech: 'browser'`. */
  browserVoices: BrowserVoices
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
    speech: Speech
    credential: Credential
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

/**
 * Why a conversation failed in the browser. The server logs only these codes, never other text.
 * The first five are the names that browsers use for errors of speech recognition.
 */
export const FAILURE_CODES = [
  'not-allowed', 'service-not-allowed', 'audio-capture', 'language-not-supported', 'network',
  'no-voice', 'speech-failed', 'model-unavailable', 'recognition-slow', 'turn-refused', 'turn-failed', 'turn-lost', 'connection-lost',
] as const
export type FailureCode = typeof FAILURE_CODES[number]
