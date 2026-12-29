import type { FailureCode, TurnInput } from '../../../shared/types.ts'
import { recognitionLanguage } from '../../../shared/voices.ts'
import { Dialogue } from '../speech/dialogue.ts'
import type { SpeakerEnvironment } from '../speech/speaker.ts'
import { type RecognitionClass, webSpeechRecognizer } from '../speech/web-speech.ts'
import type { ConnectionEvents, ConnectionOptions, ProviderConnection } from './types.ts'

const MESSAGES: Partial<Record<FailureCode, string>> = {
  'not-allowed': 'The microphone is blocked. Allow it for this site in your browser, then press again.',
  'audio-capture': 'No microphone was found.',
  'service-not-allowed': 'Speech recognition is switched off in this browser.',
  'language-not-supported': 'Speech recognition of this browser does not know this language.',
  network: 'Speech recognition of this browser cannot be reached.',
  'no-voice': 'This browser could not speak the answer.',
  'model-unavailable': 'Speech recognition could not be loaded.',
  'recognition-slow': 'This device is too slow for recognition on the device.',
}
/** Code and message of an error of the speech functions. */
const speechFailure = (error: unknown): [FailureCode, string] => {
  const message = MESSAGES[error as FailureCode]
  return message ? [error as FailureCode, message] : ['speech-failed', 'Speech recognition does not work in this browser.']
}

export type SpeechEnvironment = SpeakerEnvironment & { Recognition: RecognitionClass }

const browserEnvironment = (): SpeechEnvironment => {
  const names = window as unknown as Record<string, RecognitionClass | undefined>
  return {
    Recognition: (names.SpeechRecognition ?? names.webkitSpeechRecognition)!,
    synthesis: speechSynthesis,
    Utterance: SpeechSynthesisUtterance,
  }
}

/** Claude works with text: the device hears and speaks, and each turn goes through voiceBuddy. */
export function claudeConnection(
  events: ConnectionEvents, options: ConnectionOptions, env: SpeechEnvironment = browserEnvironment(),
): ProviderConnection {
  let open = false
  let closed = false
  let running: { controller: AbortController; input: TurnInput[]; accepted: boolean } | undefined
  let replyWanted = false
  /** Calls whose results are still to come. Everything else waits for them. */
  const outstanding = new Set<string>()
  let results: TurnInput[] = []
  let waiting: TurnInput[] = []

  const language = recognitionLanguage(options.language, navigator.language)
  const recognizer = options.recognizer ?? webSpeechRecognizer(env.Recognition)
  const speech = new Dialogue(language, {
    turn(words, interrupted) {
      // The user went on speaking, so an answer to the earlier words is not wanted.
      stop()
      if (interrupted) {
        waiting.push({ type: 'note', text: `The user interrupted you while you were saying: "${interrupted}". They did not hear the rest.` })
      }
      waiting.push({ type: 'text', text: words })
      requestReply()
    },
    busy: () => running !== undefined || outstanding.size > 0,
    interrupted: stop,
    userSpeaking: events.userSpeaking,
    speaking(active) {
      if (active) events.userSpeaking(false)
      events.state(active ? 'speaking' : 'listening')
    },
    failed: (error) => events.error(...speechFailure(error)),
  }, recognizer, env, options.browserVoices)

  function stop() {
    if (!running) return
    const { controller, input, accepted } = running
    running = undefined
    controller.abort()
    if (accepted) return
    // voiceBuddy may not have got this input, so it goes with the next turn.
    results = [...input.filter((entry) => entry.type === 'result'), ...results]
    waiting = [...input.filter((entry) => entry.type !== 'result'), ...waiting]
  }

  function requestReply() {
    replyWanted = true
    if (!open || closed || running || outstanding.size) return
    const input = [...results, ...waiting]
    replyWanted = false
    if (!input.length) return
    results = []
    waiting = []
    void run(input)
  }

  async function run(input: TurnInput[]) {
    const controller = new AbortController()
    const own: NonNullable<typeof running> = running = { controller, input, accepted: false }
    try {
      const answer = await options.turn(input, controller.signal)
      own.accepted = true
      let done = false
      for await (const event of answer) {
        if (controller.signal.aborted) return
        if (event.type === 'text') speech.say(event.text)
        else if (event.type === 'error') return events.error('turn-failed', event.message)
        else {
          done = true
          running = undefined
          speech.finish()
          events.userSpeaking(false)
          for (const call of event.calls) outstanding.add(call.callId)
          if (event.calls.length) events.toolCalls(event.calls)
          if (event.limitReached) events.limit()
          else if (replyWanted) requestReply()
        }
      }
      if (!done && !controller.signal.aborted) events.error('turn-lost')
    } catch (error) {
      if (controller.signal.aborted) return
      running = undefined
      // Not `instanceof ApiError`: this chunk must not import the entry script.
      const { code, message } = error as { code?: unknown; message: string }
      if (code === 'limit_reached') events.limit()
      else if (typeof code === 'string') events.error('turn-refused', message)
      else events.error('turn-lost')
    }
  }

  return {
    async connect(_media, ask) {
      // Before the session: without a microphone none is opened.
      try { await speech.start() } catch (error) { return events.error(...speechFailure(error)) }
      if (closed) return
      const answer = await ask({ type: 'text-turns', language })
      if (answer.type !== 'text-turns') throw new Error('Unexpected connection type')
      open = true
      if (replyWanted) requestReply()
    },
    // voiceBuddy compares the tools itself with every turn.
    updateTools() {},
    sendToolResult(callId, output) {
      outstanding.delete(callId)
      results.push({ type: 'result', callId, output })
    },
    notify(text) {
      waiting.push({ type: 'note', text })
    },
    requestReply,
    close() {
      closed = true
      stop()
      speech.stop()
    },
  }
}
