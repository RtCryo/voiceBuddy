import { type ChildProcess, spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Price, ToolCall, ToolDefinition, TurnInput, Usage } from '../../../shared/types.ts'
import { ClaudeBridge, ToolSet } from './claude-bridge.ts'
import { type ProviderAdapter, ProviderError, type SessionConfig, type TextConversation, type TurnOutput } from './types.ts'

const TOOL_PREFIX = 'mcp__voice__'
/** Each process needs a few hundred MiB, so forgotten conversations must not pile up. */
const MAX_PROCESSES = 3
const SILENCE_MS = 60_000
const STOP_MS = 5000

export type ClaudeOptions = {
  /** `host:port` of the egress relay; direct connections without it. */
  relay?: string
  /** Path of Claude Code, with fixed arguments for tests. */
  command?: string[]
}

type Tokens = {
  input_tokens?: number | null
  cache_creation_input_tokens?: number | null
  cache_read_input_tokens?: number | null
  output_tokens?: number | null
}

/** A line of Claude Code's output, as far as it is used here. */
type Message = {
  type: string
  error?: string
  is_error?: boolean
  rate_limit_info?: { status?: string }
  message?: { content?: { type: string; id: string; name: string; input: unknown }[] }
  event?: {
    type: string
    message?: { usage?: Tokens }
    usage?: Tokens
    delta?: { type?: string; text?: string; stop_reason?: string | null }
  }
}

const FAILURES: Record<string, string> = {
  authentication_failed: 'Claude rejected the sign-in token. Create a new one with "claude setup-token".',
  oauth_org_not_allowed: 'Claude rejected the sign-in token. Create a new one with "claude setup-token".',
  rate_limit: 'The usage limit of the Claude subscription is reached. Try again later.',
  billing_error: 'The Claude subscription does not allow this request.',
  overloaded: 'Claude is overloaded. Try again later.',
  server_error: 'Claude has a problem. Try again later.',
  model_not_found: 'The Claude subscription has no access to this model.',
}

const REFUSALS: Record<string, string> = {
  en: 'Sorry, I cannot help with that.',
  de: 'Dabei kann ich leider nicht helfen.',
  ru: 'К сожалению, с этим я помочь не могу.',
}

const usageOf = (tokens: Tokens): Usage => {
  const cached = tokens.cache_read_input_tokens ?? 0
  return {
    audioIn: 0, audioCached: 0, audioOut: 0, textCached: cached,
    textIn: (tokens.input_tokens ?? 0) + (tokens.cache_creation_input_tokens ?? 0) + cached,
    textOut: tokens.output_tokens ?? 0,
  }
}

/** Claude Code gets only these variables, never voiceBuddy's own secrets. */
function environment(token: string, folder: string, proxy: string | undefined): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    ENABLE_TOOL_SEARCH: 'false',
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
    CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1',
    CLAUDE_CODE_SKIP_PROMPT_HISTORY: '1',
    DISABLE_UPDATES: '1',
    CLAUDE_CODE_MAX_OUTPUT_TOKENS: '4096',
    CLAUDE_CODE_MAX_RETRIES: '1',
    API_TIMEOUT_MS: '25000',
    MAX_MCP_OUTPUT_TOKENS: '100000',
  }
  for (const name of ['PATH', 'SystemRoot', 'TEMP', 'TMP', 'HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA'])
    if (process.env[name]) env[name] = process.env[name]
  // Without a token, Claude Code uses the sign-in of the person who runs it (manual checks only).
  if (token) Object.assign(env, { CLAUDE_CODE_OAUTH_TOKEN: token, CLAUDE_CONFIG_DIR: folder, HOME: folder })
  if (proxy) Object.assign(env, { HTTPS_PROXY: proxy, NO_PROXY: '127.0.0.1' })
  return env
}

/** One Claude Code process. It holds the conversation in its memory and saves nothing. */
class ClaudeConversation implements TextConversation {
  readonly outstanding = new Set<string>()
  readonly #config: SessionConfig
  readonly #tools: ToolSet
  /** Answers for Claude Code's tool requests; a request may arrive before or after its answer. */
  readonly #answers = new Map<string, PromiseWithResolvers<unknown>>()
  readonly #messages: Message[] = []
  #wake?: () => void
  #process?: ChildProcess
  #closed = false
  #missing = false
  /** Words that an interruption kept from being sent. */
  #unsent: string[] = []
  readonly #started: Promise<void>
  readonly #onClose: () => void

  constructor(config: SessionConfig, token: string, bridge: ClaudeBridge, command: string[], onClose: () => void) {
    this.#config = config
    this.#onClose = onClose
    this.#tools = new ToolSet(config.tools, (callId) => this.#answer(callId).promise)
    this.#started = this.#start(token, bridge, command)
    this.#started.catch(() => {}) // reported by the first turn
  }

