import { knowsLanguage } from '../../shared/speech.ts'
import { CANCEL_TOOL, type Confirmation, END_TOOL, type FailureCode, type PageAction, type ToolCall, type Usage, type VoiceConfig } from '../../shared/types.ts'
import { conversationLanguage, languageName, primaryLanguage } from '../../shared/voices.ts'
import { ApiError, type VoiceApi } from './api.ts'
import type { ConnectionEvents, ConnectionOptions, ProviderConnection } from './provider/types.ts'

export type State = 'idle' | 'notice' | 'connecting' | 'listening' | 'speaking' | 'working' | 'ended' | 'error'

export type EndReason =
  | 'button' | 'requested' | 'silence' | 'duration' | 'hidden' | 'signed_out' | 'limit' | 'connection' | 'error'

export type View = {
  state: State
  message: string
  /** Show a link to the settings web service. */
  settingsLink: boolean
  providerName: string
  /** The homeBuddy computer hears and speaks for this provider. */
  homeSpeech: boolean
  confirmation: Confirmation | null
}

export type Registration = {
  contract: number
  product: string
  getToken: () => string | null | undefined
  getView?: () => unknown
  pageActions?: (PageAction & { run: (args: Record<string, unknown>) => unknown })[]
  onChanged?: (products: string[]) => void
  onUnauthorized?: () => void
}

export type Dependencies = {
  api: VoiceApi
  connect: (provider: string, events: ConnectionEvents, options: ConnectionOptions) => Promise<ProviderConnection>
  getMedia: (speech: VoiceConfig['speech']) => Promise<MediaStream>
  /** Whether the browser lets this page record, and play sound for this kind of provider. */
  supported: (speech: VoiceConfig['speech']) => boolean
  /** Called during a press, because browsers allow audio only then. */
  audio: () => AudioContext
  /** An agreement holds for one set of recipients. */
  consent: { given(recipients: string): boolean; give(recipients: string): void }
  render: (view: View) => void
  now?: () => number
}

const END_MESSAGES: Partial<Record<EndReason, string>> = {
  limit: 'The daily spending limit is used up.',
  connection: 'The connection was lost.',
  duration: 'The time limit of a conversation was reached.',
  error: 'Voice control stopped because of an error.',
}

const MICROPHONE_BLOCKED = 'The microphone is blocked. Allow it for this site in your browser, then press again.'

/** How long to let the assistant finish a sentence before ending on request or at the limit. */
const LAST_WORDS_MS = 6000

/**
 * The conversation rules: states, timers, tool calls, and confirmation. It has no DOM, so it is
 * tested with a simulated provider and a fake clock.
 */
