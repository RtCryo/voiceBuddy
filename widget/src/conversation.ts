import { ASR_LANGUAGES, downloadMegabytes } from '../../shared/asr.ts'
import { CANCEL_TOOL, type Confirmation, END_TOOL, type FailureCode, type PageAction, type ToolCall, type Usage, type VoiceConfig } from '../../shared/types.ts'
import { type BrowserVoices, recognitionLanguage } from '../../shared/voices.ts'
import { ApiError, type VoiceApi } from './api.ts'
import type { ConnectionEvents, ConnectionOptions, ProviderConnection } from './provider/types.ts'
import type { Recognizer } from './speech/recognizer.ts'

export type State = 'idle' | 'notice' | 'connecting' | 'listening' | 'speaking' | 'working' | 'ended' | 'error'

export type EndReason =
  | 'button' | 'requested' | 'silence' | 'duration' | 'hidden' | 'signed_out' | 'limit' | 'connection' | 'error'

export type View = {
  state: State
  message: string
  /** Show a link to the settings web service. */
  settingsLink: boolean
  providerName: string
  /** The browser turns speech into text for this provider. */
  browserSpeech: boolean
  /** Speech is turned into text on the device, after loading this many megabytes. */
  onDeviceMegabytes: number
  /** The voice that answers works online. */
  onlineVoice: boolean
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
  getMedia: () => Promise<MediaStream>
  /** The speech functions of the browser. */
  speech: {
    supported(recognition: VoiceConfig['recognition']): boolean
    unlock(): void
    /** Whether the voice that would answer works online. */
    online(language: string, preferred: BrowserVoices): boolean
  }
  /** Called during a press, because browsers allow audio only then. */
  onDevice: () => OnDevice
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

/** Recognition on the device, before it is loaded. */
export type OnDevice = {
  load(language: string, signal: AbortSignal, progress: (share: number) => void): Promise<Recognizer>
  discard(): void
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
    state: 'idle', message: '', settingsLink: false, providerName: '', browserSpeech: false,
    onDeviceMegabytes: 0, onlineVoice: false, confirmation: null,
  }
  /** Changes with every start and end, so late answers of an earlier conversation are dropped. */
  #generation = 0
  #config?: VoiceConfig
  #connection?: ProviderConnection
  #media?: MediaStream
  /** Recognition on the device: prepared by the press, then loading, then loaded. */
  #onDevice?: OnDevice
  #loading?: AbortController
  #recognizer?: Recognizer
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

  /** Known before the first press, because some browsers only speak if the press itself started it. */
  prepare(config: VoiceConfig) {
    this.#config = config
  }

  #unlockSpeech() {
    const config = this.#config
    if (config?.speech !== 'browser' || !this.#deps.speech.supported(config.recognition)) return
    this.#deps.speech.unlock()
    if (config.recognition === 'tinyasr') this.#onDevice ??= this.#deps.onDevice()
  }

  #discardOnDevice() {
    this.#onDevice?.discard()
    this.#onDevice = undefined
  }

  /** The language that the device recognizes and speaks. */
  #language() {
    return recognitionLanguage(this.#config!.language, navigator.language)
  }

  get active() {
    return ['connecting', 'listening', 'speaking', 'working'].includes(this.#view.state)
  }

  #set(change: Partial<View>) {
    this.#view = { ...this.#view, ...change }
    this.#deps.render(this.#view)
  }

  #fail(message: string, settingsLink = false) {
    this.#discardOnDevice()
    this.#set({ state: 'error', message, settingsLink, confirmation: null })
  }

  async press(): Promise<void> {
    if (this.active) return this.end('button')
    if (this.#view.state === 'notice') return
    this.#unlockSpeech()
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
    const composed = config.speech === 'browser'
    const onDevice = composed && config.recognition === 'tinyasr'
    if (composed && !this.#deps.speech.supported(config.recognition)) {
      return this.#fail(onDevice ? 'This browser cannot recognize speech on the device.'
        : `This browser has no speech recognition, so it cannot be used with ${config.providerName}.`, true)
    }
    const language = this.#language().split('-')[0]!
    if (onDevice && !(language in ASR_LANGUAGES)) {
      const name = new Intl.DisplayNames('en', { type: 'language' }).of(language)
      return this.#fail(`Recognition on the device does not know ${name}. Change the voice settings.`, true)
    }
    if (!onDevice) this.#discardOnDevice()
    const onlineVoice = composed && this.#deps.speech.online(this.#language(), config.browserVoices)
    this.#recipients = [config.provider, ...(onDevice ? ['tinyasr'] : []), ...(onlineVoice ? ['online-voice'] : [])].join('+')
    if (!this.#deps.consent.given(this.#recipients)) {
      return this.#set({
        state: 'notice', providerName: config.providerName, browserSpeech: composed && !onDevice,
        onDeviceMegabytes: onDevice ? downloadMegabytes(language) : 0, onlineVoice,
      })
    }
    await this.#start(generation)
  }

  async agree(): Promise<void> {
    if (this.#view.state !== 'notice' || !this.#config) return
    this.#unlockSpeech()
    this.#deps.consent.give(this.#recipients)
    const generation = ++this.#generation
    this.#set({ state: 'connecting' })
    await this.#start(generation)
  }

  decline() {
    if (this.#view.state !== 'notice') return
    this.#discardOnDevice()
    this.#set({ state: 'idle' })
  }

  /** Loads the recognition on the device. False when the conversation cannot go on. */
  async #load(generation: number): Promise<boolean> {
    const onDevice = this.#onDevice ?? this.#deps.onDevice()
    this.#onDevice = undefined
    const loading = this.#loading = new AbortController()
    let shown = -1
    try {
      const recognizer = await onDevice.load(this.#language().split('-')[0]!, loading.signal, (share) => {
        const percent = Math.floor(share * 100)
        if (generation !== this.#generation || percent === shown) return
        shown = percent
        this.#set({ message: `Loading speech recognition… ${percent} %` })
      })
      if (generation !== this.#generation) {
        recognizer.stop()
        return false
      }
      this.#recognizer = recognizer
      this.#set({ message: '' })
      return true
    } catch {
      onDevice.discard()
      if (generation === this.#generation) this.#fail('Speech recognition could not be loaded.')
      return false
    }
  }

  async #start(generation: number) {
    const config = this.#config!
    let media: MediaStream | undefined
    try {
      if (config.speech === 'provider') media = await this.#deps.getMedia()
    } catch {
      if (generation === this.#generation)
        this.#fail(MICROPHONE_BLOCKED)
      return
    }
    if (generation !== this.#generation) return media && stopTracks(media)
    this.#media = media
    // After the notice, and before the microphone and the session.
    if (config.speech === 'browser' && config.recognition === 'tinyasr' && !await this.#load(generation)) return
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
    const options: ConnectionOptions = {
      language: config.language,
      browserVoices: config.browserVoices,
      recognizer: this.#recognizer,
      turn: async (input, signal) => {
        try {
          return await this.#deps.api.turn(this.#session!, input, signal)
        } catch (error) {
          if (error instanceof ApiError && error.status === 401 && generation === this.#generation) this.#signedOut()
          throw error
        }
      },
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
    if (state === 'listening' && !this.#userSpeaking && !this.#view.confirmation) {
      this.#silence = setTimeout(() => void this.end('silence'), this.#config!.silenceTimeoutSeconds * 1000)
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
    clearTimeout(this.#duration)
    clearTimeout(this.#confirmTimer)
    clearTimeout(this.#lastWords)
    clearInterval(this.#watch)
    if (this.#media) stopTracks(this.#media)
    this.#connection?.close()
    this.#loading?.abort()
    this.#recognizer?.stop()
    this.#discardOnDevice()
    this.#loading = undefined
    this.#recognizer = undefined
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
