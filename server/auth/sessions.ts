import { createHash, randomBytes } from 'node:crypto'
import type { Pool } from 'pg'
import { inputObject, ValidationError } from '../contracts/validation.ts'
import { hashPassword, verifyPassword } from './password.ts'

export class InvalidLogin extends Error {}
export class RateLimited extends Error {}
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
  constructor(pool: Pool) { this.pool = pool }

  private async attempt(key: string, maximum: number) {
    const result = await this.pool.query('SELECT internal.take_login_attempt($1,$2) AS allowed', [key, maximum])
    if (!result.rows[0].allowed) throw new RateLimited()
  }

  async login(input: unknown, address: string) {
    const { login, password } = inputObject(input, ['login', 'password'])
    if (typeof login !== 'string' || typeof password !== 'string' || !password || Buffer.byteLength(password) > 256) {
      throw new ValidationError('Invalid credentials format')
    }
    const name = login.trim().toLowerCase()
    await this.attempt('ip:' + digest(address).toString('hex'), 60)
    if (!validLogin.test(name)) throw new InvalidLogin()
    const bucket = 'account:' + digest(name).toString('hex')
    await this.attempt(bucket, 12)
    const credential = (await this.pool.query('SELECT * FROM internal.login_credential($1)', [name])).rows[0]
    const matches = await verifyPassword(password, credential?.password_hash ?? await getDummyHash())
    if (!matches || !credential) throw new InvalidLogin()
    const token = randomBytes(32).toString('base64url')
    const issued = await this.pool.query('SELECT internal.open_session($1,$2,$3,$4) AS ok',
      [credential.user_id, credential.password_hash, digest(token), bucket])
    if (!issued.rows[0].ok) throw new InvalidLogin()
    return token
  }

  async user(token: string | undefined): Promise<{id: string; name: string} | undefined> {
    if (!token || !/^[a-zA-Z0-9_-]{43}$/.test(token)) return undefined
    return (await this.pool.query('SELECT * FROM internal.session_user($1)', [digest(token)])).rows[0]
  }

  async logout(token: string) {
    await this.pool.query('SELECT internal.close_session($1)', [digest(token)])
  }
}
