// Safe verified restore CLI for Masajid-System:
// 1) Verifies EVERY SHA-256 checksum in backup-manifest.json BEFORE touching any target data.
// 2) Requires explicit --confirm flag.
// 3) Restores PostgreSQL dump + attachments directory and validates readability afterwards.
import './check-node.mjs'
import { spawn, execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import pg from 'pg'

const execFileAsync = promisify(execFile)
const PG_IMAGE = 'postgres:17@sha256:0d938e975177bef9f1f61f3f9dbcf2e0aa0a139568f66d3415ed8892eb97f6ac'

function loadDotEnvIfPresent(envFilePath = path.resolve('.env')) {
  if (!existsSync(envFilePath)) return
  for (const rawLine of readFileSync(envFilePath, 'utf8').split(/\r?\n/)) {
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

function sha256File(filePath) {
  return createHash('sha256').update(readFileSync(filePath)).digest('hex')
}

export function verifyBackupIntegrity(backupDir) {
  const absDir = path.resolve(backupDir)
  const manifestPath = path.join(absDir, 'backup-manifest.json')
  if (!existsSync(manifestPath)) {
    throw new Error(`Backup manifest not found: ${manifestPath}`)
  }

  let manifest
  try {
    manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
  } catch {
    throw new Error('Backup manifest JSON is corrupted or unreadable')
  }

  if (!manifest || !Array.isArray(manifest.files) || manifest.files.length === 0) {
    throw new Error('Backup manifest contains no file entries')
  }

  for (const entry of manifest.files) {
    if (!entry || typeof entry.path !== 'string' || typeof entry.sha256 !== 'string') {
      throw new Error('Backup manifest contains an invalid file entry')
    }
    if (entry.path.includes('..') || path.isAbsolute(entry.path)) {
      throw new Error(`Unsafe path in backup manifest: ${entry.path}`)
    }
    const full = path.resolve(absDir, entry.path)
    if (!full.startsWith(absDir + path.sep)) {
      throw new Error(`Path escapes backup directory: ${entry.path}`)
    }
    if (!existsSync(full)) {
      throw new Error(`Backup file is missing: ${entry.path}`)
    }
    const actualSize = statSync(full).size
    if (typeof entry.size === 'number' && actualSize !== entry.size) {
      throw new Error(`Backup file size mismatch for ${entry.path} (expected ${entry.size}, got ${actualSize})`)
    }
    const actualHash = sha256File(full)
    if (actualHash !== entry.sha256) {
      throw new Error(`SHA-256 checksum mismatch for ${entry.path} — backup is corrupted!`)
    }
  }

  return manifest
}

async function hasCommand(cmd) {
  try {
    await execFileAsync(cmd, ['--version'], { timeout: 5000 })
    return true
  } catch {
    return false
  }
}

function runProcessWithStdin(cmd, args, env, sqlInput) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { env, stdio: ['pipe', 'pipe', 'pipe'] })
    let stderr = ''
    child.stderr.on('data', (chunk) => { stderr += chunk.toString('utf8') })
    child.on('error', reject)
    child.on('close', (code) => {
      if (code === 0) resolve()
      else reject(new Error(`${cmd} exited with code ${code}: ${stderr.trim()}`))
    })
    child.stdin.end(sqlInput)
  })
}

