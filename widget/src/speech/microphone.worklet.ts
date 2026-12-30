// Converts the microphone at the device's rate to 16-bit mono sound at 16 kHz, in blocks of 40 ms.
// Adapted from the demo page of TinyASR (Apache License 2.0).

declare const sampleRate: number
declare class AudioWorkletProcessor { readonly port: MessagePort }
declare function registerProcessor(name: string, processor: unknown): void

const RATE = 16000
const BLOCK = 640

export class Resampler extends AudioWorkletProcessor {
  #ratio = sampleRate / RATE
  #position = 0
  #previous = 0
  #previousFiltered = 0
  #out: number[] = []

  process(inputs: Float32Array[][]) {
    const channel = inputs[0]?.[0]
    if (!channel) return true
    const length = channel.length
    // A small average before rates are reduced by two or more, against aliasing.
    const filtered = new Float32Array(length)
    for (let i = 0; i < length; i++) {
      const before = i > 0 ? channel[i - 1]! : this.#previous
      const after = i + 1 < length ? channel[i + 1]! : channel[i]!
      filtered[i] = this.#ratio >= 2 ? (before + channel[i]! + after) / 3 : channel[i]!
    }
    let t = this.#position
    while (t < length - 1) {
      const k = Math.floor(t)
      const first = k < 0 ? this.#previousFiltered : filtered[k]!
      this.#out.push(first + (filtered[k + 1]! - first) * (t - k))
      t += this.#ratio
    }
    this.#position = t - length
    this.#previous = channel[length - 1]!
    this.#previousFiltered = filtered[length - 1]!
    while (this.#out.length >= BLOCK) {
      const block = Int16Array.from(this.#out.splice(0, BLOCK), (sample) => Math.max(-1, Math.min(1, sample)) * 32767)
      this.port.postMessage(block, [block.buffer])
    }
    return true
  }
}

registerProcessor('homebuddy-voice-resampler', Resampler)
