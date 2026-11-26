import { copyFile, readFile, readdir } from 'node:fs/promises'
import { fileURLToPath, URL } from 'node:url'
import { build } from 'vite'
import { JSDOM } from 'jsdom'

const root = new URL('../', import.meta.url)
await build({ configFile: fileURLToPath(new URL('vite.offline.config.ts', root)) })
const output = new URL('offline-build/', root)
const name = 'Masajid-Preview.html'
const files = await readdir(output)
if (files.length !== 1 || files[0] !== name) throw new Error(`Expected exactly one HTML output: ${files.join(', ')}`)

// Fail instead of delivering an HTML file that silently needs sibling assets.
const html = await readFile(new URL(name, output), 'utf8')
const document = new JSDOM(html).window.document
if (document.querySelector('script[src], link[rel="stylesheet"], link[rel="modulepreload"]')) {
  throw new Error('The offline preview still references external JavaScript or CSS')
}
for (const element of document.querySelectorAll('[src], [href]')) {
  const value = element.getAttribute('src') ?? element.getAttribute('href') ?? ''
  if (value && !value.startsWith('data:') && !value.startsWith('#')) {
    throw new Error(`The offline document still references a resource: ${value}`)
  }
}
if (!document.querySelector('script:not([src])')?.textContent?.trim() || !document.querySelector('style')?.textContent?.trim()) {
  throw new Error('Missing inline JavaScript or CSS')
}
await copyFile(new URL(name, output), new URL(name, root))
globalThis.console.log(`Offline preview ready: ${name} (all JavaScript and CSS inline)`)
