import './check-node.mjs'
import { execFileSync } from 'node:child_process'
import { randomBytes, randomUUID } from 'node:crypto'
import { setTimeout as pause } from 'node:timers/promises'
import pg from 'pg'
import { migrate } from '../../server/data/migrate.ts'

const image = 'postgres:17@sha256:0d938e975177bef9f1f61f3f9dbcf2e0aa0a139568f66d3415ed8892eb97f6ac'
const label = 'io.masajid.local-phase3'
const socket = process.platform === 'win32' ? 'npipe:////./pipe/docker_engine' : 'unix:///var/run/docker.sock'
function docker(args, extraEnv = {}) {
  const env = { ...process.env, ...extraEnv }
  for (const key of ['DOCKER_HOST','DOCKER_CONTEXT','DOCKER_TLS','DOCKER_TLS_VERIFY','DOCKER_CERT_PATH']) delete env[key]
  return execFileSync('docker', ['--host=' + socket, ...args], { env, encoding: 'utf8' }).trim()
}

export async function localDatabase(persistent = false) {
  const name = persistent ? 'masajid-local-dev' : 'masajid-test-' + randomUUID()
  const existing = docker(['ps','-a','--format','{{.Names}}','--filter','name=^/' + name + '$']) === name
  if (existing) {
    const mark = docker(['inspect','--format', '{{index .Config.Labels "' + label + '"}}', name])
    if (!persistent || mark !== 'development') throw new Error('Container name already in use')
    docker(['start', name])
  } else {
    const passwords = { POSTGRES_PASSWORD: randomBytes(32).toString('hex'), LOCAL_APP_PASSWORD: randomBytes(32).toString('hex') }
    docker(['run','--detach',...persistent ? [] : ['--rm'],'--name',name,'--label',label + '=development',
      '--publish','127.0.0.1::5432','--env','POSTGRES_DB=masajid_local','--env','POSTGRES_PASSWORD',
      '--env','LOCAL_APP_PASSWORD',image], passwords)
  }
  const close = () => { if (!persistent) docker(['stop','--time','1',name]) }
  let owner
  try {
    const host = docker(['port',name,'5432/tcp'])
    if (!/^127\.0\.0\.1:\d+$/.test(host)) throw new Error('Expected private PostgreSQL binding')
    // Local Docker administrators already control this dedicated development cluster.
    const config = JSON.parse(docker(['inspect','--format','{{json .Config.Env}}',name]))
    const password = key => config.find(entry => entry.startsWith(key + '='))?.slice(key.length + 1)
    const dbURL = (user, pass) => `postgresql://${user}:${pass}@${host}/masajid_local`
    const ownerURL = dbURL('postgres', password('POSTGRES_PASSWORD'))
    const runtimePassword = password('LOCAL_APP_PASSWORD')
    if (!/^[0-9a-f]{64}$/.test(runtimePassword)) throw new Error('Invalid local container configuration')
    for (let attempt = 0; attempt < 100; attempt++) {
      const candidate = new pg.Client({ connectionString: ownerURL, connectionTimeoutMillis: 1000 })
      try { await candidate.connect(); owner = candidate; break }
      catch { await candidate.end().catch(() => {}); await pause(200) }
    }
    if (!owner) throw new Error('Local PostgreSQL did not become ready')
    const applied = await migrate(owner)
    if ((await migrate(owner)).length) throw new Error('Migration repeatability check failed')
    if (!(await owner.query("SELECT 1 FROM pg_roles WHERE rolname='masajid_local_app'")).rowCount) {
      await owner.query(`CREATE ROLE masajid_local_app LOGIN INHERIT NOSUPERUSER NOBYPASSRLS PASSWORD '${runtimePassword}';
        GRANT masajid_runtime TO masajid_local_app`)
    }
    return { ownerURL, runtimeURL: dbURL('masajid_local_app', runtimePassword), applied, close }
  } catch (error) { close(); throw error }
  finally { if (owner) await owner.end() }
}
