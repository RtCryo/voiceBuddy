import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    projects: [
      { test: { name: 'server', include: ['server/test/**/*.test.ts'], environment: 'node' } },
      { test: { name: 'widget', include: ['widget/test/**/*.test.ts'], environment: 'jsdom' } },
      { extends: 'web/vite.config.ts', test: { name: 'web', root: 'web', include: ['src/**/*.test.{ts,tsx}'], environment: 'jsdom' } },
    ],
  },
})
