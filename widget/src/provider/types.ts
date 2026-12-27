import type { Connection, Offer, ToolCall, ToolDefinition, Usage } from '../../../shared/types.ts'

export type ConnectionEvents = {
  state(state: 'listening' | 'speaking'): void
  /** True while the user talks. */
  userSpeaking(active: boolean): void
  /** All tool calls of one response together. */
  toolCalls(calls: ToolCall[]): void
  usage(usage: Usage): void
  /** The connection is lost; the conversation cannot continue. */
  error(): void
}

/** Browser half of the provider contract. */
export interface ProviderConnection {
  /** `open` sends the offer to voiceBuddy and returns the provider's answer. */
  connect(media: MediaStream, open: (offer: Offer) => Promise<Connection>): Promise<void>
  updateTools(tools: ToolDefinition[]): void
  sendToolResult(callId: string, output: unknown): void
  /** Tells the model something that happened on screen. */
  notify(text: string): void
  requestReply(): void
  close(): void
}
