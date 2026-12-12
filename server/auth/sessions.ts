import { createHash, randomBytes } from 'node:crypto'
import type { Pool } from 'pg'
import { inputObject, ValidationError } from '../contracts/validation.ts'
import { hashPassword, validatePasswordStrength, verifyPassword } from './password.ts'

export class InvalidLogin extends Error {}
export class RateLimited extends Error {
  readonly retryAfterSeconds: number
  constructor(retryAfterSeconds = 900) {
    super('Too many login attempts')
    this.retryAfterSeconds = Math.max(1, Math.round(retryAfterSeconds))
  }
}

export interface SessionOptions {
  maxAccountAttempts?: number
  maxIpAttempts?: number
  windowSeconds?: number
  rateLimitDisabled?: boolean
}

export interface AuthenticatedSessionUser {
  id: string
  name: string
  roles: string[]
  isAdmin: boolean
}

export const validLogin = /^[a-z0-9][a-z0-9._-]{2,63}$/
const digest = (value: string) => createHash('sha256').update(value).digest()
let cachedDummyHash: Promise<string> | undefined
function getDummyHash(): Promise<string> {
  if (!cachedDummyHash) {
    const pending = hashPassword(randomBytes(32).toString('hex'))
    pending.catch(() => { cachedDummyHash = undefined })
    cachedDummyHash = pending
  }
  return cachedDummyHash
}

export class Sessions {
  private readonly pool: Pool
  private readonly maxAccountAttempts: number
  private readonly maxIpAttempts: number
  private readonly windowSeconds: number
  private readonly rateLimitDisabled: boolean

  constructor(pool: Pool, options: SessionOptions = {}) {
    this.pool = pool
    this.maxAccountAttempts = options.maxAccountAttempts ?? 12
    this.maxIpAttempts = options.maxIpAttempts ?? 60
    this.windowSeconds = options.windowSeconds ?? 900
    this.rateLimitDisabled = options.rateLimitDisabled ?? process.env.MASAJID_DISABLE_LOGIN_RATE_LIMIT === '1'
  }

  private async attempt(key: string, maximum: number) {
    if (this.rateLimitDisabled) return
    const result = await this.pool.query<{ allowed: boolean; retry_after_seconds: number }>(
      'SELECT allowed, retry_after_seconds FROM internal.take_login_attempt_v2($1,$2,$3)',
      [key, maximum, this.windowSeconds],
    )
    const row = result.rows[0]
    if (!row?.allowed) {
      throw new RateLimited(this.windowSeconds)
    }
  }

  async resetLoginLimit(loginOrIp: string, kind: 'account' | 'ip' = 'account'): Promise<void> {
    const key = `${kind}:${digest(loginOrIp.trim().toLowerCase()).toString('hex')}`
    await this.pool.query('SELECT internal.clear_login_limit($1)', [key])
  }

  async login(input: unknown, address: string) {
    const { login, password } = inputObject(input, ['login', 'password'])
    if (typeof login !== 'string' || typeof password !== 'string' || !password || Buffer.byteLength(password) > 256) {
      throw new ValidationError('Invalid credentials format')
    }
    const name = login.trim().toLowerCase()
    await this.attempt('ip:' + digest(address).toString('hex'), this.maxIpAttempts)
    if (!validLogin.test(name)) throw new InvalidLogin()
    const bucket = 'account:' + digest(name).toString('hex')
    await this.attempt(bucket, this.maxAccountAttempts)
    const credential = (await this.pool.query('SELECT * FROM internal.login_credential_v2($1)', [name])).rows[0]
    const matches = await verifyPassword(password, credential?.password_hash ?? await getDummyHash())
    if (!matches || !credential) throw new InvalidLogin()
    const token = randomBytes(32).toString('base64url')
    const issued = await this.pool.query('SELECT internal.open_session($1,$2,$3,$4) AS ok',
      [credential.user_id, credential.password_hash, digest(token), bucket])
    if (!issued.rows[0].ok) throw new InvalidLogin()
    // Clear account failure counter upon clean login so legitimate users never accumulate stale penalties.
    await this.pool.query('SELECT internal.clear_login_limit($1)', [bucket])
    return token
  }

  async user(token: string | undefined): Promise<AuthenticatedSessionUser | undefined> {
    if (!token || !/^[a-zA-Z0-9_-]{43}$/.test(token)) return undefined
    const row = (await this.pool.query<{ id: string; name: string; roles: string[] }>(
      'SELECT id, name, roles FROM internal.session_user_v2($1)',
      [digest(token)],
    )).rows[0]
    if (!row) return undefined
    const roles = Array.isArray(row.roles) ? row.roles : []
    return {
      id: row.id,
      name: row.name,
      roles,
      isAdmin: roles.includes('system_admin'),
    }
  }

  async changePassword(userId: string, input: unknown, currentToken?: string): Promise<void> {
    const { currentPassword, newPassword } = inputObject(input, ['currentPassword', 'newPassword'])
    if (typeof currentPassword !== 'string' || typeof newPassword !== 'string' || !currentPassword) {
      throw new ValidationError('Invalid password payload')
    }
    if (currentPassword === newPassword) {
      throw new ValidationError('New password must differ from current password')
    }
    const strengthErr = validatePasswordStrength(newPassword)
    if (strengthErr) {
      throw new ValidationError(`passwordStrength:${strengthErr}`)
    }

    const row = (await this.pool.query<{ hash: string | null }>(
      'SELECT internal.actor_password_hash($1) AS hash',
      [userId],
    )).rows[0]
    const currentHash = row?.hash
    const matches = await verifyPassword(currentPassword, currentHash ?? await getDummyHash())
    if (!matches || !currentHash) {
      throw new InvalidLogin()
    }

    const newHash = await hashPassword(newPassword)
    const keepDigest = currentToken ? digest(currentToken) : null
    const changed = (await this.pool.query<{ ok: boolean }>(
      'SELECT internal.change_own_password($1,$2,$3,$4) AS ok',
      [userId, currentHash, newHash, keepDigest],
    )).rows[0]?.ok

    if (!changed) {
      throw new InvalidLogin()
    }
  }

  async logout(token: string) {
    await this.pool.query('SELECT internal.close_session($1)', [digest(token)])
  }
}
