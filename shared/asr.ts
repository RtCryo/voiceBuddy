// The files of TinyASR, the recognition on the device: one pinned version, served by voiceBuddy.
// See docs/on-device-recognition.md for how to update them.

/** The commit of https://github.com/dkaraush/tinyasr that the files come from. */
export const ASR_COMMIT = 'c2e03f26442ab2e4b9e14c3919a85eede2f86d84'
export const ASR_VERSION = ASR_COMMIT.slice(0, 8)
export const ASR_PATH = `/voice/asr/${ASR_VERSION}/`

/** By the name under which voiceBuddy serves the file. \`path\` is the one in the repository. */
export const ASR_FILES = {
  'tinyasr.wasm': { path: 'web/tinyasr.wasm', bytes: 885977, sha256: 'feaf674f85b66ff80243397f3c10f103d5eef92ffae277490601ea45af2eb0e7' },
  'tinyasr-relaxed.wasm': { path: 'web/tinyasr-relaxed.wasm', bytes: 881201, sha256: '02f5b68c069a71596817992adfdfeb1657e979b39fdb9463c48ecbef7acf1e1d' },
  'silero_vad.onnx.gz': { path: 'models/silero_vad.onnx.gz', bytes: 1936861, sha256: '4f4fd094f7d05a852d037c5c190c91fd2c0b87047f4f788da63ad7322e7fbc13' },
  'en-ru-uk.tzf.gz': { path: 'models/en-ru-uk.tzf.gz', bytes: 33400935, sha256: '5215d4e6c90b9c119f1267862d83833ba5b6ea9c28c5df4ebefe4265e26f2f53' },
  'fr-de.tzf.gz': { path: 'models/fr-de.tzf.gz', bytes: 32274593, sha256: 'bad824503ae2250abab9004e36e863746e540209e01200a2294314e185a6b226' },
  'LICENSE': { path: 'LICENSE', bytes: 11358, sha256: 'cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30' },
} as const

export type AsrFile = keyof typeof ASR_FILES

/** The languages TinyASR knows, with the model pack of each. */
export const ASR_LANGUAGES: Readonly<Record<string, AsrFile>> = {
  en: 'en-ru-uk.tzf.gz', ru: 'en-ru-uk.tzf.gz', uk: 'en-ru-uk.tzf.gz', de: 'fr-de.tzf.gz', fr: 'fr-de.tzf.gz',
}

/** What a device loads before its first conversation in a language, in megabytes. */
export function downloadMegabytes(language: string) {
  const pack = ASR_LANGUAGES[language] ?? 'en-ru-uk.tzf.gz'
  const files: AsrFile[] = ['tinyasr-relaxed.wasm', 'silero_vad.onnx.gz', pack]
  return Math.round(files.reduce((sum, name) => sum + ASR_FILES[name].bytes, 0) / 1e6)
}
