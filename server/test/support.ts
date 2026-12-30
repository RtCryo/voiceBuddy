import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { createMcpHandler, fromJsonSchema, McpServer } from '@modelcontextprotocol/server'
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose'
import { buildApp, type Dependencies } from '../src/app.ts'
import { tokenVerifier } from '../src/auth.ts'
import { openDatabase } from '../src/db.ts'
import { Products } from '../src/mcp.ts'
import { createMetrics } from '../src/metrics.ts'
import type { SessionConfig } from '../src/providers/types.ts'
import { simulatedProvider } from '../src/providers/simulated.ts'
import { SecretBox } from '../src/secrets.ts'
import { SpeechService } from '../src/speech.ts'

const { publicKey, privateKey } = await generateKeyPair('RS256')
const keys = createLocalJWKSet({ keys: [{ ...await exportJWK(publicKey), kid: 'test', alg: 'RS256' }] })
export const verify = tokenVerifier({ issuer: 'homebuddy-auth', audience: 'voicebuddy', keys })

export const token = (sub = 'account-1', audience: string[] = ['voicebuddy', 'calendarbuddy'], expires = '1h') =>
  new SignJWT({ email: `${sub}@example.test` }).setProtectedHeader({ alg: 'RS256', kid: 'test' })
    .setIssuer('homebuddy-auth').setSubject(sub).setAudience(audience).setIssuedAt().setExpirationTime(expires)
    .sign(privateKey)

export type FakeTool = {
  name: string
  readOnly?: boolean
  confirmation?: string
  kind?: string
  destructive?: boolean
  run?: (args: Record<string, unknown>) => unknown | Promise<unknown>
}

/** A product with an MCP endpoint, like the real ones: stateless and behind a bearer token. */
export async function fakeProduct(tools: FakeTool[]) {
  const calls: { name: string; args: Record<string, unknown> }[] = []
  const state = { status: 0, seenTokens: [] as string[] }
  const handler = createMcpHandler(() => {
    const server = new McpServer({ name: 'fake', version: '1' })
    for (const tool of tools) {
      server.registerTool(tool.name, {
        description: `Does ${tool.name}`,
        inputSchema: fromJsonSchema({ type: 'object', properties: { id: { type: 'number' }, title: { type: 'string' } }, additionalProperties: false }),
        annotations: { readOnlyHint: tool.readOnly ?? false, destructiveHint: tool.destructive ?? tool.name.startsWith('delete') },
        _meta: {
          ...(tool.confirmation ? { 'homebuddy/confirmation': tool.confirmation } : {}),
          ...(tool.kind ? { 'homebuddy/confirmation-kind': tool.kind } : {}),
        },
      }, async (args: unknown) => {
        calls.push({ name: tool.name, args: args as Record<string, unknown> })
        const result = await (tool.run?.(args as Record<string, unknown>) ?? { ok: tool.name })
        if (result instanceof Error) return { isError: true, content: [{ type: 'text' as const, text: result.message }] }
        return { content: [{ type: 'text' as const, text: JSON.stringify(result) }], structuredContent: result as Record<string, unknown> }
      })
    }
    return server
  })
  const http: Server = createServer(async (request, response) => {
    const authorization = request.headers.authorization
    if (authorization) state.seenTokens.push(authorization)
    if (state.status || !authorization) return void response.writeHead(state.status || 401).end()
    const chunks: Buffer[] = []
    for await (const chunk of request) chunks.push(chunk as Buffer)
    const answer = await handler.fetch(new Request(`http://localhost${request.url}`, {
      method: request.method,
      headers: request.headers as Record<string, string>,
      body: chunks.length ? Buffer.concat(chunks) : undefined,
    }))
    response.writeHead(answer.status, Object.fromEntries(answer.headers))
    response.end(Buffer.from(await answer.arrayBuffer()))
  })
  await new Promise<void>((resolve) => http.listen(0, '127.0.0.1', resolve))
  return {
    url: `http://127.0.0.1:${(http.address() as AddressInfo).port}/mcp`,
    calls,
    state,
    close: () => new Promise((resolve) => http.close(resolve)),
  }
}

export const calendarTools = (): FakeTool[] => [
  { name: 'get_context', readOnly: true, run: () => ({ today: '2026-12-27' }) },
  { name: 'find_appointments', readOnly: true },
  { name: 'create_appointment', confirmation: 'none' },
  { name: 'undeclared_change' },
  { name: 'delete_appointments', confirmation: 'preview_delete_appointments' },
  {
    name: 'preview_delete_appointments', readOnly: true,
    run: (args) => ({ title: 'Delete appointment', items: [{ text: `Dentist ${args.id}` }], arguments: { id: args.id, title: 'v7' } }),
  },
]

/** The speech service, without engines. `state` decides how it answers. */
export async function fakeSpeech() {
  const requests: { method: string; url: string; body: Buffer }[] = []
  const state = {
    status: 200,
    heard: { examined: 1, open: false, texts: [] } as object,
    /** Sentences whose client went away before their end. */
    cancelled: 0,
    /** Pieces of sound per sentence. The last one waits for `finish` when it is set. */
    finish: undefined as Promise<void> | undefined,
  }
  const http = createServer(async (request, response) => {
    const chunks: Buffer[] = []
    try { for await (const chunk of request) chunks.push(chunk as Buffer) } catch { return }
    requests.push({ method: request.method!, url: request.url!, body: Buffer.concat(chunks) })
    if (state.status !== 200) return void response.writeHead(state.status).end('{}')
    if (request.url !== '/speech') return void response.end(JSON.stringify(request.method === 'POST' ? state.heard : {}))
    response.on('close', () => { if (!response.writableFinished) state.cancelled++ })
    response.write(Buffer.from([1, 0]))
    await state.finish
    response.end(Buffer.from([2, 0]))
  })
  await new Promise<void>((resolve) => http.listen(0, '127.0.0.1', resolve))
  return {
    url: `http://127.0.0.1:${(http.address() as AddressInfo).port}`,
    requests,
    state,
    of: (path: string) => requests.filter((request) => request.url.startsWith(path)),
    close: () => new Promise((resolve) => { http.close(resolve); http.closeAllConnections() }),
  }
}

export async function testApp(products: Record<string, string>, extra: Partial<Dependencies> = {}) {
  const opened: SessionConfig[] = []
  const db = openDatabase(':memory:')
  const metrics = extra.metrics ?? createMetrics()
  const built = buildApp({
    db,
    box: new SecretBox('a-test-secret-of-enough-length'),
    verify,
    providers: [simulatedProvider(opened)],
    products: new Products(new Map(Object.entries(products)), 500),
    speech: new SpeechService('http://127.0.0.1:1', metrics),
    metrics,
    authUrl: 'http://127.0.0.1:1',
    ...extra,
  })
  await built.app.ready()
  const request = async (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: object, bearer?: string | null) => {
    const response = await built.app.inject({
      method, url, payload,
      headers: bearer === null ? {} : { authorization: `Bearer ${bearer ?? await token()}` },
    })
    return { status: response.statusCode, body: response.body ? response.json() : undefined, raw: response.body }
  }
  return { ...built, db, opened, request }
}
