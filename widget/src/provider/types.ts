import type { Connection, FailureCode, Offer, ToolCall, ToolDefinition, TurnEvent, TurnInput, Usage } from '../../../shared/types.ts'
import type { Hear } from '../speech/service-recognizer.ts'
import type { Speak } from '../speech/speaker.ts'

export type ConnectionEvents = {
  state(state: 'listening' | 'speaking'): void
  /** True while somebody seems to be speaking, or the user waits for an answer. */
  userSpeaking(active: boolean): void
  /**
   * What the user said has become a turn. `startedAt` is when it began, in the time of `performance.now()`.
   * `answer`: whether the words agree with an open review. A provider that hears itself gives no words to
   * judge and leaves it out.
   */
  said(startedAt: number, answer?: 'yes' | 'no' | 'other'): void
  /**
   * The user clearly agreed with a review or refused it, and said nothing else. Returns whether this decided
   * one. Otherwise the words are an ordinary turn.
   */
  decided(startedAt: number, confirm: boolean): boolean
  /**
   * The user seems to have said a lone "stop", or something about a review that no turn carries. `unclear`:
   * it was not a stop word, so the user has to be asked.
   */
  objected(unclear: boolean): void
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
  /** The language of the conversation, as a tag with a region. */
  language: string
  /** For a provider without speech of its own; created by the press, because browsers require that. */
  audio?: AudioContext
  /** Whether a review is open, so that a single word may be its answer. */
  awaitingAnswer(): boolean
  /** Sends sound of the open conversation to the speech service. */
  hear: Hear
  /** Gets a sentence from the speech service. */
  speak: Speak
  /** Sends one turn of the open conversation. Resolves once voiceBuddy has accepted the input. */
  turn(input: TurnInput[], signal: AbortSignal): Promise<AsyncIterable<TurnEvent>>
}

/** Browser half of the provider contract. */
export interface ProviderConnection {
  /** `open` sends the offer to voiceBuddy and returns the provider's answer. */
  connect(media: MediaStream, open: (offer: Offer) => Promise<Connection>): Promise<void>
  updateTools(tools: ToolDefinition[]): void
  sendToolResult(callId: string, output: unknown): void
  /** Tells the model something that happened on screen. */
  notify(text: string): void
  /** `silent`: the model only has to get the results. Its text is not spoken, and nobody waits for it. */
  requestReply(silent?: boolean): void
  /** Speaks a fixed sentence without the model, after what is being said or `instead` of it. Only where homeBuddy speaks. */
  say?(sentence: string, instead?: boolean): void
  /**
   * Resolves when everything the user has said until now has been reported by `userSpeaking`. Without
   * it, the reports come at once.
   */
  examined?(): Promise<void>
  /** Measures the sound of the assistant that is played, once there is any. */
  sound?(): AnalyserNode | undefined
  close(): void
}
