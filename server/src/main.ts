import { createServer } from 'node:http'
import { buildApp, staticDirs } from './app.ts'
import { tokenVerifier } from './auth.ts'
import { openDatabase } from './db.ts'
import { parseProducts, Products } from './mcp.ts'
import { createMetrics } from './metrics.ts'
import { claudeProvider } from './providers/claude.ts'
import { directFetch, openAiProvider, relayFetch } from './providers/openai.ts'
import { simulatedProvider } from './providers/simulated.ts'
import { SecretBox } from './secrets.ts'
import { SpeechService } from './speech.ts'
import { startTracing } from './tracing.ts'

const env = process.env
const stopTracing = startTracing(env.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT)
const metrics = createMetrics()
const openAi = openAiProvider(env.OPENAI_RELAY ? relayFetch(env.OPENAI_RELAY) : directFetch)
const claude = claudeProvider({ relay: env.CLAUDE_RELAY, command: env.CLAUDE_COMMAND ? [env.CLAUDE_COMMAND] : undefined })

const { app, usage } = buildApp({
  db: openDatabase(env.VOICEBUDDY_DB ?? 'voicebuddy.sqlite'),
  box: new SecretBox(env.VOICEBUDDY_SECRETS_KEY ?? ''),
  verify: tokenVerifier({
    issuer: env.AUTH_ISSUER ?? 'homebuddy-auth',
    audience: env.AUTH_AUDIENCE ?? 'voicebuddy',
    jwksUri: env.AUTH_JWKS_URI ?? 'http://auth:8080/.well-known/jwks.json',
  }),
  // The simulated provider is for local development without cost only.
  providers: env.VOICEBUDDY_SIMULATED_PROVIDER === 'true' ? [openAi, claude, simulatedProvider()] : [openAi, claude],
  products: new Products(parseProducts(env.VOICEBUDDY_PRODUCTS ?? '')),
  speech: new SpeechService(env.SPEECH_URL ?? 'http://voicebuddy-speech:8080', metrics),
  metrics,
  authUrl: env.AUTH_URL ?? 'http://auth:8080',
  staticDirs: staticDirs(),
  log: true,
})

usage.cleanup()
const daily = setInterval(() => usage.cleanup(), 24 * 60 * 60 * 1000)

// Metrics listen on a port of their own that neither Traefik nor a product proxy uses.
const metricsServer = createServer(async (request, response) => {
  if (request.url !== '/metrics') return void response.writeHead(404).end()
  response.writeHead(200, { 'Content-Type': metrics.registry.contentType })
  response.end(await metrics.registry.metrics())
})
metricsServer.listen(Number(env.METRICS_PORT ?? 8081), '0.0.0.0')
await app.listen({ port: Number(env.PORT ?? 8080), host: '0.0.0.0' })

for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(signal, async () => {
    clearInterval(daily)
    metricsServer.close()
    await app.close()
    await stopTracing()
    process.exit(0)
  })
}