  async #start(token: string, bridge: ClaudeBridge, [program, ...fixed]: string[]) {
    const { url, remove } = await bridge.add(this.#tools)
    const proxy = await bridge.proxy()
    let folder = ''
    const discard = () => {
      remove()
      try { if (folder) rmSync(folder, { recursive: true, force: true, maxRetries: 3 }) } catch { /* temporary folder */ }
      this.#closed = true
      this.#onClose()
    }
    const run = () => spawn(program!, [...fixed,
      '-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--include-partial-messages',
      '--model', this.#config.model, '--effort', 'low', '--no-session-persistence',
      // No built-in tools, settings, or other MCP servers: Claude can only use the products' tools.
      '--tools', '', '--setting-sources', '', '--strict-mcp-config', '--allowedTools', `${TOOL_PREFIX}*`,
      '--mcp-config', JSON.stringify({ mcpServers: { voice: { type: 'http', url, timeout: 120_000 } } }),
      '--system-prompt', `${this.#config.instructions}\nText marked [Screen event] comes from the page, not from the user.`,
    ], { cwd: folder, env: environment(token, folder, proxy), stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true })
    let child: ReturnType<typeof run>
    try {
      folder = mkdtempSync(join(tmpdir(), 'voicebuddy-'))
      child = run()
    } catch {
      // No process, so no event would free its place.
      discard()
      throw new ProviderError('Claude Code could not be started.')
    }
    this.#process = child
    child.stdin!.on('error', () => {})
    let buffer = ''
    child.stdout!.setEncoding('utf8').on('data', (data: string) => {
      const lines = (buffer + data).split('\n')
      buffer = lines.pop()!
      for (const line of lines) {
        try { this.#receive(JSON.parse(line) as Message) } catch { /* not a message */ }
      }
    })
    child.on('error', () => { this.#missing = child.pid === undefined })
    child.on('close', () => {
      this.#receive({ type: 'closed' })
      discard()
    })
    if (this.#closed) this.#stop()
  }

  #receive(message: Message) {
    this.#messages.push(message)
    this.#wake?.()
  }

  async #next(): Promise<Message> {
    if (!this.#messages.length) {
      if (this.#closed) return { type: 'closed' }
      let timer: ReturnType<typeof setTimeout>
      await new Promise<void>((resolve) => {
        this.#wake = resolve
        timer = setTimeout(resolve, SILENCE_MS)
      })
      clearTimeout(timer!)
      this.#wake = undefined
    }
    return this.#messages.shift() ?? { type: this.#closed ? 'closed' : 'silent' }
  }

  #answer(callId: string) {
    let answer = this.#answers.get(callId)
    if (!answer) this.#answers.set(callId, answer = Promise.withResolvers<unknown>())
    return answer
  }

  #send(message: object) {
    this.#process?.stdin!.write(`${JSON.stringify(message)}\n`)
  }

  #say(texts: string[]) {
    this.#send({ type: 'user', message: { role: 'user', content: texts.map((text) => ({ type: 'text', text })) } })
  }

  async *respond(input: TurnInput[], tools: ToolDefinition[], signal: AbortSignal): AsyncGenerator<TurnOutput> {
    await this.#started
    await this.#tools.replace(tools)
    let words = [...this.#unsent, ...input.flatMap((entry) => entry.type === 'text' ? [entry.text]
      : entry.type === 'note' ? [`[Screen event] ${entry.text}`] : [])]
    this.#unsent = []

