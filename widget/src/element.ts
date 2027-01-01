import type { Confirmation } from '../../shared/types.ts'
import { type VoiceApi, voiceApi } from './api.ts'
import { ConversationController, type Dependencies, REVIEW_SECONDS, type Registration, type View } from './conversation.ts'
import type { ConnectionEvents, ConnectionOptions, ProviderConnection } from './provider/types.ts'
import { Ring } from './ring.ts'
import styles from './styles.ts'

export const CONTRACT_VERSION = 1

const STATE_NAMES = {
  idle: 'ready', notice: 'ready', ended: 'ready', error: 'error',
  connecting: 'connecting', listening: 'listening', speaking: 'speaking', working: 'working',
} as const

const STATUS = { connecting: 'Connecting…', listening: 'Listening', speaking: 'Speaking', working: 'Working…' } as const

const MICROPHONE = '<svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg>'

async function connectProvider(provider: string, events: ConnectionEvents, options: ConnectionOptions): Promise<ProviderConnection> {
  if (provider === 'claude') return (await import('./provider/claude.ts')).claudeConnection(events, options)
  if (provider === 'openai') return (await import('./provider/openai.ts')).openAiConnection(events)
  if (provider === 'simulated') return (await import('./provider/simulated.ts')).simulatedConnection(events)
  throw new Error('Unknown provider')
}

const supported: Dependencies['supported'] = (speech) => navigator.mediaDevices?.getUserMedia !== undefined
  && (speech === 'provider' || ('AudioContext' in window && 'AudioWorkletNode' in window))

const audio: Dependencies['audio'] = () => {
  const context = new AudioContext()
  void context.resume().catch(() => {})
  return context
}

/**
 * Without echo cancellation the level of the sound stays true, by which the speech service tells the user
 * from the loudspeaker.
 */
const getMedia: Dependencies['getMedia'] = (speech) => navigator.mediaDevices.getUserMedia({
  audio: speech === 'provider' ? { echoCancellation: true, noiseSuppression: true }
    : { channelCount: 1, echoCancellation: false, noiseSuppression: true, autoGainControl: true },
})

/** Earlier versions kept files for a recognition on the device, about 70 MB. */
const removeOldFiles = () => { if ('caches' in window) void caches.delete('homebuddy-voice-asr').catch(() => {}) }

const consent: Dependencies['consent'] = {
  given: (recipients) => {
    try { return localStorage.getItem(`homebuddy-voice-consent:${recipients}`) === 'yes' } catch { return false }
  },
  give: (recipients) => {
    try { localStorage.setItem(`homebuddy-voice-consent:${recipients}`, 'yes') } catch { /* asked again next time */ }
  },
}

export class HomebuddyVoice extends HTMLElement {
  static readonly contract = CONTRACT_VERSION
  /** Replaced by tests. */
  overrides: Partial<Dependencies> = {}
  #controller?: ConversationController
  #options?: Registration
  #api?: VoiceApi
  #poll?: ReturnType<typeof setInterval>
  #configured = false
  #loading = false
  #parts?: ReturnType<typeof build>
  /** What the product was last told. */
  #active = false
  /** The confirmation that the window shows. */
  #shown?: string

