// Migration 018 — permanent purge of trashed items: admin-only RBAC, physical file removal,
// tolerance of already-missing files (ENOENT), and the retention-based automatic cleanup.
import { randomBytes, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { hashPassword } from '../../server/auth/password.ts'
import { createApi } from '../../server/http/api.ts'
import { FieldService } from '../../server/services/field.ts'
import { ProjectService } from '../../server/services/projects.ts'
import { TrashService } from '../../server/services/trash.ts'
import { LocalDiskStorageAdapter } from '../../server/storage/localStorage.ts'
import type { PurgeResponse, TrashItemRecord } from '../../shared/trash.ts'

const TINY_PNG = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360000000020001e221bc330000000049454e44ae426082',
  'hex',
)

const owner = new pg.Pool({ connectionString: process.env.PHASE2_OWNER_URL })
const runtime = new pg.Pool({ connectionString: process.env.PHASE2_RUNTIME_URL })
const storageDir = mkdtempSync(path.join(tmpdir(), 'masajid-purge-test-'))
const storage = new LocalDiskStorageAdapter(storageDir)
const projectService = new ProjectService(runtime)
const fieldService = new FieldService(runtime, storage)
const server = createServer()
let origin = ''

function apiJson(reqPath: string, method = 'GET', cookie = '', data?: unknown) {
  return fetch(origin + '/api/' + reqPath, {
    method,
    headers: { ...(cookie ? { Cookie: cookie } : {}), Origin: origin, 'Content-Type': 'application/json' },
    body: data === undefined ? undefined : JSON.stringify(data),
  })
}

async function createAccount(prefix: string, displayName: string, roles: string[]) {
  const id = randomUUID()
  const file = randomUUID()
  const login = `${prefix}-${randomBytes(3).toString('hex')}`
  const password = 'PurgeTestPass#2026'
  await owner.query('INSERT INTO app.users(id, display_name, active) VALUES($1, $2, true)', [id, displayName])
  for (const r of roles) await owner.query('INSERT INTO app.user_roles(user_id, role) VALUES($1, $2)', [id, r])
  if (roles.includes('supervisor')) {
    await owner.query('INSERT INTO app.workspaces(owner_id) VALUES($1)', [id])
    await owner.query(
      'INSERT INTO app.mosque_files(id, workspace_id, name, created_by) SELECT $1, id, $2, $3 FROM app.workspaces WHERE owner_id = $3',
      [file, `مسجد ${login}`, id],
    )
  }
  await owner.query('INSERT INTO internal.local_credentials VALUES($1, $2, $3)', [id, login, await hashPassword(password)])
  const res = await apiJson('login', 'POST', '', { login, password })
  expect(res.status).toBe(204)
  return { id, file, cookie: res.headers.get('set-cookie')!.split(';')[0]! }
}

type Account = Awaited<ReturnType<typeof createAccount>>
let sup: Account
let admin: Account

async function makeProjectWithPhoto(label: string) {
  const projectId = await projectService.create(
    { userId: sup.id },
    { name: label, kind: 'independent', mosqueIds: [sup.file], managerIds: [sup.id] },
  )
  const v = await fieldService.createVisit({ userId: sup.id }, projectId, {
    occurredAt: '2026-12-23T08:00:00.000Z',
    notes: label,
    followUpActions: '',
  })
  const up = await fieldService.uploadAttachment(
    { userId: sup.id },
    projectId,
    { visitId: v.visit.id, clientRequestId: randomUUID(), originalFilename: 'p.png', declaredMediaType: 'image/png' },
    TINY_PNG,
  )
  const row = await owner.query<{ storage_key: string }>('SELECT storage_key FROM app.attachments WHERE id=$1', [up.attachment.id])
  const key = row.rows[0]!.storage_key
  expect(existsSync(path.join(storageDir, key))).toBe(true)
  return { projectId, visitId: v.visit.id, attachmentId: up.attachment.id, key }
}

beforeAll(async () => {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  server.on('request', createApi(runtime, origin, storage))
  sup = await createAccount('purge-sup', 'م. مشرف الحذف النهائي', ['supervisor'])
  admin = await createAccount('purge-admin', 'مدير الحذف النهائي', ['system_admin'])
})

