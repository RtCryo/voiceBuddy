import { context, propagation, SpanStatusCode, trace } from '@opentelemetry/api'
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http'
import { resourceFromAttributes } from '@opentelemetry/resources'
import { BatchSpanProcessor, NodeTracerProvider } from '@opentelemetry/sdk-trace-node'

/** Exports spans only when the deployment sets an endpoint (root capability homebuddy-tracing). */
export function startTracing(endpoint: string | undefined): () => Promise<void> {
  if (!endpoint) return async () => {}
  const provider = new NodeTracerProvider({
    resource: resourceFromAttributes({ 'service.name': 'voicebuddy-app', 'service.namespace': 'voicebuddy' }),
    spanProcessors: [new BatchSpanProcessor(new OTLPTraceExporter({ url: endpoint }))],
  })
  provider.register()
  return () => provider.shutdown()
}

/**
 * Runs `work` in a span. Span names and attributes must never hold arguments, results, tokens, or
 * other content.
 */
export function span<T>(name: string, attributes: Record<string, string>, work: () => Promise<T>,
  incoming?: Record<string, unknown>): Promise<T> {
  const parent = incoming ? propagation.extract(context.active(), incoming) : context.active()
  return trace.getTracer('voicebuddy').startActiveSpan(name, { attributes }, parent, async (active) => {
    try {
      return await work()
    } catch (error) {
      active.setStatus({ code: SpanStatusCode.ERROR })
      throw error
    } finally {
      active.end()
    }
  })
}

export function traceHeaders(): Record<string, string> {
  const headers: Record<string, string> = {}
  propagation.inject(context.active(), headers)
  return headers
}

export const traceId = () => trace.getActiveSpan()?.spanContext().traceId
