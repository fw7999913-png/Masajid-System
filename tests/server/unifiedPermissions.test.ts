// Server & PostgreSQL 17 tests for Batch 3 Step 1 (Migration 019):
// - Central module authorization helper (hasModuleAccess / requireModuleAccess)
// - Blocking external accounts (contractor / consultant) from projects, inventory, and management
// - Unified module access management via /api/admin/users and PATCH /api/admin/users/:id/access
// - DB-backed individual custom labels (app.user_preferences.custom_labels) + one-time legacy JSON fallback
import { randomBytes, randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { hashPassword } from '../../server/auth/password.ts'
import {
  ForbiddenError,
  hasModuleAccess,
  isExternalAccount,
  requireModuleAccess,
} from '../../server/domain/authorization.ts'
import { createApi } from '../../server/http/api.ts'
import { LocalDiskStorageAdapter } from '../../server/storage/localStorage.ts'

describe('Central module authorization helper (server/domain/authorization.ts)', () => {
  it('enforces level hierarchy hidden < viewer < supervisor < dept_manager across all 3 modules', () => {
    const actor = {
      accountType: 'internal' as const,
      moduleAccess: {
        projects: 'supervisor' as const,
        inventory: 'viewer' as const,
        management: 'hidden' as const,
      },
    }
    expect(isExternalAccount(actor)).toBe(false)
    expect(hasModuleAccess(actor, 'projects', 'viewer')).toBe(true)
    expect(hasModuleAccess(actor, 'projects', 'supervisor')).toBe(true)
    expect(hasModuleAccess(actor, 'projects', 'dept_manager')).toBe(false)
    expect(hasModuleAccess(actor, 'inventory', 'viewer')).toBe(true)
    expect(hasModuleAccess(actor, 'inventory', 'supervisor')).toBe(false)
    expect(hasModuleAccess(actor, 'management', 'viewer')).toBe(false)
    expect(() => requireModuleAccess(actor, 'management', 'viewer')).toThrow(ForbiddenError)
  })

  it('strictly blocks contractor and consultant accounts from all 3 internal modules even if moduleAccess is set', () => {
    for (const accountType of ['contractor', 'consultant'] as const) {
      const external = {
        accountType,
        isAdmin: true,
        moduleAccess: {
          projects: 'dept_manager' as const,
          inventory: 'dept_manager' as const,
          management: 'dept_manager' as const,
        },
      }
      expect(isExternalAccount(external)).toBe(true)
      expect(hasModuleAccess(external, 'projects', 'viewer')).toBe(false)
      expect(hasModuleAccess(external, 'inventory', 'viewer')).toBe(false)
      expect(hasModuleAccess(external, 'management', 'viewer')).toBe(false)
      expect(() => requireModuleAccess(external, 'projects', 'viewer')).toThrow(ForbiddenError)
      expect(() => requireModuleAccess(external, 'inventory', 'viewer')).toThrow(ForbiddenError)
      expect(() => requireModuleAccess(external, 'management', 'viewer')).toThrow(ForbiddenError)
    }
  })
})

import type { Pool } from 'pg'
import { SignaturesService } from '../../server/services/signatures.ts'

describe('HTTP module guards & SignaturesService DB-backed custom_labels (unit)', () => {
  it('blocks contractor/consultant and hidden-module internal users with 403 at the API layer', async () => {
    const validToken = 'A'.repeat(43)
    let sessionRow: {
      id: string
      name: string
      roles: string[]
      account_type: string
      module_access: Record<string, string>
      default_landing_module: string
    } = {
      id: '22222222-2222-4222-8222-222222222222',
      name: 'مقاول خارجي',
      roles: ['employee'],
      account_type: 'contractor',
      module_access: { projects: 'dept_manager', inventory: 'dept_manager', management: 'dept_manager' },
      default_landing_module: 'portal',
    }

    const fakePool = {
      query: async (sql: string) => {
        if (sql.includes('session_user_v4')) {
          return {
            rows: [
              {
                ...sessionRow,
                renewed: false,
                expires_at: new Date(Date.now() + 7_776_000_000).toISOString(),
              },
            ],
          }
        }
        return { rows: [] }
      },
    } as unknown as Pool

    const httpServer = createServer()
    httpServer.listen(0, '127.0.0.1')
    await once(httpServer, 'listening')
    const baseUrl = `http://127.0.0.1:${(httpServer.address() as AddressInfo).port}`
    httpServer.on('request', createApi(fakePool, baseUrl))

    try {
      const headers = { Origin: baseUrl, Cookie: `masajid_local=${validToken}` }
      // 1. Contractor is blocked from all 3 internal modules
      const sessRes = await fetch(`${baseUrl}/api/session`, { headers })
      expect(sessRes.status).toBe(200)
      const sess = (await sessRes.json()) as { accountType: string; moduleAccess: Record<string, string> }
      expect(sess.accountType).toBe('contractor')
      expect(sess.moduleAccess).toEqual({ projects: 'hidden', inventory: 'hidden', management: 'hidden' })
      expect((await fetch(`${baseUrl}/api/projects`, { headers })).status).toBe(403)
      expect((await fetch(`${baseUrl}/api/inventory/items`, { headers })).status).toBe(403)
      expect((await fetch(`${baseUrl}/api/mgmt/records`, { headers })).status).toBe(403)

      // 2. Consultant is also blocked from all 3 internal modules
      sessionRow = { ...sessionRow, account_type: 'consultant' }
      expect((await fetch(`${baseUrl}/api/projects`, { headers })).status).toBe(403)
      expect((await fetch(`${baseUrl}/api/inventory/items`, { headers })).status).toBe(403)
      expect((await fetch(`${baseUrl}/api/mgmt/records`, { headers })).status).toBe(403)

      // 3. Internal user with inventory-only access is blocked on projects/management (403) and passes inventory guard (404)
      sessionRow = {
        id: '33333333-3333-4333-8333-333333333333',
        name: 'أمين مستودع',
        roles: ['employee'],
        account_type: 'internal',
        module_access: { projects: 'hidden', inventory: 'supervisor', management: 'hidden' },
        default_landing_module: 'inventory',
      }
      expect((await fetch(`${baseUrl}/api/projects`, { headers })).status).toBe(403)
      expect((await fetch(`${baseUrl}/api/mgmt/records`, { headers })).status).toBe(403)
      expect((await fetch(`${baseUrl}/api/inventory/ping`, { headers })).status).toBe(404)
    } finally {
      httpServer.close()
    }
  })

  it('migrates legacy JSON customLabels once into app.user_preferences.custom_labels and isolates per user', async () => {
    const tmpDir = mkdtempSync(path.join(tmpdir(), 'masajid-labels-unit-'))
    const localStorageAdapter = new LocalDiskStorageAdapter(tmpDir)
    const userA = '44444444-4444-4444-8444-444444444444'
    const userB = '55555555-5555-4555-8555-555555555555'
    const dbPrefs = new Map<string, { watermarkEnabled: boolean; customLabels: Record<string, unknown>; updatedAt: string }>()

    const fakePool = {
      connect: async () => {
        let currentActor = ''
        return {
          query: async (sql: string, params?: unknown[]) => {
            if (sql.includes('pg_roles')) return { rows: [{ unsafe: false }] }
            if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') return { rows: [] }
            if (sql.includes("set_config('masajid.actor_id'")) {
              currentActor = String(params?.[0] ?? '')
              return { rows: [] }
            }
            if (sql.startsWith('SELECT watermark_enabled')) {
              const row = dbPrefs.get(currentActor)
              return { rows: row ? [row] : [] }
            }
            if (sql.startsWith('INSERT INTO app.user_preferences')) {
              const watermarkEnabled = Boolean(params?.[0])
              const customLabels = JSON.parse(String(params?.[1] ?? '{}')) as Record<string, unknown>
              const updated = { watermarkEnabled, customLabels, updatedAt: new Date().toISOString() }
              dbPrefs.set(currentActor, updated)
              return { rows: [updated] }
            }
            return { rows: [] }
          },
          release: () => {},
        }
      },
    } as unknown as Pool

    try {
      // Seed legacy JSON file for userB
      await localStorageAdapter.put(
        `${userB.slice(0, 2)}/${userB}.json`,
        Buffer.from(JSON.stringify({ dailySections: [{ id: 'legacy_1', label: 'وسم قديم' }] }), 'utf8'),
      )

      const svc = new SignaturesService(fakePool, localStorageAdapter)
      await svc.updatePreferences({ userId: userA }, {
        customLabels: { dailySections: [{ id: 'a_custom', label: 'وسم المشرف أ' }] },
      })

      const prefA = await svc.getPreferences({ userId: userA })
      const prefB = await svc.getPreferences({ userId: userB })

      expect(prefA.customLabels?.dailySections).toEqual([{ id: 'a_custom', label: 'وسم المشرف أ' }])
      expect(prefB.customLabels?.dailySections).toEqual([{ id: 'legacy_1', label: 'وسم قديم' }])
      expect(dbPrefs.get(userB)?.customLabels).toEqual({
        dailySections: [{ id: 'legacy_1', label: 'وسم قديم' }],
      })
    } finally {
      rmSync(tmpDir, { recursive: true, force: true })
    }
  })
})

const hasDb = Boolean(process.env.PHASE2_OWNER_URL && process.env.PHASE2_RUNTIME_URL)

describe.skipIf(!hasDb)('Migration 019 — Unified Permissions, External Isolation & DB Custom Labels', () => {
  const owner = new pg.Pool({ connectionString: process.env.PHASE2_OWNER_URL })
  const runtime = new pg.Pool({ connectionString: process.env.PHASE2_RUNTIME_URL })
  const storageDir = mkdtempSync(path.join(tmpdir(), 'masajid-batch3-p1-'))
  const storage = new LocalDiskStorageAdapter(storageDir)
  const server = createServer()
  let origin = ''

  const suffix = randomBytes(3).toString('hex')
  const password = 'Batch3Strong#2026'
  const adminId = randomUUID()
  const adminLogin = `b3-admin-${suffix}`
  const supAId = randomUUID()
  const supALogin = `b3-supa-${suffix}`
  const supBId = randomUUID()
  const supBLogin = `b3-supb-${suffix}`

  let adminCookie = ''
  let supACookie = ''
  let supBCookie = ''

  async function loginAs(login: string, pw = password): Promise<string> {
    const res = await fetch(`${origin}/api/login`, {
      method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ login, password: pw }),
    })
    expect(res.status).toBe(204)
    return (res.headers.get('set-cookie') ?? '').split(';')[0]!
  }

  async function apiReq(reqPath: string, method: string, cookie: string, body?: unknown) {
    return fetch(`${origin}/api/${reqPath}`, {
      method,
      headers: {
        Origin: origin,
        Cookie: cookie,
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    })
  }

  beforeAll(async () => {
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
    server.on('request', createApi(runtime, origin, storage))

    const pwHash = await hashPassword(password)
    for (const [id, name, login, roles] of [
      [adminId, 'مدير دفعة 3', adminLogin, ['system_admin', 'supervisor']],
      [supAId, 'مشرف أوسمة أ', supALogin, ['supervisor']],
      [supBId, 'مشرف أوسمة ب', supBLogin, ['supervisor']],
    ] as const) {
      await owner.query('INSERT INTO app.users(id, display_name, active) VALUES($1, $2, true)', [id, name])
      for (const r of roles) {
        await owner.query('INSERT INTO app.user_roles(user_id, role) VALUES($1, $2)', [id, r])
      }
      await owner.query(
        'INSERT INTO internal.local_credentials(user_id, login, password_hash) VALUES($1, $2, $3)',
        [id, login, pwHash],
      )
    }

    adminCookie = await loginAs(adminLogin)
    supACookie = await loginAs(supALogin)
    supBCookie = await loginAs(supBLogin)
  })

  afterAll(async () => {
    server.close()
    await runtime.end()
    await owner.end()
    rmSync(storageDir, { recursive: true, force: true })
  })

  it('creates contractor and consultant accounts and blocks them with 403 on projects, inventory, and management APIs', async () => {
    const contractorLogin = `b3-cont-${suffix}`
    const createRes = await apiReq('admin/users', 'POST', adminCookie, {
      login: contractorLogin,
      displayName: 'مقاول خارجي',
      password,
      accountType: 'contractor',
      isSystemAdmin: true, // server must strip this for external accounts
      moduleAccess: { projects: 'dept_manager', inventory: 'dept_manager', management: 'dept_manager' },
      defaultLandingModule: 'projects',
    })
    expect(createRes.status).toBe(201)

    const contractorCookie = await loginAs(contractorLogin)
    const sessRes = await apiReq('session', 'GET', contractorCookie)
    expect(sessRes.status).toBe(200)
    const sess = (await sessRes.json()) as {
      accountType: string
      isAdmin: boolean
      moduleAccess: Record<string, string>
    }
    expect(sess.accountType).toBe('contractor')
    expect(sess.isAdmin).toBe(false)
    expect(sess.moduleAccess).toEqual({
      projects: 'hidden',
      inventory: 'hidden',
      management: 'hidden',
    })

    // Strictly blocked from all 3 internal module API prefixes
    expect((await apiReq('projects', 'GET', contractorCookie)).status).toBe(403)
    expect((await apiReq('inventory/items', 'GET', contractorCookie)).status).toBe(403)
    expect((await apiReq('mgmt/records', 'GET', contractorCookie)).status).toBe(403)
    expect((await apiReq('admin/users', 'GET', contractorCookie)).status).toBe(403)
  })

  it('updates module levels via PATCH /api/admin/users/:id/access and blocks hidden projects module with 403', async () => {
    const invOnlyLogin = `b3-inv-${suffix}`
    const createRes = await apiReq('admin/users', 'POST', adminCookie, {
      login: invOnlyLogin,
      displayName: 'أمين مستودع',
      password,
      accountType: 'internal',
      isSystemAdmin: false,
      moduleAccess: { projects: 'hidden', inventory: 'supervisor', management: 'hidden' },
      defaultLandingModule: 'inventory',
    })
    expect(createRes.status).toBe(201)
    const created = (await createRes.json()) as { id: string }

    const invCookie = await loginAs(invOnlyLogin)
    const sess = (await (await apiReq('session', 'GET', invCookie)).json()) as {
      accountType: string
      moduleAccess: Record<string, string>
      defaultLandingModule: string
    }
    expect(sess.accountType).toBe('internal')
    expect(sess.moduleAccess).toEqual({ projects: 'hidden', inventory: 'supervisor', management: 'hidden' })
    expect(sess.defaultLandingModule).toBe('inventory')

    // Projects & management are hidden -> 403
    expect((await apiReq('projects', 'GET', invCookie)).status).toBe(403)
    expect((await apiReq('mgmt/tasks', 'GET', invCookie)).status).toBe(403)
    // Inventory is allowed -> passes module guard (hits 404 until inv module routes are merged)
    expect((await apiReq('inventory/ping', 'GET', invCookie)).status).toBe(404)

    // Promote to viewer on projects via PATCH /api/admin/users/:id/access
    const patchRes = await apiReq(`admin/users/${created.id}/access`, 'PATCH', adminCookie, {
      accountType: 'internal',
      isSystemAdmin: false,
      moduleAccess: { projects: 'viewer', inventory: 'supervisor', management: 'hidden' },
      defaultLandingModule: 'portal',
    })
    expect(patchRes.status).toBe(204)

    expect((await apiReq('projects', 'GET', invCookie)).status).toBe(200)
  })

  it('persists individual daily visit tags in PostgreSQL app.user_preferences.custom_labels with one-time legacy JSON fallback', async () => {
    // 1. Seed a legacy StorageAdapter JSON file for Supervisor B before any DB row exists
    const legacyKey = `${supBId.slice(0, 2)}/${supBId}.json`
    await storage.put(
      legacyKey,
      Buffer.from(
        JSON.stringify({
          dailySections: [
            { id: 'legacy_roof', label: 'فحص السطح القديم' },
          ],
        }),
        'utf8',
      ),
    )

    // 2. Supervisor A saves custom dailySections via PATCH /api/me/preferences
    const patchA = await apiReq('me/preferences', 'PATCH', supACookie, {
      customLabels: {
        dailySections: [
          { id: 'custom_marble', label: 'أعمال الرخام' },
          { id: 'custom_hvac', label: 'أعمال التكييف' },
        ],
      },
    })
    expect(patchA.status).toBe(200)
    const prefA = (await patchA.json()) as { customLabels: { dailySections?: Array<{ id: string; label: string }> } }
    expect(prefA.customLabels.dailySections).toHaveLength(2)

    // Verify stored directly in PostgreSQL app.user_preferences.custom_labels
    const dbRowA = await owner.query<{ custom_labels: { dailySections?: Array<{ id: string }> } }>(
      'SELECT custom_labels FROM app.user_preferences WHERE user_id = $1',
      [supAId],
    )
    expect(dbRowA.rows[0]?.custom_labels.dailySections?.map((x) => x.id)).toEqual([
      'custom_marble',
      'custom_hvac',
    ])

    // 3. Supervisor B reads GET /api/me/preferences -> migrates legacy JSON once into PostgreSQL and stays isolated from A
    const getB = await apiReq('me/preferences', 'GET', supBCookie)
    expect(getB.status).toBe(200)
    const prefB = (await getB.json()) as { customLabels: { dailySections?: Array<{ id: string; label: string }> } }
    expect(prefB.customLabels.dailySections).toEqual([{ id: 'legacy_roof', label: 'فحص السطح القديم' }])

    const dbRowB = await owner.query<{ custom_labels: { dailySections?: Array<{ id: string }> } }>(
      'SELECT custom_labels FROM app.user_preferences WHERE user_id = $1',
      [supBId],
    )
    expect(dbRowB.rows[0]?.custom_labels.dailySections?.map((x) => x.id)).toEqual(['legacy_roof'])
  })
})
