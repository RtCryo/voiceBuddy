// The equalizer around the button while the assistant speaks. It follows the sound that is played.

/** Bars of one half; the other half mirrors them. */
const BARS = 30
/** Between the button and the bars, and how far the canvas reaches over the button. */
const GAP = 6
const MARGIN = 20
const LENGTH = 12
/** Enough for speech, and half the work for an old tablet. */
const FRAME_MS = 33

/** The length of each bar of one half, from 0 to 1, with the low tones at the bottom. */
export function levels(spectrum: Uint8Array): number[] {
  return Array.from({ length: BARS }, (_, index) => {
    // Speech is in the lowest quarter of the spectrum, and its high tones are weak.
    const value = spectrum[1 + Math.floor((index * spectrum.length) / 4 / BARS)] ?? 0
    return Math.min(1, (value / 255) * (1 + index / BARS)) ** 1.5
  })
}

export class Ring {
  readonly #canvas: HTMLCanvasElement
  #frame?: number
  #drawnAt = 0

  constructor(canvas: HTMLCanvasElement) {
    this.#canvas = canvas
  }

  /** `sound` is asked for every frame, because a provider may get its sound late. */
  start(sound: () => AnalyserNode | undefined) {
    if (this.#frame !== undefined || matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const context = this.#canvas.getContext('2d')
    if (!context) return
    const step = (time: number) => {
      this.#frame = requestAnimationFrame(step)
      if (time - this.#drawnAt < FRAME_MS) return
      this.#drawnAt = time
      const analyser = sound()
      const spectrum = new Uint8Array(analyser?.frequencyBinCount ?? 0)
      analyser?.getByteFrequencyData(spectrum)
      this.#draw(context, levels(spectrum))
    }
    this.#frame = requestAnimationFrame(step)
  }

  stop() {
    if (this.#frame === undefined) return
    cancelAnimationFrame(this.#frame)
    this.#frame = undefined
    // Setting the size empties the canvas, whatever its transformation is.
    this.#canvas.width = 0
  }

  #draw(context: CanvasRenderingContext2D, bars: number[]) {
    const canvas = this.#canvas
    const size = canvas.clientWidth
    const scale = Math.min(2, devicePixelRatio)
    if (canvas.width !== Math.round(size * scale)) canvas.width = canvas.height = Math.round(size * scale)
    context.setTransform(scale, 0, 0, scale, canvas.width / 2, canvas.height / 2)
    context.clearRect(-size, -size, 2 * size, 2 * size)
    context.strokeStyle = getComputedStyle(canvas).color
    context.lineCap = 'round'
    context.lineWidth = 2.6
    const inner = size / 2 - MARGIN + GAP
    bars.forEach((level, index) => {
      const angle = ((index + 0.5) / bars.length) * Math.PI
      context.globalAlpha = 0.4 + 0.6 * level
      context.beginPath()
      for (const side of [-1, 1]) {
        const x = side * Math.sin(angle)
        const y = Math.cos(angle)
        const outer = inner + 1 + LENGTH * level
        context.moveTo(x * inner, y * inner)
        context.lineTo(x * outer, y * outer)
      }
      context.stroke()
    })
  }
}
