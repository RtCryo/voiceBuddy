import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { ASR_PATH, ASR_VERSION } from '../../shared/asr.ts'
import { testApp } from './support.ts'

const directory = mkdtempSync(join(tmpdir(), 'voicebuddy-asr-'))
mkdirSync(join(directory, ASR_VERSION))
writeFileSync(join(directory, ASR_VERSION, 'tinyasr.wasm'), 'engine')
afterAll(() => rmSync(directory, { recursive: true, force: true }))

describe('files of the recognition on the device', () => {
  it('are served without a token, cached for a year, and not buffered by a proxy', async () => {
    const { app } = await testApp({}, { staticDirs: { asr: directory } })
    const response = await app.inject({ method: 'GET', url: `${ASR_PATH}tinyasr.wasm` })
    expect(response.statusCode).toBe(200)
    expect(response.body).toBe('engine')
    expect(response.headers).toMatchObject({
      'content-type': 'application/wasm', 'cache-control': 'public, max-age=31536000, immutable', 'x-accel-buffering': 'no',
    })
  })

  it('are served in parts', async () => {
    const { app } = await testApp({}, { staticDirs: { asr: directory } })
    const response = await app.inject({ method: 'GET', url: `${ASR_PATH}tinyasr.wasm`, headers: { range: 'bytes=1-3' } })
    expect([response.statusCode, response.body]).toEqual([206, 'ngi'])
  })

  it('answers 404 for another version or an unknown file', async () => {
    const { app } = await testApp({}, { staticDirs: { asr: directory } })
    for (const url of ['/voice/asr/00000000/tinyasr.wasm', `${ASR_PATH}other.wasm`, `${ASR_PATH}../../package.json`])
      expect((await app.inject({ method: 'GET', url })).statusCode, url).toBe(404)
  })
})
