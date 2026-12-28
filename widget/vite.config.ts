import { defineConfig } from 'vite'

// One script served at /voice/widget.js; the provider connection is a chunk loaded on demand.
export default defineConfig({
  base: './',
  build: {
    lib: { entry: 'src/main.ts', formats: ['es'], fileName: () => 'widget.js' },
    rollupOptions: { output: { chunkFileNames: 'chunks/[name]-[hash].js' } },
    minify: true,
  },
})
