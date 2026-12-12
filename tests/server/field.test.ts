import { randomBytes, randomUUID } from 'node:crypto'
import { mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { AttachmentRecord, ObservationRecord, VisitRecord } from '../../shared/field.ts'
import { hashPassword } from '../../server/auth/password.ts'
import { createApi } from '../../server/http/api.ts'
import { FieldService } from '../../server/services/field.ts'
import { ProjectService } from '../../server/services/projects.ts'
import { LocalDiskStorageAdapter } from '../../server/storage/localStorage.ts'

// Minimal valid binary image headers for JPEG, PNG, and WebP magic-byte verification.
const TINY_PNG = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360000000020001e221bc330000000049454e44ae426082',
  'hex',
)
const TINY_JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0xff, 0xd9])
const TINY_WEBP = Buffer.concat([Buffer.from('RIFF'), Buffer.from([0x10, 0, 0, 0]), Buffer.from('WEBP'), Buffer.from('VP8 ')])

const owner = new pg.Pool({ connectionString: process.env.PHASE2_OWNER_URL })
const runtime = new pg.Pool({ connectionString: process.env.PHASE2_RUNTIME_URL })
const storageDir = mkdtempSync(path.join(tmpdir(), 'masajid-field-test-'))
const storage = new LocalDiskStorageAdapter(storageDir)
const projectService = new ProjectService(runtime)
const fieldService = new FieldService(runtime, storage)
const server = createServer()
let origin: string

function countStoredFiles(dir: string): number {
  let count = 0
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) count += countStoredFiles(path.join(dir, entry.name))
    else count += 1
  }
  return count
}

function apiJson(reqPath: string, method = 'GET', cookie = '', data?: unknown, site?: string) {
  return fetch(origin + '/api/' + reqPath, {
    method,
    headers: { Cookie: cookie, Origin: site ?? origin, 'Content-Type': 'application/json' },
    body: data === undefined ? undefined : JSON.stringify(data),
  })
}

function apiUpload(
  projectId: string,
  cookie: string,
  params: Record<string, string>,
  bytes: Buffer,
  contentType: string,
  filename = 'photo.png',
  extraHeaders: Record<string, string> = {},
) {
  const qs = new URLSearchParams(params).toString()
  return fetch(`${origin}/api/projects/${projectId}/attachments?${qs}`, {
    method: 'POST',
    headers: {
      Cookie: cookie,
      Origin: origin,
      'Content-Type': contentType,
      'X-Masajid-Upload': '1',
      'X-Filename': encodeURIComponent(filename),
      ...extraHeaders,
    },
    body: new Uint8Array(bytes),
  })
}

async function createSupervisor(login: string, displayName: string) {
  const id = randomUUID()
  const file = randomUUID()
  const password = randomBytes(24).toString('hex')
  await owner.query('INSERT INTO app.users(id,display_name) VALUES($1,$2)', [id, displayName])
  await owner.query("INSERT INTO app.user_roles VALUES($1,'supervisor')", [id])
  await owner.query('INSERT INTO app.workspaces(owner_id) VALUES($1)', [id])
  await owner.query(
    'INSERT INTO app.mosque_files(id,workspace_id,name,created_by) SELECT $1,id,$2,$3 FROM app.workspaces WHERE owner_id=$3',
    [file, `مسجد ${login}`, id],
  )
  await owner.query('INSERT INTO internal.local_credentials VALUES($1,$2,$3)', [id, login, await hashPassword(password)])
  const res = await apiJson('login', 'POST', '', { login, password })
  expect(res.status).toBe(204)
  return { id, file, login, displayName, cookie: res.headers.get('set-cookie')!.split(';')[0]! }
}

type Supervisor = Awaited<ReturnType<typeof createSupervisor>>
let supA: Supervisor
let supB: Supervisor
let outsiderSup: Supervisor
const adminId = randomUUID()
const unassignedEmployeeId = randomUUID()
let sharedProjectId: string
let independentProjectId: string

