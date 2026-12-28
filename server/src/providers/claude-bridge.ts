import { randomUUID } from 'node:crypto'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { type AddressInfo, connect } from 'node:net'
import type { ToolDefinition } from '../../../shared/types.ts'

const HOST = 'api.anthropic.com:443'
const REFRESH_MS = 2000

type Rpc = { id?: string | number; method: string; params?: Record<string, unknown> }

/** The tools of one conversation, as Claude Code sees them. */
export class ToolSet {
  #tools: ToolDefinition[]
  #listed?: () => void
  /** Claude Code's open stream for notifications. */
  stream?: ServerResponse
  readonly #run: (callId: string) => Promise<unknown>

  constructor(tools: ToolDefinition[], run: (callId: string) => Promise<unknown>) {
    this.#tools = tools
    this.#run = run
  }

  /** Replaces the tools and waits until Claude Code has read the new list. */
  async replace(tools: ToolDefinition[]) {
    if (JSON.stringify(tools) === JSON.stringify(this.#tools)) return
    this.#tools = tools
    if (!this.stream) return
    const listed = new Promise<void>((resolve) => { this.#listed = resolve })
    this.stream.write(`data: ${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/tools/list_changed' })}\n\n`)
    let timer: ReturnType<typeof setTimeout>
    await Promise.race([listed, new Promise((resolve) => { timer = setTimeout(resolve, REFRESH_MS) })])
    clearTimeout(timer!)
  }

  async answer({ method, params }: Rpc): Promise<object | undefined> {
    switch (method) {
      case 'initialize': return {
        protocolVersion: '2025-06-18', capabilities: { tools: { listChanged: true } },
        serverInfo: { name: 'voicebuddy', version: '1' },
      }
      case 'ping': return {}
      case 'tools/list': {
        // The caller sends the list before a waiting `replace` goes on.
        const listed = this.#listed
        if (listed) setTimeout(listed)
        return {
          tools: this.#tools.map(({ name, description, parameters }) => ({
            name, description, inputSchema: parameters,
            // Without this, Claude Code writes a long result to a file.
            _meta: { 'anthropic/maxResultSizeChars': 500_000 },
          })),
        }
      }
      case 'tools/call': {
        const callId = (params?._meta as Record<string, unknown> | undefined)?.['claudecode/toolUseId']
        const output = typeof callId === 'string' ? await this.#run(callId) : { error: 'Unknown call.' }
        return { content: [{ type: 'text', text: JSON.stringify(output ?? null) }] }
      }
    }
  }
}

/**
 * What Claude Code reaches on the loopback interface: the tools of its conversation as an MCP
 * endpoint, and a proxy that leads to the egress relay and to no other host than Claude's API.
 * TLS passes through, so Claude Code verifies the certificate itself.
 */
export class ClaudeBridge {
  readonly #sets = new Map<string, ToolSet>()
  readonly #server = createServer((request, response) => void this.#handle(request, response))
  readonly #relay?: string
  readonly #started: Promise<string>

  constructor(relay?: string) {
    this.#relay = relay
    this.#server.on('connect', (request, socket, head: Buffer) => {
      if (!relay || request.url !== HOST) return void socket.end('HTTP/1.1 403 Forbidden\r\n\r\n')
      const [host, port] = relay.split(':')
      const upstream = connect(Number(port), host!, () => {
        socket.write('HTTP/1.1 200 Connection Established\r\n\r\n')
        upstream.write(head)
        upstream.pipe(socket).pipe(upstream)
      })
      upstream.on('error', () => socket.destroy())
      upstream.on('close', () => socket.destroy())
      socket.on('error', () => upstream.destroy())
      socket.on('close', () => upstream.destroy())
    })
    this.#started = new Promise((resolve) => {
      this.#server.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${(this.#server.address() as AddressInfo).port}`))
    })
    this.#server.unref()
  }

  /** The proxy's address, or undefined for direct connections (local development). */
  async proxy() {
    return this.#relay ? this.#started : undefined
  }

  async add(tools: ToolSet) {
    const id = randomUUID()
    this.#sets.set(id, tools)
    return { url: `${await this.#started}/${id}`, remove: () => { this.#sets.delete(id); tools.stream?.end() } }
  }

  async #handle(request: IncomingMessage, response: ServerResponse) {
    const tools = this.#sets.get(request.url?.slice(1) ?? '')
    if (!tools) return void response.writeHead(404).end()
    if (request.method === 'GET') {
      response.writeHead(200, { 'Content-Type': 'text/event-stream' }).flushHeaders()
      tools.stream = response
      return
    }
    if (request.method !== 'POST') return void response.writeHead(405).end()
    try {
      let body = ''
      for await (const chunk of request.setEncoding('utf8')) body += chunk
      const rpc = JSON.parse(body) as Rpc
      if (rpc.id === undefined) return void response.writeHead(202).end()
      const result = await tools.answer(rpc)
      response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({
        jsonrpc: '2.0', id: rpc.id, ...(result ? { result } : { error: { code: -32601, message: 'Unknown method' } }),
      }))
    } catch {
      response.destroy()
    }
  }
}
