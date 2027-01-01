import { knowsLanguage } from '../../shared/speech.ts'
import {
  CANCEL_TOOL, type Confirmation, CONFIRM_TOOL, type Decider, END_TOOL, type FailureCode, type PageAction, type ToolCall, type Usage,
  type VoiceConfig,
} from '../../shared/types.ts'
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
  /** Of an open review: the seconds left, or why the time does not count. */
  countdown: Countdown | null
}

type Count = { timer?: ReturnType<typeof setInterval> }

/** `waiting`: somebody speaks or something runs. `manual`: only a press stores it now. */
export type Countdown = number | 'waiting' | 'saving' | 'manual'

export type Registration = {
  contract: number
  product: string
  getToken: () => string | null | undefined
  getView?: () => unknown
  pageActions?: (PageAction & { run: (args: Record<string, unknown>) => unknown })[]
  onChanged?: (products: string[]) => void
  onUnauthorized?: () => void
  /** Says when a conversation begins, its notice included, and when it is over. */
  onConversation?: (active: boolean) => void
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

/**
 * Asked aloud once per review when what the user said could not be understood. No yes, no, or negation in
 * them: what the assistant has just said is not taken for the user's answer.
 */
export const ASK_AGAIN: Readonly<Record<string, string>> = {
  en: 'Sorry, what was that? Shall I save it?',
  de: 'Wie war das? Soll ich speichern?',
  ru: 'Было плохо слышно. Сохранить?',
  uk: 'Було погано чути. Зберегти?',
  fr: 'Pardon ? J’enregistre ?',
}

type Sentences = { appointment: string; other: string; saved: string; canceled: string }

/**
 * What the widget itself says about a review, so that nobody waits for the model. The microphone may pick up
 * the questions, so no question is a clear answer.
 */
export const REVIEW_SENTENCES: Readonly<Record<string, Sentences>> = {
  en: { appointment: 'Please confirm the appointment details.', other: 'Please confirm the details.', saved: 'Done, it is saved.', canceled: 'Okay, canceled.' },
  de: { appointment: 'Bitte bestätige die Angaben zum Termin.', other: 'Bitte bestätige die Angaben.', saved: 'Fertig, gespeichert.', canceled: 'Gut, abgebrochen.' },
  ru: { appointment: 'Подтвердите данные встречи.', other: 'Подтвердите данные.', saved: 'Готово, сохранено.', canceled: 'Хорошо, отменено.' },
  uk: { appointment: 'Підтвердіть дані зустрічі.', other: 'Підтвердіть дані.', saved: 'Готово, збережено.', canceled: 'Добре, скасовано.' },
  fr: { appointment: 'Confirmez les détails du rendez-vous.', other: 'Confirmez les détails.', saved: 'C’est enregistré.', canceled: 'D’accord, annulé.' },
}

const MICROPHONE_BLOCKED = 'The microphone is blocked. Allow it for this site in your browser, then press again.'

/** How long to let the assistant finish a sentence before ending on request or at the limit. */
const LAST_WORDS_MS = 6000
/** After a review that the end waited for: this much silence follows the closing sentence. */
const CLOSING_PAUSE_MS = 1500
/** The end of a conversation waits no longer than this for the closing sentence. */
const CLOSING_MAX_MS = 30_000
/** How long nobody must speak and nothing may run until a review confirms itself. */
export const REVIEW_SECONDS = 15
/** What the user says is noticed a moment after it began, so words this close to a window are older than it. */
const NOTICE_MS = 400

/**
 * The conversation rules: states, timers, tool calls, and confirmation. It has no DOM, so it is
 * tested with a simulated provider and a fake clock.
 */
export class ConversationController {
  readonly #options: Registration
  readonly #deps: Dependencies
  #view: View = {
    state: 'idle', message: '', settingsLink: false, providerName: '', homeSpeech: false,
    confirmation: null, countdown: null,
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
  #countdown?: Count
  /** When the confirmation window opened, and when the latest words that agreed began. */
  #openedAt = 0
  #agreedAt = -Infinity
  /** When the latest words that became a turn began. */
  #saidAt = -Infinity
  /** Confirmations on their way to the server. */
  #deciding = 0
  #limit = false
  /** Something was noticed from the user about a review, so time never stores it: only a yes or a press. */
  #unanswered = false
  /** The same, said while a change was under way and its window not there yet. */
  #objected = false
  /**
   * Of the open review: the model got a turn and asks itself, the fixed question is to be asked once
   * nobody speaks, or it has been asked.
   */
  #question: 'none' | 'models' | 'due' | 'asked' = 'none'
  /** An end that waits for a review, and afterwards for the closing sentence. */
  #held?: EndReason
  #closing?: { reason: EndReason; spoke: boolean; timer?: ReturnType<typeof setTimeout>; latest: ReturnType<typeof setTimeout> }
  /** What became of the latest confirmation. */
  #outcome = ''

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

  /** What the assistant's voice sounds like now, for the picture around the button. */
  get sound() {
    return this.#connection?.sound?.()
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
    this.#set({ state: 'error', message, settingsLink, confirmation: null, countdown: null })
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
    this.#agreedAt = -Infinity
    this.#deciding = 0
    this.#limit = false
    this.#unanswered = false
    this.#objected = false
    this.#question = 'none'
    this.#held = undefined
    this.#outcome = ''
    const events: ConnectionEvents = {
      state: (state) => { if (generation === this.#generation) this.#speechState(state) },
      userSpeaking: (active) => { if (generation === this.#generation) { this.#userSpeaking = active; this.#refresh() } },
      said: (startedAt, answer = 'yes') => {
        if (generation !== this.#generation) return
        this.#saidAt = Math.max(this.#saidAt, startedAt)
        if (answer === 'yes') this.#agreedAt = Math.max(this.#agreedAt, startedAt)
        else if (answer === 'no') this.#agreedAt = -Infinity
        // The model answers the turn, so it is the one that asks.
        if (this.#view.confirmation?.kind === 'review' && this.#question !== 'asked') this.#question = 'models'
        this.#noticed()
      },
      objected: (unclear) => {
        if (generation !== this.#generation) return
        if (unclear && this.#question === 'none') this.#question = 'due'
        this.#noticed()
      },
      decided: (startedAt, confirm) => {
        // After the daily limit only a press or time decides.
        if (generation !== this.#generation || this.#limit || this.#view.confirmation?.kind !== 'review'
          || startedAt - NOTICE_MS <= this.#openedAt) return false
        void this.#decide(confirm, 'speech', true)
        return true
      },
      toolCalls: (calls) => { if (generation === this.#generation) void this.#toolCalls(calls, generation) },
      usage: (usage) => { if (generation === this.#generation) void this.#usage(usage, generation) },
      limit: () => {
        if (generation !== this.#generation) return
        this.#endSoon('limit')
      },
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
      awaitingAnswer: () => generation === this.#generation && this.#view.confirmation?.kind === 'review',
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
    if (this.#speaking && this.#closing) this.#closing.spoke = true
    if (!this.#speaking && this.#endAfterSpeech) this.#endNow(this.#endAfterSpeech)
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
    const quiet = state === 'listening' && !this.#userSpeaking
    this.#count(quiet)
    this.#settle(quiet)
    if (quiet) this.#askAgain()
  }

  /** The user was heard. What a review shows is then no longer stored by time. */
  #noticed() {
    if (this.#view.confirmation?.kind === 'review') {
      this.#unanswered = true
      this.#refresh()
    } else if (this.#working > 0) this.#objected = true
  }

  /** The sentences that the widget says itself; none where the provider speaks. */
  get #sentences() {
    return this.#limit || !this.#connection?.say ? undefined
      : REVIEW_SENTENCES[primaryLanguage(conversationLanguage(this.#config!.language, navigator.language))]
  }

  /**
   * Asks the user itself to confirm the details, unless another result may have to be told too. Returns
   * whether it did.
   */
  #askToConfirm(calls: ToolCall[], outputs: Map<string, unknown>, { product }: Confirmation) {
    const sentences = this.#sentences
    const waiting = calls.filter(({ name }) => ![CANCEL_TOOL, CONFIRM_TOOL, END_TOOL].includes(name))
      .map(({ callId }) => outputs.get(callId) as { status?: string } | null)
    if (!sentences || !waiting.every((output) => output?.status === 'awaiting_confirmation')) return false
    const sentence = product === 'calendarbuddy' ? sentences.appointment : sentences.other
    for (const output of waiting)
      Object.assign(output!, { message: `The details are on screen, and the user was already asked aloud: "${sentence}" Reply only OK and wait.` })
    this.#connection!.say!(sentence)
    return true
  }

  /** Asks what the user meant, without a request to the model. Once per review. */
  #askAgain() {
    if (this.#question !== 'due' || this.#view.confirmation?.kind !== 'review') return
    const sentence = ASK_AGAIN[primaryLanguage(conversationLanguage(this.#config!.language, navigator.language))]
    // After the daily limit a spoken answer would reach nobody. A provider that hears itself asks itself.
    if (this.#limit || !sentence || !this.#connection?.say) return
    this.#question = 'asked'
    this.#connection.notify(`What the user said about the details on screen could not be understood, and they were asked aloud: "${sentence}" `
      + 'The details are no longer stored by time. Call confirm_actions only for a clear agreement and cancel_actions for a refusal. '
      + 'Do not ask this again.')
    this.#connection.say(sentence)
  }

  /** Runs the time of a review while nobody speaks and nothing runs, and starts it anew after that. */
  #count(quiet: boolean) {
    if (this.#view.confirmation?.kind !== 'review') return this.#stopCount()
    if (!quiet || this.#unanswered) {
      this.#stopCount()
      return this.#showCountdown(this.#unanswered ? 'manual' : 'waiting')
    }
    if (this.#countdown) return
    let left = REVIEW_SECONDS
    const own: Count = this.#countdown = {}
    own.timer = setInterval(() => {
      if (--left > 0) return this.#showCountdown(left)
      clearInterval(own.timer)
      void this.#runOut(own)
    }, 1000)
    this.#showCountdown(left)
  }

  #showCountdown(countdown: Countdown) {
    if (this.#view.countdown !== countdown) this.#set({ countdown })
  }

  #stopCount() {
    clearInterval(this.#countdown?.timer)
    this.#countdown = undefined
  }

  async #runOut(countdown: Count) {
    this.#showCountdown('saving')
    // The user may have begun to speak a moment ago. Then the countdown is no longer the current one.
    await this.#connection?.examined?.()
    if (this.#countdown === countdown) await this.#decide(true, 'timeout')
  }

  async #toolCalls(calls: ToolCall[], generation: number) {
    const connection = this.#connection!
    const actions = new Map((this.#options.pageActions ?? []).map((action) => [action.name, action]))
    const outputs = new Map<string, unknown>()
    const remote: ToolCall[] = []
    let ending = false
    let asked = false
    // A response that also cancels does not agree to what it cancels.
    const cancelling = calls.some((call) => call.name === CANCEL_TOOL)
    if (this.#working === 0) this.#objected = false
    this.#working++
    this.#refresh()
    for (const call of calls) {
      const action = actions.get(call.name)
      if (call.name === END_TOOL) {
        ending = true
        outputs.set(call.callId, { ok: true })
      } else if (call.name === CANCEL_TOOL) {
        const had = this.#view.confirmation !== null
        await this.#decide(false, 'speech')
        outputs.set(call.callId, had ? { cancelled: true } : { error: 'Nothing is waiting for confirmation.' })
      } else if (call.name === CONFIRM_TOOL) {
        outputs.set(call.callId, await this.#confirmBySpeech(cancelling))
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
        if (response.confirmation) {
          this.#ask(response.confirmation)
          asked = response.confirmation.kind === 'review' && this.#askToConfirm(calls, outputs, response.confirmation)
        }
      } catch (error) {
        if (generation !== this.#generation) return
        if (error instanceof ApiError && error.status === 401) return this.#signedOut()
        for (const call of remote) outputs.set(call.callId, { error: 'The action could not be run.' })
      }
    }
    if (generation !== this.#generation) return
    for (const call of calls) connection.sendToolResult(call.callId, outputs.get(call.callId))
    this.#working--
    if (ending) {
      this.#endSoon('requested')
      // The end waits for a review that only a yes or a press decides now, so the user has to be asked.
      if (this.#unanswered && this.#question !== 'asked') this.#question = 'due'
    }
    // The assistant has already said goodbye when it only ends the conversation.
    // After the daily limit no further answer is asked for.
    // The question has been asked, and nobody has spoken since: a confirmation by the model alone is no news.
    const early = this.#sentences && this.#view.confirmation?.kind === 'review' && this.#saidAt <= this.#openedAt
      && calls.every((call) => call.name === CONFIRM_TOOL)
    if (!(ending && calls.length === 1) && !this.#limit) connection.requestReply(...(asked || early ? [true] : []))
    this.#refresh()
  }

  /** The model says that the user agreed. Only a review, and only words since its window opened, can do that. */
  async #confirmBySpeech(cancelling: boolean): Promise<unknown> {
    const waiting = this.#view.confirmation
    if (!waiting) return { error: 'Nothing is waiting for confirmation. It may already have been decided.' }
    if (waiting.kind !== 'review')
      return { error: 'Only a press can confirm this. Ask the user to press Confirm on screen.' }
    if (cancelling || this.#agreedAt - NOTICE_MS <= this.#openedAt)
      return { error: 'The user has not agreed since the details appeared, so nothing was stored. Unless they were just asked, ask them to confirm the details or to press Confirm.' }
    return await this.#decide(true, 'speech')
  }

  #endSoon(reason: EndReason) {
    if (reason === 'limit') this.#limit = true
    // An end that already waits keeps waiting; the limit is the reason that counts.
    const waiting = this.#closing ?? (this.#held ? { reason: this.#held } : undefined)
    if (waiting) {
      if (reason !== 'limit') return
      if (this.#closing) this.#closing.reason = reason
      else this.#held = reason
      return
    }
    if (this.#view.confirmation?.kind === 'review' || this.#deciding) return this.#hold(reason)
    this.#endAfterSpeech = reason
    clearTimeout(this.#lastWords)
    this.#lastWords = setTimeout(() => this.#endNow(reason), this.#speaking ? LAST_WORDS_MS : LAST_WORDS_MS / 3)
  }

  #endNow(reason: EndReason) {
    // Something may still open or decide a review.
    if (this.#view.confirmation?.kind === 'review' || this.#working > 0 || this.#deciding) return this.#hold(reason)
    void this.end(reason)
  }

  #hold(reason: EndReason) {
    this.#held = this.#limit ? 'limit' : reason
    this.#endAfterSpeech = undefined
    clearTimeout(this.#lastWords)
  }

  /** Carries out an end that waited for a review. */
  #settle(quiet: boolean) {
    if (this.#held && this.#view.confirmation?.kind !== 'review' && !this.#working && !this.#deciding) {
      const reason = this.#held
      this.#held = undefined
      // At the limit nothing more is said; otherwise the assistant still tells the result.
      if (this.#limit || this.#view.confirmation) return this.#endAfterReview(reason)
      this.#closing = { reason, spoke: this.#speaking, latest: setTimeout(() => this.#endAfterReview(this.#closing!.reason), CLOSING_MAX_MS) }
    }
    const closing = this.#closing
    if (!closing) return
    clearTimeout(closing.timer)
    if (quiet) closing.timer = setTimeout(() => this.#endAfterReview(closing.reason), closing.spoke ? CLOSING_PAUSE_MS : LAST_WORDS_MS)
  }

  /** The status line keeps what became of the review. */
  #endAfterReview(reason: EndReason) {
    void this.end(reason, [this.#outcome, END_MESSAGES[reason]].filter(Boolean).join(' '))
  }

  #stopClosing() {
    clearTimeout(this.#closing?.timer)
    clearTimeout(this.#closing?.latest)
    this.#closing = undefined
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
    const review = confirmation.kind === 'review'
    // An end that was already on its way waits for this review.
    const ending = this.#closing?.reason ?? this.#endAfterSpeech
    if (review && ending) {
      this.#stopClosing()
      this.#hold(ending)
    }
    this.#stopCount()
    this.#openedAt = performance.now()
    this.#unanswered = review && this.#objected
    // What was said before the window is answered by the question that comes with it.
    this.#question = this.#unanswered ? 'models' : 'none'
    this.#objected = false
    this.#set({ confirmation, countdown: review ? 'waiting' : null })
    clearTimeout(this.#confirmTimer)
    // A review lasts as long as the conversation, so pauses do not use up its time.
    if (!review) this.#confirmTimer = setTimeout(() => void this.#expire(), confirmation.expiresInSeconds * 1000)
    this.#refresh()
  }

  async #expire() {
    if (!this.#view.confirmation) return
    await this.#decide(false, 'timeout')
    if (this.#limit) return
    this.#connection?.notify('Nobody confirmed in time, so the actions were discarded. Tell the user briefly.')
    this.#connection?.requestReply()
  }

  /** The user pressed Confirm or Cancel. */
  async decide(confirm: boolean): Promise<void> {
    await this.#decide(confirm, 'button')
  }

  /**
   * Closes the window and confirms or cancels once. Returns the result for the model. What the model did
   * not ask for itself is reported to it; `direct` says that the user's words came past it.
   */
  async #decide(confirm: boolean, by: Decider, direct = false): Promise<unknown> {
    const confirmation = this.#view.confirmation
    if (!confirmation || !this.#session) return
    const generation = this.#generation
    const review = confirmation.kind === 'review'
    // A press on Confirm or Cancel, and the time of a review, are news to the model.
    const report = direct || by === 'button' || (review && by === 'timeout')
    clearTimeout(this.#confirmTimer)
    this.#stopCount()
    this.#deciding++
    // Removing the dialog first makes a second press impossible.
    this.#set({ confirmation: null, countdown: null })
    let output: unknown
    let message: string
    let known = false
    try {
      const result = await this.#deps.api.confirm(this.#session, confirmation.id, confirm, ...(by === 'button' ? [] : [by]))
      if (result.changed.length) this.#options.onChanged?.(result.changed)
      output = { outcome: result.outcome, results: result.results }
      const failed = result.results.find((entry) => !entry.ok)
      known = !failed
      if (!confirm) message = review ? 'Nothing was saved.' : 'Cancelled.'
      else if (!review) message = failed ? 'Some actions failed.' : 'Done.'
      else message = failed ? `Not saved: ${String((failed.output as { error?: unknown } | null)?.error ?? 'the product refused it.')}` : 'Saved.'
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) return this.#signedOut()
      // The server says so when it ran nothing. Any other failure leaves that open.
      const refused = error instanceof ApiError && [404, 409].includes(error.status)
      output = { error: refused ? 'The confirmation was not accepted, so nothing was changed.'
        : 'The confirmation got no answer. It may or may not have been carried out.' }
      message = !refused ? 'It is not known whether this was carried out.' : review ? 'Nothing was saved.' : 'The actions were not run.'
    }
    if (generation !== this.#generation) return
    this.#outcome = message
    const sentences = review && known && report ? this.#sentences : undefined
    const told = sentences && (confirm ? sentences.saved : sentences.canceled)
    // Before the end that may wait for this review is carried out.
    if (told) this.#connection!.say!(told, true)
    // Beginning to speak clears the line, so this comes after it.
    this.#set({ message })
    this.#deciding--
    if (report && !this.#limit) {
      const what = by === 'timeout' ? 'Nobody answered, so the details on screen were confirmed automatically. ' : ''
      this.#connection?.notify(`${what}Confirmation result: ${JSON.stringify(output)}. ${told ? `The user was told: "${told}"` : 'Tell the user briefly.'}`)
      if (!told) this.#connection?.requestReply()
    }
    this.#refresh()
    return output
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
    this.#stopCount()
    this.#stopClosing()
    this.#held = undefined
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
    const unsaved = confirmation?.kind === 'review' ? 'Nothing was saved.' : ''
    this.#set({
      state: failed ? 'error' : 'ended', confirmation: null, countdown: null,
      message: [message, unsaved].filter(Boolean).join(' '), settingsLink: reason === 'limit',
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
