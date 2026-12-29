// Loads the files of TinyASR from voiceBuddy, checks them, and keeps them on the device.

import { ASR_FILES, ASR_LANGUAGES, ASR_PATH, type AsrFile } from '../../../shared/asr.ts'

export type ModelFiles = { wasm: ArrayBuffer; model: ArrayBuffer; vad: ArrayBuffer }

export type Store = {
  fetch: typeof fetch
  /** Missing where the browser offers no Cache API; the files are then loaded every time. */
  caches?: Pick<CacheStorage, 'open'>
  files: Readonly<Record<AsrFile, { bytes: number; sha256: string }>>
}

export const CACHE_NAME = 'homebuddy-voice-asr'
/**
 * The size of one request. A proxy that buffers responses, like the central Traefik, keeps one of up to
 * 1 MiB in memory; larger ones go to its small temporary disk, which a few devices at once would fill.
 */
export const PART_BYTES = 1024 * 1024

// A minimal module with a relaxed-SIMD instruction: valid only where the browser supports it.
const RELAXED_PROBE = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 15, 1, 13, 0,
  65, 1, 253, 15, 65, 2, 253, 15, 253, 128, 2, 11])

const browserStore = (): Store => ({ fetch: (...args) => fetch(...args), caches: globalThis.caches, files: ASR_FILES })

const hex = (data: ArrayBuffer) => Array.from(new Uint8Array(data), (byte) => byte.toString(16).padStart(2, '0')).join('')

/**
 * Loads what a language needs. `progress` gets the share that has arrived, from 0 to 1. Rejects when a
 * file cannot be loaded, is damaged, or `signal` aborts.
 */
export async function loadModel(
  language: string, signal: AbortSignal, progress: (share: number) => void, store: Store = browserStore(),
): Promise<ModelFiles> {
  const names: AsrFile[] = [
    WebAssembly.validate(RELAXED_PROBE) ? 'tinyasr-relaxed.wasm' : 'tinyasr.wasm',
    ASR_LANGUAGES[language]!,
    'silero_vad.onnx.gz',
  ]
  const cache = await store.caches?.open(CACHE_NAME).catch(() => undefined)
  if (cache) {
    // Files of other versions are of no use any more.
    for (const request of await cache.keys())
      if (!new URL(request.url).pathname.startsWith(ASR_PATH)) await cache.delete(request)
  }

  const total = names.reduce((sum, name) => sum + store.files[name].bytes, 0)
  let arrived = 0
  const count = (bytes: number) => progress(Math.min(1, (arrived += bytes) / total))

  async function load(name: AsrFile): Promise<ArrayBuffer> {
    signal.throwIfAborted()
    const url = `${ASR_PATH}${name}`
    const kept = await cache?.match(url).catch(() => undefined)
    if (kept) {
      const data = await kept.arrayBuffer()
      count(data.byteLength)
      return data
    }
    const data = new Uint8Array(store.files[name].bytes)
    for (let at = 0; at < data.length; at += PART_BYTES) {
      const end = Math.min(at + PART_BYTES, data.length)
      const response = await store.fetch(url, { signal, headers: { Range: `bytes=${at}-${end - 1}` } })
      if (response.status !== 206) throw new Error(`${name}: ${response.status}`)
      const part = new Uint8Array(await response.arrayBuffer())
      signal.throwIfAborted()
      if (part.length !== end - at) throw new Error(`${name} is damaged`)
      data.set(part, at)
      count(part.length)
    }
    if (hex(await crypto.subtle.digest('SHA-256', data)) !== store.files[name].sha256)
      throw new Error(`${name} is damaged`)
    // A full device is no reason to stop: the file is loaded again next time.
    await cache?.put(url, new Response(data)).catch(() => {})
    return data.buffer
  }

  const [wasm, model, vad] = await Promise.all(names.map(load))
  signal.throwIfAborted()
  return { wasm: wasm!, model: model!, vad: vad! }
}
