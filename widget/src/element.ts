import { automaticVoice, preferredVoice } from '../../shared/voices.ts'
import { type VoiceApi, voiceApi } from './api.ts'
import { ConversationController, type Dependencies, type Registration, type View } from './conversation.ts'
import type { ConnectionEvents, ConnectionOptions, ProviderConnection } from './provider/types.ts'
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

const speech: Dependencies['speech'] = {
  supported: (recognition) => 'speechSynthesis' in window && (recognition === 'tinyasr'
    ? ['WebAssembly', 'Worker', 'AudioContext', 'AudioWorkletNode', 'DecompressionStream'].every((name) => name in window)
      && navigator.mediaDevices !== undefined && globalThis.crypto?.subtle !== undefined
    : 'SpeechRecognition' in window || 'webkitSpeechRecognition' in window),
  // Safari speaks later only if something was spoken during the press.
  unlock: () => speechSynthesis.speak(new SpeechSynthesisUtterance('')),
  online: (language, preferred) => {
    const voices = speechSynthesis.getVoices()
    return (preferredVoice(voices, language, preferred) ?? automaticVoice(voices, language))?.localService === false
  },
}

/** The engine, its worker, and the model are loaded only for a conversation that uses them. */
const onDevice: Dependencies['onDevice'] = () => {
  const context = new AudioContext()
  void context.resume().catch(() => {})
  return {
    load: async (language, signal, progress) =>
      (await import('./speech/tinyasr.ts')).tinyAsr(context, language, signal, progress),
    discard: () => void context.close().catch(() => {}),
  }
}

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

  register(options: Registration) {
    if (options?.contract !== CONTRACT_VERSION) {
      console.error(`homebuddy-voice supports embedding contract version ${CONTRACT_VERSION} only.`)
      return
    }
    this.#options = options
    this.#api = this.overrides.api ?? voiceApi(options.getToken)
    this.#controller = new ConversationController(options, {
      connect: connectProvider,
      getMedia: () => navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }),
      consent,
      speech,
      onDevice,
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
  }

  disconnectedCallback() {
    window.removeEventListener('pagehide', this.#leave)
    document.removeEventListener('visibilitychange', this.#visibility)
    clearInterval(this.#poll)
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

  #render(view: View) {
    const parts = this.#parts
    if (!parts) return
    const { button, status, text, link, notice, confirm } = parts
    const waiting = view.confirmation !== null
    const state = waiting ? 'waiting for confirmation' : STATE_NAMES[view.state]
    const running = view.state in STATUS
    button.setAttribute('aria-label', running ? `Stop voice control, ${state}` : `Start voice control, ${state}`)
    button.setAttribute('aria-pressed', String(running))
    button.dataset.state = view.state
    const message = waiting ? 'Waiting for your confirmation'
      : view.message || (running ? STATUS[view.state as keyof typeof STATUS] : '')
    text.textContent = message
    link.hidden = !view.settingsLink
    link.href = settingsUrl()
    status.hidden = !message

    if (view.state === 'notice') {
      parts.noticeText.textContent = noticeText(view)
      open(notice)
    } else close(notice)

    if (view.confirmation) {
      if (!confirm.open) {
        parts.confirmTitle.textContent = view.confirmation.title
        parts.confirmItems.replaceChildren(...view.confirmation.items.map((item) => {
          const entry = document.createElement('li')
          entry.textContent = item.text
          if (item.details) {
            const details = document.createElement('small')
            details.textContent = item.details
            entry.append(details)
          }
          return entry
        }))
        parts.yes.className = view.confirmation.danger ? 'danger' : 'primary'
        open(confirm)
        parts.no.focus()
      }
    } else close(confirm)
  }
}

/** Names everyone who receives something of the conversation. */
function noticeText({ providerName, browserSpeech, onDeviceMegabytes, onlineVoice }: View) {
  const text = `The text and the data the assistant looks up are sent to ${providerName}.`
  const speech = browserSpeech
    ? `When you talk to the assistant, your browser turns your speech into text and may send the audio to its manufacturer. ${text}`
    : onDeviceMegabytes
      ? 'When you talk to the assistant, your speech is turned into text on this device, and the audio stays here. '
        + `Before the first conversation the device loads about ${onDeviceMegabytes} MB for this. ${text}`
      : `When you talk to the assistant, your speech and the data it looks up are sent to ${providerName}.`
  return onlineVoice ? `${speech} The voice that answers works online: the text of the answers may be sent to its maker.` : speech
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
      <button type="button" class="talk">${MICROPHONE}</button>
    </div>
    <dialog class="notice" aria-labelledby="notice-title">
      <h2 id="notice-title">Before you talk</h2><p></p>
      <div class="actions"><button type="button" class="secondary">Not now</button><button type="button" class="primary">Agree and start</button></div>
    </dialog>
    <dialog class="confirm" aria-labelledby="confirm-title">
      <h2 id="confirm-title"></h2><ul></ul>
      <div class="actions"><button type="button" class="secondary">Cancel</button><button type="button">Confirm</button></div>
    </dialog>`
  const find = <T extends Element>(selector: string) => root.querySelector(selector) as unknown as T
  const notice = find<HTMLDialogElement>('.notice')
  const confirm = find<HTMLDialogElement>('.confirm')
  const parts = {
    button: find<HTMLButtonElement>('.talk'),
    status: find<HTMLParagraphElement>('.status'),
    text: find<HTMLSpanElement>('.status span'),
    link: find<HTMLAnchorElement>('.status a'),
    notice,
    noticeText: find<HTMLParagraphElement>('.notice p'),
    confirm,
    confirmTitle: find<HTMLHeadingElement>('#confirm-title'),
    confirmItems: find<HTMLUListElement>('.confirm ul'),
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
