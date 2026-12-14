// Phase 9 server & real PostgreSQL 17 integration tests:
// - Login rate-limiting (429 + Retry-After) on /api/auth/login
// - HTTP security headers & /api/health & production config validator
// - Self-service password change (old password rejected, other sessions revoked)
// - Admin APIs (/api/admin/*) strict RBAC (401/403/200) & read-only audit logs
// - Real end-to-end Backup & Restore (SHA-256 verification, corruption rejection, full DB+attachments restore)
// - Zero DELETE privileges granted to masajid_runtime in migration 012
import { execFile } from 'node:child_process'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import zlib from 'node:zlib'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { hashPassword } from '../../server/auth/password.ts'
import { validateProductionConfig } from '../../server/config/productionConfig.ts'
import { createApi } from '../../server/http/api.ts'
import { LocalDiskStorageAdapter } from '../../server/storage/localStorage.ts'

const execFileAsync = promisify(execFile)

function makeSamplePng(width = 100, height = 80): Buffer {
  const crcTable = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1)
    crcTable[n] = c >>> 0
  }
  const crc32 = (buf: Buffer) => {
    let c = 0xffffffff
    for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]!) & 0xff]! ^ (c >>> 8)
    return (c ^ 0xffffffff) >>> 0
  }
  const chunk = (type: string, data: Buffer) => {
    const t = Buffer.from(type, 'ascii')
    const len = Buffer.alloc(4)
    len.writeUInt32BE(data.length, 0)
    const crc = Buffer.alloc(4)
    crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0)
    return Buffer.concat([len, t, data, crc])
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8
  ihdr[9] = 2
  const raw = Buffer.alloc((1 + width * 3) * height, 180)
  for (let y = 0; y < height; y++) raw[y * (1 + width * 3)] = 0
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

const owner = new pg.Pool({ connectionString: process.env.PHASE2_OWNER_URL })
const runtime = new pg.Pool({ connectionString: process.env.PHASE2_RUNTIME_URL })
const tempRoot = mkdtempSync(path.join(tmpdir(), 'masajid-phase9-test-'))
const storageDir = path.join(tempRoot, 'attachments')
const backupDir = path.join(tempRoot, 'backups')
const storage = new LocalDiskStorageAdapter(storageDir)
const server = createServer()
let origin = ''

