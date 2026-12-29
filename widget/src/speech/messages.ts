// What the recognizer and its worker tell each other.

export type ToWorker =
  | { type: 'load'; wasm: ArrayBuffer; model: ArrayBuffer; vad: ArrayBuffer; language: string }
  /** `at` is when the samples were recorded. */
  | { type: 'audio'; samples: Float32Array; at: number }
  /** The turn is over: send its final words and start anew. */
  | { type: 'turn' }

export type FromWorker =
  | { type: 'ready' }
  | { type: 'text'; text: string }
  | { type: 'final'; text: string }
  | { type: 'failed'; code: 'model-unavailable' | 'recognition-slow' | 'speech-failed' }
