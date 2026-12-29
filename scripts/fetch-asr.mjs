// Downloads the pinned files of TinyASR into asr/<version>/ and checks them: node scripts/fetch-asr.mjs
// The image build and the tests with the real engine use it. A wrong checksum fails.
import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { ASR_COMMIT, ASR_FILES, ASR_VERSION } from '../shared/asr.ts'

const source = process.env.ASR_SOURCE ?? `https://raw.githubusercontent.com/dkaraush/tinyasr/${ASR_COMMIT}/`
const root = new URL('../', import.meta.url)
const target = new URL(`asr/${ASR_VERSION}/`, root)
mkdirSync(target, { recursive: true })

const matches = (data, file) => createHash('sha256').update(data).digest('hex') === file.sha256

for (const [name, file] of Object.entries(ASR_FILES)) {
  const path = new URL(name, target)
  if (existsSync(path) && matches(readFileSync(path), file)) continue
  const response = await fetch(source + file.path)
  if (!response.ok) throw new Error(`${file.path}: ${response.status}`)
  const data = Buffer.from(await response.arrayBuffer())
  if (!matches(data, file)) throw new Error(`${file.path}: the checksum does not match shared/asr.ts`)
  const partial = new URL(`${name}.part`, target)
  writeFileSync(partial, data)
  renameSync(partial, path)
  console.log(`fetched ${name}`)
}
copyFileSync(new URL('scripts/asr-NOTICE.md', root), new URL('NOTICE.md', target))
console.log(`TinyASR ${ASR_VERSION} is complete in asr/${ASR_VERSION}/`)
