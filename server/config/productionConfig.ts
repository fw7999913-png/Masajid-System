// Strict production environment validation: refuses startup when essential settings are missing
// or use weak/default placeholder passwords.
import path from 'node:path'
import { compileOriginPolicy, isLoopbackHost, parseAllowedOriginsEnv } from '../http/originPolicy.ts'

export interface ProductionRuntimeConfig {
  nodeEnv: string
  host: string
  port: number
  appOrigin: string
  allowedOrigins: string[]
  trustProxy: boolean
  databaseUrl: string
  cookieSecure: boolean
  storageDir: string
  backupDir: string
  sessionTtlDays: number
  trashRetentionDays: number
  loginMaxAccountAttempts: number
  loginMaxIpAttempts: number
  loginWindowSeconds: number
}

const WEAK_PASSWORDS = new Set([
  'postgres',
  'password',
  'password123',
  'admin',
  'admin123',
  '123456',
  '12345678',
  'changeme',
  'replace_me',
  'replace-me',
  'masajid',
  'masajid123',
  'secret',
  'change_this_strong_password',
  'change_this_runtime_password',
])

function isWeakSecret(value: string): boolean {
  const clean = value.trim().toLowerCase()
  if (clean.length < 12) return true
  if (WEAK_PASSWORDS.has(clean)) return true
  if (clean.includes('change_this') || clean.includes('replace_me') || clean.includes('example')) return true
  return false
}

function parsePositiveInt(raw: string | undefined, fallback: number, name: string): number {
  if (!raw || !raw.trim()) return fallback
  const num = Number(raw)
  if (!Number.isInteger(num) || num <= 0) {
    throw new Error(`Invalid integer for ${name}`)
  }
  return num
}

export function validateProductionConfig(env: NodeJS.ProcessEnv = process.env): ProductionRuntimeConfig {
  const nodeEnv = (env.NODE_ENV ?? 'development').trim()
  const isProd = nodeEnv === 'production'

  const host = (env.HOST ?? '127.0.0.1').trim()
  const port = parsePositiveInt(env.PORT, 3000, 'PORT')
  const databaseUrl = (env.DATABASE_URL ?? '').trim()
  const appOrigin = (env.APP_ORIGIN ?? `http://127.0.0.1:${port}`).trim().replace(/\/+$/, '')

  if (!databaseUrl) {
    throw new Error('Missing required DATABASE_URL environment variable')
  }

  let parsedDb: URL
  try {
    parsedDb = new URL(databaseUrl)
  } catch {
    throw new Error('DATABASE_URL must be a valid PostgreSQL connection URI')
  }
  if (!['postgres:', 'postgresql:'].includes(parsedDb.protocol)) {
    throw new Error('DATABASE_URL must use postgres:// or postgresql:// protocol')
  }

  let parsedOrigin: URL
  try {
    parsedOrigin = new URL(appOrigin)
  } catch {
    throw new Error('APP_ORIGIN must be a valid http(s) origin URL')
  }
  if (parsedOrigin.origin !== appOrigin) {
    throw new Error('APP_ORIGIN must not include a path, query, or trailing slash')
  }

  const allowHttpLan = (env.ALLOW_HTTP_LAN ?? '').trim().toLowerCase() === 'true'
  const trustProxy = (env.TRUST_PROXY ?? '').trim().toLowerCase() === 'true'
  const allowedOrigins = parseAllowedOriginsEnv(env.ALLOWED_ORIGINS)

  const cookieSecureEnv = (env.COOKIE_SECURE ?? '').trim().toLowerCase()
  const cookieSecure = cookieSecureEnv === 'true' || (cookieSecureEnv !== 'false' && parsedOrigin.protocol === 'https:')

  if (isProd) {
    const dbPass = decodeURIComponent(parsedDb.password || '')
    if (!dbPass || isWeakSecret(dbPass)) {
      throw new Error('Production startup blocked: DATABASE_URL password is missing, too short (<12 chars), or uses a default/weak placeholder')
    }

    const isLoopback = isLoopbackHost(parsedOrigin.hostname)
    if (parsedOrigin.protocol !== 'https:' && !isLoopback && !allowHttpLan) {
      throw new Error('Production startup blocked: APP_ORIGIN must use HTTPS (or explicitly set ALLOW_HTTP_LAN=true for isolated internal LAN)')
    }
    if (parsedOrigin.protocol === 'https:' && !cookieSecure) {
      throw new Error('Production startup blocked: COOKIE_SECURE must be true when serving over HTTPS')
    }
  }

  // Validate APP_ORIGIN and every ALLOWED_ORIGINS entry at startup so malformed rules fail fast.
  compileOriginPolicy(appOrigin, allowedOrigins, allowHttpLan)

  const rawStorageDir = (env.UPLOADS_DIR ?? '').trim() || (env.STORAGE_DIR ?? '').trim() || '.local-data/attachments'
  const sessionTtlDays = parsePositiveInt(env.SESSION_TTL_DAYS, 90, 'SESSION_TTL_DAYS')
  if (sessionTtlDays > 365) {
    throw new Error('SESSION_TTL_DAYS must not exceed 365 days')
  }

  const trashRetentionDays = parsePositiveInt(env.TRASH_RETENTION_DAYS, 30, 'TRASH_RETENTION_DAYS')
  if (trashRetentionDays > 3650) {
    throw new Error('TRASH_RETENTION_DAYS must not exceed 3650 days')
  }

  return {
    nodeEnv,
    host,
    port,
    appOrigin,
    allowedOrigins,
    trustProxy,
    databaseUrl,
    cookieSecure,
    storageDir: path.resolve(rawStorageDir),
    backupDir: path.resolve((env.BACKUP_DIR ?? '').trim() || 'backups'),
    sessionTtlDays,
    trashRetentionDays,
    loginMaxAccountAttempts: parsePositiveInt(env.LOGIN_MAX_ATTEMPTS_ACCOUNT, 12, 'LOGIN_MAX_ATTEMPTS_ACCOUNT'),
    loginMaxIpAttempts: parsePositiveInt(env.LOGIN_MAX_ATTEMPTS_IP, 60, 'LOGIN_MAX_ATTEMPTS_IP'),
    loginWindowSeconds: parsePositiveInt(env.LOGIN_WINDOW_SECONDS, 900, 'LOGIN_WINDOW_SECONDS'),
  }
}
