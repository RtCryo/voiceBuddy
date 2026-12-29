import { createHash } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ASR_PATH, type AsrFile } from '../../shared/asr.ts'
import type { Engine } from '../src/speech/engine.ts'
import type { FromWorker } from '../src/speech/messages.ts'
import { loadModel, PART_BYTES, type Store } from '../src/speech/model.ts'
import type { Result } from '../src/speech/recognizer.ts'
import { MAX_LAG_MS, workerSession } from '../src/speech/session.ts'
import { fakeTinyAsr } from './support.ts'

const names = ['tinyasr.wasm', 'tinyasr-relaxed.wasm', 'silero_vad.onnx.gz', 'en-ru-uk.tzf.gz', 'fr-de.tzf.gz'] as AsrFile[]
const content = (name: string) => new TextEncoder().encode(`content of ${name}`)
const files = Object.fromEntries(names.map((name) =>
  [name, { bytes: content(name).length, sha256: createHash('sha256').update(content(name)).digest('hex') }])) as Store['files']

/** The Cache API and voiceBuddy's file server, in memory. */
function store(options: { damaged?: string; offline?: boolean } = {}) {
  const kept = new Map<string, ArrayBuffer>()
  const requested: string[] = []
  const cache = {
    keys: async () => [...kept.keys()].map((path) => ({ url: `https://calendar.test${path}` }) as Request),
    delete: async (request: Request) => kept.delete(new URL(request.url).pathname),
    match: async (path: string) => kept.has(path) ? new Response(kept.get(path)!.slice(0)) : undefined,
    put: async (path: string, response: Response) => void kept.set(path, await response.arrayBuffer()),
  }
  const send = vi.fn(async (path: string, init: { headers: { Range: string } }) => {
    if (options.offline) throw new TypeError('Failed to fetch')
    const name = path.slice(ASR_PATH.length)
    const [from, to] = init.headers.Range.slice('bytes='.length).split('-').map(Number)
    if (from === 0) requested.push(name)
    const data = name === options.damaged ? content(name).map((byte) => byte ^ 1) : content(name)
    return new Response(data.slice(from, to! + 1), { status: 206 })
  })
  return { kept, requested, store: { fetch: send as unknown as typeof fetch, caches: { open: async () => cache as unknown as Cache }, files } }
}
const load = (from: Store, language = 'de', signal = new AbortController().signal, progress: (share: number) => void = () => {}) =>
  loadModel(language, signal, progress, from)

describe('loading the model', () => {
  it('loads what the language needs, once, and reports the progress', async () => {
    const world = store()
    const shares: number[] = []
    const first = await load(world.store, 'de', undefined, (share) => shares.push(share))
    expect(new TextDecoder().decode(first.model)).toBe('content of fr-de.tzf.gz')
    expect(world.requested).toHaveLength(3)
    expect(shares.at(-1)).toBe(1)
    await load(world.store)
    expect(world.requested).toHaveLength(3)
    await load(world.store, 'ru')
    expect(world.requested.slice(3)).toEqual(['en-ru-uk.tzf.gz'])
  })

  it('asks for a large file in parts that a buffering proxy keeps in memory', async () => {
    const large = new Uint8Array(PART_BYTES * 2 + 5).map((_, index) => index % 251)
    const ranges: string[] = []
    const fetch = (async (path: string, init: { headers: { Range: string } }) => {
      const [from, to] = init.headers.Range.slice('bytes='.length).split('-').map(Number)
      if (path.endsWith('fr-de.tzf.gz')) ranges.push(init.headers.Range)
      return new Response(large.slice(from, to! + 1), { status: 206 })
    }) as unknown as typeof globalThis.fetch
    const file = { bytes: large.length, sha256: createHash('sha256').update(large).digest('hex') }
    const loaded = await load({ fetch, files: Object.fromEntries(names.map((name) => [name, file])) as Store['files'] })
    expect(new Uint8Array(loaded.model)).toEqual(large)
    expect(ranges).toEqual([
      `bytes=0-${PART_BYTES - 1}`, `bytes=${PART_BYTES}-${2 * PART_BYTES - 1}`, `bytes=${2 * PART_BYTES}-${2 * PART_BYTES + 4}`,
    ])
  })

  it('removes the files of other versions', async () => {
    const world = store()
    world.kept.set('/voice/asr/00000000/fr-de.tzf.gz', new ArrayBuffer(1))
    await load(world.store)
    expect([...world.kept.keys()].every((path) => path.startsWith(ASR_PATH))).toBe(true)
    expect(world.kept.size).toBe(3)
  })

  it('does not keep a damaged file', async () => {
    const world = store({ damaged: 'fr-de.tzf.gz' })
    await expect(load(world.store)).rejects.toThrow('damaged')
    expect(world.kept.has(`${ASR_PATH}fr-de.tzf.gz`)).toBe(false)
  })

  it('fails without a connection, and stops when cancelled', async () => {
    await expect(load(store({ offline: true }).store)).rejects.toThrow('Failed to fetch')
    const controller = new AbortController()
    controller.abort()
    const world = store()
    await expect(load(world.store, 'de', controller.signal)).rejects.toThrow()
    expect(world.requested).toEqual([])
  })

  it('works without the Cache API', async () => {
    const world = store()
    expect((await load({ ...world.store, caches: undefined })).vad.byteLength).toBeGreaterThan(0)
  })
})

