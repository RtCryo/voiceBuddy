// The WebAssembly build of TinyASR behind a few functions. Only the worker loads it.

/** An event of the engine, as `include/tinyasr.h` of TinyASR describes it. */
type EngineEvent =
  | { type: 'commit' | 'replace'; words: { text: string }[] }
  | { type: 'partial'; open: { text: string }[]; tail: { text: string }[] }
  | { type: 'eou' | 'language' }

export type Engine = {
  /** Starts a new session, which drops the running one. */
  start(language: string): void
  /** Takes 16 kHz mono samples and returns the words of the session. */
  push(samples: Float32Array): string
  /** Ends the session and returns its words after the more accurate last pass. */
  finish(): string
}

type Exports = {
  memory: WebAssembly.Memory
  tinyasr_alloc(bytes: number): number
  tinyasr_dealloc(pointer: number, bytes: number): void
  tinyasr_clock(): number
  tinyasr_load(asr: number, asrLength: number, vad: number, vadLength: number, error: number, errorLength: number): number
  tinyasr_session_new(models: number, language: number, clock: number, beam: number, lowCpu: number, error: number, errorLength: number): number
  tinyasr_session_push(session: number, samples: number, count: number): number
  tinyasr_session_finish(session: number): number
  tinyasr_session_free(session: number): void
}

const ERROR_BYTES = 512

export async function gunzip(data: ArrayBuffer | Uint8Array<ArrayBuffer>) {
  const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('gzip'))
  return new Uint8Array(await new Response(stream).arrayBuffer())
}

export async function createEngine(wasm: BufferSource, model: Uint8Array, vad: Uint8Array): Promise<Engine> {
  const { instance } = await WebAssembly.instantiate(wasm, { env: { now: () => performance.now() / 1000 } })
  const x = instance.exports as unknown as Exports
  const put = (bytes: Uint8Array) => {
    const pointer = x.tinyasr_alloc(bytes.length)
    new Uint8Array(x.memory.buffer).set(bytes, pointer)
    return pointer
  }
  const read = (pointer: number) => {
    if (!pointer) return ''
    const memory = new Uint8Array(x.memory.buffer)
    return new TextDecoder().decode(memory.slice(pointer, memory.indexOf(0, pointer)))
  }

  const error = x.tinyasr_alloc(ERROR_BYTES)
  const clearError = () => { new Uint8Array(x.memory.buffer)[error] = 0 }
  clearError()
  const asrAt = put(model)
  const vadAt = put(vad)
  const models = x.tinyasr_load(asrAt, model.length, vadAt, vad.length, error, ERROR_BYTES)
  x.tinyasr_dealloc(asrAt, model.length)
  x.tinyasr_dealloc(vadAt, vad.length)
  if (!models) throw new Error(read(error) || 'The model could not be loaded.')

  let session = 0
  let committed: string[] = []
  let open: string[] = []
  const drop = () => {
    if (session) x.tinyasr_session_free(session)
    session = 0
    committed = []
    open = []
  }
  const apply = (pointer: number) => {
    for (const event of JSON.parse(read(pointer) || '[]') as EngineEvent[]) {
      if (event.type === 'commit') {
        committed.push(...event.words.map((word) => word.text))
        open = []
      } else if (event.type === 'replace') {
        committed = event.words.map((word) => word.text)
        open = []
      } else if (event.type === 'partial') open = [...event.open, ...event.tail].map((word) => word.text)
    }
    return [...committed, ...open].join(' ').replace(/\s+/g, ' ').trim()
  }

  return {
    start(language) {
      drop()
      const code = new TextEncoder().encode(`${language}\0`)
      const at = put(code)
      clearError()
      // Beam 1 is greedy, as in the demo page of TinyASR.
      session = x.tinyasr_session_new(models, at, x.tinyasr_clock(), 1, 0, error, ERROR_BYTES)
      x.tinyasr_dealloc(at, code.length)
      if (!session) throw new Error(read(error) || 'Recognition could not start.')
    },
    push(samples) {
      const bytes = samples.length * 4
      const at = x.tinyasr_alloc(bytes)
      new Float32Array(x.memory.buffer, at, samples.length).set(samples)
      const text = apply(x.tinyasr_session_push(session, at, samples.length))
      x.tinyasr_dealloc(at, bytes)
      return text
    },
    finish() {
      const text = apply(x.tinyasr_session_finish(session))
      drop()
      return text
    },
  }
}
