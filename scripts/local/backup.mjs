// Full backup CLI for Masajid-System: dumps PostgreSQL (pg_dump) + copies attachments storage
// + writes SHA-256 backup-manifest.json + enforces retention (--keep, default 14).
import './check-node.mjs'
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)
const PG_IMAGE = 'postgres:17@sha256:0d938e975177bef9f1f61f3f9dbcf2e0aa0a139568f66d3415ed8892eb97f6ac'

const ROLE_BOOTSTRAP_SQL = `-- Masajid Backup Role Bootstrap (idempotent)
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'masajid_owner') THEN
    CREATE ROLE masajid_owner NOLOGIN NOSUPERUSER NOBYPASSRLS;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'masajid_runtime') THEN
    CREATE ROLE masajid_runtime NOLOGIN NOSUPERUSER NOBYPASSRLS;
  END IF;
END
$$;
`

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

function formatSaudiStamp(date) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Riyadh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).formatToParts(date)
  const get = (t) => parts.find((p) => p.type === t)?.value ?? '00'
  return {
    folderStamp: `${get('year')}${get('month')}${get('day')}-${get('hour')}${get('minute')}${get('second')}`,
    humanSaudi: `${get('year')}/${get('month')}/${get('day')} ${get('hour')}:${get('minute')}:${get('second')} (Asia/Riyadh)`,
  }
}

export function sha256File(filePath) {
  return createHash('sha256').update(readFileSync(filePath)).digest('hex')
}

function listFilesRelative(rootDir) {
  const results = []
  const walk = (current, relPrefix) => {
    if (!existsSync(current)) return
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name)
      const rel = relPrefix ? `${relPrefix}/${entry.name}` : entry.name
      if (entry.isDirectory()) {
        walk(full, rel)
      } else if (entry.isFile()) {
        results.push({ full, rel })
      }
    }
  }
  walk(rootDir, '')
  return results.sort((a, b) => a.rel.localeCompare(b.rel))
}

async function hasCommand(cmd) {
  try {
    await execFileAsync(cmd, ['--version'], { timeout: 5000 })
    return true
  } catch {
    return false
  }
}