  register(options: Registration) {
    if (options?.contract !== CONTRACT_VERSION) {
      console.error(`homebuddy-voice supports embedding contract version ${CONTRACT_VERSION} only.`)
      return
    }
    this.#options = options
    this.#api = this.overrides.api ?? voiceApi(options.getToken)
    this.#controller = new ConversationController(options, {
      connect: connectProvider,
      getMedia,
      consent,
      supported,
      audio,
      ...this.overrides,
      api: this.#api,
      render: (view) => this.#render(view),
    })
    if (this.isConnected) this.#watch()
  }

  connectedCallback() {
    this.hidden = !this.#configured
    window.addEventListener('pagehide', this.#leave)
    document.addEventListener('visibilitychange', this.#visibility)
    if (this.#options) this.#watch()
    removeOldFiles()
  }

  disconnectedCallback() {
    window.removeEventListener('pagehide', this.#leave)
    document.removeEventListener('visibilitychange', this.#visibility)
    clearInterval(this.#poll)
    this.#parts?.ring.stop()
    void this.#controller?.end('button')
  }

  #leave = () => void this.#controller?.end('hidden')
  #visibility = () => { if (document.visibilityState === 'hidden') this.#leave() }

  /** Shows the button only for a signed-in user while voice control is on. */
  #watch() {
    let signedIn = false
    const check = async () => {
      const token = Boolean(this.#options!.getToken())
      if (token === signedIn || this.#loading) return
      if (!token) {
        signedIn = false
        this.hidden = true
        this.#configured = false
        void this.#controller!.end('signed_out')
        return
      }
      this.#loading = true
      try {
        const config = await this.#api!.config()
        signedIn = true
        this.#configured = config.enabled
        this.#controller!.prepare(config)
        if (config.enabled) this.#show()
      } catch {
        // voiceBuddy is not available: the product shows no button and no error.
        signedIn = true
      } finally {
        this.#loading = false
      }
    }
    clearInterval(this.#poll)
    this.#poll = setInterval(() => void check(), 1000)
    void check()
  }

  #show() {
    this.#parts ??= build(this.shadowRoot ?? this.attachShadow({ mode: 'open' }), this.#controller!)
    this.hidden = false
    this.#render(this.#controller!.view)
  }

  #report(active: boolean) {
    if (active === this.#active) return
    this.#active = active
    this.#options?.onConversation?.(active)
  }

  #render(view: View) {
    const parts = this.#parts
    if (!parts) return
    const { button, ring, status, text, link, notice, confirm } = parts
    const waiting = view.confirmation !== null
    const state = waiting ? 'waiting for confirmation' : STATE_NAMES[view.state]
    const running = view.state in STATUS
    button.setAttribute('aria-label', running ? `Stop voice control, ${state}` : `Start voice control, ${state}`)
    button.setAttribute('aria-pressed', String(running))
    button.dataset.state = view.state
    this.#report(running || waiting || view.state === 'notice')
    if (view.state === 'speaking' && this.isConnected) ring.start(() => this.#controller?.sound)
    else ring.stop()
    const message = waiting ? 'Waiting for your confirmation'
      : view.message || (running ? STATUS[view.state as keyof typeof STATUS] : '')
    // Writing the same text again could have it announced again, every second of a countdown.
    if (text.textContent !== message) text.textContent = message
    link.hidden = !view.settingsLink
    link.href = settingsUrl()
    status.hidden = !message

    if (view.state === 'notice') {
      parts.noticeText.textContent = noticeText(view)
      open(notice)
    } else close(notice)

    const { confirmation, countdown } = view
    if (!confirmation) {
      this.#shown = undefined
      return close(confirm)
    }
    const review = confirmation.kind === 'review'
    parts.countdown.hidden = !review
    if (review) parts.countdown.textContent = countdownText(countdown)
    // A browser may close a modal window by itself; it must not stay away while the time runs.
    if (this.#shown === confirmation.id && confirm.open) return
    this.#shown = confirmation.id
    parts.confirmTitle.textContent = confirmation.title
    parts.confirmItems.replaceChildren(...confirmation.items.map(listItem))
    // Screen readers hear once what the visible line counts down.
    parts.countdownNote.textContent = review
      ? `Without an answer this is confirmed automatically after ${REVIEW_SECONDS} seconds of silence.` : ''
    if (review) confirm.setAttribute('aria-describedby', parts.countdownNote.id)
    else confirm.removeAttribute('aria-describedby')
    parts.yes.className = confirmation.danger ? 'danger' : 'primary'
    parts.confirmBody.scrollTop = 0
    open(confirm)
    const preselected = review ? parts.yes : parts.no
    preselected.focus()
  }
}

/** All texts of a preview come from a product and may hold markup, so they are only ever set as text. */
function listItem(item: Confirmation['items'][number]) {
  const entry = document.createElement('li')
  const add = (tag: string, text: string, parent: Element = entry) => {
    const element = document.createElement(tag)
    element.textContent = text
    parent.append(element)
  }
  entry.textContent = item.text
  if (item.details) add('small', item.details)
  if (item.fields) {
    const list = document.createElement('dl')
    for (const { label, value } of item.fields) {
      add('dt', label, list)
      add('dd', value, list)
    }
    entry.append(list)
  }
  return entry
}

function countdownText(countdown: View['countdown']) {
  if (countdown === 'saving') return 'Saving…'
  if (countdown === 'manual') return 'Press Confirm or Cancel'
  if (typeof countdown !== 'number') return 'Waiting for you to finish'
  return `Confirms automatically in ${countdown} s`
}

/** Names everyone who receives something of the conversation. */
function noticeText({ providerName, homeSpeech }: View) {
  return homeSpeech
    ? 'When you talk to the assistant, the audio goes to the homeBuddy computer at your home. It turns your speech into text, '
      + `stores none of the audio, and sends it to nobody. The text and the data the assistant looks up are sent to ${providerName}.`
    : `When you talk to the assistant, your speech and the data it looks up are sent to ${providerName}.`
}

/** The settings web service: voice.<domain> next to the product's own host. */
function settingsUrl() {
  const host = location.host.replace(/^[^.]+\./, '')
  return host === location.host ? '/' : `${location.protocol}//voice.${host}/`
}

const open = (dialog: HTMLDialogElement) => { if (!dialog.open) dialog.showModal() }
const close = (dialog: HTMLDialogElement) => { if (dialog.open) dialog.close() }

function build(root: ShadowRoot, controller: ConversationController) {
  root.innerHTML = `<style>${styles}</style>
    <div class="dock">
      <p class="status" role="status" aria-live="polite" hidden><span></span> <a hidden target="_blank" rel="noopener">Open voice settings</a></p>
      <div class="control"><button type="button" class="talk">${MICROPHONE}</button><span class="wave"></span><span class="wave"></span><canvas class="ring" aria-hidden="true"></canvas></div>
    </div>
    <dialog class="notice" aria-labelledby="notice-title">
      <h2 id="notice-title">Before you talk</h2><p></p>
      <div class="actions"><button type="button" class="secondary">Not now</button><button type="button" class="primary">Agree and start</button></div>
    </dialog>
    <dialog class="confirm" aria-labelledby="confirm-title">
      <h2 id="confirm-title"></h2>
      <div class="body" tabindex="0" role="group" aria-labelledby="confirm-title"><ul></ul></div>
      <p class="countdown" aria-hidden="true"></p><p class="hidden-text" id="confirm-countdown-note"></p>
      <div class="actions"><button type="button" class="secondary">Cancel</button><button type="button">Confirm</button></div>
    </dialog>`
  const find = <T extends Element>(selector: string) => root.querySelector(selector) as unknown as T
  const notice = find<HTMLDialogElement>('.notice')
  const confirm = find<HTMLDialogElement>('.confirm')
  const parts = {
    button: find<HTMLButtonElement>('.talk'),
    ring: new Ring(find<HTMLCanvasElement>('.ring')),
    status: find<HTMLParagraphElement>('.status'),
    text: find<HTMLSpanElement>('.status span'),
    link: find<HTMLAnchorElement>('.status a'),
    notice,
    noticeText: find<HTMLParagraphElement>('.notice p'),
    confirm,
    confirmTitle: find<HTMLHeadingElement>('#confirm-title'),
    confirmItems: find<HTMLUListElement>('.confirm ul'),
    confirmBody: find<HTMLDivElement>('.confirm .body'),
    countdown: find<HTMLParagraphElement>('.countdown'),
    countdownNote: find<HTMLParagraphElement>('#confirm-countdown-note'),
    no: find<HTMLButtonElement>('.confirm .secondary'),
    yes: find<HTMLButtonElement>('.confirm .actions button:last-child'),
  }
  parts.button.addEventListener('click', () => void controller.press())
  find<HTMLButtonElement>('.notice .secondary').addEventListener('click', () => controller.decline())
  find<HTMLButtonElement>('.notice .primary').addEventListener('click', () => void controller.agree())
  parts.no.addEventListener('click', () => void controller.decide(false))
  parts.yes.addEventListener('click', () => void controller.decide(true))
  // Escape cancels, it does not just hide the window.
  notice.addEventListener('cancel', (event) => { event.preventDefault(); controller.decline() })
  confirm.addEventListener('cancel', (event) => { event.preventDefault(); void controller.decide(false) })
  return parts
}
