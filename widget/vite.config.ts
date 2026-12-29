import { defineConfig } from 'vite'

// One script served at /voice/widget.js; the provider connection is a chunk loaded on demand. The worker
// and the audio worklet of the recognition on the device are files of their own with fixed names.
export default defineConfig({
  base: './',
  build: {
    lib: {
      entry: { widget: 'src/main.ts', 'asr-worker': 'src/speech/tinyasr.worker.ts', 'asr-worklet': 'src/speech/tinyasr.worklet.ts' },
      formats: ['es'],
      fileName: (_format, name) => `${name}.js`,
    },
    rollupOptions: { output: { chunkFileNames: 'chunks/[name]-[hash].js' } },
    minify: true,
  },
})