beforeAll(async () => {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  origin = 'http://127.0.0.1:' + (server.address() as AddressInfo).port
  server.on('request', createApi(runtime, origin, storage))

  supA = await createSupervisor('field-a', 'المشرف أ')
  supB = await createSupervisor('field-b', 'المشرف ب')
  outsiderSup = await createSupervisor('field-out', 'مشرف غير مكلف')

  await owner.query("INSERT INTO app.users(id,display_name) VALUES($1,'مدير النظام')", [adminId])
  await owner.query("INSERT INTO app.user_roles VALUES($1,'system_admin')", [adminId])
  await owner.query("INSERT INTO app.users(id,display_name) VALUES($1,'موظف غير مكلف')", [unassignedEmployeeId])
  await owner.query("INSERT INTO app.user_roles VALUES($1,'employee')", [unassignedEmployeeId])

  sharedProjectId = await projectService.create(
    { userId: supA.id },
    { name: 'مشروع متابعة مشترك', kind: 'shared', mosqueIds: [supA.file, supB.file], managerIds: [supA.id, supB.id] },
  )
  independentProjectId = await projectService.create(
    { userId: supA.id },
    { name: 'مشروع مستقل للمتابعة', kind: 'independent', mosqueIds: [supA.file], managerIds: [supA.id] },
  )
})

afterAll(async () => {
  server.closeAllConnections()
  await new Promise<void>((resolve) => server.close(() => resolve()))
  await Promise.all([owner.end(), runtime.end()])
  rmSync(storageDir, { recursive: true, force: true })
})

