// The browser side of TinyASR. The widget loads this module only for a conversation that uses it.

import { loadModel } from './model.ts'
import type { Recognizer } from './recognizer.ts'
import { type AsrWorker, type Hardware, tinyAsrRecognizer } from './tinyasr-recognizer.ts'

// Built as files of their own next to widget.js (widget/vite.config.ts).
const WORKER_URL = '/voice/asr-worker.js'
const WORKLET_URL = '/voice/asr-worklet.js'

/** `context` was created during the user's press, because browsers require that. */
function hardware(context: AudioContext): Hardware {
  return {
    worker: () => new Worker(WORKER_URL, { type: 'module' }) as unknown as AsrWorker,
    async microphone(block) {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      })
      const stop = () => { for (const track of stream.getTracks()) track.stop() }
      try {
        await context.audioWorklet.addModule(WORKLET_URL)
        const node = new AudioWorkletNode(context, 'homebuddy-voice-resampler')
        node.port.onmessage = ({ data }) => block(data as Float32Array)
        context.createMediaStreamSource(stream).connect(node)
        await context.resume()
      } catch (error) {
        stop()
        throw error
      }
      return { stop }
    },
    release: () => void context.close().catch(() => {}),
  }
}

export async function tinyAsr(
  context: AudioContext, language: string, signal: AbortSignal, progress: (share: number) => void,
): Promise<Recognizer> {
  return tinyAsrRecognizer(await loadModel(language, signal, progress), hardware(context))
}