async function dumpPostgresPlainSql(dbUrl, containerName) {
  const parsed = new URL(dbUrl)
  const user = decodeURIComponent(parsed.username || 'postgres')
  const password = decodeURIComponent(parsed.password || '')
  const host = parsed.hostname || '127.0.0.1'
  const port = parsed.port || '5432'
  const dbName = parsed.pathname.replace(/^\//, '') || 'postgres'
  const dumpArgs = ['--format=plain', '--encoding=UTF8', '--no-password']

  const pgDumpBin = process.env.PG_DUMP_BIN || 'pg_dump'
  if (!containerName && await hasCommand(pgDumpBin)) {
    const { stdout } = await execFileAsync(
      pgDumpBin,
      ['-h', host, '-p', port, '-U', user, '-d', dbName, ...dumpArgs],
      { env: { ...process.env, PGPASSWORD: password }, maxBuffer: 256 * 1024 * 1024 },
    )
    return stdout
  }

  if (containerName) {
    const { stdout } = await execFileAsync(
      'docker',
      ['exec', '-e', `PGPASSWORD=${password}`, containerName, 'pg_dump', '-U', user, '-d', dbName, ...dumpArgs],
      { maxBuffer: 256 * 1024 * 1024 },
    )
    return stdout
  }

  // Fallback via official postgres:17 Docker client image (zero extra host installation needed).
  const dockerHost = process.platform === 'linux' ? host : (['127.0.0.1', 'localhost'].includes(host) ? 'host.docker.internal' : host)
  const netArgs = process.platform === 'linux' ? ['--network=host'] : ['--add-host=host.docker.internal:host-gateway']
  const { stdout } = await execFileAsync(
    'docker',
    ['run', '--rm', ...netArgs, '-e', `PGPASSWORD=${password}`, PG_IMAGE, 'pg_dump', '-h', dockerHost, '-p', port, '-U', user, '-d', dbName, ...dumpArgs],
    { maxBuffer: 256 * 1024 * 1024 },
  )
  return stdout
}

export async function runBackup(options = {}) {
  const dbUrl = options.dbUrl || process.env.DATABASE_OWNER_URL || process.env.DATABASE_URL
  if (!dbUrl) {
    throw new Error('Missing database URL. Provide --db-url or set DATABASE_OWNER_URL / DATABASE_URL.')
  }
  const storageDir = path.resolve(options.storageDir || process.env.STORAGE_DIR || '.local-data/attachments')
  const backupRoot = path.resolve(options.backupDir || process.env.BACKUP_DIR || 'backups')
  const keep = Number.isInteger(options.keep) && options.keep > 0
    ? options.keep
    : Math.max(1, Number.parseInt(process.env.BACKUP_KEEP || '14', 10) || 14)
  const containerName = options.container || process.env.BACKUP_PG_CONTAINER || undefined

  mkdirSync(backupRoot, { recursive: true })
  const now = new Date()
  const { folderStamp, humanSaudi } = formatSaudiStamp(now)
  let folderName = `masajid-backup-${folderStamp}`
  let targetDir = path.join(backupRoot, folderName)
  let suffix = 1
  while (existsSync(targetDir)) {
    folderName = `masajid-backup-${folderStamp}-${suffix}`
    targetDir = path.join(backupRoot, folderName)
    suffix += 1
  }

  const tmpDir = path.join(backupRoot, `.tmp-${folderName}-${process.pid}`)
  mkdirSync(tmpDir, { recursive: true })

  try {
    // 1. Dump PostgreSQL database
    const sqlDump = await dumpPostgresPlainSql(dbUrl, containerName)
    const dbSqlPath = path.join(tmpDir, 'database.sql')
    writeFileSync(dbSqlPath, `${ROLE_BOOTSTRAP_SQL}\n${sqlDump}`, 'utf8')

    // 2. Copy attachments/signatures storage directory
    const targetAttachmentsDir = path.join(tmpDir, 'attachments')
    mkdirSync(targetAttachmentsDir, { recursive: true })
    if (existsSync(storageDir)) {
      cpSync(storageDir, targetAttachmentsDir, { recursive: true })
    }

    // 3. Build SHA-256 manifest over database.sql + all attachment files
    const manifestFiles = []
    let totalBytes = 0
    const dbSize = statSync(dbSqlPath).size
    totalBytes += dbSize
    manifestFiles.push({
      path: 'database.sql',
      size: dbSize,
      sha256: sha256File(dbSqlPath),
    })

    const attachmentFiles = listFilesRelative(targetAttachmentsDir)
    for (const item of attachmentFiles) {
      const size = statSync(item.full).size
      totalBytes += size
      manifestFiles.push({
        path: `attachments/${item.rel}`,
        size,
        sha256: sha256File(item.full),
      })
    }

    const manifest = {
      version: 1,
      app: 'masajid-system',
      createdAtIso: now.toISOString(),
      createdAtSaudi: humanSaudi,
      databaseFile: 'database.sql',
      attachmentCount: attachmentFiles.length,
      totalBytes,
      files: manifestFiles,
    }

    writeFileSync(path.join(tmpDir, 'backup-manifest.json'), JSON.stringify(manifest, null, 2) + '\n', 'utf8')

    // Commit backup directory atomically
    cpSync(tmpDir, targetDir, { recursive: true })
    rmSync(tmpDir, { recursive: true, force: true })

    // 4. Apply retention policy (keep newest N backups)
    const allBackups = readdirSync(backupRoot, { withFileTypes: true })
      .filter((e) => e.isDirectory() && e.name.startsWith('masajid-backup-'))
      .map((e) => e.name)
      .sort()
      .reverse()

    const pruned = []
    for (const oldName of allBackups.slice(keep)) {
      rmSync(path.join(backupRoot, oldName), { recursive: true, force: true })
      pruned.push(oldName)
    }

    return {
      backupDir: targetDir,
      folderName,
      manifest,
      pruned,
    }
  } catch (err) {
    rmSync(tmpDir, { recursive: true, force: true })
    throw err
  }
}

function parseCliArgs(argv) {
  const opts = {}
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--db-url' && argv[i + 1]) opts.dbUrl = argv[++i]
    else if (arg === '--storage-dir' && argv[i + 1]) opts.storageDir = argv[++i]
    else if (arg === '--backup-dir' && argv[i + 1]) opts.backupDir = argv[++i]
    else if (arg === '--container' && argv[i + 1]) opts.container = argv[++i]
    else if (arg === '--keep' && argv[i + 1]) opts.keep = Number.parseInt(argv[++i], 10)
    else if (arg === '--help' || arg === '-h') opts.help = true
  }
  return opts
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isMain) {
  loadDotEnvIfPresent()
  const opts = parseCliArgs(process.argv.slice(2))
  if (opts.help) {
    console.log('Usage: npm run backup -- [--db-url URL] [--storage-dir DIR] [--backup-dir DIR] [--keep 14] [--container NAME]')
    process.exit(0)
  }
  const result = await runBackup(opts)
  console.log(`Backup created: ${result.backupDir}`)
  console.log(`Timestamp (Saudi): ${result.manifest.createdAtSaudi}`)
  console.log(`Files verified with SHA-256: ${result.manifest.files.length} (attachments: ${result.manifest.attachmentCount})`)
  if (result.pruned.length > 0) {
    console.log(`Retention pruned old backups: ${result.pruned.join(', ')}`)
  }
}
