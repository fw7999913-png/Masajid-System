// Server & PostgreSQL 17 integration tests for Migration 015 (Unified Soft Delete & Trash Bin):
// - Unauthenticated 401 rejection on /api/trash, /api/trash/delete, /api/trash/restore
// - Zero DELETE privilege on masajid_runtime across all tables
// - Open soft-delete & restore for any active authenticated user (including non-admin employee/supervisor)
// - Mandatory protection: mosque with active projects cannot be deleted (409)
// - Mandatory protection: 41 engineering_form_templates cannot be deleted (403)
// - Hierarchical restore guard (409 PARENT_PROJECT_DELETED -> restoreParent=true restores both)
// - Full audit_events logging for SOFT_DELETE and RESTORE
import { randomBytes, randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { TrashItemRecord } from '../../shared/trash.ts'
import { hashPassword } from '../../server/auth/password.ts'
import { createApi } from '../../server/http/api.ts'
import { ProjectService } from '../../server/services/projects.ts'
import { FieldService } from '../../server/services/field.ts'
import { LocalDiskStorageAdapter } from '../../server/storage/localStorage.ts'

const owner = new pg.Pool({ connectionString: process.env.PHASE2_OWNER_URL })
const runtime = new pg.Pool({ connectionString: process.env.PHASE2_RUNTIME_URL })
const storageDir = mkdtempSync(path.join(tmpdir(), 'masajid-trash-test-'))
const storage = new LocalDiskStorageAdapter(storageDir)
const projectService = new ProjectService(runtime)
const fieldService = new FieldService(runtime, storage)
const server = createServer()
let origin: string

function apiJson(reqPath: string, method = 'GET', cookie = '', data?: unknown) {
  return fetch(origin + '/api/' + reqPath, {
    method,
    headers: {
      ...(cookie ? { Cookie: cookie } : {}),
      Origin: origin,
      'Content-Type': 'application/json',
    },
    body: data === undefined ? undefined : JSON.stringify(data),
  })
}

async function createAccount(prefix: string, displayName: string, roles: string[]) {
  const id = randomUUID()
  const file = randomUUID()
  const login = `${prefix}-${randomBytes(3).toString('hex')}`
  const password = 'TrashTestPass#2026'
  await owner.query('INSERT INTO app.users(id, display_name, active) VALUES($1, $2, true)', [id, displayName])
  for (const r of roles) {
    await owner.query('INSERT INTO app.user_roles(user_id, role) VALUES($1, $2)', [id, r])
  }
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
  const cookie = res.headers.get('set-cookie')!.split(';')[0]!
  return { id, file, login, displayName, cookie }
}

type Account = Awaited<ReturnType<typeof createAccount>>
let sup: Account
let emp: Account
let projectId: string
let visitId: string

beforeAll(async () => {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  server.on('request', createApi(runtime, origin, storage))

  sup = await createAccount('trash-sup', 'م. مشرف اختبار السلة', ['supervisor'])
  emp = await createAccount('trash-emp', 'موظف اختبار السلة', ['employee'])

  projectId = await projectService.create(
    { userId: sup.id },
    { name: 'مشروع اختبار السلة', kind: 'independent', mosqueIds: [sup.file], managerIds: [sup.id] },
  )

  const v = await fieldService.createVisit({ userId: sup.id }, projectId, {
    occurredAt: '2026-12-23T08:00:00.000Z',
    notes: 'زيارة اختبار السلة',
    followUpActions: '',
  })
  visitId = v.visit.id
})

afterAll(async () => {
  server.close()
  await runtime.end()
  await owner.end()
  rmSync(storageDir, { recursive: true, force: true })
})

describe('Migration 015 — Unified Soft Delete & Trash Bin', () => {
  it('rejects unauthenticated requests to /api/trash* with 401', async () => {
    const r1 = await apiJson('trash', 'GET')
    expect(r1.status).toBe(401)
    const r2 = await apiJson('trash/delete', 'POST', '', { entityType: 'project', entityId: projectId })
    expect(r2.status).toBe(401)
    const r3 = await apiJson('trash/restore', 'POST', '', { entityType: 'project', entityId: projectId })
    expect(r3.status).toBe(401)
  })

  it('grants zero DELETE privileges to masajid_runtime', async () => {
    const privs = await owner.query<{ table_name: string }>(
      `SELECT table_name FROM information_schema.role_table_grants
       WHERE grantee = 'masajid_runtime' AND table_schema = 'app' AND privilege_type = 'DELETE'`,
    )
    expect(privs.rows).toHaveLength(0)
  })

  it('blocks deleting system form templates (403) and blocks deleting a mosque with active projects (409)', async () => {
    const tplRes = await apiJson('trash/delete', 'POST', emp.cookie, {
      entityType: 'engineering_form_templates',
      entityId: projectId,
    })
    expect(tplRes.status).toBe(403)

    const mosqueRes = await apiJson('trash/delete', 'POST', emp.cookie, {
      entityType: 'mosque',
      entityId: sup.file,
    })
    expect(mosqueRes.status).toBe(409)
  })

  it('allows any active user (including non-admin employee) to soft-delete, view in /api/trash, handle hierarchical restore, and logs audit_events', async () => {
    // Soft-delete visit, then project using non-admin employee
    const delVisit = await apiJson('trash/delete', 'POST', emp.cookie, {
      entityType: 'visit',
      entityId: visitId,
    })
    expect(delVisit.status).toBe(200)

    const delProj = await apiJson('trash/delete', 'POST', emp.cookie, {
      entityType: 'project',
      entityId: projectId,
    })
    expect(delProj.status).toBe(200)

    // Both appear in /api/trash
    const trashRes = await apiJson('trash', 'GET', emp.cookie)
    expect(trashRes.status).toBe(200)
    const items = (await trashRes.json()) as TrashItemRecord[]
    const visitItem = items.find((i) => i.entityType === 'visit' && i.entityId === visitId)
    expect(visitItem).toBeTruthy()
    expect(visitItem?.parentDeleted).toBe(true)
    expect(visitItem?.deletedByName).toBe('موظف اختبار السلة')

    // Restoring child visit while parent project is deleted -> 409
    const blockedRestore = await apiJson('trash/restore', 'POST', emp.cookie, {
      entityType: 'visit',
      entityId: visitId,
      restoreParent: false,
    })
    expect(blockedRestore.status).toBe(409)

    // Restoring with restoreParent=true restores both
    const bothRestore = await apiJson('trash/restore', 'POST', emp.cookie, {
      entityType: 'visit',
      entityId: visitId,
      restoreParent: true,
    })
    expect(bothRestore.status).toBe(200)

    // Audit events logged for SOFT_DELETE and RESTORE
    const audits = await owner.query<{ operation: string }>(
      `SELECT operation FROM app.audit_events
       WHERE actor_id = $1 AND operation IN ('SOFT_DELETE', 'RESTORE')`,
      [emp.id],
    )
    expect(audits.rows.some((r) => r.operation === 'SOFT_DELETE')).toBe(true)
    expect(audits.rows.some((r) => r.operation === 'RESTORE')).toBe(true)
  })
})
