import { randomBytes, randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { AttachmentRecord } from '../../shared/field.ts'
import type {
  FormSubmissionRecord,
  FormTemplateDetail,
  ProjectFormCustomization,
  ProjectFormsCatalogResponse,
} from '../../shared/forms.ts'
import { hashPassword } from '../../server/auth/password.ts'
import { createApi } from '../../server/http/api.ts'
import { FieldService } from '../../server/services/field.ts'
import { FormsService } from '../../server/services/forms.ts'
import { ProjectService } from '../../server/services/projects.ts'
import { LocalDiskStorageAdapter } from '../../server/storage/localStorage.ts'

const TINY_PNG = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360000000020001e221bc330000000049454e44ae426082',
  'hex',
)
const TINY_JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0xff, 0xd9])

const owner = new pg.Pool({ connectionString: process.env.PHASE2_OWNER_URL })
const runtime = new pg.Pool({ connectionString: process.env.PHASE2_RUNTIME_URL })
const storageDir = mkdtempSync(path.join(tmpdir(), 'masajid-forms-test-'))
const storage = new LocalDiskStorageAdapter(storageDir)
const projectService = new ProjectService(runtime)
const fieldService = new FieldService(runtime, storage)
const formsService = new FormsService(runtime)
const server = createServer()
let origin: string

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
  filename = 'form-photo.png',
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
    },
    body: new Uint8Array(bytes),
  })
}

async function createAccount(login: string, displayName: string, roles: Array<'supervisor' | 'system_admin' | 'employee'>, withLogin = true) {
  const id = randomUUID()
  const file = randomUUID()
  const password = randomBytes(24).toString('hex')
  await owner.query('INSERT INTO app.users(id,display_name) VALUES($1,$2)', [id, displayName])
  for (const role of roles) {
    await owner.query('INSERT INTO app.user_roles VALUES($1,$2)', [id, role])
  }
  if (roles.includes('supervisor')) {
    await owner.query('INSERT INTO app.workspaces(owner_id) VALUES($1)', [id])
    await owner.query(
      'INSERT INTO app.mosque_files(id,workspace_id,name,created_by) SELECT $1,id,$2,$3 FROM app.workspaces WHERE owner_id=$3',
      [file, `مسجد ${login}`, id],
    )
  }
  let cookie = ''
  if (withLogin) {
    await owner.query('INSERT INTO internal.local_credentials VALUES($1,$2,$3)', [id, login, await hashPassword(password)])
    const res = await apiJson('login', 'POST', '', { login, password })
    expect(res.status).toBe(204)
    cookie = res.headers.get('set-cookie')!.split(';')[0]!
  }
  return { id, file, login, displayName, cookie }
}

type Account = Awaited<ReturnType<typeof createAccount>>
let supA: Account
let supB: Account
let outsiderSup: Account
let adminUser: Account
let unassignedEmp: Account
let sharedProjectId: string
let independentProjectId: string
let otherProjectId: string
let sharedVisitId: string

beforeAll(async () => {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  origin = 'http://127.0.0.1:' + (server.address() as AddressInfo).port
  server.on('request', createApi(runtime, origin, storage))

  supA = await createAccount('forms-a', 'المشرف أ للاستمارات', ['supervisor'])
  supB = await createAccount('forms-b', 'المشرف ب للاستمارات', ['supervisor'])
  outsiderSup = await createAccount('forms-out', 'مشرف قراءة فقط للاستمارات', ['supervisor'])
  adminUser = await createAccount('forms-admin', 'مدير النظام للاستمارات', ['supervisor', 'system_admin'])
  unassignedEmp = await createAccount('forms-emp', 'موظف غير مكلف', ['employee'], false)

  sharedProjectId = await projectService.create(
    { userId: supA.id },
    { name: 'مشروع استمارات مشترك', kind: 'shared', mosqueIds: [supA.file, supB.file], managerIds: [supA.id, supB.id] },
  )
  independentProjectId = await projectService.create(
    { userId: supA.id },
    { name: 'مشروع استمارات مستقل', kind: 'independent', mosqueIds: [supA.file], managerIds: [supA.id] },
  )
  otherProjectId = await projectService.create(
    { userId: outsiderSup.id },
    { name: 'مشروع آخر للاستمارات', kind: 'independent', mosqueIds: [outsiderSup.file], managerIds: [outsiderSup.id] },
  )

  sharedVisitId = (
    await fieldService.createVisit({ userId: supA.id }, sharedProjectId, {
      occurredAt: new Date().toISOString(),
      notes: 'زيارة استمارة هندسية',
    })
  ).visit.id
})

