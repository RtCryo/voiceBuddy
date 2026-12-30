// Records the microphone as 16-bit mono sound at 16 kHz.

// Built as a file of its own next to widget.js (widget/vite.config.ts).
const WORKLET_URL = '/voice/microphone-worklet.js'

export type Microphone = (events: {
  /** 40 ms of sound. */
  block(samples: Int16Array<ArrayBuffer>): void
  /** The device or the browser has taken the microphone away. */
  lost(): void
}) => Promise<{ stop(): void }>

/** `context` was created during the user's press, because browsers require that. */
export const microphone = (context: AudioContext, stream: MediaStream): Microphone => async ({ block, lost }) => {
  await context.audioWorklet.addModule(WORKLET_URL)
  const node = new AudioWorkletNode(context, 'homebuddy-voice-resampler')
  node.port.onmessage = ({ data }) => block(data as Int16Array<ArrayBuffer>)
  const source = context.createMediaStreamSource(stream)
  source.connect(node)
  for (const track of stream.getTracks()) track.addEventListener('ended', lost)
  return {
    stop() {
      node.port.onmessage = null
      source.disconnect()
      for (const track of stream.getTracks()) {
        track.removeEventListener('ended', lost)
        track.stop()
      }
    },
  }
}
