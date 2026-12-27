import { fileURLToPath, URL } from 'node:url'

import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  root: 'web',
  base: process.env.VITE_BASE_PATH || '/ops/',
  plugins: [react()],
  ssr: { noExternal: ['@ops/liquid-glass-ui'] },
  resolve: {
    // 独立发行包有自己的 node_modules，UI SDK 必须复用宿主的 React。
    dedupe: ['react', 'react-dom', '@ui-sdk/react', '@ui-sdk/core', 'react-select', '@emotion/react'],
    alias: {
      '@': fileURLToPath(new URL('./web/src', import.meta.url)),
      '@shared': fileURLToPath(new URL('./shared', import.meta.url)),
    },
  },
  build: {
    outDir: '../dist/web',
    emptyOutDir: true,
    sourcemap: true,
  },
  server: {
    port: 5173,
    fs: {
      allow: ['web', 'shared', 'node_modules', 'liquid-glass-react/dist']
        .map(path => fileURLToPath(new URL(path, import.meta.url))),
    },
    proxy: {
      '/ops/api': 'http://127.0.0.1:8080',
      '/health': 'http://127.0.0.1:8080',
    },
  },
  test: {
    // Bound concurrent jsdom work so layout-heavy UI suites do not starve async assertions.
    maxWorkers: 4,
    // 与发行流水线的场景渲染测试预算一致。
    testTimeout: 20_000,
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    include: ['./src/**/*.test.ts', './src/**/*.test.tsx'],
  },
})
