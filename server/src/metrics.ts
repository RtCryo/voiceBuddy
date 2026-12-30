import { Counter, collectDefaultMetrics, Histogram, Registry } from 'prom-client'

/** Labels come from fixed sets or the product registry, never from accounts or content. */
export function createMetrics() {
  const registry = new Registry()
  collectDefaultMetrics({ register: registry })
  const counter = <T extends string>(name: string, help: string, labelNames: T[]) =>
    new Counter<T>({ name: `voicebuddy_${name}`, help, labelNames, registers: [registry] })
  return {
    registry,
    sessions: counter('sessions_total', 'Conversations opened', ['product', 'provider']),
    sessionEnds: counter('session_ends_total', 'Conversations ended', ['product', 'provider', 'reason']),
    tokens: counter('tokens_total', 'Tokens by kind', ['provider', 'kind']),
    cost: counter('cost_usd_total', 'Estimated cost in USD', ['provider', 'product']),
    toolCalls: counter('tool_calls_total', 'Tool calls by outcome', ['product', 'outcome']),
    confirmations: counter('confirmations_total', 'Confirmations by decision and who decided', ['decision', 'by']),
    providerErrors: counter('provider_errors_total', 'Failed provider requests', ['provider']),
    speechRequests: counter('speech_requests_total', 'Work of the speech service by outcome', ['operation', 'outcome']),
    speechSeconds: new Histogram({
      name: 'voicebuddy_speech_seconds', help: 'Time from the end of a phrase to its text, and from a request to the first sound',
      labelNames: ['operation'], buckets: [0.1, 0.25, 0.5, 1, 1.5, 2.5, 5, 10], registers: [registry],
    }),
    connectSeconds: new Histogram({
      name: 'voicebuddy_session_open_seconds', help: 'Time to open a provider session',
      labelNames: ['provider'], buckets: [0.25, 0.5, 1, 2, 5, 10, 20], registers: [registry],
    }),
  }
}

export type Metrics = ReturnType<typeof createMetrics>
