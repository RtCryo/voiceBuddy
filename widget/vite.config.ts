import { defineConfig } from 'vite'

// One script served at /voice/widget.js; the provider connection is a chunk loaded on demand. The audio
// worklet of the microphone is a file of its own with a fixed name.
export default defineConfig({
  base: './',
  build: {
    lib: {
      entry: { widget: 'src/main.ts', 'microphone-worklet': 'src/speech/microphone.worklet.ts' },
      formats: ['es'],
      fileName: (_format, name) => `${name}.js`,
    },
    rollupOptions: { output: { chunkFileNames: 'chunks/[name]-[hash].js' } },
    minify: true,
  },
})
