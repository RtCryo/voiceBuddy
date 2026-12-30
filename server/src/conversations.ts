import { randomUUID } from 'node:crypto'
import {
  CANCEL_TOOL, type Confirmation, type ConfirmResponse, END_TOOL, type PageAction, type ToolCall,
  type ToolCallResult, type ToolCallsResponse, type ToolDefinition,
} from '../../shared/types.ts'
import type { Metrics } from './metrics.ts'
import { type Products, type ProductTool, ProductTimeout, ProductUnauthorized, ProductUnavailable } from './mcp.ts'
import type { TextConversation } from './providers/types.ts'
import type { SpeechSession } from './speech.ts'
import { span } from './tracing.ts'

export const CONFIRMATION_SECONDS = 60
const MAX_LOADED_TOOLS = 40
const OPEN_PRODUCT = 'open_product'
export const RESERVED_TOOLS = [OPEN_PRODUCT, END_TOOL, CANCEL_TOOL]

type Loaded = { tools: ProductTool[]; context: unknown; used: number }
type Pending = {
  id: string
  expiresAt: number
  actions: { product: string; tool: string; args: Record<string, unknown> }[]
}
type Preview = { title: string; items: Confirmation['items']; arguments: Record<string, unknown>; danger: boolean }
type Outcome = { output: unknown; toolsChanged?: boolean; changed?: string; preview?: Preview & { product: string; tool: string } }

export type Conversation = {
  id: string
  account: string
  product: string
  provider: string
  model: string
  openedAt: number
  seen: number
  pageActions: PageAction[]
  loaded: Map<string, Loaded>
  available: string[]
  unavailable: string[]
  calls: Map<string, Promise<Outcome>>
  pending?: Pending
  queue: Promise<unknown>
  /** voiceBuddy calls the model and measures the usage itself. */
  textTurns: boolean
  /** Holds the conversation's words. Gone once the conversation has ended. */
  text?: TextConversation
  /** Hears and speaks for `text`, and ends together with it. */
  speech?: SpeechSession
  textTimer?: ReturnType<typeof setTimeout>
  turn?: { controller: AbortController; done: Promise<void> }
  turns: number
}

const visible = (tools: ProductTool[]) => {
  const names = new Set(tools.map((tool) => tool.name))
  const previews = new Set(tools.map((tool) => tool.confirmation).filter((name) => name && name !== 'none'))
  return tools.filter((tool) => !previews.has(tool.name)
    && (tool.readOnly || tool.confirmation === 'none' || (tool.confirmation !== undefined && names.has(tool.confirmation))))
}

function asPreview(data: unknown, danger: boolean): Preview | null {
  const source = data as { title?: unknown; items?: unknown; arguments?: unknown } | null
  if (typeof source?.title !== 'string' || !Array.isArray(source.items) || typeof source.arguments !== 'object' || !source.arguments)
    return null
  const items = source.items.map((item: unknown) => typeof item === 'string'
    ? { text: item }
    : { text: String((item as { text?: unknown }).text ?? ''), details: (item as { details?: string }).details })
  return { title: source.title, items, arguments: source.arguments as Record<string, unknown>, danger }
}

export class Conversations {
  readonly #map = new Map<string, Conversation>()
  readonly #products: Products
  readonly #metrics: Metrics
  readonly #enabled: (product: string) => boolean
  readonly #now: () => number

  constructor(products: Products, metrics: Metrics, enabled: (product: string) => boolean, now = Date.now) {
    this.#products = products
    this.#metrics = metrics
    this.#enabled = enabled
    this.#now = now
  }

