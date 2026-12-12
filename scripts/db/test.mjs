import '../local/check-node.mjs'
import { spawnSync } from 'node:child_process'
import { localDatabase } from '../local/database.mjs'

const db = await localDatabase()
try {
  console.log('Applied and rechecked:', db.applied.join(', '))
  const result = spawnSync(process.execPath, ['node_modules/vitest/vitest.mjs','run','--config','vitest.server.config.ts'], {
    stdio: 'inherit', env: { ...process.env, PHASE2_OWNER_URL: db.ownerURL, PHASE2_RUNTIME_URL: db.runtimeURL },
  })
  if (result.error) throw result.error
  process.exitCode = result.status ?? 1
} finally { db.close() }
