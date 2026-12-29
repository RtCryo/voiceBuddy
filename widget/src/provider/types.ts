import type { BrowserVoices } from '../../../shared/voices.ts'
import type { Recognizer } from '../speech/recognizer.ts'
import type { Connection, FailureCode, Offer, ToolCall, ToolDefinition, TurnEvent, TurnInput, Usage } from '../../../shared/types.ts'

export type ConnectionEvents = {
  state(state: 'listening' | 'speaking'): void
  /** True while the user talks, or waits for the first words of an answer. */
  userSpeaking(active: boolean): void
  /** All tool calls of one response together. */
  toolCalls(calls: ToolCall[]): void
  usage(usage: Usage): void
  /** The daily limit is reached, reported by a provider whose usage voiceBuddy measures. */
  limit(): void
  /** The conversation cannot continue. Without a message, the connection is lost. */
  error(code: FailureCode, message?: string): void
}

/** What a provider may need besides the events. */
export type ConnectionOptions = {
  /** `auto` or a language code from the settings. */
  language: string
  /** Preferred voices for a provider that speaks with the browser. */
  browserVoices?: BrowserVoices
  /** Recognition on the device, already loaded. Without it, a provider of text uses the browser's. */
  recognizer?: Recognizer
  /** Sends one turn of the open conversation. Resolves once voiceBuddy has accepted the input. */
  turn(input: TurnInput[], signal: AbortSignal): Promise<AsyncIterable<TurnEvent>>
}

/** Browser half of the provider contract. */
export interface ProviderConnection {
  /**
   * `open` sends the offer to voiceBuddy and returns the provider's answer. There is no `media` for a
   * provider that relies on the browser's speech functions, because these open the microphone.
   */
  connect(media: MediaStream | undefined, open: (offer: Offer) => Promise<Connection>): Promise<void>
  updateTools(tools: ToolDefinition[]): void
  sendToolResult(callId: string, output: unknown): void
  /** Tells the model something that happened on screen. */
  notify(text: string): void
  requestReply(): void
  close(): void
}