describe('Phase 4 field visits, daily follow-up, observations, and photo attachments', () => {
  it('creates multiple same-day and past-date visits, enforces idempotency, and orders newest-first without shared duplication', async () => {
    const reqId = randomUUID()
    const pastVisitRes = await apiJson(`projects/${sharedProjectId}/visits`, 'POST', supA.cookie, {
      occurredAt: '2026-12-08T07:30:00+03:00',
      followUpActions: 'توريد مفاتيح كهرباء',
      notes: 'زيارة سابقة للتوثيق',
      clientRequestId: reqId,
    })
    expect(pastVisitRes.status).toBe(201)
    const pastVisit = (await pastVisitRes.json()) as VisitRecord
    expect(pastVisit.createdByName).toBe('المشرف أ')
    expect(pastVisit.followUpActions).toBe('توريد مفاتيح كهرباء')

    // Replaying the same clientRequestId must not duplicate the visit.
    const replayRes = await apiJson(`projects/${sharedProjectId}/visits`, 'POST', supA.cookie, {
      occurredAt: '2026-12-08T07:30:00+03:00',
      followUpActions: 'توريد مفاتيح كهرباء',
      notes: 'زيارة سابقة للتوثيق',
      clientRequestId: reqId,
    })
    expect(replayRes.status).toBe(200)
    expect(((await replayRes.json()) as VisitRecord).id).toBe(pastVisit.id)

    // Two visits on the same day.
    const morning = await apiJson(`projects/${sharedProjectId}/visits`, 'POST', supA.cookie, {
      occurredAt: '2026-12-10T08:00:00+03:00',
      notes: 'متابعة صباحية',
    })
    const evening = await apiJson(`projects/${sharedProjectId}/visits`, 'POST', supB.cookie, {
      occurredAt: '2026-12-10T17:15:00+03:00',
      notes: 'متابعة مسائية',
    })
    expect(morning.status).toBe(201)
    expect(evening.status).toBe(201)

    // Both supervisors and an outside supervisor see exactly 3 visits in newest-first order.
    for (const viewer of [supA, supB, outsiderSup]) {
      const listRes = await apiJson(`projects/${sharedProjectId}/visits`, 'GET', viewer.cookie)
      expect(listRes.status).toBe(200)
      const list = (await listRes.json()) as VisitRecord[]
      expect(list).toHaveLength(3)
      expect(list[0]!.notes).toBe('متابعة مسائية')
      expect(list[1]!.notes).toBe('متابعة صباحية')
      expect(list[2]!.notes).toBe('زيارة سابقة للتوثيق')
    }

    // Outside supervisor cannot create or edit visits.
    expect(
      (await apiJson(`projects/${sharedProjectId}/visits`, 'POST', outsiderSup.cookie, {
        occurredAt: '2026-12-10T18:00:00+03:00',
      })).status,
    ).toBe(403)
    expect(
      (await apiJson(`projects/${sharedProjectId}/visits/${pastVisit.id}`, 'PATCH', outsiderSup.cookie, {
        notes: 'تعديل مرفوض',
      })).status,
    ).toBe(403)
  })

  it('adds multiple follow-up items with strict per-item photos, general visit photos, validation, authorization, archive, and replace', async () => {
    const visit = (await (
      await apiJson(`projects/${sharedProjectId}/visits`, 'POST', supA.cookie, {
        occurredAt: '2026-12-11T10:00:00+03:00',
        notes: 'زيارة متعددة البنود',
      })
    ).json()) as VisitRecord

    const obsReqId = randomUUID()
    const item1Res = await apiJson(`projects/${sharedProjectId}/observations`, 'POST', supA.cookie, {
      visitId: visit.id,
      description: 'فحص دهان الجدران الداخلية',
      location: 'قاعة الصلاة',
      categoryCode: 'followup',
      status: 'open',
      notes: 'يلزم وجه ثاني للدهان',
      clientRequestId: obsReqId,
    })
    expect(item1Res.status).toBe(201)
    const item1 = (await item1Res.json()) as ObservationRecord

    // Idempotent observation replay does not duplicate.
    const item1Replay = await apiJson(`projects/${sharedProjectId}/observations`, 'POST', supA.cookie, {
      visitId: visit.id,
      description: 'فحص دهان الجدران الداخلية',
      clientRequestId: obsReqId,
    })
    expect(item1Replay.status).toBe(200)
    expect(((await item1Replay.json()) as ObservationRecord).id).toBe(item1.id)

    const item2 = (await (
      await apiJson(`projects/${sharedProjectId}/observations`, 'POST', supA.cookie, {
        visitId: visit.id,
        description: 'صيانة خلاطات المواضي',
        location: 'المواضي',
        categoryCode: 'plumbing',
        status: 'in_progress',
      })
    ).json()) as ObservationRecord

    // Cross-project visit link is rejected.
    expect(
      (await apiJson(`projects/${independentProjectId}/observations`, 'POST', supA.cookie, {
        visitId: visit.id,
        description: 'ربط بمشروع خاطئ',
      })).status,
    ).toBe(400)

    const filesBefore = countStoredFiles(storageDir)

    // Reject spoofed/non-image file (HTML pretending to be JPEG) with zero files stored.
    const fakeRes = await apiUpload(
      sharedProjectId,
      supA.cookie,
      { visitId: visit.id, observationId: item1.id, clientRequestId: randomUUID() },
      Buffer.from('<html>not-an-image</html>'),
      'image/jpeg',
      'evil.jpg',
    )
    expect(fakeRes.status).toBe(415)
    expect(countStoredFiles(storageDir)).toBe(filesBefore)

    // Reject outsider upload with 403 and leave zero orphan files on disk.
    const deniedUpload = await apiUpload(
      sharedProjectId,
      outsiderSup.cookie,
      { visitId: visit.id, observationId: item1.id, clientRequestId: randomUUID() },
      TINY_PNG,
      'image/png',
    )
    expect(deniedUpload.status).toBe(403)
    expect(countStoredFiles(storageDir)).toBe(filesBefore)

    // Upload 2 photos to item1, 1 photo to item2, and 1 general photo to the visit.
    const photoReqId = randomUUID()
    const p1aRes = await apiUpload(
      sharedProjectId,
      supA.cookie,
      { visitId: visit.id, observationId: item1.id, clientRequestId: photoReqId },
      TINY_PNG,
      'image/png',
      'wall-1.png',
    )
    expect(p1aRes.status).toBe(201)
    const p1a = (await p1aRes.json()) as AttachmentRecord

    // Idempotent retry on attachment upload returns same record and writes zero extra files.
    const p1aRetry = await apiUpload(
      sharedProjectId,
      supA.cookie,
      { visitId: visit.id, observationId: item1.id, clientRequestId: photoReqId },
      TINY_PNG,
      'image/png',
      'wall-1.png',
    )
    expect(p1aRetry.status).toBe(200)
    expect(((await p1aRetry.json()) as AttachmentRecord).id).toBe(p1a.id)
    expect(countStoredFiles(storageDir)).toBe(filesBefore + 1)

    const p1bRes = await apiUpload(
      sharedProjectId,
      supA.cookie,
      { visitId: visit.id, observationId: item1.id, clientRequestId: randomUUID() },
      TINY_JPEG,
      'image/jpeg',
      'wall-2.jpg',
    )
    expect(p1bRes.status).toBe(201)
    const p1b = (await p1bRes.json()) as AttachmentRecord

    const p2Res = await apiUpload(
      sharedProjectId,
      supB.cookie,
      { visitId: visit.id, observationId: item2.id, clientRequestId: randomUUID() },
      TINY_WEBP,
      'image/webp',
      'wudu-1.webp',
    )
    expect(p2Res.status).toBe(201)
    const p2 = (await p2Res.json()) as AttachmentRecord

    const generalRes = await apiUpload(
      sharedProjectId,
      supA.cookie,
      { visitId: visit.id, clientRequestId: randomUUID() },
      TINY_PNG,
      'image/png',
      'visit-overview.png',
    )
    expect(generalRes.status).toBe(201)
    const generalPhoto = (await generalRes.json()) as AttachmentRecord

    // Verify storage key is opaque (no mosque name, no original filename, no dates).
    const storedKeyRow = await owner.query<{ storage_key: string }>('SELECT storage_key FROM app.attachments WHERE id=$1', [p1a.id])
    expect(storedKeyRow.rows[0]!.storage_key).toMatch(/^[0-9a-f]{2}\/[0-9a-f-]{36}\.png$/)
    expect(storedKeyRow.rows[0]!.storage_key).not.toContain('wall-1')

    // Verify strict per-item isolation when loading the visit.
    const loadedVisit = (await (
      await apiJson(`projects/${sharedProjectId}/visits/${visit.id}`, 'GET', supB.cookie)
    ).json()) as VisitRecord
    expect(loadedVisit.attachments.map((a) => a.id)).toEqual([generalPhoto.id])
    const loadedItem1 = loadedVisit.observations.find((o) => o.id === item1.id)!
    const loadedItem2 = loadedVisit.observations.find((o) => o.id === item2.id)!
    expect(loadedItem1.attachments.map((a) => a.id)).toEqual([p1a.id, p1b.id])
    expect(loadedItem2.attachments.map((a) => a.id)).toEqual([p2.id])

    // Verify authenticated & RLS-protected binary download.
    expect((await fetch(`${origin}/api/attachments/${p1a.id}/content`)).status).toBe(401)
    const outsiderRead = await fetch(`${origin}/api/attachments/${p1a.id}/content`, {
      headers: { Cookie: outsiderSup.cookie },
    })
    expect(outsiderRead.status).toBe(200)
    expect(outsiderRead.headers.get('content-type')).toBe('image/png')
    expect(Buffer.from(await outsiderRead.arrayBuffer())).toEqual(TINY_PNG)

    // Unassigned employee cannot read attachment binary (RLS returns 0 rows -> NotFoundError).
    await expect(fieldService.readAttachmentContent({ userId: unassignedEmployeeId }, p1a.id)).rejects.toThrow('Attachment not found')

    // Replace photo p1b with a new JPEG and verify old p1b is archived while new replaces it.
    const replacedRes = await apiUpload(
      sharedProjectId,
      supA.cookie,
      { visitId: visit.id, observationId: item1.id, replaceAttachmentId: p1b.id, clientRequestId: randomUUID() },
      TINY_JPEG,
      'image/jpeg',
      'wall-2-fixed.jpg',
    )
    expect(replacedRes.status).toBe(201)
    const replaced = (await replacedRes.json()) as AttachmentRecord
    expect((await fetch(`${origin}/api/attachments/${p1b.id}/content`, { headers: { Cookie: supA.cookie } })).status).toBe(404)

    // Archive photo (denied for outsider, allowed for manager, keeps DB row & audit trail).
    expect(
      (await apiJson(`projects/${sharedProjectId}/attachments/${replaced.id}/archive`, 'POST', outsiderSup.cookie, {})).status,
    ).toBe(403)
    expect(
      (await apiJson(`projects/${sharedProjectId}/attachments/${replaced.id}/archive`, 'POST', supB.cookie, {})).status,
    ).toBe(204)
    expect((await fetch(`${origin}/api/attachments/${replaced.id}/content`, { headers: { Cookie: supA.cookie } })).status).toBe(404)
    const dbArchived = await owner.query<{ archived_at: Date | null }>('SELECT archived_at FROM app.attachments WHERE id=$1', [replaced.id])
    expect(dbArchived.rows[0]!.archived_at).not.toBeNull()
  })

  it('preserves historical creator name on edits and enforces responsibility transfer immediately', async () => {
    const visit = (await (
      await apiJson(`projects/${independentProjectId}/visits`, 'POST', supA.cookie, {
        occurredAt: '2026-12-09T09:00:00+03:00',
        notes: 'زيارة قبل النقل',
      })
    ).json()) as VisitRecord
    const obs = (await (
      await apiJson(`projects/${independentProjectId}/observations`, 'POST', supA.cookie, {
        visitId: visit.id,
        description: 'ملاحظة قبل تعديل الاسم والنقل',
        status: 'open',
      })
    ).json()) as ObservationRecord

    // Rename supA in app.users, then edit observation; historical createdByName must stay unchanged.
    await owner.query('UPDATE app.users SET display_name=$1 WHERE id=$2', ['المشرف أ المحدّث', supA.id])
    const editedRes = await apiJson(`projects/${independentProjectId}/observations/${obs.id}`, 'PATCH', supA.cookie, {
      description: 'ملاحظة محدثة',
      status: 'resolved',
    })
    expect(editedRes.status).toBe(200)
    const edited = (await editedRes.json()) as ObservationRecord
    expect(edited.createdByName).toBe('المشرف أ')
    expect(edited.createdAt).toBe(obs.createdAt)
    expect(edited.status).toBe('resolved')

    // Transfer responsibility of independentProjectId from supA to supB.
    await projectService.transfer(
      { userId: adminId },
      { projectId: independentProjectId, targetId: supB.id, targetMosqueId: supB.file, reason: 'نقل إشراف للمراجعة' },
    )

    // supA loses write access immediately (visits, observations, attachments) while retaining read access.
    expect(
      (await apiJson(`projects/${independentProjectId}/visits`, 'POST', supA.cookie, {
        occurredAt: '2026-12-12T10:00:00+03:00',
      })).status,
    ).toBe(403)
    expect(
      (await apiJson(`projects/${independentProjectId}/observations/${obs.id}`, 'PATCH', supA.cookie, {
        description: 'مرفوض بعد النقل',
      })).status,
    ).toBe(403)
    expect(
      (await apiUpload(
        independentProjectId,
        supA.cookie,
        { visitId: visit.id, observationId: obs.id, clientRequestId: randomUUID() },
        TINY_PNG,
        'image/png',
      )).status,
    ).toBe(403)
    expect((await apiJson(`projects/${independentProjectId}/visits`, 'GET', supA.cookie)).status).toBe(200)

    // New primary supervisor supB can edit the transferred project's observations and upload photos.
    const supBEdit = await apiJson(`projects/${independentProjectId}/observations/${obs.id}`, 'PATCH', supB.cookie, {
      notes: 'مراجعة المشرف الجديد',
    })
    expect(supBEdit.status).toBe(200)
    expect(((await supBEdit.json()) as ObservationRecord).createdByName).toBe('المشرف أ')
  })
})
