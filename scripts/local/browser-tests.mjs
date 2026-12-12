import './check-node.mjs'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { networkInterfaces, tmpdir } from 'node:os'
import path from 'node:path'
import { preview } from 'vite'
import { localDatabase } from './database.mjs'
import { initializeAccounts } from './accounts.mjs'
import { localWeb } from './web.mjs'

const db = await localDatabase()
const storageDir = mkdtempSync(path.join(tmpdir(), 'masajid-e2e-attachments-'))
let web, assets
try {
  const { sample } = await initializeAccounts(db.ownerURL)
  web = await localWeb(db.runtimeURL, process.env.E2E_SERVER !== 'dev', 4175, storageDir)
  // Only built public assets are tested over the network interface. The site
  // handling sessions and the database never leave loopback.
  const address = Object.values(networkInterfaces()).flat().find(e => e?.family === 'IPv4' && !e.internal)?.address
  if (!address) throw new Error('Network interface needed for asset regression test')
  assets = await preview({ preview: { host: address, port: 4186, strictPort: true, proxy: {} } })
  const env = { ...process.env, E2E_ORIGIN: web.origin, E2E_ASSETS: 'http://' + address + ':4186',
    E2E_PASSWORD: sample.accounts[0].password, E2E_PARTNER_PASSWORD: sample.accounts[1].password,
    E2E_SHARED_PROJECT: sample.projectIds.get('demo-project-02'),
    E2E_OWN_PROJECT: sample.projectIds.get('demo-project-01'),
    E2E_READONLY_PROJECT: sample.projectIds.get('demo-project-05') }
  // The original suite asserts exact fixture counts. Run it before tests that add projects.
  for (const specs of [['projects.spec.ts','network-preview.spec.ts'], ['connected.spec.ts','field.spec.ts','quantities.spec.ts','forms.spec.ts','reports.spec.ts','phase8.spec.ts']]) {
    const child = spawn(process.execPath, ['node_modules/@playwright/test/cli.js','test',...specs], { stdio: 'inherit', env })
    const [code] = await once(child, 'exit')
    if (code !== 0) throw new Error('Browser tests failed')
  }
} finally {
  if (assets) await assets.close()
  if (web) await web.close()
  rmSync(storageDir, { recursive: true, force: true })
  db.close()
}
