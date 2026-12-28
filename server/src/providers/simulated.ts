import { randomUUID } from 'node:crypto'
import { type ProviderAdapter, ProviderError, type SessionConfig } from './types.ts'

/**
 * A provider without cost and with another connection type (a short-lived token). It proves that the
 * contract does not depend on OpenAI and drives the UI tests. It is not offered in production.
 */
export function simulatedProvider(opened: SessionConfig[] = []): ProviderAdapter {
  const price = { audioIn: 10, audioCached: 1, audioOut: 20, textIn: 1, textCached: 0.1, textOut: 2 }
  return {
    id: 'simulated',
    name: 'Simulated provider',
    connectionType: 'simulated-token',
    speech: 'provider',
    credential: { name: 'API key', instruction: 'Any text of at least 8 characters works.', url: '' },
    models: () => ['simulated-1'],
    voices: () => ['plain'],
    defaultPrices: () => ({ 'simulated-1': price }),
    async testKey(key) {
      if (key.startsWith('bad')) throw new ProviderError('The simulated provider rejected the API key')
    },
    async openSession(config, offer) {
      if (offer.type !== 'simulated-token') throw new ProviderError('The simulated provider needs a token offer')
      opened.push(config)
      return { type: 'simulated-token', token: randomUUID() }
    },
  }
}