afterAll(async () => {
  server.close()
  await runtime.end()
  await owner.end()
  rmSync(storageDir, { recursive: true, force: true })
})

describe('Migration 018 — permanent trash purge', () => {
  it('rejects non-admin users (403) and keeps the data and files', async () => {
    const p = await makeProjectWithPhoto('مشروع حذف مرفوض')
    expect((await apiJson('trash/delete', 'POST', sup.cookie, { entityType: 'attachment', entityId: p.attachmentId })).status).toBe(200)
    const denied = await apiJson('trash/purge', 'POST', sup.cookie, { entityType: 'attachment', entityId: p.attachmentId })
    expect(denied.status).toBe(403)
    expect((await apiJson('trash/purge-all', 'POST', sup.cookie, {})).status).toBe(403)
    expect(existsSync(path.join(storageDir, p.key))).toBe(true)
    expect((await owner.query('SELECT 1 FROM app.attachments WHERE id=$1', [p.attachmentId])).rowCount).toBe(1)
  })

  it('lists remaining days and purges a single item with its file; ignores already-missing files', async () => {
    const p = await makeProjectWithPhoto('مشروع حذف فردي')
    await apiJson('trash/delete', 'POST', sup.cookie, { entityType: 'attachment', entityId: p.attachmentId })
    const items = (await (await apiJson('trash', 'GET', admin.cookie)).json()) as TrashItemRecord[]
    const item = items.find((i) => i.entityId === p.attachmentId)
    expect(item?.daysRemaining).toBe(30)

    // Remove the file behind the DB row's back: purge must still succeed (ENOENT ignored).
    await storage.delete(p.key)
    const res = await apiJson('trash/purge', 'POST', admin.cookie, { entityType: 'attachment', entityId: p.attachmentId })
    expect(res.status).toBe(200)
    expect(((await res.json()) as PurgeResponse).purged).toBe(1)
    expect((await owner.query('SELECT 1 FROM app.attachments WHERE id=$1', [p.attachmentId])).rowCount).toBe(0)
  })

  it('purging a project removes children and files; empty-trash clears everything', async () => {
    const p = await makeProjectWithPhoto('مشروع إفراغ السلة')
    await apiJson('trash/delete', 'POST', sup.cookie, { entityType: 'project', entityId: p.projectId })
    const res = await apiJson('trash/purge-all', 'POST', admin.cookie, {})
    expect(res.status).toBe(200)
    expect(((await res.json()) as PurgeResponse).filesRemoved).toBeGreaterThanOrEqual(1)
    expect(existsSync(path.join(storageDir, p.key))).toBe(false)
    expect((await owner.query('SELECT 1 FROM app.projects WHERE id=$1', [p.projectId])).rowCount).toBe(0)
    expect((await owner.query('SELECT 1 FROM app.visits WHERE id=$1', [p.visitId])).rowCount).toBe(0)
    const left = (await (await apiJson('trash', 'GET', admin.cookie)).json()) as TrashItemRecord[]
    expect(left).toHaveLength(0)
  })

  it('automatic retention purge removes only items older than the retention window', async () => {
    const fresh = await makeProjectWithPhoto('مشروع حديث')
    const old = await makeProjectWithPhoto('مشروع قديم')
    await apiJson('trash/delete', 'POST', sup.cookie, { entityType: 'attachment', entityId: fresh.attachmentId })
    await apiJson('trash/delete', 'POST', sup.cookie, { entityType: 'attachment', entityId: old.attachmentId })
    await owner.query("UPDATE app.attachments SET archived_at = now() - interval '31 days' WHERE id=$1", [old.attachmentId])

    const result = await new TrashService(runtime, storage, 30).purgeExpired()
    expect(result.purged).toBe(1)
    expect(existsSync(path.join(storageDir, old.key))).toBe(false)
    expect(existsSync(path.join(storageDir, fresh.key))).toBe(true)
    expect((await owner.query('SELECT 1 FROM app.attachments WHERE id=$1', [fresh.attachmentId])).rowCount).toBe(1)
    expect((await owner.query('SELECT 1 FROM app.attachments WHERE id=$1', [old.attachmentId])).rowCount).toBe(0)
  })
})
