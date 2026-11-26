import { execFileSync, spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { setTimeout as pause } from 'node:timers/promises'
import process from 'node:process'
import pg from 'pg'
import { migrate } from '../../server/data/migrate.ts'

const name = `masajid-phase2-${randomUUID()}`
const docker = (...args) => execFileSync('env', ['-u','DOCKER_HOST','-u','DOCKER_CONTEXT','-u','DOCKER_TLS','-u','DOCKER_TLS_VERIFY','-u','DOCKER_CERT_PATH','docker','--host=unix:///var/run/docker.sock',...args], { encoding:'utf8' }).trim()
const image = 'postgres:17@sha256:0d938e975177bef9f1f61f3f9dbcf2e0aa0a139568f66d3415ed8892eb97f6ac'
let owner
try {
  docker('run','--detach','--rm','--name',name,'--publish','127.0.0.1::5432','--env','POSTGRES_HOST_AUTH_METHOD=trust','--env','POSTGRES_DB=masajid_test',image)
  const binding = docker('port',name,'5432/tcp')
  const port = binding.split(':').at(-1)
  const ownerURL = `postgresql://postgres@127.0.0.1:${port}/masajid_test`
  for (let attempt=0; attempt<60; attempt++) {
    const candidate = new pg.Client({ connectionString:ownerURL, connectionTimeoutMillis:1000 })
    try { await candidate.connect(); owner=candidate; break }
    catch { await candidate.end().catch(()=>{}); await pause(250) }
  }
  if (!owner) throw new Error('Temporary PostgreSQL did not become ready')
  const applied = await migrate(owner)
  globalThis.console.log('Temporary PostgreSQL:', (await owner.query('SHOW server_version')).rows[0].server_version)
  globalThis.console.log('Applied migrations:', applied.join(', '))
  if ((await migrate(owner)).length !== 0) throw new Error('Migration repeatability check failed')
  await owner.query('CREATE ROLE masajid_test_app LOGIN INHERIT NOSUPERUSER NOBYPASSRLS; GRANT masajid_runtime TO masajid_test_app')
  await owner.end(); owner=undefined
  const outcome = spawnSync(process.execPath, ['node_modules/vitest/vitest.mjs','run','--config','vitest.server.config.ts'], {
    stdio:'inherit', env:{ ...process.env, PHASE2_OWNER_URL:ownerURL, PHASE2_RUNTIME_URL:`postgresql://masajid_test_app@127.0.0.1:${port}/masajid_test` },
  })
  if (outcome.error) throw outcome.error
  process.exitCode = outcome.status ?? 1
} finally {
  if (owner) await owner.end()
  try { docker('stop','--time','1',name) } catch { /* Creation may have failed; don't mask its error. */ }
}
