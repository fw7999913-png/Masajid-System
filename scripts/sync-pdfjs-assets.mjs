// Copies pdfjs-dist cmaps and standard_fonts locally into public/pdfjs/ (zero CDN requests).
import { cpSync, existsSync, mkdirSync } from 'node:fs'
import path from 'node:path'

const rootDir = process.cwd()
const srcBase = path.join(rootDir, 'node_modules', 'pdfjs-dist')
const destBase = path.join(rootDir, 'public', 'pdfjs')

for (const folder of ['cmaps', 'standard_fonts']) {
  const from = path.join(srcBase, folder)
  const to = path.join(destBase, folder)
  if (!existsSync(from)) {
    throw new Error(`Missing pdfjs-dist asset directory: ${from}`)
  }
  mkdirSync(to, { recursive: true })
  cpSync(from, to, { recursive: true, force: true })
}