describe('the worker', () => {
  function worker(options: { fails?: boolean } = {}) {
    let time = 0
    let text = ''
    const engine = {
      start: vi.fn(() => { text = '' }),
      push: vi.fn(() => (text += 'wort ').trim()),
      finish: vi.fn(() => `${text.trim()}.`),
    } satisfies Engine
    const sent: FromWorker[] = []
    const handle = workerSession(async () => {
      if (options.fails) throw new Error('private words')
      return engine
    }, (message) => sent.push(message), () => time)
    const empty = new ArrayBuffer(0)
    void handle({ type: 'load', wasm: empty, model: empty, vad: empty, language: 'de' })
    const audio = (at = 0) => handle({ type: 'audio', samples: new Float32Array(640), at })
    return { engine, sent, handle, audio, at: (value: number) => { time = value } }
  }

  it('sends the words as they change, and replaces the session after a turn', async () => {
    const test = worker()
    await test.audio()
    await test.audio()
    await test.handle({ type: 'turn' })
    await test.audio()
    expect(test.sent).toEqual([
      { type: 'ready' }, { type: 'text', text: 'wort' }, { type: 'text', text: 'wort wort' },
      { type: 'final', text: 'wort wort.' }, { type: 'text', text: 'wort' },
    ])
    expect(test.engine.start).toHaveBeenCalledTimes(2)
  })

  it('gives up when it is more than five seconds behind', async () => {
    const test = worker()
    test.at(MAX_LAG_MS)
    await test.audio()
    test.at(MAX_LAG_MS + 1)
    await test.audio()
    await test.audio(MAX_LAG_MS + 1)
    expect(test.sent.slice(1)).toEqual([{ type: 'text', text: 'wort' }, { type: 'failed', code: 'recognition-slow' }])
  })

  it('names a model that cannot be loaded and a failure of the engine, without their messages', async () => {
    const broken = worker({ fails: true })
    await broken.audio()
    expect(broken.sent).toEqual([{ type: 'failed', code: 'model-unavailable' }])
    const test = worker()
    test.engine.push.mockImplementation(() => { throw new Error('private words') })
    await test.audio()
    expect(test.sent.at(-1)).toEqual({ type: 'failed', code: 'speech-failed' })
  })
})

describe('TinyASR as a recognition', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })

  const listen = async (options: Parameters<typeof fakeTinyAsr>[0] = {}) => {
    const tiny = fakeTinyAsr(options)
    const events = { results: vi.fn<(results: Result[]) => void>(), restarted: vi.fn(), failed: vi.fn() }
    await tiny.recognizer.start('de-DE', events)
    return { tiny, events }
  }

  it('loads the engine for the language before it opens the microphone', async () => {
    const { tiny } = await listen()
    expect(tiny.sent[0]).toMatchObject({ type: 'load', language: 'de' })
    expect(tiny.hardware.microphone).toHaveBeenCalledOnce()
    tiny.record(new Float32Array(640))
    expect(tiny.sent.at(-1)).toMatchObject({ type: 'audio' })
  })

  it('reports partial and final results as a growing list', async () => {
    const { tiny, events } = await listen()
    tiny.hear('guten…')
    tiny.hear('guten Morgen…')
    expect(events.results).toHaveBeenLastCalledWith([{ text: 'guten Morgen', final: false }])
    await tiny.recognizer.finish!()
    expect(events.results).toHaveBeenLastCalledWith([{ text: 'guten Morgen', final: true }])
    tiny.hear('guten Morgen', 'und jetzt…')
    expect(events.results).toHaveBeenLastCalledWith([{ text: 'guten Morgen', final: true }, { text: 'und jetzt', final: false }])
  })

  it('tells how long it has been quiet', async () => {
    const { tiny } = await listen()
    expect(tiny.recognizer.quietFor!()).toBe(Infinity)
    tiny.record(new Float32Array(640).fill(0.2))
    await vi.advanceTimersByTimeAsync(500)
    tiny.record(new Float32Array(640))
    expect(tiny.recognizer.quietFor!()).toBe(500)
  })

  it('releases microphone, worker, and audio when stopped', async () => {
    const { tiny } = await listen()
    tiny.recognizer.stop()
    tiny.recognizer.stop()
    expect(tiny.worker.terminate).toHaveBeenCalledOnce()
    expect(tiny.microphone.stop).toHaveBeenCalledOnce()
    expect(tiny.hardware.release).toHaveBeenCalledOnce()
  })

  it('rejects with a listed code when it cannot listen', async () => {
    await expect(listen({ denied: 'NotAllowedError' })).rejects.toBe('not-allowed')
    await expect(listen({ denied: 'NotFoundError' })).rejects.toBe('audio-capture')
    await expect(listen({ failed: 'model-unavailable' })).rejects.toBe('model-unavailable')
  })

  it('reports a failure while listening, and has stopped by then', async () => {
    const { tiny, events } = await listen()
    tiny.worker.onmessage!({ data: { type: 'failed', code: 'recognition-slow' } })
    expect(events.failed).toHaveBeenCalledWith('recognition-slow')
    expect(tiny.microphone.stop).toHaveBeenCalled()
  })
})