export class ConversationController {
  readonly #options: Registration
  readonly #deps: Dependencies
  #view: View = {
    state: 'idle', message: '', settingsLink: false, providerName: '', homeSpeech: false,
    confirmation: null,
  }
  /** Changes with every start and end, so late answers of an earlier conversation are dropped. */
  #generation = 0
  #config?: VoiceConfig
  #connection?: ProviderConnection
  #media?: MediaStream
  /** Plays and records for a provider without speech of its own. */
  #audio?: AudioContext
  /** The recipients that the notice names. */
  #recipients = ''
  #session?: string
  #startedAt = 0
  #usageSeq = 0
  #userSpeaking = false
  #working = 0
  #speaking = false
  #endAfterSpeech?: EndReason
  #silence?: ReturnType<typeof setTimeout>
  #duration?: ReturnType<typeof setTimeout>
  #watch?: ReturnType<typeof setInterval>
  #confirmTimer?: ReturnType<typeof setTimeout>
  #lastWords?: ReturnType<typeof setTimeout>

  constructor(options: Registration, deps: Dependencies) {
    this.#options = options
    this.#deps = deps
  }

  get view(): View {
    return this.#view
  }

  /** Known before the first press, because browsers only play sound if the press itself started it. */
  prepare(config: VoiceConfig) {
    this.#config = config
  }

  #openAudio() {
    if (this.#config?.speech === 'service' && this.#deps.supported('service')) this.#audio ??= this.#deps.audio()
  }

  #closeAudio() {
    void this.#audio?.close().catch(() => {})
    this.#audio = undefined
  }

  get active() {
    return ['connecting', 'listening', 'speaking', 'working'].includes(this.#view.state)
  }

  #set(change: Partial<View>) {
    this.#view = { ...this.#view, ...change }
    this.#deps.render(this.#view)
  }

  #fail(message: string, settingsLink = false) {
    this.#closeAudio()
    this.#set({ state: 'error', message, settingsLink, confirmation: null })
  }

  async press(): Promise<void> {
    if (this.active) return this.end('button')
    if (this.#view.state === 'notice') return
    this.#openAudio()
    const generation = ++this.#generation
    this.#set({ state: 'connecting', message: '', settingsLink: false })
    let config
    try {
      config = await this.#deps.api.config()
    } catch (error) {
      if (generation !== this.#generation) return
      if (error instanceof ApiError && error.status === 401) return this.#signedOut()
      return this.#fail('Voice control is not available.')
    }
    if (generation !== this.#generation) return
    this.#config = config
    if (!config.enabled) return this.#fail('Voice control is switched off.')
    if (!config.configured) return this.#fail('Voice control is not set up yet.', true)
    if (config.limitReached) return this.#fail(END_MESSAGES.limit!, true)
    if (!this.#deps.supported(config.speech)) return this.#fail('This browser cannot record or play sound on this page.')
    const homeSpeech = config.speech === 'service'
    if (homeSpeech) {
      if (!config.speechReady) return this.#fail('Speech is not available at the moment, because the homeBuddy computer does not answer.')
      const language = primaryLanguage(conversationLanguage(config.language, navigator.language))
      if (!knowsLanguage(language))
        return this.#fail(`homeBuddy cannot recognize and speak ${languageName(language)}. Change the voice settings.`, true)
    } else this.#closeAudio()
    // The settings may have changed since the page was opened.
    this.#openAudio()
    this.#recipients = homeSpeech ? `${config.provider}+homebuddy` : config.provider
    if (!this.#deps.consent.given(this.#recipients))
      return this.#set({ state: 'notice', providerName: config.providerName, homeSpeech })
    await this.#start(generation)
  }

  async agree(): Promise<void> {
    if (this.#view.state !== 'notice' || !this.#config) return
    this.#openAudio()
    this.#deps.consent.give(this.#recipients)
    const generation = ++this.#generation
    this.#set({ state: 'connecting' })
    await this.#start(generation)
  }

  decline() {
    if (this.#view.state !== 'notice') return
    this.#closeAudio()
    this.#set({ state: 'idle' })
  }

  async #start(generation: number) {
    const config = this.#config!
    let media: MediaStream
    try {
      media = await this.#deps.getMedia(config.speech)
    } catch (error) {
      if (generation === this.#generation)
        this.#fail((error as Error).name === 'NotFoundError' ? 'No microphone was found.' : MICROPHONE_BLOCKED)
      return
    }
    if (generation !== this.#generation) return stopTracks(media)
    this.#media = media
    this.#startedAt = this.#now()
    this.#usageSeq = 0
    this.#working = 0
    this.#speaking = false
    this.#userSpeaking = false
    this.#endAfterSpeech = undefined
    const events: ConnectionEvents = {
      state: (state) => { if (generation === this.#generation) this.#speechState(state) },
      userSpeaking: (active) => { if (generation === this.#generation) { this.#userSpeaking = active; this.#refresh() } },
      toolCalls: (calls) => { if (generation === this.#generation) void this.#toolCalls(calls, generation) },
      usage: (usage) => { if (generation === this.#generation) void this.#usage(usage, generation) },
      limit: () => { if (generation === this.#generation) this.#endSoon('limit') },
      error: (code, message) => {
        if (generation === this.#generation) void this.end(message === undefined ? 'connection' : 'error', message, code)
      },
    }
    const { api } = this.#deps
    const signedIn = async <T>(request: Promise<T>) => {
      try {
        return await request
      } catch (error) {
        if (error instanceof ApiError && error.status === 401 && generation === this.#generation) this.#signedOut()
        throw error
      }
    }
    const options: ConnectionOptions = {
      language: conversationLanguage(config.language, navigator.language),
      audio: this.#audio,
      turn: (input, signal) => signedIn(api.turn(this.#session!, input, signal)),
      hear: (piece, sound, signal) => signedIn(api.hear(this.#session!, piece, sound, signal)),
      speak: (text, signal) => signedIn(api.speak(this.#session!, text, signal)),
    }
    try {
      const connection = await this.#deps.connect(config.provider, events, options)
      if (generation !== this.#generation) return connection.close()
      this.#connection = connection
      await connection.connect(media, async (offer) => {
        const session = await this.#deps.api.openSession({
          product: this.#options.product,
          contract: 1,
          page: this.#options.getView?.(),
          pageActions: (this.#options.pageActions ?? []).map(({ name, description, parameters }) =>
            ({ name, description, parameters })),
          offer,
        })
        this.#session = session.sessionId
        // Ended while the session was being opened.
        if (generation !== this.#generation) void this.#deps.api.end(session.sessionId, 0, 'button').catch(() => {})
        return session.connection
      })
    } catch (error) {
      if (generation !== this.#generation) return
      if (error instanceof ApiError && error.status === 401) return this.#signedOut()
      this.#release()
      const settings = error instanceof ApiError && ['not_configured', 'limit_reached'].includes(error.code)
      return this.#fail(error instanceof ApiError ? error.message : 'The connection could not be opened.', settings)
    }
    if (generation !== this.#generation) return
    this.#duration = setTimeout(() => void this.end('duration'), config.maxDurationSeconds * 1000)
    this.#watch = setInterval(() => { if (!this.#options.getToken()) void this.end('signed_out') }, 1000)
    this.#set({ state: 'listening', message: '' })
    this.#refresh()
  }

  #now() {
    return this.#deps.now?.() ?? Date.now()
  }

  #speechState(state: 'listening' | 'speaking') {
    this.#speaking = state === 'speaking'
    if (!this.#speaking && this.#endAfterSpeech) return void this.end(this.#endAfterSpeech)
    this.#refresh()
  }

  /** Derives the shown state and re-arms the silence timer. */
  #refresh() {
    if (!this.active || this.#view.state === 'connecting') return
    const state = this.#speaking ? 'speaking' : this.#working > 0 ? 'working' : 'listening'
    // A result message stays until the conversation moves on.
    if (state !== this.#view.state) this.#set({ state, message: '' })
    clearTimeout(this.#silence)
    this.#silence = undefined
    if (state === 'listening' && !this.#userSpeaking && !this.#view.confirmation) {
      const timer = this.#silence = setTimeout(async () => {
        // The user may have begun to speak a moment ago. Then the timer is no longer the current one.
        await this.#connection?.examined?.()
        if (this.#silence === timer) void this.end('silence')
      }, this.#config!.silenceTimeoutSeconds * 1000)
    }
  }

  async #toolCalls(calls: ToolCall[], generation: number) {
    const connection = this.#connection!
    const actions = new Map((this.#options.pageActions ?? []).map((action) => [action.name, action]))
    const outputs = new Map<string, unknown>()
    const remote: ToolCall[] = []
    let ending = false
    this.#working++
    this.#refresh()
    for (const call of calls) {
      const action = actions.get(call.name)
      if (call.name === END_TOOL) {
        ending = true
        outputs.set(call.callId, { ok: true })
      } else if (call.name === CANCEL_TOOL) {
        const had = this.#view.confirmation !== null
        await this.#decide(false, false)
        outputs.set(call.callId, had ? { cancelled: true } : { error: 'Nothing is waiting for confirmation.' })
      } else if (action) {
        try {
          await action.run(JSON.parse(call.arguments || '{}') as Record<string, unknown>)
          outputs.set(call.callId, { ok: true })
        } catch {
          outputs.set(call.callId, { error: 'The page could not show this.' })
        }
      } else remote.push(call)
    }
    if (generation !== this.#generation) return
    if (remote.length) {
      try {
        const response = await this.#deps.api.toolCalls(this.#session!, remote)
        // Changed data is shown even if the conversation ended meanwhile.
        if (response.changed.length) this.#options.onChanged?.(response.changed)
        if (generation !== this.#generation) return
        for (const result of response.results) outputs.set(result.callId, result.output)
        if (response.tools) connection.updateTools(response.tools)
        if (response.confirmation) this.#ask(response.confirmation)
      } catch (error) {
        if (generation !== this.#generation) return
        if (error instanceof ApiError && error.status === 401) return this.#signedOut()
        for (const call of remote) outputs.set(call.callId, { error: 'The action could not be run.' })
      }
    }
    if (generation !== this.#generation) return
    for (const call of calls) connection.sendToolResult(call.callId, outputs.get(call.callId))
    this.#working--
    if (ending) this.#endSoon('requested')
    // The assistant has already said goodbye when it only ends the conversation.
    if (!(ending && calls.length === 1)) connection.requestReply()
    this.#refresh()
  }

  #endSoon(reason: EndReason) {
    this.#endAfterSpeech = reason
    clearTimeout(this.#lastWords)
    this.#lastWords = setTimeout(() => void this.end(reason), this.#speaking ? LAST_WORDS_MS : LAST_WORDS_MS / 3)
  }

  async #usage(usage: Usage, generation: number) {
    if (!this.#session) return
    try {
      const answer = await this.#deps.api.usage(this.#session, ++this.#usageSeq, usage)
      if (answer.limitReached && generation === this.#generation) this.#endSoon('limit')
    } catch (error) {
      if (error instanceof ApiError && error.status === 401 && generation === this.#generation) this.#signedOut()
    }
  }

  #ask(confirmation: Confirmation) {
    this.#set({ confirmation })
    clearTimeout(this.#confirmTimer)
    this.#confirmTimer = setTimeout(() => void this.#expire(), confirmation.expiresInSeconds * 1000)
    this.#refresh()
  }

  async #expire() {
    if (!this.#view.confirmation) return
    await this.#decide(false, false)
    this.#connection?.notify('Nobody confirmed in time, so the actions were discarded. Tell the user briefly.')
    this.#connection?.requestReply()
  }

  /** The user pressed Confirm or Cancel. */
  decide(confirm: boolean): Promise<void> {
    return this.#decide(confirm, true)
  }

  async #decide(confirm: boolean, report: boolean) {
    const confirmation = this.#view.confirmation
    if (!confirmation || !this.#session) return
    const generation = this.#generation
    clearTimeout(this.#confirmTimer)
    // Removing the dialog first makes a second press impossible.
    this.#set({ confirmation: null })
    let text: string
    try {
      const result = await this.#deps.api.confirm(this.#session, confirmation.id, confirm)
      if (result.changed.length) this.#options.onChanged?.(result.changed)
      text = `Confirmation result: ${JSON.stringify({ outcome: result.outcome, results: result.results })}.`
      this.#set({
        message: result.results.some((entry) => !entry.ok) ? 'Some actions failed.' : confirm ? 'Done.' : 'Cancelled.',
      })
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) return this.#signedOut()
      text = 'The confirmation was not accepted, so nothing was changed.'
      this.#set({ message: 'The actions were not run.' })
    }
    if (generation !== this.#generation) return
    if (report) {
      this.#connection?.notify(`${text} Tell the user briefly.`)
      this.#connection?.requestReply()
    }
    this.#refresh()
  }

  #signedOut() {
    void this.end('signed_out')
    this.#options.onUnauthorized?.()
  }

  #release() {
    clearTimeout(this.#silence)
    this.#silence = undefined
    clearTimeout(this.#duration)
    clearTimeout(this.#confirmTimer)
    clearTimeout(this.#lastWords)
    clearInterval(this.#watch)
    if (this.#media) stopTracks(this.#media)
    this.#connection?.close()
    this.#closeAudio()
    this.#media = undefined
    this.#connection = undefined
  }

  /** Ends the conversation from any state; unconfirmed actions are discarded. */
  async end(reason: EndReason, message = END_MESSAGES[reason] ?? '', code?: FailureCode): Promise<void> {
    if (!this.active && this.#view.state !== 'notice') return
    const session = this.#session
    const confirmation = this.#view.confirmation
    const duration = session ? Math.round((this.#now() - this.#startedAt) / 1000) : 0
    this.#generation++
    this.#session = undefined
    this.#endAfterSpeech = undefined
    this.#release()
    const failed = reason === 'connection' || reason === 'error'
    this.#set({
      state: failed ? 'error' : 'ended', confirmation: null,
      message, settingsLink: reason === 'limit',
    })
    if (!session) return
    // Both at once: a closing page may not live long enough to send one after the other.
    await Promise.all([
      confirmation && this.#deps.api.confirm(session, confirmation.id, false).catch(() => {}),
      this.#deps.api.end(session, duration, reason, ...(code ? [code] : [])).catch(() => {}),
    ])
  }
}

function stopTracks(media: MediaStream) {
  for (const track of media.getTracks()) track.stop()
}
