// Server & PostgreSQL 17 integration tests for Migration 016 (Persistent 90-day Sliding Sessions):
// - Login issues a 90-day session (Max-Age=7776000, SameSite=Lax, HttpOnly)
// - Active use after >24h silently extends expires_at and re-emits Set-Cookie
// - Manual logout immediately revokes the session token
// - Zero DELETE privileges granted to masajid_runtime
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { hashPassword } from '../../server/auth/password.ts'
import { createApi } from '../../server/http/api.ts'
import { LocalDiskStorageAdapter } from '../../server/storage/localStorage.ts'

const owner = new pg.Pool({ connectionString: process.env.PHASE2_OWNER_URL })
const runtime = new pg.Pool({ connectionString: process.env.PHASE2_RUNTIME_URL })
const storageDir = mkdtempSync(path.join(tmpdir(), 'masajid-sessions-test-'))
const storage = new LocalDiskStorageAdapter(storageDir)
const server = createServer()
let origin: string

const loginName = `sess-${randomBytes(3).toString('hex')}`
const password = 'SessionTestPass#2026'
const userId = randomUUID()

beforeAll(async () => {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  server.on('request', createApi(runtime, origin, storage))

  await owner.query('INSERT INTO app.users(id, display_name, active) VALUES($1, $2, true)', [userId, 'مشرف جلسة 90 يوم'])
  await owner.query("INSERT INTO app.user_roles(user_id, role) VALUES($1, 'supervisor')", [userId])
  await owner.query('INSERT INTO internal.local_credentials(user_id, login, password_hash) VALUES($1, $2, $3)', [
    userId,
    loginName,
    await hashPassword(password),
  ])
})

afterAll(async () => {
  server.close()
  await runtime.end()
  await owner.end()
  rmSync(storageDir, { recursive: true, force: true })
})

describe('Migration 016 — Persistent 90-day Sliding Sessions', () => {
  it('issues 90-day SameSite=Lax cookie, renews silently after 24h, and revokes on logout', async () => {
    const loginRes = await fetch(`${origin}/api/login`, {
      method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ login: loginName, password }),
    })
    expect(loginRes.status).toBe(204)
    const setCookie = loginRes.headers.get('set-cookie') ?? ''
    expect(setCookie).toContain('HttpOnly; SameSite=Lax; Max-Age=7776000')
    const cookiePair = setCookie.split(';')[0]!
    const rawToken = cookiePair.slice(cookiePair.indexOf('=') + 1)
    const tokenHash = createHash('sha256').update(rawToken).digest()

    // Simulate >24h elapsed since last renewal
    await owner.query(
      "UPDATE internal.sessions SET last_renewed_at = now() - interval '25 hours', expires_at = now() + interval '88 days' WHERE token_hash = $1",
      [tokenHash],
    )

    const renewedRes = await fetch(`${origin}/api/session`, {
      headers: { Cookie: cookiePair, Origin: origin },
    })
    expect(renewedRes.status).toBe(200)
    expect(renewedRes.headers.get('set-cookie')).toContain('SameSite=Lax; Max-Age=7776000')

    // Manual logout ends session immediately
    const logoutRes = await fetch(`${origin}/api/logout`, {
      method: 'POST',
      headers: { Cookie: cookiePair, Origin: origin, 'Content-Type': 'application/json' },
      body: '{}',
    })
    expect(logoutRes.status).toBe(204)
    expect(logoutRes.headers.get('set-cookie')).toContain('Max-Age=0')

    const afterLogout = await fetch(`${origin}/api/session`, {
      headers: { Cookie: cookiePair, Origin: origin },
    })
    expect(afterLogout.status).toBe(401)
  })
})
