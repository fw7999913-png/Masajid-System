import './check-node.mjs'
import { once } from 'node:events'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { startProductionServer } from '../../server/http/productionServer.ts'

// Load .env from project root if present without overriding already-set process.env values.
function loadDotEnvIfPresent(envFilePath = path.resolve('.env')) {
  if (!existsSync(envFilePath)) return
  const content = readFileSync(envFilePath, 'utf8')
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line || line.startsWith('#')) continue
    const eq = line.indexOf('=')
    if (eq <= 0) continue
    const key = line.slice(0, eq).trim()
    let val = line.slice(eq + 1).trim()
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1)
    }
    if (!(key in process.env)) process.env[key] = val
  }
}

loadDotEnvIfPresent()

const running = await startProductionServer(process.env)
console.log(`Masajid server listening on http://${running.config.host}:${running.config.port} (origin: ${running.origin})`)

try {
  await Promise.race([once(process, 'SIGINT'), once(process, 'SIGTERM')])
} finally {
  await running.close()
}