async function restorePostgresPlainSql(dbUrl, sqlContent, containerName) {
  const parsed = new URL(dbUrl)
  const user = decodeURIComponent(parsed.username || 'postgres')
  const password = decodeURIComponent(parsed.password || '')
  const host = parsed.hostname || '127.0.0.1'
  const port = parsed.port || '5432'
  const dbName = parsed.pathname.replace(/^\//, '') || 'postgres'

  const resetPreamble = `
DROP SCHEMA IF EXISTS app CASCADE;
DROP SCHEMA IF EXISTS internal CASCADE;
DROP TABLE IF EXISTS public.schema_migrations CASCADE;
`
  const fullSql = resetPreamble + '\n' + sqlContent
  const psqlArgs = ['-v', 'ON_ERROR_STOP=1', '-U', user, '-d', dbName]

  const psqlBin = process.env.PSQL_BIN || 'psql'
  if (!containerName && await hasCommand(psqlBin)) {
    await runProcessWithStdin(
      psqlBin,
      ['-h', host, '-p', port, ...psqlArgs],
      { ...process.env, PGPASSWORD: password },
      fullSql,
    )
    return
  }

  if (containerName) {
    await runProcessWithStdin(
      'docker',
      ['exec', '-i', '-e', `PGPASSWORD=${password}`, containerName, 'psql', ...psqlArgs],
      process.env,
      fullSql,
    )
    return
  }

  const dockerHost = process.platform === 'linux' ? host : (['127.0.0.1', 'localhost'].includes(host) ? 'host.docker.internal' : host)
  const netArgs = process.platform === 'linux' ? ['--network=host'] : ['--add-host=host.docker.internal:host-gateway']
  await runProcessWithStdin(
    'docker',
    ['run', '--rm', '-i', ...netArgs, '-e', `PGPASSWORD=${password}`, PG_IMAGE, 'psql', '-h', dockerHost, '-p', port, ...psqlArgs],
    process.env,
    fullSql,
  )
}

export async function runRestore(options = {}) {
  if (!options.from) {
    throw new Error('Missing --from <backup-directory> path')
  }
  if (!options.confirm) {
    throw new Error('Restore requires explicit confirmation flag (--confirm). No changes were made.')
  }
  const dbUrl = options.dbUrl || process.env.DATABASE_OWNER_URL || process.env.DATABASE_URL
  if (!dbUrl) {
    throw new Error('Missing target database URL. Provide --db-url or set DATABASE_OWNER_URL / DATABASE_URL.')
  }
  const storageDir = path.resolve(options.storageDir || process.env.STORAGE_DIR || '.local-data/attachments')
  const backupDir = path.resolve(options.from)
  const containerName = options.container || process.env.BACKUP_PG_CONTAINER || undefined

  // Step 1: Verify every SHA-256 hash BEFORE mutating anything
  const manifest = verifyBackupIntegrity(backupDir)

  // Step 2: Restore PostgreSQL database
  const dbSqlPath = path.join(backupDir, manifest.databaseFile || 'database.sql')
  const sqlContent = readFileSync(dbSqlPath, 'utf8')
  await restorePostgresPlainSql(dbUrl, sqlContent, containerName)

  // Step 3: Restore attachments storage directory cleanly
  const sourceAttachments = path.join(backupDir, 'attachments')
  if (existsSync(storageDir)) {
    rmSync(storageDir, { recursive: true, force: true })
  }
  mkdirSync(storageDir, { recursive: true })
  if (existsSync(sourceAttachments)) {
    cpSync(sourceAttachments, storageDir, { recursive: true })
  }

  // Step 4: Verify readability of restored database & attachments
  const client = new pg.Client({ connectionString: dbUrl })
  await client.connect()
  let verifiedCounts
  try {
    const res = await client.query(`
      SELECT
        (SELECT count(*) FROM app.users)::int AS users,
        (SELECT count(*) FROM app.projects)::int AS projects,
        (SELECT count(*) FROM app.attachments)::int AS attachments
    `)
    verifiedCounts = res.rows[0]
  } finally {
    await client.end()
  }

  // Re-verify restored attachment hashes against manifest
  for (const entry of manifest.files) {
    if (!entry.path.startsWith('attachments/')) continue
    const rel = entry.path.slice('attachments/'.length)
    const restoredPath = path.join(storageDir, rel)
    if (!existsSync(restoredPath) || sha256File(restoredPath) !== entry.sha256) {
      throw new Error(`Post-restore verification failed for attachment: ${rel}`)
    }
  }

  return {
    restoredFrom: backupDir,
    manifest,
    verifiedCounts,
  }
}

function parseCliArgs(argv) {
  const opts = { confirm: false }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--from' && argv[i + 1]) opts.from = argv[++i]
    else if (arg === '--db-url' && argv[i + 1]) opts.dbUrl = argv[++i]
    else if (arg === '--storage-dir' && argv[i + 1]) opts.storageDir = argv[++i]
    else if (arg === '--container' && argv[i + 1]) opts.container = argv[++i]
    else if (arg === '--confirm') opts.confirm = true
    else if (arg === '--help' || arg === '-h') opts.help = true
  }
  return opts
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isMain) {
  loadDotEnvIfPresent()
  const opts = parseCliArgs(process.argv.slice(2))
  if (opts.help) {
    console.log('Usage: npm run restore -- --from backups/masajid-backup-... --confirm [--db-url URL] [--storage-dir DIR] [--container NAME]')
    process.exit(0)
  }
  const result = await runRestore(opts)
  console.log(`Restore completed and verified from: ${result.restoredFrom}`)
  console.log(`Verified DB counts: users=${result.verifiedCounts.users}, projects=${result.verifiedCounts.projects}, attachments=${result.verifiedCounts.attachments}`)
}