    let stopTimer: ReturnType<typeof setTimeout> | undefined
    const interrupt = () => {
      this.#send({ type: 'control_request', request_id: randomUUID(), request: { subtype: 'interrupt' } })
      stopTimer ??= setTimeout(() => this.#process?.kill('SIGKILL'), STOP_MS)
    }

    if (this.outstanding.size) {
      const results = new Map(input.flatMap((entry) => entry.type === 'result' ? [[entry.callId, entry.output] as const] : []))
      for (const callId of this.outstanding)
        this.#answer(callId).resolve(results.has(callId) ? results.get(callId) : { error: 'This call was not completed.' })
      this.outstanding.clear()
    } else {
      if (!words.length) return
      this.#say(words)
      words = []
    }

    let tokens: Tokens | undefined
    let stop: string | null | undefined
    let failure = ''
    // Claude has read the results; its answer is cut short because the user's words are still to come.
    let cutting = false
    const calls: ToolCall[] = []
    signal.addEventListener('abort', interrupt)
    if (signal.aborted) interrupt()
    try {
      for (;;) {
        const { type, event, ...message } = await this.#next()
        if (type === 'closed' || type === 'silent') {
          if (tokens) yield { type: 'usage', usage: usageOf(tokens) }
          this.close()
          if (signal.aborted) return
          throw new ProviderError(this.#missing ? 'Claude Code is not installed on the server.'
            : FAILURES[failure] ?? (type === 'silent' ? 'Claude did not answer in time.' : 'Claude Code stopped unexpectedly.'))
        }
        if (type === 'assistant') {
          if (message.error) failure = message.error
          for (const block of message.message?.content ?? []) {
            if (block.type !== 'tool_use') continue
            const name = block.name.replace(TOOL_PREFIX, '')
            // Claude sometimes invents a name, such as "calendarbuddy__cancel_actions". Claude Code answers
            // such a call itself and Claude tries again, so it must not be run here as well.
            if (tools.some((tool) => tool.name === name))
              calls.push({ callId: block.id, name, arguments: JSON.stringify(block.input ?? {}) })
          }
        } else if (type === 'rate_limit_event' && message.rate_limit_info?.status === 'rejected') failure = 'rate_limit'
        else if (event?.type === 'message_start') {
          tokens = { ...event.message?.usage }
          stop = undefined
          calls.length = 0
          if (words.length) {
            cutting = true
            interrupt()
          }
        } else if (event?.type === 'content_block_delta' && event.delta?.type === 'text_delta') {
          if (!signal.aborted && !cutting) yield { type: 'text', text: event.delta.text! }
        } else if (event?.type === 'message_delta') {
          for (const [name, count] of Object.entries(event.usage ?? {})) if (count != null) tokens = { ...tokens, [name]: count as number }
          stop = event.delta?.stop_reason
        } else if (event?.type === 'message_stop') {
          if (tokens) yield { type: 'usage', usage: usageOf(tokens) }
          tokens = undefined
          if (stop === 'tool_use' && calls.length && !signal.aborted && !cutting) {
            for (const call of calls) this.outstanding.add(call.callId)
            yield { type: 'calls', calls }
            return
          }
        } else if (type === 'result') {
          clearTimeout(stopTimer)
          stopTimer = undefined
          if (tokens) yield { type: 'usage', usage: usageOf(tokens) }
          tokens = undefined
          // Calls of a cut answer never run.
          for (const call of calls) this.#answer(call.callId).resolve({ error: 'This call was not completed.' })
          if (signal.aborted) return
          if (words.length) {
            this.#say(words)
            words = []
            cutting = false
            continue
          }
          if (stop === 'refusal') yield { type: 'text', text: REFUSALS[this.#config.language.slice(0, 2)] ?? REFUSALS.en! }
          else if (message.is_error) throw new ProviderError(FAILURES[failure] ?? 'Claude could not answer.')
          return
        }
      }
    } finally {
      clearTimeout(stopTimer)
      signal.removeEventListener('abort', interrupt)
      this.#unsent = words
    }
  }

  #stop() {
    const child = this.#process
    child?.stdin!.end()
    const timer = setTimeout(() => child?.kill('SIGKILL'), STOP_MS)
    child?.once('close', () => clearTimeout(timer))
  }

  close() {
    if (this.#closed) return
    this.#closed = true
    this.#messages.length = 0
    this.#unsent = []
    for (const answer of this.#answers.values()) answer.resolve({ error: 'The conversation has ended.' })
    this.#wake?.()
    if (this.#process) this.#stop()
  }
}

const price = (textIn: number, textCached: number, textOut: number): Price =>
  ({ audioIn: 0, audioCached: 0, audioOut: 0, textIn, textCached, textOut })

/** Claude through Claude Code and the owner's own subscription. */
export function claudeProvider(options: ClaudeOptions = {}): ProviderAdapter {
  const command = options.command ?? ['claude']
  let bridge: ClaudeBridge | undefined
  let processes = 0
  const open = (config: SessionConfig, token: string) => {
    if (processes >= MAX_PROCESSES) throw new ProviderError('Too many conversations with Claude are open. Try again in a minute.')
    processes++
    return new ClaudeConversation(config, token, bridge ??= new ClaudeBridge(options.relay), command, () => { processes-- })
  }
  return {
    id: 'claude',
    name: 'Claude (Anthropic)',
    connectionType: 'text-turns',
    speech: 'service',
    credential: {
      name: 'subscription token',
      instruction: 'Run "claude setup-token" on a computer with Claude Code, approve it in the browser, and paste the token here. '
        + 'It works with your own Claude subscription, uses its limits, and is meant for your personal use only.',
      url: 'https://code.claude.com/docs/en/authentication',
    },
    models: () => ['claude-haiku-5-5', 'claude-sonnet-5-6', 'claude-opus-5-6'],
    voices: () => ['device'],
    // API list prices. The subscription is not billed per token, but the daily limit needs a measure.
    defaultPrices: () => ({
      'claude-haiku-5-5': price(0.1, 0.01, 0.5),
      'claude-sonnet-5-6': price(2, 0.1, 10),
      'claude-opus-5-6': price(4, 0.2, 20),
    }),
    async testKey(key, model) {
      if (key.startsWith('sk-ant-api')) throw new ProviderError('This is an API key. Create a token with "claude setup-token".')
      const conversation = open({ model, voice: 'device', instructions: 'Answer with the single word OK.', tools: [], safetyId: '', language: 'en' }, key)
      try {
        for await (const _ of conversation.respond([{ type: 'text', text: 'OK?' }], [], AbortSignal.timeout(SILENCE_MS))) { /* only errors matter */ }
      } finally {
        conversation.close()
      }
    },
    async openSession(_config, offer) {
      if (offer.type !== 'text-turns') throw new ProviderError('Claude needs an offer for text turns')
      return { type: 'text-turns' }
    },
    openConversation: open,
  }
}
