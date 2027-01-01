import type { FailureCode, TurnInput } from '../../../shared/types.ts'
import { Dialogue } from '../speech/dialogue.ts'
import { type Microphone, microphone } from '../speech/microphone.ts'
import { ServiceRecognizer } from '../speech/service-recognizer.ts'
import { Speaker } from '../speech/speaker.ts'
import { decisionOf } from '../speech/text.ts'
import type { ConnectionEvents, ConnectionOptions, ProviderConnection } from './types.ts'

const MESSAGES: Partial<Record<FailureCode, string>> = {
  'audio-capture': 'The microphone was disconnected.',
  'speech-unavailable': 'Speech is not available at the moment, because the homeBuddy computer does not answer.',
  'speech-failed': 'Speech on the homeBuddy computer failed.',
  'speech-slow': 'The homeBuddy computer is too slow at the moment.',
}

/** Claude works with text: homeBuddy hears and speaks, and each turn goes through voiceBuddy. */
export function claudeConnection(
  events: ConnectionEvents, options: ConnectionOptions, open: (context: AudioContext, stream: MediaStream) => Microphone = microphone,
): ProviderConnection {
  let ready = false
  let closed = false
  let running: { controller: AbortController; input: TurnInput[]; accepted: boolean; silent: boolean } | undefined
  let hearing = false
  let replyWanted: 'silent' | 'spoken' | undefined
  /** Calls whose results are still to come. Everything else waits for them. */
  const outstanding = new Set<string>()
  let results: TurnInput[] = []
  let waiting: TurnInput[] = []

  const failed = (code: FailureCode) => events.error(code, MESSAGES[code])
  /** The conversation does not end for silence while the user speaks or waits for the answer. */
  const report = () => { if (!closed) events.userSpeaking(hearing || answering()) }
  const answering = () => running !== undefined && !running.silent
  const analyser = options.audio!.createAnalyser()
  analyser.fftSize = 256
  analyser.connect(options.audio!.destination)
  const speaker = new Speaker(options.audio!, options.speak, {
    speaking: (active) => events.state(active ? 'speaking' : 'listening'), failed,
  }, analyser)
  let recognizer: ServiceRecognizer | undefined
  let dialogue: Dialogue | undefined

  function heard(words: string, startedAt: number, interrupted: string | undefined, answer: 'yes' | 'no' | 'other') {
    if (answer !== 'other' && decisionOf(words) === answer && events.decided(startedAt, answer === 'yes')) {
      if (!running?.silent) stop()
      // Claude does not wait long for the results of its calls.
      if (results.length) requestReply(true)
      return
    }
    events.said(startedAt, answer)
    // The user went on speaking, so an answer to the earlier words is not wanted.
    stop()
    if (interrupted) {
      waiting.push({ type: 'note', text: `The user interrupted you while you were saying: "${interrupted}". They did not hear the rest.` })
    }
    waiting.push({ type: 'text', text: words })
    requestReply()
  }

  function stop() {
    if (!running) return
    const { controller, input, accepted } = running
    running = undefined
    controller.abort()
    report()
    if (accepted) return
    // voiceBuddy may not have got this input, so it goes with the next turn.
    results = [...input.filter((entry) => entry.type === 'result'), ...results]
    waiting = [...input.filter((entry) => entry.type !== 'result'), ...waiting]
  }

  function requestReply(silent = false) {
    if (replyWanted !== 'spoken') replyWanted = silent ? 'silent' : 'spoken'
    if (!ready || closed || running || outstanding.size) return
    const input = [...results, ...waiting]
    const own = replyWanted === 'silent'
    replyWanted = undefined
    if (!input.length) return
    results = []
    waiting = []
    void run(input, own)
  }

  async function run(input: TurnInput[], silent: boolean) {
    const controller = new AbortController()
    const own: NonNullable<typeof running> = running = { controller, input, accepted: false, silent }
    report()
    try {
      const answer = await options.turn(input, controller.signal)
      own.accepted = true
      let done = false
      for await (const event of answer) {
        if (controller.signal.aborted) return
        if (event.type === 'text') { if (!silent) speaker.say(event.text) }
        else if (event.type === 'error') return events.error('turn-failed', event.message)
        else {
          done = true
          running = undefined
          if (!silent) speaker.finish()
          report()
          for (const call of event.calls) outstanding.add(call.callId)
          if (event.calls.length) events.toolCalls(event.calls)
          if (event.limitReached) events.limit()
          else if (replyWanted) requestReply(replyWanted === 'silent')
        }
      }
      if (!done && !controller.signal.aborted) events.error('turn-lost')
    } catch (error) {
      if (controller.signal.aborted) return
      running = undefined
      report()
      // Not `instanceof ApiError`: this chunk must not import the entry script.
      const { code, message } = error as { code?: unknown; message: string }
      if (code === 'limit_reached') events.limit()
      else if (typeof code === 'string') events.error('turn-refused', message)
      else events.error('turn-lost')
    }
  }

  return {
    async connect(media, ask) {
      recognizer = new ServiceRecognizer(open(options.audio!, media), options.hear, () => speaker.sentence !== undefined)
      dialogue = new Dialogue({
        turn: heard,
        busy: () => answering() || outstanding.size > 0,
        awaiting: options.awaitingAnswer,
        interrupted: () => { if (!running?.silent) stop() },
        objected: (unclear) => { if (!closed) events.objected(unclear) },
        hearing(active) {
          if (active === hearing) return
          hearing = active
          report()
        },
        failed,
      }, recognizer, speaker)
      // Before the session: without a recording none is opened, and words said meanwhile are kept.
      await dialogue.start()
      if (closed) return
      const answer = await ask({ type: 'text-turns', language: options.language })
      if (answer.type !== 'text-turns') throw new Error('Unexpected connection type')
      if (closed) return
      ready = true
      recognizer.send()
      if (replyWanted) requestReply(replyWanted === 'silent')
    },
    examined: () => recognizer?.examined() ?? Promise.resolve(),
    say(sentence, instead) {
      if (instead) speaker.silence()
      speaker.say(sentence)
      speaker.finish()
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
    sound: () => analyser,
    close() {
      closed = true
      stop()
      dialogue?.stop()
      speaker.stop()
    },
  }
}
