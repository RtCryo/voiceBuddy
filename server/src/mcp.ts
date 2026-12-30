import { Client, SdkHttpError, StreamableHTTPClientTransport, UnauthorizedError } from '@modelcontextprotocol/client'
import type { JsonSchema } from '../../shared/types.ts'
import { traceHeaders } from './tracing.ts'

export type ProductTool = {
  name: string
  description: string
  inputSchema: JsonSchema
  readOnly: boolean
  destructive: boolean
  /** `none`, the name of the preview tool, or undefined when the product did not declare it. */
  confirmation: string | undefined
  /** The product declares that the user may also confirm by voice, or by letting the time pass. */
  review: boolean
}

export class ProductUnauthorized extends Error {}
export class ProductUnavailable extends Error {}
export class ProductTimeout extends Error {}

const LIST_TTL_MS = 60_000

/** The registry comes from the deployment only: the user's token is sent to these addresses. */
export function parseProducts(value: string): Map<string, string> {
  const products = new Map<string, string>()
  for (const entry of value.split(',').map((part) => part.trim()).filter(Boolean)) {
    const match = /^([a-z0-9]+)=(https?:\/\/\S+)$/.exec(entry)
    if (!match) throw new Error(`Invalid product entry: ${entry}`)
    products.set(match[1]!, match[2]!)
  }
  return products
}

export class Products {
  readonly urls: Map<string, string>
  readonly #timeout: number
  readonly #lists = new Map<string, { at: number; tools: ProductTool[] }>()

  constructor(urls: Map<string, string>, timeoutMs = 10_000) {
    this.urls = urls
    this.#timeout = timeoutMs
  }

  async #connected<T>(product: string, token: string, work: (client: Client) => Promise<T>): Promise<T> {
    const url = this.urls.get(product)
    if (!url) throw new ProductUnavailable()
    const client = new Client({ name: 'voicebuddy', version: '1' })
    try {
      await client.connect(new StreamableHTTPClientTransport(new URL(url), {
        requestInit: { headers: { Authorization: `Bearer ${token}`, ...traceHeaders() } },
      }), { timeout: this.#timeout })
      return await work(client)
    } catch (error) {
      if (error instanceof UnauthorizedError || (error instanceof SdkHttpError && error.status === 401))
        throw new ProductUnauthorized()
      if ((error as { code?: unknown }).code === 'REQUEST_TIMEOUT') throw new ProductTimeout()
      throw new ProductUnavailable()
    } finally {
      await client.close().catch(() => {})
    }
  }

  async tools(product: string, token: string): Promise<ProductTool[]> {
    const cached = this.#lists.get(product)
    if (cached && Date.now() - cached.at < LIST_TTL_MS) return cached.tools
    const listed = await this.#connected(product, token, (client) => client.listTools(undefined, { timeout: this.#timeout }))
    const tools = listed.tools.map((tool): ProductTool => {
      const confirmation = tool._meta?.['homebuddy/confirmation']
      return {
        name: tool.name,
        description: tool.description ?? '',
        inputSchema: tool.inputSchema as JsonSchema,
        readOnly: tool.annotations?.readOnlyHint === true,
        destructive: tool.annotations?.destructiveHint === true,
        confirmation: typeof confirmation === 'string' ? confirmation : undefined,
        review: tool._meta?.['homebuddy/confirmation-kind'] === 'review',
      }
    })
    this.#lists.set(product, { at: Date.now(), tools })
    return tools
  }

  /** Calls one tool. A tool error is returned, not thrown. */
  async call(product: string, name: string, args: Record<string, unknown>, token: string) {
    const result = await this.#connected(product, token, (client) =>
      client.callTool({ name, arguments: args }, { timeout: this.#timeout }))
    const text = (result.content ?? []).map((part) => (part.type === 'text' ? part.text : '')).join('\n')
    return { isError: result.isError === true, data: result.isError ? { error: text } : result.structuredContent ?? text }
  }

  /** Any HTTP answer, normally 401, means reachable. No token is sent outside a conversation. */
  async reachable(product: string): Promise<boolean> {
    try {
      await fetch(this.urls.get(product)!, { method: 'POST', signal: AbortSignal.timeout(2000) })
      return true
    } catch {
      return false
    }
  }
}
