// Shared PostgreSQL connection & pool configuration supporting optional TLS (DATABASE_SSL)
// for managed cloud PostgreSQL (e.g. Railway) without breaking plain local/Docker connections.
import type { ClientConfig, PoolConfig } from 'pg'

export type PgSslSetting = false | { rejectUnauthorized: boolean } | undefined

export function resolvePgSslConfig(
  connectionString: string,
  env: NodeJS.ProcessEnv = process.env,
): PgSslSetting {
  const raw = (env.DATABASE_SSL ?? '').trim().toLowerCase()
  if (raw === 'false' || raw === '0' || raw === 'disable' || raw === 'off') {
    return false
  }
  if (raw === 'verify-full' || raw === 'verify-ca' || raw === 'strict') {
    return { rejectUnauthorized: true }
  }
  if (raw === 'true' || raw === '1' || raw === 'require' || raw === 'no-verify') {
    return { rejectUnauthorized: false }
  }

  // Fallback: inspect ?sslmode= in connectionString if DATABASE_SSL is unset
  try {
    const mode = new URL(connectionString).searchParams.get('sslmode')?.trim().toLowerCase()
    if (mode === 'disable') return false
    if (mode === 'verify-full' || mode === 'verify-ca') return { rejectUnauthorized: true }
    if (mode === 'require' || mode === 'prefer' || mode === 'no-verify') {
      return { rejectUnauthorized: false }
    }
  } catch {
    // Ignore malformed URL here; caller validates connectionString
  }

  return undefined
}

function parseOptionalPositiveInt(raw: string | undefined, fallback: number, name: string): number {
  if (!raw || !raw.trim()) return fallback
  const n = Number(raw)
  if (!Number.isInteger(n) || n <= 0) {
    throw new Error(`Invalid positive integer for ${name}`)
  }
  return n
}

export function buildPgClientConfig(
  connectionString: string,
  env: NodeJS.ProcessEnv = process.env,
): ClientConfig {
  const ssl = resolvePgSslConfig(connectionString, env)
  return {
    connectionString,
    ...(ssl !== undefined ? { ssl } : {}),
    connectionTimeoutMillis: parseOptionalPositiveInt(env.PG_CONNECT_TIMEOUT_MS, 15_000, 'PG_CONNECT_TIMEOUT_MS'),
  }
}

export function buildPgPoolConfig(
  connectionString: string,
  env: NodeJS.ProcessEnv = process.env,
): PoolConfig {
  const ssl = resolvePgSslConfig(connectionString, env)
  return {
    connectionString,
    ...(ssl !== undefined ? { ssl } : {}),
    max: parseOptionalPositiveInt(env.PG_POOL_MAX, 15, 'PG_POOL_MAX'),
    idleTimeoutMillis: parseOptionalPositiveInt(env.PG_IDLE_TIMEOUT_MS, 30_000, 'PG_IDLE_TIMEOUT_MS'),
    connectionTimeoutMillis: parseOptionalPositiveInt(env.PG_CONNECT_TIMEOUT_MS, 15_000, 'PG_CONNECT_TIMEOUT_MS'),
    keepAlive: true,
    keepAliveInitialDelayMillis: 10_000,
  }
}

export function resolveMigrationDatabaseUrl(env: NodeJS.ProcessEnv = process.env): string {
  const url = (env.MIGRATION_DATABASE_URL || env.DATABASE_OWNER_URL || '').trim()
  if (!url) {
    throw new Error(
      'MIGRATION_DATABASE_URL (or DATABASE_OWNER_URL) is required; never use the restricted runtime DATABASE_URL for migrations.',
    )
  }
  return url
}

const RESERVED_BOOTSTRAP_ROLES = new Set(['postgres', 'masajid_owner', 'masajid_runtime', 'public'])

export function resolveRuntimeRoleSpec(env: NodeJS.ProcessEnv = process.env): {
  roleName: string
  password: string
} {
  let roleFromUrl = ''
  let passFromUrl = ''
  const dbUrl = (env.DATABASE_URL ?? '').trim()
  if (dbUrl) {
    try {
      const parsed = new URL(dbUrl)
      roleFromUrl = decodeURIComponent(parsed.username || '').trim()
      passFromUrl = decodeURIComponent(parsed.password || '')
    } catch {
      // Ignore malformed DATABASE_URL here; runtime startup validates it strictly.
    }
  }

  const explicitRole = (env.APP_DB_USER || env.RUNTIME_DB_USER || '').trim()
  const roleName =
    explicitRole ||
    (roleFromUrl && !RESERVED_BOOTSTRAP_ROLES.has(roleFromUrl.toLowerCase()) ? roleFromUrl : 'masajid_app')

  const password =
    (env.APP_DB_PASSWORD ?? '').trim() ||
    (env.RUNTIME_DB_PASSWORD ?? '').trim() ||
    (roleFromUrl && !RESERVED_BOOTSTRAP_ROLES.has(roleFromUrl.toLowerCase()) ? passFromUrl : '')

  return { roleName, password }
}

export function normalizeInitialAdminLogin(env: NodeJS.ProcessEnv = process.env): string {
  const rawUser = (env.INITIAL_ADMIN_USERNAME ?? '').trim().toLowerCase()
  if (rawUser) return rawUser

  const rawEmail = (env.INITIAL_ADMIN_EMAIL ?? '').trim().toLowerCase()
  if (!rawEmail) return ''
  const localPart = rawEmail.includes('@') ? (rawEmail.split('@')[0] ?? '') : rawEmail
  return localPart.replace(/[^a-z0-9._-]/g, '')
}
