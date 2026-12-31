// Standalone server unit tests (no live PostgreSQL required; runnable on Node 22+ and Node 24)
// covering Railway config (UPLOADS_DIR || STORAGE_DIR, MIGRATION_DATABASE_URL || DATABASE_OWNER_URL, DATABASE_SSL),
// 90-day sliding session cookies (Max-Age=7776000, SameSite=Lax, silent renewal, manual logout, CSRF protection),
// and PWA static MIME serving (/manifest.webmanifest -> application/manifest+json).
import { existsSync, readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import path from 'node:path'
import type { Pool } from 'pg'
import { describe, expect, it, vi } from 'vitest'

vi.mock('../../server/auth/password.ts', () => ({
  hashPassword: vi.fn(async (pw: string) => `mock-hash:${pw}`),
  verifyPassword: vi.fn(async (pw: string, hash: string) => hash === `mock-hash:${pw}`),
  validatePasswordStrength: vi.fn(() => null),
}))

import {
  buildPgPoolConfig,
  normalizeInitialAdminLogin,
  resolveMigrationDatabaseUrl,
  resolvePgSslConfig,
  resolveRuntimeRoleSpec,
} from '../../server/config/pgPool.ts'
import { validateProductionConfig } from '../../server/config/productionConfig.ts'
import { createApi } from '../../server/http/api.ts'
import { MIME_TYPES, serveStaticFile } from '../../server/http/productionServer.ts'

describe('Railway & Docker server configuration helpers', () => {
  const baseEnv: NodeJS.ProcessEnv = {
    NODE_ENV: 'production',
    APP_ORIGIN: 'https://masajid.up.railway.app',
    TRUST_PROXY: 'true',
    COOKIE_SECURE: 'true',
    DATABASE_URL: 'postgresql://masajid_app:StrongRuntimePass99!@postgres.railway.internal:5432/railway',
  }

  it('prefers UPLOADS_DIR over STORAGE_DIR while keeping STORAGE_DIR fallback intact', () => {
    expect(
      validateProductionConfig({
        ...baseEnv,
        UPLOADS_DIR: '/data/uploads-custom',
        STORAGE_DIR: '/data/attachments',
      }).storageDir,
    ).toBe(path.resolve('/data/uploads-custom'))

    expect(
      validateProductionConfig({
        ...baseEnv,
        STORAGE_DIR: '/data/attachments',
      }).storageDir,
    ).toBe(path.resolve('/data/attachments'))

    expect(validateProductionConfig({ ...baseEnv }).storageDir).toBe(path.resolve('.local-data/attachments'))
  })

  it('defaults SESSION_TTL_DAYS to 90 and rejects values > 365', () => {
    expect(validateProductionConfig({ ...baseEnv }).sessionTtlDays).toBe(90)
    expect(validateProductionConfig({ ...baseEnv, SESSION_TTL_DAYS: '30' }).sessionTtlDays).toBe(30)
    expect(() => validateProductionConfig({ ...baseEnv, SESSION_TTL_DAYS: '500' })).toThrow(/365/)
  })

  it('unifies MIGRATION_DATABASE_URL || DATABASE_OWNER_URL and resolves DATABASE_SSL cleanly', () => {
    expect(
      resolveMigrationDatabaseUrl({
        MIGRATION_DATABASE_URL: 'postgresql://owner:secret@host/db1',
        DATABASE_OWNER_URL: 'postgresql://owner:secret@host/db2',
      }),
    ).toBe('postgresql://owner:secret@host/db1')

    expect(
      resolveMigrationDatabaseUrl({
        DATABASE_OWNER_URL: 'postgresql://owner:secret@host/db2',
      }),
    ).toBe('postgresql://owner:secret@host/db2')

    expect(() => resolveMigrationDatabaseUrl({})).toThrow(/MIGRATION_DATABASE_URL/)

    expect(resolvePgSslConfig('postgresql://u:p@localhost/db', {})).toBeUndefined()
    expect(resolvePgSslConfig('postgresql://u:p@localhost/db', { DATABASE_SSL: 'false' })).toBe(false)
    expect(resolvePgSslConfig('postgresql://u:p@localhost/db', { DATABASE_SSL: 'true' })).toEqual({
      rejectUnauthorized: false,
    })
    expect(resolvePgSslConfig('postgresql://u:p@localhost/db', { DATABASE_SSL: 'verify-full' })).toEqual({
      rejectUnauthorized: true,
    })

    const poolCfg = buildPgPoolConfig('postgresql://u:p@host/db', { DATABASE_SSL: 'require' })
    expect(poolCfg.ssl).toEqual({ rejectUnauthorized: false })
    expect(poolCfg.keepAlive).toBe(true)
  })

  it('extracts restricted runtime role and normalizes INITIAL_ADMIN login safely', () => {
    expect(
      resolveRuntimeRoleSpec({
        DATABASE_URL: 'postgresql://masajid_app:SuperStrongPass123!@pg:5432/railway',
      }),
    ).toEqual({ roleName: 'masajid_app', password: 'SuperStrongPass123!' })

    expect(
      resolveRuntimeRoleSpec({
        DATABASE_URL: 'postgresql://postgres:SuperStrongPass123!@pg:5432/railway',
        APP_DB_PASSWORD: 'AppRolePassword123!',
      }),
    ).toEqual({ roleName: 'masajid_app', password: 'AppRolePassword123!' })

    expect(normalizeInitialAdminLogin({ INITIAL_ADMIN_USERNAME: 'Admin_User ' })).toBe('admin_user')
    expect(normalizeInitialAdminLogin({ INITIAL_ADMIN_EMAIL: 'Chief.Admin@Alimarah.org' })).toBe('chief.admin')
  })
})

describe('Persistent 90-day session cookie (SameSite=Lax) & silent sliding renewal', () => {
  it('issues 90-day Max-Age=7776000 SameSite=Lax cookie, renews silently, blocks cross-origin POST, and clears on logout', async () => {
    const password = 'ValidFieldPass#2026'
    let shouldRenew = false
    const closedTokens: Buffer[] = []

    const fakePool = {
      query: vi.fn(async (sql: string, params?: unknown[]) => {
        if (sql.includes('take_login_attempt_v2')) {
          return { rows: [{ allowed: true, retry_after_seconds: 0 }] }
        }
        if (sql.includes('login_credential_v2')) {
          return {
            rows: [
              {
                user_id: '11111111-1111-4111-8111-111111111111',
                password_hash: `mock-hash:${password}`,
              },
            ],
          }
        }
        if (sql.includes('open_session_v2')) {
          expect(params?.[4]).toBe(7_776_000)
          return { rows: [{ ok: true }] }
        }
        if (sql.includes('clear_login_limit')) {
          return { rows: [] }
        }
        if (sql.includes('session_user_v5') || sql.includes('session_user_v4')) {
          expect(params?.[1]).toBe(7_776_000)
          expect(params?.[2]).toBe(86_400)
          return {
            rows: [
              {
                id: '11111111-1111-4111-8111-111111111111',
                name: 'مشرف اختبار الجلسة',
                roles: ['supervisor'],
                account_type: 'internal',
                module_access: { projects: 'supervisor', inventory: 'hidden', management: 'hidden' },
                default_landing_module: 'projects',
                can_apply_official_stamp: false,
                renewed: shouldRenew,
                expires_at: new Date(Date.now() + 7_776_000_000).toISOString(),
              },
            ],
          }
        }
        if (sql.includes('close_session')) {
          closedTokens.push(params?.[0] as Buffer)
          return { rows: [] }
        }
        return { rows: [] }
      }),
    } as unknown as Pool

    const server = createServer()
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const port = (server.address() as AddressInfo).port
    const origin = `http://127.0.0.1:${port}`
    server.on('request', createApi(fakePool, origin))

    try {
      const loginRes = await fetch(`${origin}/api/login`, {
        method: 'POST',
        headers: { Origin: origin, 'Content-Type': 'application/json' },
        body: JSON.stringify({ login: 'sup1', password }),
      })
      expect(loginRes.status).toBe(204)
      const loginCookieHeader = loginRes.headers.get('set-cookie') ?? ''
      expect(loginCookieHeader).toContain('HttpOnly; SameSite=Lax; Max-Age=7776000')
      const cookiePair = loginCookieHeader.split(';')[0]!

      shouldRenew = false
      const sessionNoRenew = await fetch(`${origin}/api/session`, {
        headers: { Cookie: cookiePair, Origin: origin },
      })
      expect(sessionNoRenew.status).toBe(200)
      expect(sessionNoRenew.headers.get('set-cookie')).toBeNull()

      shouldRenew = true
      const sessionRenewed = await fetch(`${origin}/api/session`, {
        headers: { Cookie: cookiePair, Origin: origin },
      })
      expect(sessionRenewed.status).toBe(200)
      expect(sessionRenewed.headers.get('set-cookie')).toContain(
        `${cookiePair}; Path=/; HttpOnly; SameSite=Lax; Max-Age=7776000`,
      )

      const csrfAttempt = await fetch(`${origin}/api/logout`, {
        method: 'POST',
        headers: { Cookie: cookiePair, Origin: 'https://evil.example', 'Content-Type': 'application/json' },
        body: '{}',
      })
      expect(csrfAttempt.status).toBe(403)

      const logoutRes = await fetch(`${origin}/api/logout`, {
        method: 'POST',
        headers: { Cookie: cookiePair, Origin: origin, 'Content-Type': 'application/json' },
        body: '{}',
      })
      expect(logoutRes.status).toBe(204)
      expect(closedTokens.length).toBe(1)
      expect(logoutRes.headers.get('set-cookie')).toContain('Max-Age=0')
    } finally {
      server.close()
    }
  })
})

describe('Static server PWA MIME & caching headers', () => {
  it('serves /manifest.webmanifest as application/manifest+json and /sw.js as no-cache', async () => {
    expect(MIME_TYPES['.webmanifest']).toBe('application/manifest+json; charset=utf-8')
    const publicDir = path.resolve('public')
    const server = createServer((req, res) => serveStaticFile(publicDir, req, res, true))
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`

    try {
      const manifestRes = await fetch(`${origin}/manifest.webmanifest`)
      expect(manifestRes.status).toBe(200)
      expect(manifestRes.headers.get('content-type')).toBe('application/manifest+json; charset=utf-8')
      expect(manifestRes.headers.get('cache-control')).toBe('no-cache')

      const swRes = await fetch(`${origin}/sw.js`)
      expect(swRes.status).toBe(200)
      expect(swRes.headers.get('content-type')).toBe('application/javascript; charset=utf-8')
      expect(swRes.headers.get('cache-control')).toBe('no-cache')

      const iconRes = await fetch(`${origin}/icons/icon-192.png`)
      expect(iconRes.status).toBe(200)
      expect(iconRes.headers.get('content-type')).toBe('image/png')
    } finally {
      server.close()
    }
  })

  it('validates manifest.webmanifest, generated PNG icons, index.html, sw.js safety, Dockerfile, and migration 016', () => {
    const manifest = JSON.parse(readFileSync(path.resolve('public/manifest.webmanifest'), 'utf8')) as {
      name: string
      short_name: string
      lang: string
      dir: string
      display: string
      start_url: string
      scope: string
      icons: Array<{ sizes: string; purpose?: string }>
    }
    expect(manifest.name).toBe('منصة جمعية عمارة بيوت الله — مساجد')
    expect(manifest.short_name).toBe('مساجد')
    expect(manifest.lang).toBe('ar')
    expect(manifest.dir).toBe('rtl')
    expect(manifest.display).toBe('standalone')
    expect(manifest.start_url).toBe('/')
    expect(manifest.scope).toBe('/')
    expect(manifest.icons.some((i) => i.sizes === '192x192')).toBe(true)
    expect(manifest.icons.some((i) => i.sizes === '512x512' && i.purpose === 'any')).toBe(true)
    expect(manifest.icons.some((i) => i.sizes === '512x512' && i.purpose === 'maskable')).toBe(true)

    for (const iconFile of [
      'public/icons/icon-192.png',
      'public/icons/icon-512.png',
      'public/icons/icon-512-maskable.png',
      'public/icons/apple-touch-icon.png',
    ]) {
      const fullPath = path.resolve(iconFile)
      expect(existsSync(fullPath)).toBe(true)
      expect(readFileSync(fullPath).subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a')
    }

    const indexHtml = readFileSync(path.resolve('index.html'), 'utf8')
    expect(indexHtml).toContain('rel="manifest" href="/manifest.webmanifest"')
    expect(indexHtml).toContain('apple-mobile-web-app-capable')
    expect(indexHtml).toContain('apple-touch-icon')

    const sw = readFileSync(path.resolve('public/sw.js'), 'utf8')
    expect(sw).toContain("url.pathname.startsWith('/api/')")
    expect(sw).toContain("request.mode === 'navigate'")

    const dockerfile = readFileSync(path.resolve('Dockerfile'), 'utf8')
    expect(dockerfile).toContain('COPY public ./public')
    expect(dockerfile).toContain('postgresql-client-17')
    expect(dockerfile).toContain('docker/entrypoint.sh')
    expect(dockerfile).toContain('ENTRYPOINT ["/usr/local/bin/entrypoint.sh"]')

    const entrypoint = readFileSync(path.resolve('docker/entrypoint.sh'), 'utf8')
    expect(entrypoint).toContain('setpriv')
    expect(entrypoint).toContain('masajid:masajid')

    const railwayToml = readFileSync(path.resolve('railway.toml'), 'utf8')
    expect(railwayToml).toContain('healthcheckPath = "/api/health"')
    expect(railwayToml).toContain('railway-bootstrap.mjs')

    const m016 = readFileSync(path.resolve('db/migrations/016_persistent_sessions.sql'), 'utf8')
    expect(m016).toContain('internal.open_session_v2')
    expect(m016).toContain('internal.session_user_v3')
    expect(m016).toContain('7776000')

    const m017 = readFileSync(path.resolve('db/migrations/017_fix_list_trash_form_title.sql'), 'utf8')
    const m017SqlOnly = m017.replace(/^--.*$/gm, '')
    expect(m017SqlOnly).toContain('CREATE OR REPLACE FUNCTION app.list_trash()')
    expect(m017SqlOnly).toContain('LEFT JOIN app.engineering_form_templates t ON t.id = s.template_id')
    expect(m017SqlOnly).not.toContain('s.template_title')

    const bootstrapScript = readFileSync(path.resolve('scripts/db/railway-bootstrap.mjs'), 'utf8')
    expect(bootstrapScript).toContain('assertMigrationRole(client)')
    expect(bootstrapScript).toContain('normalizeSchemaOwnership(client)')
  })
})