  /** Prepares a conversation: the current product's tools and context, and the list of the others. */
  async prepare(input: {
    account: string; product: string; provider: string; model: string; pageActions: PageAction[]
  }, token: string): Promise<Conversation> {
    const conversation: Conversation = {
      ...input, id: randomUUID(), openedAt: this.#now(), seen: this.#now(),
      loaded: new Map(), available: [], unavailable: [], calls: new Map(), queue: Promise.resolve(),
      textTurns: false, turns: 0,
    }
    await Promise.all([...this.#products.urls.keys()].filter((name) => this.#enabled(name)).map(async (name) => {
      try {
        if (name === input.product) await this.#load(conversation, name, token)
        else {
          await this.#products.tools(name, token)
          conversation.available.push(name)
        }
      } catch (error) {
        // A product that refuses this token is not permitted for this user.
        if (error instanceof ProductUnauthorized) {
          if (name === input.product) throw error
          return
        }
        if (name === input.product) conversation.unavailable.push(name)
      }
    }))
    conversation.available.sort()
    return conversation
  }

  add(conversation: Conversation) {
    for (const [id, other] of this.#map) if (this.#now() - other.seen > 3_900_000) this.#map.delete(id)
    this.#map.set(conversation.id, conversation)
  }

  /** The conversation, only for the account that opened it. */
  get(id: string, account: string): Conversation | undefined {
    const conversation = this.#map.get(id)
    if (conversation?.account !== account) return undefined
    conversation.seen = this.#now()
    return conversation
  }

  /** Keeps the conversation's words until `forget`, or until `seconds` have passed. */
  keepText(conversation: Conversation, text: TextConversation, speech: SpeechSession, seconds: number) {
    conversation.textTurns = true
    conversation.text = text
    conversation.speech = speech
    conversation.textTimer = setTimeout(() => this.forget(conversation), seconds * 1000)
    conversation.textTimer.unref()
  }

  /** Discards the words. The record stays, so that late reports still find it. */
  forget(conversation: Conversation) {
    clearTimeout(conversation.textTimer)
    conversation.turn?.controller.abort()
    conversation.text?.close()
    conversation.text = undefined
    conversation.speech?.close()
    conversation.speech = undefined
  }

  forgetAll() {
    for (const conversation of this.#map.values()) this.forget(conversation)
  }

  contexts(conversation: Conversation) {
    return [...conversation.loaded].map(([product, loaded]) => ({ product, context: loaded.context }))
  }

  tools(conversation: Conversation): ToolDefinition[] {
    const result: ToolDefinition[] = [...conversation.pageActions]
      .map(({ name, description, parameters }) => ({ name, description, parameters }))
    for (const [product, loaded] of conversation.loaded) {
      for (const tool of visible(loaded.tools)) {
        // The model sees the parameters of the preview; the real tool gets what the preview bound.
        const preview = loaded.tools.find((other) => other.name === tool.confirmation)
        result.push({
          name: `${product}__${tool.name}`,
          description: tool.description,
          parameters: (preview ?? tool).inputSchema,
        })
      }
    }
    const others = conversation.available.filter((name) => !conversation.loaded.has(name))
    const empty = { type: 'object', properties: {}, required: [], additionalProperties: false }
    if (others.length) {
      result.push({
        name: OPEN_PRODUCT,
        description: `Load the tools of another product. Available: ${others.join(', ')}.`,
        parameters: {
          type: 'object', properties: { product: { type: 'string', enum: others } },
          required: ['product'], additionalProperties: false,
        },
      })
    }
    result.push(
      { name: END_TOOL, description: 'End the voice conversation.', parameters: empty },
      { name: CANCEL_TOOL, description: 'Discard the actions waiting for confirmation on screen.', parameters: empty },
    )
    return result
  }

  async #load(conversation: Conversation, product: string, token: string) {
    const tools = await this.#products.tools(product, token)
    let context: unknown = null
    if (tools.some((tool) => tool.name === 'get_context' && tool.readOnly)) {
      const result = await this.#products.call(product, 'get_context', {}, token)
      if (!result.isError) context = result.data
    }
    conversation.loaded.set(product, { tools, context, used: this.#now() })
    const size = () => [...conversation.loaded.values()].reduce((sum, loaded) => sum + visible(loaded.tools).length, 0)
    const candidates = [...conversation.loaded].filter(([name]) => name !== product && name !== conversation.product)
      .sort((a, b) => a[1].used - b[1].used)
    for (const [name] of candidates) {
      if (size() <= MAX_LOADED_TOOLS) break
      conversation.loaded.delete(name)
      if (!conversation.available.includes(name)) conversation.available.push(name)
    }
    return context
  }

  /** One request at a time per conversation, so two cannot open two confirmations. */
  #serial<T>(conversation: Conversation, work: () => Promise<T>): Promise<T> {
    const next = conversation.queue.then(work, work)
    conversation.queue = next.catch(() => {})
    return next
  }

  #waiting(conversation: Conversation) {
    if (conversation.pending && conversation.pending.expiresAt <= this.#now()) {
      conversation.pending = undefined
      this.#metrics.confirmations.inc({ decision: 'expired' })
    }
    return conversation.pending
  }

  runToolCalls(conversation: Conversation, calls: ToolCall[], token: string): Promise<ToolCallsResponse> {
    return this.#serial(conversation, async () => {
      const results: ToolCallResult[] = []
      const changed = new Set<string>()
      const previews: NonNullable<Outcome['preview']>[] = []
      let toolsChanged = false
      this.#waiting(conversation)
      for (const call of calls) {
        let outcome = conversation.calls.get(call.callId)
        const repeated = outcome !== undefined
        if (!outcome) {
          outcome = this.#run(conversation, call, token, previews.length > 0)
          conversation.calls.set(call.callId, outcome)
          outcome.catch(() => conversation.calls.delete(call.callId))
        }
        const done = await outcome
        results.push({ callId: call.callId, output: done.output })
        if (repeated) continue
        if (done.changed) changed.add(done.changed)
        if (done.preview) previews.push(done.preview)
        toolsChanged ||= done.toolsChanged ?? false
      }
      const response: ToolCallsResponse = { results, changed: [...changed] }
      if (toolsChanged) response.tools = this.tools(conversation)
      if (previews.length) {
        conversation.pending = {
          id: randomUUID(),
          expiresAt: this.#now() + CONFIRMATION_SECONDS * 1000,
          actions: previews.map((preview) => ({ product: preview.product, tool: preview.tool, args: preview.arguments })),
        }
        response.confirmation = {
          id: conversation.pending.id,
          title: previews.length === 1 ? previews[0]!.title : `Confirm ${previews.length} actions`,
          items: previews.flatMap((preview) => previews.length === 1
            ? preview.items
            : preview.items.map((item) => ({ ...item, text: `${preview.title}: ${item.text}` }))),
          danger: previews.some((preview) => preview.danger),
          expiresInSeconds: CONFIRMATION_SECONDS,
        }
      }
      return response
    })
  }

  async #run(conversation: Conversation, call: ToolCall, token: string, previewed: boolean): Promise<Outcome> {
    let args: Record<string, unknown>
    try {
      const parsed: unknown = JSON.parse(call.arguments || '{}')
      if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) throw new Error()
      args = parsed as Record<string, unknown>
    } catch {
      return { output: { error: 'The arguments are not a JSON object.' } }
    }

    if (call.name === OPEN_PRODUCT) {
      const product = String(args.product)
      if (!conversation.available.includes(product) || !this.#enabled(product))
        return { output: { error: 'This product is not available.' } }
      try {
        const context = await this.#load(conversation, product, token)
        return { output: { loaded: product, context }, toolsChanged: true }
      } catch (error) {
        return this.#failure(product, error, false)
      }
    }

    const [product = '', ...rest] = call.name.split('__')
    const loaded = conversation.loaded.get(product)
    const tool = loaded && visible(loaded.tools).find((candidate) => candidate.name === rest.join('__'))
    if (!loaded || !tool || !this.#enabled(product)) return { output: { error: 'Unknown tool.' } }
    loaded.used = this.#now()
    const writes = !tool.readOnly

    if (writes && (conversation.pending || (previewed && tool.confirmation === 'none'))) {
      this.#metrics.toolCalls.inc({ product, outcome: 'rejected' })
      return {
        output: {
          status: 'rejected',
          error: 'A confirmation is still waiting on screen, so nothing was changed. Ask the user to press Confirm or Cancel.',
        },
      }
    }

    const critical = writes && tool.confirmation !== 'none'
    return span('tool_call', { 'voicebuddy.tool': `${product}__${tool.name}` }, async () => {
      try {
        const result = await this.#products.call(product, critical ? tool.confirmation! : tool.name, args, token)
        if (result.isError) {
          this.#metrics.toolCalls.inc({ product, outcome: 'error' })
          return { output: result.data }
        }
        if (critical) {
          const preview = asPreview(result.data, tool.destructive)
          if (!preview) {
            this.#metrics.toolCalls.inc({ product, outcome: 'error' })
            return { output: { error: 'The product could not describe this action, so nothing was changed.' } }
          }
          this.#metrics.toolCalls.inc({ product, outcome: 'preview' })
          return {
            output: { status: 'awaiting_confirmation', message: 'Ask the user to press Confirm on screen.' },
            preview: { ...preview, product, tool: tool.name },
          }
        }
        this.#metrics.toolCalls.inc({ product, outcome: 'success' })
        return { output: result.data, changed: writes ? product : undefined }
      } catch (error) {
        return this.#failure(product, error, writes && !critical)
      }
    })
  }

  #failure(product: string, error: unknown, mayHaveChanged: boolean): Outcome {
    if (error instanceof ProductUnauthorized) throw error
    if (error instanceof ProductTimeout) {
      this.#metrics.toolCalls.inc({ product, outcome: 'timeout' })
      return mayHaveChanged
        ? { output: { error: 'The product did not answer. The change may or may not have happened.' }, changed: product }
        : { output: { error: 'The product did not answer.' } }
    }
    if (error instanceof ProductUnavailable) {
      this.#metrics.toolCalls.inc({ product, outcome: 'unavailable' })
      return { output: { error: `The product ${product} is currently not available.` } }
    }
    throw error
  }

  /** Runs or discards the pending actions. Returns null when the confirmation is not valid. */
  confirm(conversation: Conversation, id: string, confirm: boolean, token: string): Promise<ConfirmResponse | null> {
    return this.#serial(conversation, async () => {
      const pending = this.#waiting(conversation)
      if (pending?.id !== id) return null
      conversation.pending = undefined
      this.#metrics.confirmations.inc({ decision: confirm ? 'confirmed' : 'cancelled' })
      if (!confirm) return { outcome: 'cancelled', results: [], changed: [] }
      const results: ConfirmResponse['results'] = []
      const changed = new Set<string>()
      for (const action of pending.actions) {
        await span('tool_call', { 'voicebuddy.tool': `${action.product}__${action.tool}` }, async () => {
          try {
            if (!this.#enabled(action.product)) throw new ProductUnavailable()
            const result = await this.#products.call(action.product, action.tool, action.args, token)
            this.#metrics.toolCalls.inc({ product: action.product, outcome: result.isError ? 'error' : 'success' })
            if (!result.isError) changed.add(action.product)
            results.push({ ok: !result.isError, output: result.data })
          } catch (error) {
            const failure = this.#failure(action.product, error, true)
            if (failure.changed) changed.add(failure.changed)
            results.push({ ok: false, output: failure.output })
          }
        })
      }
      return { outcome: 'done', results, changed: [...changed] }
    })
  }
}
