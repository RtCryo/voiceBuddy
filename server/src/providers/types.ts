import type {
  Connection, Credential, Offer, Price, Speech, ToolCall, ToolDefinition, TurnInput, Usage,
} from '../../../shared/types.ts'

export type SessionConfig = {
  model: string
  voice: string
  instructions: string
  tools: ToolDefinition[]
  safetyId: string
  /** The language of the answers: `auto`, a code, or a tag such as `de-DE`. */
  language: string
}

export type TurnOutput =
  | { type: 'text'; text: string }
  | { type: 'usage'; usage: Usage }
  /** All tool calls of the answer together. The turn ends with them. */
  | { type: 'calls'; calls: ToolCall[] }

/** A conversation whose model voiceBuddy calls. Its text exists only in memory. */
export interface TextConversation {
  /** Tool calls whose results the model is waiting for. */
  readonly outstanding: ReadonlySet<string>
  /**
   * Answers one turn with exactly `tools` available. After an abort it still yields the usage and
   * ends without an error. One turn runs at a time.
   */
  respond(input: TurnInput[], tools: ToolDefinition[], signal: AbortSignal): AsyncIterable<TurnOutput>
  close(): void
}

/** Server half of the provider contract. The browser half lives in the widget. */
export interface ProviderAdapter {
  readonly id: string
  readonly name: string
  readonly connectionType: Offer['type']
  readonly speech: Speech
  readonly credential: Credential
  models(): string[]
  voices(): string[]
  defaultPrices(): Record<string, Price>
  /** Resolves when the provider accepts the key and the model; throws ProviderError otherwise. */
  testKey(key: string, model: string): Promise<void>
  openSession(config: SessionConfig, offer: Offer, key: string): Promise<Connection>
  /** Only for providers with the connection type `text-turns`. */
  openConversation?(config: SessionConfig, key: string): TextConversation
}

/** A failure reported to the user. Its message never contains a key. */
export class ProviderError extends Error {}
