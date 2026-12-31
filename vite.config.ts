import { cpSync, existsSync, mkdirSync } from 'node:fs'
import path from 'node:path'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

function syncPdfJsAssets() {
  const rootDir = process.cwd()
  const srcBase = path.join(rootDir, 'node_modules', 'pdfjs-dist')
  const destBase = path.join(rootDir, 'public', 'pdfjs')
  for (const folder of ['cmaps', 'standard_fonts']) {
    const from = path.join(srcBase, folder)
    const to = path.join(destBase, folder)
    if (existsSync(from)) {
      mkdirSync(to, { recursive: true })
      cpSync(from, to, { recursive: true, force: true })
    }
  }
}

export default defineConfig({
  plugins: [
    {
      name: 'masajid-sync-pdfjs-assets',
      configResolved() {
        syncPdfJsAssets()
      },
    },
    react(),
  ],
  server: { host: '127.0.0.1', port: 5173, strictPort: true },
  preview: { host: '127.0.0.1', port: 4173, strictPort: true },
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    include: ['src/**/*.test.{ts,tsx}'],
    clearMocks: true,
  },
})