function req(urlPath: string, method = 'GET', cookie = '', data?: unknown) {
  return fetch(`${origin}/api/${urlPath}`, {
    method,
    headers: {
      ...(cookie ? { Cookie: cookie } : {}),
      Origin: origin,
      ...(data !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    body: data === undefined ? undefined : JSON.stringify(data),
  })
}

async function seedAccount(login: string, displayName: string, roles: string[]) {
  const id = randomUUID()
  const fileId = randomUUID()
  const password = 'P9' + randomBytes(8).toString('hex') + '9a'
  await owner.query('INSERT INTO app.users(id,display_name) VALUES($1,$2)', [id, displayName])
  for (const r of roles) {
    await owner.query('INSERT INTO app.user_roles(user_id,role) VALUES($1,$2)', [id, r])
  }
  if (roles.includes('supervisor')) {
    await owner.query('INSERT INTO app.workspaces(owner_id) VALUES($1)', [id])
    await owner.query(
      'INSERT INTO app.mosque_files(id,workspace_id,name,created_by) SELECT $1,id,$2,$3 FROM app.workspaces WHERE owner_id=$3',
      [fileId, `مسجد ${displayName}`, id],
    )
  }
  await owner.query('INSERT INTO internal.local_credentials(user_id,login,password_hash) VALUES($1,$2,$3)', [
    id,
    login,
    await hashPassword(password),
  ])
  const loginRes = await req('auth/login', 'POST', '', { login, password })
  expect(loginRes.status).toBe(204)
  const cookie = loginRes.headers.get('set-cookie')!.split(';')[0]!
  return { id, fileId, login, password, cookie }
}

let adminAcc: Awaited<ReturnType<typeof seedAccount>>
let supAcc: Awaited<ReturnType<typeof seedAccount>>
let empAcc: Awaited<ReturnType<typeof seedAccount>>

beforeAll(async () => {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  origin = 'http://127.0.0.1:' + (server.address() as AddressInfo).port
  server.on('request', createApi(runtime, origin, storage, {
    storageDir,
    backupDir,
    sessionOptions: { maxAccountAttempts: 4, maxIpAttempts: 100, windowSeconds: 900 },
  }))
  adminAcc = await seedAccount('p9-admin', 'مدير الاختبار', ['system_admin', 'supervisor'])
  supAcc = await seedAccount('p9-sup', 'مشرف الاختبار', ['supervisor'])
  empAcc = await seedAccount('p9-emp', 'موظف الاختبار', ['employee'])
})

afterAll(async () => {
  server.closeAllConnections()
  await new Promise<void>((resolve) => server.close(() => resolve()))
  await Promise.all([owner.end(), runtime.end()])
  rmSync(tempRoot, { recursive: true, force: true })
})

describe('Phase 9: Security hardening, admin panel, and verified backup/restore', () => {
  it('enforces HTTP security headers, exposes safe /api/health, and validates production config', async () => {
    const health = await fetch(`${origin}/api/health`)
    expect(health.status).toBe(200)
    expect(health.headers.get('x-content-type-options')).toBe('nosniff')
    expect(health.headers.get('x-frame-options')).toBe('DENY')
    expect(health.headers.get('referrer-policy')).toBe('strict-origin-when-cross-origin')
    const csp = health.headers.get('content-security-policy') ?? ''
    expect(csp).toContain("default-src 'self'")
    expect(csp).toContain('blob:')
    expect(csp).toContain('data:')

    const body = await health.json() as { status: string; database: string; timestamp: string }
    expect(body).toMatchObject({ status: 'ok', database: 'connected' })
    expect(JSON.stringify(body)).not.toContain('postgres://')
    expect(JSON.stringify(body)).not.toContain('postgresql://')

    // Production config strict checks
    expect(() => validateProductionConfig({ NODE_ENV: 'production' })).toThrow(/DATABASE_URL/)
    expect(() => validateProductionConfig({
      NODE_ENV: 'production',
      DATABASE_URL: 'postgresql://masajid_app:postgres@127.0.0.1:5432/masajid',
      APP_ORIGIN: 'https://masajid.example.org',
    })).toThrow(/password/i)
    expect(() => validateProductionConfig({
      NODE_ENV: 'production',
      DATABASE_URL: 'postgresql://masajid_app:Str0ngProdPass_2026!@127.0.0.1:5432/masajid',
      APP_ORIGIN: 'http://masajid.example.org',
    })).toThrow(/HTTPS/)

    const validProd = validateProductionConfig({
      NODE_ENV: 'production',
      DATABASE_URL: 'postgresql://masajid_app:Str0ngProdPass_2026!@127.0.0.1:5432/masajid',
      APP_ORIGIN: 'https://masajid.example.org',
      COOKIE_SECURE: 'true',
    })
    expect(validProd.cookieSecure).toBe(true)
    expect(validProd.appOrigin).toBe('https://masajid.example.org')
  })

  it('rate-limits failed login attempts on /api/auth/login with 429 + Retry-After while allowing valid accounts', async () => {
    for (let i = 0; i < 4; i++) {
      const failRes = await req('auth/login', 'POST', '', { login: 'p9-brute-target', password: 'WrongPassword99' })
      expect(failRes.status).toBe(401)
    }
    const blocked = await req('auth/login', 'POST', '', { login: 'p9-brute-target', password: 'WrongPassword99' })
    expect(blocked.status).toBe(429)
    expect(Number(blocked.headers.get('retry-after'))).toBeGreaterThan(0)
    const msg = (await blocked.json() as { message: string }).message
    expect(msg).toContain('محاولات')

    // Legitimate account login still works cleanly
    const good = await req('auth/login', 'POST', '', { login: supAcc.login, password: supAcc.password })
    expect(good.status).toBe(204)
  })

  it('allows self-service password change, rejects weak/old passwords, and revokes other sessions', async () => {
    const secondLogin = await req('auth/login', 'POST', '', { login: supAcc.login, password: supAcc.password })
    expect(secondLogin.status).toBe(204)
    const otherDeviceCookie = secondLogin.headers.get('set-cookie')!.split(';')[0]!

    // Weak password rejected
    const weakRes = await req('me/password', 'POST', supAcc.cookie, {
      currentPassword: supAcc.password,
      newPassword: 'short',
    })
    expect(weakRes.status).toBe(400)

    // Wrong current password rejected
    const wrongCur = await req('me/password', 'POST', supAcc.cookie, {
      currentPassword: 'WrongCurrent999',
      newPassword: 'NewStrongPassword2026!',
    })
    expect(wrongCur.status).toBe(401)

    // Valid password change
    const newPassword = 'UpdatedStrongPass_2026!'
    const okRes = await req('me/password', 'POST', supAcc.cookie, {
      currentPassword: supAcc.password,
      newPassword,
    })
    expect(okRes.status).toBe(204)

    // Current session remains active; other device session is immediately revoked
    expect((await req('session', 'GET', supAcc.cookie)).status).toBe(200)
    expect((await req('session', 'GET', otherDeviceCookie)).status).toBe(401)

    // Old password rejected, new password succeeds
    expect((await req('auth/login', 'POST', '', { login: supAcc.login, password: supAcc.password })).status).toBe(401)
    const freshLogin = await req('auth/login', 'POST', '', { login: supAcc.login, password: newPassword })
    expect(freshLogin.status).toBe(204)
    supAcc.password = newPassword
  })

  it('strictly restricts /api/admin/* to system_admin and logs audit events without secret leaks', async () => {
    // 401 without session
    expect((await req('admin/status', 'GET')).status).toBe(401)
    // 403 for supervisor and employee
    expect((await req('admin/status', 'GET', supAcc.cookie)).status).toBe(403)
    expect((await req('admin/users', 'GET', supAcc.cookie)).status).toBe(403)
    expect((await req('admin/audit-logs', 'GET', empAcc.cookie)).status).toBe(403)

    // 200 for system_admin
    const sessionData = await (await req('session', 'GET', adminAcc.cookie)).json() as { isAdmin: boolean; roles: string[] }
    expect(sessionData.isAdmin).toBe(true)
    expect(sessionData.roles).toContain('system_admin')

    const statusRes = await req('admin/status', 'GET', adminAcc.cookie)
    expect(statusRes.status).toBe(200)
    const statusJson = await statusRes.json() as { databaseConnected: boolean; counts: { users: number } }
    expect(statusJson.databaseConnected).toBe(true)
    expect(statusJson.counts.users).toBeGreaterThanOrEqual(3)

    // Admin creates a new user
    const createRes = await req('admin/users', 'POST', adminAcc.cookie, {
      login: 'p9-created-user',
      displayName: 'مشرف مضاف من اللوحة',
      role: 'supervisor',
      password: 'CreatedUserPass2026!',
    })
    expect(createRes.status).toBe(201)
    const created = await createRes.json() as { id: string; login: string }

    // New user can log in
    const newLogin = await req('auth/login', 'POST', '', { login: 'p9-created-user', password: 'CreatedUserPass2026!' })
    expect(newLogin.status).toBe(204)
    const newCookie = newLogin.headers.get('set-cookie')!.split(';')[0]!

    // Admin deactivates user -> active session immediately revoked
    const deactRes = await req(`admin/users/${created.id}/active`, 'PATCH', adminAcc.cookie, { active: false })
    expect(deactRes.status).toBe(204)
    expect((await req('session', 'GET', newCookie)).status).toBe(401)

    // Admin cannot deactivate self
    expect((await req(`admin/users/${adminAcc.id}/active`, 'PATCH', adminAcc.cookie, { active: false })).status).toBe(400)

    // Admin resets password & reactivates user
    expect((await req(`admin/users/${created.id}/reset-password`, 'POST', adminAcc.cookie, { newPassword: 'ResetStrongPass2026!' })).status).toBe(204)
    expect((await req(`admin/users/${created.id}/active`, 'PATCH', adminAcc.cookie, { active: true })).status).toBe(204)
    expect((await req('auth/login', 'POST', '', { login: 'p9-created-user', password: 'ResetStrongPass2026!' })).status).toBe(204)

    // Audit logs readable only by admin and contain zero argon2 hashes
    const auditRes = await req('admin/audit-logs?operation=PASSWORD_RESET&limit=20', 'GET', adminAcc.cookie)
    expect(auditRes.status).toBe(200)
    const auditRows = await auditRes.json() as Array<{ operation: string; recordId: string }>
    expect(auditRows.some((r) => r.operation === 'PASSWORD_RESET' && r.recordId === created.id)).toBe(true)
    expect(JSON.stringify(auditRows)).not.toContain('$argon2id$')

    // Admin changes created user role (supervisor -> employee -> supervisor) and cannot downgrade self
    const roleToEmp = await req(`admin/users/${created.id}/role`, 'PATCH', adminAcc.cookie, { role: 'employee' })
    expect(roleToEmp.status).toBe(204)
    expect((await req(`admin/users/${adminAcc.id}/role`, 'PATCH', adminAcc.cookie, { role: 'supervisor' })).status).toBe(400)
    expect((await req(`admin/users/${created.id}/role`, 'PATCH', adminAcc.cookie, { role: 'supervisor' })).status).toBe(204)

    // Admin lists projects and assigns the created supervisor as a member to an existing project
    const adminProjCreate = await req('projects', 'POST', adminAcc.cookie, {
      name: 'مشروع اختبار ربط المشرف من لوحة المدير',
      kind: 'independent',
      mosqueIds: [adminAcc.fileId],
      managerIds: [adminAcc.id],
    })
    expect(adminProjCreate.status).toBe(201)
    const { id: adminProjId } = await adminProjCreate.json() as { id: string }

    const listProjRes = await req('admin/projects', 'GET', adminAcc.cookie)
    expect(listProjRes.status).toBe(200)
    const adminProjects = await listProjRes.json() as Array<{ id: string; kind: string; members: Array<{ userId: string; role: string }> }>
    expect(adminProjects.some((p) => p.id === adminProjId)).toBe(true)

    const assignRes = await req(`admin/projects/${adminProjId}/members`, 'POST', adminAcc.cookie, {
      userId: created.id,
      role: 'member',
    })
    expect(assignRes.status).toBe(204)
    // Forbidden for regular supervisor
    expect((await req(`admin/projects/${adminProjId}/members`, 'POST', supAcc.cookie, { userId: created.id, role: 'member' })).status).toBe(403)

    const refreshedProjects = await (await req('admin/projects', 'GET', adminAcc.cookie)).json() as Array<{
      id: string
      kind: string
      members: Array<{ userId: string; role: string }>
    }>
    const updatedProj = refreshedProjects.find((p) => p.id === adminProjId)!
    expect(updatedProj.kind).toBe('independent')
    expect(updatedProj.members.some((m) => m.userId === created.id && m.role === 'member')).toBe(true)

    // Verify migrations 001..013 grant ZERO DELETE privileges to masajid_runtime
    const delPrivs = await owner.query(`
      SELECT table_schema, table_name
      FROM information_schema.role_table_grants
      WHERE grantee = 'masajid_runtime' AND privilege_type = 'DELETE'
    `)
    expect(delPrivs.rows).toHaveLength(0)
  })

  it('runs a full PostgreSQL + attachments backup, rejects corrupted/unconfirmed restores, and restores cleanly to a fresh DB', async () => {
    // 1. Create a real project + visit + observation + PNG photo
    const projRes = await req('projects', 'POST', supAcc.cookie, {
      name: 'مشروع اختبار النسخ الاحتياطي',
      kind: 'independent',
      mosqueIds: [supAcc.fileId],
      managerIds: [supAcc.id],
    })
    expect(projRes.status).toBe(201)
    const { id: projectId } = await projRes.json() as { id: string }

    const visitRes = await req(`projects/${projectId}/visits`, 'POST', supAcc.cookie, {
      occurredAt: new Date().toISOString(),
      notes: 'زيارة قبل النسخ الاحتياطي',
    })
    expect(visitRes.status).toBe(201)
    const visit = await visitRes.json() as { id: string }

    const pngBytes = makeSamplePng()
    const uploadRes = await fetch(`${origin}/api/projects/${projectId}/attachments?visitId=${encodeURIComponent(visit.id)}&watermark=false`, {
      method: 'POST',
      headers: {
        Cookie: supAcc.cookie,
        Origin: origin,
        'Content-Type': 'image/png',
        'X-Masajid-Upload': '1',
        'X-Filename': encodeURIComponent('backup-photo.png'),
      },
      body: new Uint8Array(pngBytes),
    })
    expect(uploadRes.status).toBe(201)
    const originalPngHash = createHash('sha256').update(pngBytes).digest('hex')

    // 2. Run real backup.mjs CLI
    const backupRun = await execFileAsync(process.execPath, [
      path.resolve('scripts/local/backup.mjs'),
      '--db-url', process.env.PHASE2_OWNER_URL!,
      '--storage-dir', storageDir,
      '--backup-dir', backupDir,
      '--keep', '5',
    ])
    expect(backupRun.stdout).toContain('Backup created:')
    const backupFolders = readdirSync(backupDir).filter((n) => n.startsWith('masajid-backup-')).sort()
    expect(backupFolders).toHaveLength(1)
    const folderName = backupFolders[0]!
    const createdBackupPath = path.join(backupDir, folderName)
    const manifestPath = path.join(createdBackupPath, 'backup-manifest.json')
    expect(existsSync(manifestPath)).toBe(true)
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as {
      attachmentCount: number
      files: Array<{ path: string; size: number; sha256: string }>
    }
    expect(manifest.attachmentCount).toBeGreaterThanOrEqual(1)
    expect(manifest.files.length).toBeGreaterThanOrEqual(2)
    for (const entry of manifest.files) {
      const actualHash = createHash('sha256').update(readFileSync(path.join(createdBackupPath, entry.path))).digest('hex')
      expect(actualHash).toBe(entry.sha256)
    }

    // Admin status now detects the latest backup!
    const adminStatus = await (await req('admin/status', 'GET', adminAcc.cookie)).json() as {
      latestBackup: { name: string; manifestValid: boolean } | null
      backupCount: number
    }
    expect(adminStatus.backupCount).toBeGreaterThanOrEqual(1)
    expect(adminStatus.latestBackup?.name).toBe(folderName)
    expect(adminStatus.latestBackup?.manifestValid).toBe(true)

    // 3. Reject restore without --confirm
    await expect(execFileAsync(process.execPath, [
      path.resolve('scripts/local/restore.mjs'),
      '--from', createdBackupPath,
      '--db-url', process.env.PHASE2_OWNER_URL!,
      '--storage-dir', path.join(tempRoot, 'restored-unused'),
    ])).rejects.toThrow(/--confirm/)

    // 4. Reject corrupted backup (tampered attachment byte) BEFORE touching target
    const tamperedDir = path.join(tempRoot, 'tampered-backup')
    cpSync(createdBackupPath, tamperedDir, { recursive: true })
    const firstAtt = manifest.files.find((f) => f.path.startsWith('attachments/'))
    expect(firstAtt).toBeTruthy()
    const tamperedAttPath = path.join(tamperedDir, firstAtt!.path)
    const rawBuf = readFileSync(tamperedAttPath)
    rawBuf[0] = rawBuf[0]! ^ 0xff
    writeFileSync(tamperedAttPath, rawBuf)
    await expect(execFileAsync(process.execPath, [
      path.resolve('scripts/local/restore.mjs'),
      '--from', tamperedDir,
      '--db-url', process.env.PHASE2_OWNER_URL!,
      '--storage-dir', path.join(tempRoot, 'restored-never'),
      '--confirm',
    ])).rejects.toThrow(/SHA-256/)

    // 5. Real restore into a brand-new empty PostgreSQL database + empty storage dir
    const restoreDbName = 'masajid_restore_verify_' + randomBytes(4).toString('hex')
    await owner.query(`CREATE DATABASE ${restoreDbName}`)
    const restoreDbUrl = new URL(process.env.PHASE2_OWNER_URL!)
    restoreDbUrl.pathname = '/' + restoreDbName
    const restoredStorageDir = path.join(tempRoot, 'restored-attachments')

    try {
      const restoreRun = await execFileAsync(process.execPath, [
        path.resolve('scripts/local/restore.mjs'),
        '--from', createdBackupPath,
        '--db-url', restoreDbUrl.toString(),
        '--storage-dir', restoredStorageDir,
        '--confirm',
      ])
      expect(restoreRun.stdout).toContain('Restore completed and verified')

      // Verify exact project + visit + attachment data came back in the restored database
      const checkClient = new pg.Client({ connectionString: restoreDbUrl.toString() })
      await checkClient.connect()
      try {
        const projRow = await checkClient.query('SELECT name FROM app.projects WHERE id = $1', [projectId])
        expect(projRow.rows[0]?.name).toBe('مشروع اختبار النسخ الاحتياطي')
        const attRow = await checkClient.query('SELECT storage_key FROM app.attachments WHERE project_id = $1', [projectId])
        const key = attRow.rows[0]?.storage_key as string
        expect(key).toBeTruthy()
        const restoredFile = path.join(restoredStorageDir, key)
        expect(existsSync(restoredFile)).toBe(true)
        expect(createHash('sha256').update(readFileSync(restoredFile)).digest('hex')).toBe(originalPngHash)
      } finally {
        await checkClient.end()
      }
    } finally {
      await owner.query(`DROP DATABASE IF EXISTS ${restoreDbName} WITH (FORCE)`)
    }
  }, 60_000)
})
