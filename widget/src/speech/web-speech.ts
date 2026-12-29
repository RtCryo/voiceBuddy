// The Web Speech API. TypeScript has no types for its recognition half.

import type { Recognizer, RecognizerEvents } from './recognizer.ts'

type WebResult = { readonly isFinal: boolean; readonly 0: { readonly transcript: string } }

export type Recognition = {
  lang: string
  continuous: boolean
  interimResults: boolean
  processLocally?: boolean
  onstart: (() => void) | null
  onresult: ((event: { results: ArrayLike<WebResult> }) => void) | null
  onerror: ((event: { error: string }) => void) | null
  onend: (() => void) | null
  start(): void
  abort(): void
}

export type RecognitionClass = {
  new (): Recognition
  available?(options: { langs: string[]; processLocally: boolean }): Promise<string>
}

const RESTART_MS = 150
/**
 * Waits before the next attempts after a `network` error, so that a short outage is bridged. The
 * error after the last wait is final. A recognized word starts the list again.
 */
const NETWORK_WAITS_MS = [500, 1000, 2000, 4000]
const FATAL = ['not-allowed', 'service-not-allowed', 'audio-capture', 'language-not-supported', 'network']

export function webSpeechRecognizer(Recognition: RecognitionClass): Recognizer {
  let active = false
  let recognition: Recognition | undefined
  let networkErrors = 0
  let restartWait = RESTART_MS

  const stop = () => {
    active = false
    recognition?.abort()
  }
  const restart = () => {
    try { recognition!.start() } catch { /* already running */ }
  }

  return {
    stop,
    async start(language: string, events: RecognizerEvents) {
      active = true
      const local = await Recognition.available?.({ langs: [language], processLocally: true }).catch(() => '') === 'available'
      if (!active) return
      const own = recognition = new Recognition()
      own.lang = language
      own.continuous = true
      own.interimResults = true
      if (local) own.processLocally = true
      own.onresult = (event) => {
        if (!active) return
        networkErrors = 0
        events.results(Array.from(event.results, (result) => ({ text: result[0].transcript, final: result.isFinal })))
      }
      return new Promise<void>((resolve, reject) => {
        let listening = false
        own.onstart = () => {
          listening = true
          resolve()
        }
        own.onerror = ({ error }) => {
          // The browser ends the recognition after an error, and onend starts it again.
          if (!active || !FATAL.includes(error)) return
          if (error === 'network') {
            const wait = NETWORK_WAITS_MS[networkErrors++]
            if (wait !== undefined) {
              restartWait = wait
              return
            }
          }
          stop()
          if (listening) events.failed(error)
          else reject(error)
        }
        own.onend = () => {
          if (!active) return
          events.restarted()
          setTimeout(() => { if (active) restart() }, restartWait)
          restartWait = RESTART_MS
        }
        own.start()
      })
    },
  }
}
