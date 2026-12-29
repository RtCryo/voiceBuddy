// What the worker does with its messages. Separate from the worker itself, so that it can be tested.

import type { Engine } from './engine.ts'
import type { FromWorker, ToWorker } from './messages.ts'

/** Recognition that is further behind than this cannot hold a conversation. */
export const MAX_LAG_MS = 5000

export function workerSession(
  load: (message: Extract<ToWorker, { type: 'load' }>) => Promise<Engine>,
  send: (message: FromWorker) => void,
  now: () => number = Date.now,
) {
  let engine: Engine | undefined
  let language = ''
  let shown = ''
  let stopped = false
  const fail = (code: Extract<FromWorker, { type: 'failed' }>['code']) => {
    stopped = true
    send({ type: 'failed', code })
  }

  async function handle(message: ToWorker) {
    if (stopped) return
    if (message.type === 'load') {
      try {
        language = message.language
        engine = await load(message)
        engine.start(language)
      } catch {
        return fail('model-unavailable')
      }
      return send({ type: 'ready' })
    }
    if (!engine) return
    try {
      if (message.type === 'audio') {
        if (now() - message.at > MAX_LAG_MS) return fail('recognition-slow')
        const text = engine.push(message.samples)
        if (text !== shown) send({ type: 'text', text: shown = text })
      } else {
        send({ type: 'final', text: engine.finish() })
        // A new session after each turn keeps the memory of the engine small.
        engine.start(language)
        shown = ''
      }
    } catch {
      fail('speech-failed')
    }
  }

  // One message at a time: loading is asynchronous, and audio must not overtake it.
  let queue = Promise.resolve()
  return (message: ToWorker) => (queue = queue.then(() => handle(message)))
}
