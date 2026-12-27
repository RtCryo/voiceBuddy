import type { Connection, Offer, Price, ToolDefinition } from '../../../shared/types.ts'

export type SessionConfig = {
  model: string
  voice: string
  instructions: string
  tools: ToolDefinition[]
  safetyId: string
}

/** Server half of the provider contract. The browser half lives in the widget. */
export interface ProviderAdapter {
  readonly id: string
  readonly name: string
  readonly connectionType: Offer['type']
  models(): string[]
  voices(): string[]
  defaultPrices(): Record<string, Price>
  /** Resolves when the provider accepts the key and the model; throws ProviderError otherwise. */
  testKey(key: string, model: string): Promise<void>
  openSession(config: SessionConfig, offer: Offer, key: string): Promise<Connection>
}

/** A failure reported to the user. Its message never contains a key. */
export class ProviderError extends Error {}
