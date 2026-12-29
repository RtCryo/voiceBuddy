// TinyASR as a recognition: the microphone feeds a worker, and its words become results.

import type { FromWorker, ToWorker } from './messages.ts'
import type { ModelFiles } from './model.ts'
import type { Recognizer, RecognizerEvents, Result } from './recognizer.ts'

export type AsrWorker = {
  postMessage(message: ToWorker, transfer?: Transferable[]): void
  onmessage: ((event: { data: FromWorker }) => void) | null
  onerror: (() => void) | null
  terminate(): void
}

export type Hardware = {
  worker(): AsrWorker
  /** Delivers 16 kHz mono blocks until stopped. */
  microphone(block: (samples: Float32Array) => void): Promise<{ stop(): void }>
  /** Frees what was made for this conversation, also if the microphone never opened. */
  release(): void
}

export function tinyAsrRecognizer(files: ModelFiles, hardware: Hardware): Recognizer {
  let worker: AsrWorker | undefined
  let microphone: { stop(): void } | undefined
  let events: RecognizerEvents
  let stopped = false
  /** One entry per session of the engine; the last one is still running unless it is final. */
  const results: Result[] = []
  let finished: (() => void) | undefined
  /** A rough noise floor of the room: falls at once and rises slowly. */
  let noise = 0.005
  let soundAt = -Infinity

  const stop = () => {
    if (stopped) return
    stopped = true
    worker?.terminate()
    microphone?.stop()
    hardware.release()
    finished?.()
  }

  const put = (text: string, final: boolean) => {
    if (results.at(-1)?.final === false) results.pop()
    results.push({ text, final })
    events.results([...results])
  }

  const level = (samples: Float32Array) => {
    let sum = 0
    for (const sample of samples) sum += sample * sample
    const rms = Math.sqrt(sum / samples.length)
    noise = rms < noise ? rms : noise * 0.999 + rms * 0.001
    if (rms > Math.max(0.012, noise * 3)) soundAt = Date.now()
  }

  return {
    stop,
    quietFor: () => Date.now() - soundAt,
    finish() {
      if (stopped) return Promise.resolve()
      return new Promise((resolve) => {
        finished = resolve
        worker!.postMessage({ type: 'turn' })
      })
    },
    start(language, listener) {
      events = listener
      return new Promise<void>((resolve, reject) => {
        if (stopped) return resolve()
        let listening = false
        const fail = (code: string) => {
          if (stopped) return
          stop()
          if (listening) events.failed(code)
          else reject(code)
        }
        const open = async () => {
          try {
            const opened = await hardware.microphone((samples) => {
              if (stopped) return
              level(samples)
              worker!.postMessage({ type: 'audio', samples, at: Date.now() }, [samples.buffer as ArrayBuffer])
            })
            if (stopped) {
              opened.stop()
              return resolve()
            }
            microphone = opened
            listening = true
            resolve()
          } catch (error) {
            const name = (error as Error).name
            fail(name === 'NotAllowedError' ? 'not-allowed' : name === 'NotFoundError' ? 'audio-capture' : 'speech-failed')
          }
        }
        try {
          worker = hardware.worker()
        } catch {
          return fail('speech-failed')
        }
        worker.onerror = () => fail('speech-failed')
        worker.onmessage = ({ data }) => {
          if (stopped) return
          if (data.type === 'ready') void open()
          else if (data.type === 'failed') fail(data.code)
          else if (data.type === 'text') put(data.text, false)
          else {
            put(data.text, true)
            const done = finished
            finished = undefined
            done?.()
          }
        }
        const { wasm, model, vad } = files
        worker.postMessage({ type: 'load', wasm, model, vad, language: language.split('-')[0]! }, [wasm, model, vad])
      })
    },
  }
}