afterAll(async () => {
  server.close()
  await runtime.end()
  await owner.end()
  rmSync(storageDir, { recursive: true, force: true })
})

describe('Phase 6 — Versioned Engineering Forms Engine (41 Forms), Per-Field Photos & Customization', () => {
  it('exposes all 41 seeded templates and supports idempotent submission creation, repeatable contexts, and strict per-field/per-context photo isolation', async () => {
    const catRes = await apiJson(`projects/${sharedProjectId}/forms`, 'GET', supA.cookie)
    expect(catRes.status).toBe(200)
    const catalog = (await catRes.json()) as ProjectFormsCatalogResponse
    expect(catalog.templates).toHaveLength(41)
    expect(catalog.canManageCustomization).toBe(true)

    const plumbing = catalog.templates.find((t) => t.code === 'F16')!
    expect(plumbing).toBeDefined()
    expect(plumbing.activeVersion).toBe(1)

    const reqId = randomUUID()
    const payload = {
      contexts: {
        plumbing_zones: [
          {
            contextKey: 'wc_1',
            label: 'دورة مياه 1',
            values: { supply_pipes_ppr: 'done', pressure_bar: 10 },
          },
          {
            contextKey: 'wc_2',
            label: 'دورة مياه 2',
            values: { supply_pipes_ppr: 'needs_fix', drainage_slopes: 'done' },
          },
        ],
      },
    }

    const createRes = await apiJson(`projects/${sharedProjectId}/forms/submissions`, 'POST', supA.cookie, {
      templateId: plumbing.id,
      visitId: sharedVisitId,
      title: 'فحص سباكة الدور الأرضي',
      stageName: 'التأسيسات',
      status: 'draft',
      payload,
      generalNotes: 'بدء اختبار الضغط',
      clientRequestId: reqId,
    })
    expect(createRes.status).toBe(201)
    const sub = (await createRes.json()) as FormSubmissionRecord
    expect(sub.templateCode).toBe('F16')
    expect(sub.templateVersion).toBe(1)
    expect(sub.createdByName).toBe('المشرف أ للاستمارات')
    expect(sub.payload.contexts.plumbing_zones).toHaveLength(2)

    // Idempotent replay returns 200 with exact same submission ID.
    const replayRes = await apiJson(`projects/${sharedProjectId}/forms/submissions`, 'POST', supA.cookie, {
      templateId: plumbing.id,
      visitId: sharedVisitId,
      title: 'فحص سباكة الدور الأرضي',
      status: 'draft',
      payload,
      clientRequestId: reqId,
    })
    expect(replayRes.status).toBe(200)
    expect(((await replayRes.json()) as FormSubmissionRecord).id).toBe(sub.id)

    // Upload photos to two different fields and two repeatable contexts + 1 general form photo.
    const p1Res = await apiUpload(
      sharedProjectId,
      supA.cookie,
      { formSubmissionId: sub.id, formContextKey: 'wc_1', formFieldKey: 'supply_pipes_ppr', clientRequestId: randomUUID() },
      TINY_PNG,
      'image/png',
      'wc1-ppr.png',
    )
    expect(p1Res.status).toBe(201)
    const p1 = (await p1Res.json()) as AttachmentRecord
    expect(p1.scopeType).toBe('form_field')
    expect(p1.formSubmissionId).toBe(sub.id)
    expect(p1.formContextKey).toBe('wc_1')
    expect(p1.formFieldKey).toBe('supply_pipes_ppr')

    const p2Res = await apiUpload(
      sharedProjectId,
      supA.cookie,
      { formSubmissionId: sub.id, formContextKey: 'wc_2', formFieldKey: 'supply_pipes_ppr', clientRequestId: randomUUID() },
      TINY_JPEG,
      'image/jpeg',
      'wc2-ppr.jpg',
    )
    expect(p2Res.status).toBe(201)
    const p2 = (await p2Res.json()) as AttachmentRecord
    expect(p2.formContextKey).toBe('wc_2')

    const p3Res = await apiUpload(
      sharedProjectId,
      supB.cookie,
      { formSubmissionId: sub.id, formContextKey: 'wc_1', formFieldKey: 'drainage_slopes', clientRequestId: randomUUID() },
      TINY_PNG,
      'image/png',
      'wc1-drain.png',
    )
    expect(p3Res.status).toBe(201)

    const genRes = await apiUpload(
      sharedProjectId,
      supA.cookie,
      { formSubmissionId: sub.id, clientRequestId: randomUUID() },
      TINY_PNG,
      'image/png',
      'form-general.png',
    )
    expect(genRes.status).toBe(201)
    expect(((await genRes.json()) as AttachmentRecord).scopeType).toBe('form_submission')

    // Fetch submission and verify strict isolation between contexts and fields.
    const fetched = (await (await apiJson(`projects/${sharedProjectId}/forms/submissions/${sub.id}`, 'GET', supA.cookie)).json()) as FormSubmissionRecord
    expect(fetched.attachments).toHaveLength(4)
    expect(fetched.attachments.filter((a) => a.formContextKey === 'wc_1' && a.formFieldKey === 'supply_pipes_ppr')).toHaveLength(1)
    expect(fetched.attachments.filter((a) => a.formContextKey === 'wc_2' && a.formFieldKey === 'supply_pipes_ppr')).toHaveLength(1)
    expect(fetched.attachments.filter((a) => a.formContextKey === 'wc_1' && a.formFieldKey === 'drainage_slopes')).toHaveLength(1)
    expect(fetched.attachments.filter((a) => a.scopeType === 'form_submission')).toHaveLength(1)

    // Verify binary download works for authorized readers and rejects cross-project submission photo uploads.
    const binRes = await fetch(`${origin}/api/attachments/${p1.id}/content`, { headers: { Cookie: outsiderSup.cookie } })
    expect(binRes.status).toBe(200)
    const crossUpload = await apiUpload(
      otherProjectId,
      outsiderSup.cookie,
      { formSubmissionId: sub.id, formContextKey: 'wc_1', formFieldKey: 'supply_pipes_ppr', clientRequestId: randomUUID() },
      TINY_PNG,
      'image/png',
    )
    expect(crossUpload.status).toBe(404)

    // PostgreSQL trigger prevents moving an attachment from one field/context to another.
    await expect(
      owner.query("UPDATE app.attachments SET form_context_key='wc_2' WHERE id=$1", [p1.id]),
    ).rejects.toMatchObject({ code: '23514' })

    // Soft-archiving a form photo preserves DB row and removes from active list.
    expect((await apiJson(`projects/${sharedProjectId}/attachments/${p2.id}/archive`, 'POST', supA.cookie, {})).status).toBe(204)
    const afterArch = (await (await apiJson(`projects/${sharedProjectId}/forms/submissions/${sub.id}`, 'GET', supA.cookie)).json()) as FormSubmissionRecord
    expect(afterArch.attachments).toHaveLength(3)
  })

  it('versions global templates cleanly for system_admin while keeping older submissions bound to their original v1 snapshot', async () => {
    const cat = (await (await apiJson(`projects/${sharedProjectId}/forms`, 'GET', supA.cookie)).json()) as ProjectFormsCatalogResponse
    const paint = cat.templates.find((t) => t.code === 'F40')!
    const detail = (await (await apiJson(`projects/${sharedProjectId}/forms/templates/${paint.id}`, 'GET', supA.cookie)).json()) as FormTemplateDetail

    // Create a v1 submission before template upgrade.
    const v1SubRes = await apiJson(`projects/${sharedProjectId}/forms/submissions`, 'POST', supA.cookie, {
      templateId: paint.id,
      title: 'دهان قديم على الإصدار 1',
      status: 'completed',
      payload: {
        contexts: {
          painting_coats: [{ contextKey: 'prayer_hall_walls', label: 'قاعة الصلاة', values: { sanding_primer: 'done', paint_code: 'Jotun-1001' } }],
        },
      },
    })
    expect(v1SubRes.status).toBe(201)
    const v1Sub = (await v1SubRes.json()) as FormSubmissionRecord
    expect(v1Sub.templateVersion).toBe(1)

    // Non-admin supervisor cannot version a global template (403).
    const updatedSchema = {
      sections: [
        {
          ...detail.schema.sections[0]!,
          fields: [...detail.schema.sections[0]!.fields, { key: 'gloss_level', label: 'درجة اللمعة', type: 'text' }],
        },
      ],
    }
    const supVerAttempt = await apiJson(`forms/templates/${paint.id}/versions`, 'POST', supA.cookie, {
      schema: updatedSchema,
      changeNote: 'محاولة غير مصرح بها',
    })
    expect(supVerAttempt.status).toBe(403)

    // system_admin creates v2 cleanly.
    const adminVerRes = await apiJson(`forms/templates/${paint.id}/versions`, 'POST', adminUser.cookie, {
      schema: updatedSchema,
      changeNote: 'إضافة حقل درجة اللمعة',
    })
    expect(adminVerRes.status).toBe(201)
    const createdVer = (await adminVerRes.json()) as { version: number }
    expect(createdVer.version).toBe(2)

    // Old v1 submission STILL carries v1 snapshot and intact values!
    const oldReload = (await (await apiJson(`projects/${sharedProjectId}/forms/submissions/${v1Sub.id}`, 'GET', supA.cookie)).json()) as FormSubmissionRecord
    expect(oldReload.templateVersion).toBe(1)
    expect(oldReload.schemaSnapshot.sections[0]!.fields.some((f) => f.key === 'gloss_level')).toBe(false)
    expect(oldReload.payload.contexts.painting_coats![0]!.values.paint_code).toBe('Jotun-1001')

    // New submission automatically uses v2!
    const v2SubRes = await apiJson(`projects/${sharedProjectId}/forms/submissions`, 'POST', supA.cookie, {
      templateId: paint.id,
      title: 'دهان جديد على الإصدار 2',
      payload: {
        contexts: {
          painting_coats: [{ contextKey: 'prayer_hall_walls', label: 'قاعة الصلاة', values: { gloss_level: 'ربع لمعة' } }],
        },
      },
    })
    expect(v2SubRes.status).toBe(201)
    const v2Sub = (await v2SubRes.json()) as FormSubmissionRecord
    expect(v2Sub.templateVersion).toBe(2)
    expect(v2Sub.schemaSnapshot.sections[0]!.fields.some((f) => f.key === 'gloss_level')).toBe(true)
  })

  it('supports isolated project-level customization and hiding sections without deleting saved data', async () => {
    const cat = (await (await apiJson(`projects/${sharedProjectId}/forms`, 'GET', supA.cookie)).json()) as ProjectFormsCatalogResponse
    const electrical = cat.templates.find((t) => t.code === 'F15')!

    const subRes = await apiJson(`projects/${sharedProjectId}/forms/submissions`, 'POST', supA.cookie, {
      templateId: electrical.id,
      title: 'فحص كهرباء قبل إخفاء القسم',
      payload: {
        contexts: {
          elec_conduits: [{ contextKey: 'default', label: 'التأسيس', values: { conduit_routing: 'done' } }],
        },
      },
    })
    expect(subRes.status).toBe(201)
    const sub = (await subRes.json()) as FormSubmissionRecord

    // Manager hides elec_conduits, reorders sections, and adds a project-local custom field.
    const custRes = await apiJson(
      `projects/${sharedProjectId}/forms/templates/${electrical.id}/customization`,
      'PUT',
      supA.cookie,
      {
        hidden: false,
        hiddenSectionKeys: ['elec_conduits'],
        sectionOrder: ['elec_panels', 'elec_wiring', 'elec_fixtures_tests', 'elec_conduits'],
        hiddenFieldKeys: ['phase_balancing'],
        fieldLabelOverrides: { breakers_rcd: 'قواطع التسرب الأرضي (تخصيص المشروع)' },
        customFields: [{ sectionKey: 'elec_panels', key: 'custom_ats', label: 'مفتاح تحويل تلقائي', type: 'status' }],
      },
    )
    expect(custRes.status).toBe(200)
    const cust = (await custRes.json()) as ProjectFormCustomization
    expect(cust.hiddenSectionKeys).toEqual(['elec_conduits'])

    // Saved submission data in hidden section elec_conduits is 100% preserved!
    const subAfter = (await (await apiJson(`projects/${sharedProjectId}/forms/submissions/${sub.id}`, 'GET', supA.cookie)).json()) as FormSubmissionRecord
    expect(subAfter.payload.contexts.elec_conduits![0]!.values.conduit_routing).toBe('done')

    // Other project is completely unaffected by sharedProjectId's customization!
    const otherDetail = (await (await apiJson(`projects/${otherProjectId}/forms/templates/${electrical.id}`, 'GET', outsiderSup.cookie)).json()) as FormTemplateDetail
    expect(otherDetail.customization).toBeNull()

    // Non-manager outsider cannot customize sharedProjectId (403).
    expect(
      (
        await apiJson(`projects/${sharedProjectId}/forms/templates/${electrical.id}/customization`, 'PUT', outsiderSup.cookie, {
          hidden: true,
        })
      ).status,
    ).toBe(403)
  })

  it('enforces RLS & API permissions, blocks hard DELETE, preserves createdByName, and revokes write immediately upon transfer', async () => {
    const cat = (await (await apiJson(`projects/${independentProjectId}/forms`, 'GET', supA.cookie)).json()) as ProjectFormsCatalogResponse
    const columns = cat.templates.find((t) => t.code === 'F08')!

    const createRes = await apiJson(`projects/${independentProjectId}/forms/submissions`, 'POST', supA.cookie, {
      templateId: columns.id,
      title: 'أعمدة الدور الأرضي',
      status: 'draft',
    })
    expect(createRes.status).toBe(201)
    const sub = (await createRes.json()) as FormSubmissionRecord
    const origCreatedAt = sub.createdAt

    // Non-assigned supervisor reads with canEdit=false, but cannot write/archive/upload (403).
    const outsiderRead = await apiJson(`projects/${independentProjectId}/forms/submissions/${sub.id}`, 'GET', outsiderSup.cookie)
    expect(outsiderRead.status).toBe(200)
    expect(((await outsiderRead.json()) as FormSubmissionRecord).canEdit).toBe(false)
    expect(
      (await apiJson(`projects/${independentProjectId}/forms/submissions/${sub.id}`, 'PATCH', outsiderSup.cookie, { title: 'مرفوض' })).status,
    ).toBe(403)
    expect(
      (await apiUpload(independentProjectId, outsiderSup.cookie, { formSubmissionId: sub.id }, TINY_PNG, 'image/png')).status,
    ).toBe(403)

    // Unassigned employee cannot read project forms or submissions (403).
    await expect(formsService.listProjectCatalog({ userId: unassignedEmp.id }, independentProjectId)).rejects.toThrow()
    await expect(formsService.getSubmission({ userId: unassignedEmp.id }, independentProjectId, sub.id)).rejects.toThrow()

    // Direct DELETE by masajid_runtime is forbidden on all Phase 6 tables.
    await expect(runtime.query('DELETE FROM app.engineering_form_submissions WHERE id=$1', [sub.id])).rejects.toThrow()
    await expect(runtime.query('DELETE FROM app.engineering_form_templates WHERE id=$1', [columns.id])).rejects.toThrow()
    await expect(runtime.query('DELETE FROM app.engineering_form_template_versions WHERE template_id=$1', [columns.id])).rejects.toThrow()
    await expect(runtime.query('DELETE FROM app.project_form_customizations WHERE project_id=$1', [sharedProjectId])).rejects.toThrow()

    // Rename supA in app.users, edit submission => historical createdByName & createdAt MUST NOT change.
    await owner.query("UPDATE app.users SET display_name='اسم مشرف متغير لاحقًا' WHERE id=$1", [supA.id])
    const editRes = await apiJson(`projects/${independentProjectId}/forms/submissions/${sub.id}`, 'PATCH', supA.cookie, {
      title: 'أعمدة الدور الأرضي — محدّث',
      status: 'completed',
    })
    expect(editRes.status).toBe(200)
    const edited = (await editRes.json()) as FormSubmissionRecord
    expect(edited.createdByName).toBe('المشرف أ للاستمارات')
    expect(edited.createdAt).toBe(origCreatedAt)

    // Audit trail recorded INSERT and UPDATE.
    const auditRes = await owner.query(
      "SELECT operation FROM app.audit_events WHERE table_name='engineering_form_submissions' AND record_id=$1 ORDER BY occurred_at, id",
      [sub.id],
    )
    expect(auditRes.rows.map((r) => r.operation)).toEqual(['INSERT', 'UPDATE'])

    // Transfer responsibility from supA to supB => supA immediately loses write/upload/customization access (403).
    await projectService.transfer(
      { userId: adminUser.id },
      { projectId: independentProjectId, targetId: supB.id, targetMosqueId: supB.file, reason: 'نقل مسؤولية لاختبار الاستمارات' },
    )
    expect(
      (await apiJson(`projects/${independentProjectId}/forms/submissions/${sub.id}`, 'PATCH', supA.cookie, { title: 'محاولة بعد النقل' })).status,
    ).toBe(403)
    expect(
      (await apiUpload(independentProjectId, supA.cookie, { formSubmissionId: sub.id }, TINY_PNG, 'image/png')).status,
    ).toBe(403)
    expect(
      (await apiJson(`projects/${independentProjectId}/forms/templates/${columns.id}/customization`, 'PUT', supA.cookie, { hidden: true })).status,
    ).toBe(403)

    // supB (new responsible supervisor) can edit & soft-archive cleanly.
    const supBEdit = await apiJson(`projects/${independentProjectId}/forms/submissions/${sub.id}`, 'PATCH', supB.cookie, {
      generalNotes: 'تعديل بعد انتقال المسؤولية',
    })
    expect(supBEdit.status).toBe(200)

    // Independent management grant restores write access for supA cleanly.
    await projectService.grantManagement(
      { userId: adminUser.id },
      { projectId: independentProjectId, targetId: supA.id, reason: 'تكليف إداري مستقل للاستمارات' },
    )
    const restored = await apiJson(`projects/${independentProjectId}/forms/submissions`, 'POST', supA.cookie, {
      templateId: columns.id,
      title: 'استمارة بعد التكليف المستقل',
    })
    expect(restored.status).toBe(201)

    // Soft-archive removes submission from active list while keeping DB row.
    expect((await apiJson(`projects/${independentProjectId}/forms/submissions/${sub.id}/archive`, 'POST', supB.cookie, {})).status).toBe(204)
    expect((await apiJson(`projects/${independentProjectId}/forms/submissions/${sub.id}`, 'GET', supB.cookie)).status).toBe(404)
    const dbArchived = await owner.query('SELECT archived_at FROM app.engineering_form_submissions WHERE id=$1', [sub.id])
    expect(dbArchived.rows[0]?.archived_at).not.toBeNull()
  })
})
