// @vitest-environment node
// Recognizes one sentence per model pack with the real engine. The sentences were synthesized, so the
// recordings hold nobody's voice and no personal data. Needs the files: node scripts/fetch-asr.mjs
import { existsSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { ASR_LANGUAGES, ASR_VERSION } from '../../shared/asr.ts'
import { createEngine, gunzip } from '../src/speech/engine.ts'

const asr = new URL(`../../asr/${ASR_VERSION}/`, import.meta.url)
const file = (name: string) => new Uint8Array(readFileSync(new URL(name, asr)))

function samples(name: string) {
  const wav = readFileSync(new URL(`fixtures/${name}`, import.meta.url))
  const data = wav.indexOf('data') + 8
  return Float32Array.from({ length: (wav.length - data) >> 1 }, (_, index) => wav.readInt16LE(data + index * 2) / 32768)
}

// CI fetches the files, so there a missing one is a failure and not a reason to skip.
describe.skipIf(!existsSync(asr) && !process.env.CI)('the engine', () => {
  it.each([
    ['ru', 'sentence-ru.wav', ['встречу', 'завтра', 'занятости']],
    ['de', 'sentence-de.wav', ['freitag', 'uhr', 'zahnarzt']],
  ])('recognizes a sentence in %s', { timeout: 120_000 }, async (language, recording, expected) => {
    const engine = await createEngine(file('tinyasr.wasm'),
      await gunzip(file(ASR_LANGUAGES[language]!)), await gunzip(file('silero_vad.onnx.gz')))
    engine.start(language)
    const audio = samples(recording)
    for (let at = 0; at < audio.length; at += 640) engine.push(audio.subarray(at, at + 640))
    const text = engine.finish().toLowerCase()
    for (const word of expected) expect(text).toContain(word)
  })
})
