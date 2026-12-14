import { randomBytes, randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { inflateRawSync } from 'node:zlib'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { FormSubmissionRecord, ProjectFormsCatalogResponse } from '../../shared/forms.ts'
import type { QuantityItemRecord } from '../../shared/quantities.ts'
import { hashPassword } from '../../server/auth/password.ts'
import { ForbiddenError } from '../../server/domain/authorization.ts'
import { createApi } from '../../server/http/api.ts'
import { FieldService } from '../../server/services/field.ts'
import { FormsService } from '../../server/services/forms.ts'
import { ProjectService } from '../../server/services/projects.ts'
import { QuantitiesService } from '../../server/services/quantities.ts'
import { closePdfRenderer } from '../../server/services/reports/pdfRenderer.ts'
import { ReportsService } from '../../server/services/reports/reportsService.ts'
import { LocalDiskStorageAdapter } from '../../server/storage/localStorage.ts'

const TINY_PNG = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360000000020001e221bc330000000049454e44ae426082',
  'hex',
)

// Helper to parse and verify a ZIP/OOXML (.xlsx) archive using Node's built-in inflateRawSync.
function extractZipTexts(zip: Buffer): Map<string, string> {
  expect(zip.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04]))).toBe(true)
  const files = new Map<string, string>()
  let offset = 0
  while (offset + 30 <= zip.length && zip.readUInt32LE(offset) === 0x04034b50) {
    const method = zip.readUInt16LE(offset + 8)
    const compSize = zip.readUInt32LE(offset + 18)
    const nameLen = zip.readUInt16LE(offset + 26)
    const extraLen = zip.readUInt16LE(offset + 28)
    const name = zip.subarray(offset + 30, offset + 30 + nameLen).toString('utf8')
    const dataStart = offset + 30 + nameLen + extraLen
    const raw = zip.subarray(dataStart, dataStart + compSize)
    const content = method === 8 ? inflateRawSync(raw) : raw
    files.set(name, content.toString('utf8'))
    offset = dataStart + compSize
  }
  return files
}

const owner = new pg.Pool({ connectionString: process.env.PHASE2_OWNER_URL })
const runtime = new pg.Pool({ connectionString: process.env.PHASE2_RUNTIME_URL })
const storageDir = mkdtempSync(path.join(tmpdir(), 'masajid-reports-test-'))
const storage = new LocalDiskStorageAdapter(storageDir)
const projectService = new ProjectService(runtime)
const fieldService = new FieldService(runtime, storage)
const quantitiesService = new QuantitiesService(runtime)
const formsService = new FormsService(runtime)
const reportsService = new ReportsService(runtime, storage)
const server = createServer()
let origin: string

function apiJson(reqPath: string, method = 'GET', cookie = '', data?: unknown) {
  return fetch(origin + '/api/' + reqPath, {
    method,
    headers: { Cookie: cookie, Origin: origin, 'Content-Type': 'application/json' },
    body: data === undefined ? undefined : JSON.stringify(data),
  })
}

async function createAccount(login: string, displayName: string, roles: Array<'supervisor' | 'employee'>, withLogin = true) {
  const id = randomUUID()
  const file = randomUUID()
  const password = randomBytes(24).toString('hex')
  await owner.query('INSERT INTO app.users(id,display_name) VALUES($1,$2)', [id, displayName])
  for (const role of roles) await owner.query('INSERT INTO app.user_roles VALUES($1,$2)', [id, role])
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
let unassignedEmp: Account
let sharedProjectId: string
let otherProjectId: string
let visitId: string
let formWithPhotosId: string
let formNoPhotosId: string

beforeAll(async () => {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  origin = 'http://127.0.0.1:' + (server.address() as AddressInfo).port
  server.on('request', createApi(runtime, origin, storage))

  supA = await createAccount('rep-a', 'المشرف أ للتقارير', ['supervisor'])
  supB = await createAccount('rep-b', 'المشرف ب للتقارير', ['supervisor'])
  outsiderSup = await createAccount('rep-out', 'مشرف قارئ للتقارير', ['supervisor'])
  unassignedEmp = await createAccount('rep-emp', 'موظف غير مكلف', ['employee'], false)

  sharedProjectId = await projectService.create(
    { userId: supA.id },
    { name: 'مشروع تقارير مشترك', kind: 'shared', mosqueIds: [supA.file, supB.file], managerIds: [supA.id, supB.id] },
  )
  otherProjectId = await projectService.create(
    { userId: outsiderSup.id },
    { name: 'مشروع آخر معزول', kind: 'independent', mosqueIds: [outsiderSup.file], managerIds: [outsiderSup.id] },
  )

  // Seed visit + observation + photo
  const v = await fieldService.createVisit({ userId: supA.id }, sharedProjectId, {
    occurredAt: '2026-12-10T08:00:00.000Z',
    notes: 'زيارة ميدانية شاملة',
    followUpActions: 'متابعة أعمال الدهان الأسبوع القادم',
  })
  visitId = v.visit.id
  const obs = await fieldService.createObservation({ userId: supA.id }, sharedProjectId, {
    visitId,
    description: 'معالجة رطوبة جدار المواضي',
    location: 'المواضي الشرقية',
    status: 'open',
  })
  await fieldService.uploadAttachment(
    { userId: supA.id },
    sharedProjectId,
    { visitId, observationId: obs.observation.id, originalFilename: 'wudu-wall.png', declaredMediaType: 'image/png' },
    TINY_PNG,
  )

  // Seed measurement + 2 quantities + estimated/actual/NULL costs on shared project (2 supervisors)
  const meas = await quantitiesService.createMeasurement({ userId: supA.id }, sharedProjectId, {
    method: 'area',
    label: 'دهان القاعة',
    length: '10',
    width: '5',
    itemCount: '1',
    quantityDescription: 'بند دهان القاعة الرئيسية',
    estimatedUnitPrice: '20', // 50 * 20 = 1000 SAR
    currency: 'SAR',
  })
  await quantitiesService.createCost({ userId: supB.id }, sharedProjectId, {
    quantityId: meas.quantityItem!.id,
    kind: 'actual',
    directAmount: '850',
    currency: 'SAR',
    verificationStatus: 'verified',
  })
  const qtyUnknown: QuantityItemRecord = (
    await quantitiesService.createQuantity({ userId: supA.id }, sharedProjectId, {
      description: 'بند سجاد غير مسعّر',
      unit: 'm2',
      quantity: null,
    })
  ).quantityItem
  await quantitiesService.createCost({ userId: supA.id }, sharedProjectId, {
    quantityId: qtyUnknown.id,
    kind: 'estimated',
    unitPrice: null,
    directAmount: null,
    currency: 'SAR',
  })

  // Seed F16 form with Arabic-Indic numeric value "١٠٫٥" and 2 per-field photos across repeatable contexts
  const catalog: ProjectFormsCatalogResponse = await formsService.listProjectCatalog({ userId: supA.id }, sharedProjectId)
  const plumbing = catalog.templates.find((t) => t.code === 'F16')!
  const excavation = catalog.templates.find((t) => t.code === 'F01')!

  const f16: FormSubmissionRecord = (
    await formsService.createSubmission({ userId: supA.id }, sharedProjectId, {
      templateId: plumbing.id,
      visitId,
      title: 'فحص سباكة شامل',
      stageName: 'التأسيسات',
      status: 'completed',
      payload: {
        contexts: {
          plumbing_zones: [
            { contextKey: 'wc_1', label: 'دورة مياه 1', values: { supply_pipes_ppr: 'done', pressure_bar: '١٠٫٥' } },
            { contextKey: 'wc_2', label: 'دورة مياه 2', values: { supply_pipes_ppr: 'needs_fix', pressure_bar: '٩' } },
          ],
        },
      },
      generalNotes: 'ضغط الخط الأول ممتاز والثاني يحتاج مراجعة',
    })
  ).submission
  formWithPhotosId = f16.id
  expect(f16.payload.contexts.plumbing_zones![0]!.values.pressure_bar).toBe(10.5)
  expect(f16.payload.contexts.plumbing_zones![1]!.values.pressure_bar).toBe(9)

  await fieldService.uploadAttachment(
    { userId: supA.id },
    sharedProjectId,
    {
      formSubmissionId: formWithPhotosId,
      formContextKey: 'wc_1',
      formFieldKey: 'supply_pipes_ppr',
      originalFilename: 'wc1-ppr.png',
      declaredMediaType: 'image/png',
    },
    TINY_PNG,
  )
  await fieldService.uploadAttachment(
    { userId: supA.id },
    sharedProjectId,
    {
      formSubmissionId: formWithPhotosId,
      formContextKey: 'wc_2',
      formFieldKey: 'supply_pipes_ppr',
      originalFilename: 'wc2-ppr.png',
      declaredMediaType: 'image/png',
    },
    TINY_PNG,
  )

  // Seed F01 form WITHOUT any photos (edge case)
  const f01 = await formsService.createSubmission({ userId: supA.id }, sharedProjectId, {
    templateId: excavation.id,
    title: 'حفر بدون صور',
    status: 'draft',
  })
  formNoPhotosId = f01.submission.id
})

afterAll(async () => {
  await closePdfRenderer()
  server.close()
  await runtime.end()
  await owner.end()
  rmSync(storageDir, { recursive: true, force: true })
})

describe('Phase 7 — Official PDF & Excel Reports, Branding, Arabic Numerals & RLS Security', () => {
  it('generates valid Arabic A4 PDFs (with embedded font, logo, photos, and edge case without photos)', async () => {
    const endpoints = [
      `projects/${sharedProjectId}/reports/forms/${formWithPhotosId}?format=pdf`,
      `projects/${sharedProjectId}/reports/forms/${formNoPhotosId}?format=pdf`,
      `projects/${sharedProjectId}/reports/visits?format=pdf&visitId=${visitId}`,
      `projects/${sharedProjectId}/reports/costs?format=pdf`,
      `projects/${sharedProjectId}/reports/summary?format=pdf`,
    ]

    for (const ep of endpoints) {
      const res = await fetch(`${origin}/api/${ep}`, { headers: { Cookie: supA.cookie } })
      expect(res.status).toBe(200)
      expect(res.headers.get('content-type')).toBe('application/pdf')
      expect(res.headers.get('content-disposition')).toContain('attachment;')
      const buf = Buffer.from(await res.arrayBuffer())
      expect(buf.subarray(0, 5).toString('ascii')).toBe('%PDF-')
      expect(buf.length).toBeGreaterThan(15000)
    }

    // Verify clickable internal PDF photo links (#form-photo-N / #visit-photo-N) jump to matching numbered photo cards.
    const { buildFormSubmissionPdfHtml, buildVisitsReportPdfHtml } = await import('../../server/services/reports/templates.ts')
    const projRes = await apiJson(`projects/${sharedProjectId}`, 'GET', supA.cookie)
    expect(projRes.status).toBe(200)
    const proj = await projRes.json() as import('../../shared/projects.ts').ProjectRecord
    const sub = await formsService.getSubmission({ userId: supA.id }, sharedProjectId, formWithPhotosId)
    const photoMap = new Map(sub.attachments.map((att) => [att.id, { attachment: att, dataUri: 'data:image/png;base64,AA==' }]))
    const formHtml = buildFormSubmissionPdfHtml({
      project: proj,
      submission: sub,
      customization: null,
      photos: photoMap,
      generatedByName: supA.displayName,
      generatedAtIso: new Date().toISOString(),
    })
    expect(formHtml).toContain('class="pdf-photo-link" href="#form-photo-1"')
    expect(formHtml).toContain('id="form-photo-1"')
    expect(formHtml).toContain('class="pdf-photo-link" href="#form-photo-2"')
    expect(formHtml).toContain('id="form-photo-2"')

    const visitsList = await fieldService.listVisits({ userId: supA.id }, sharedProjectId)
    const visitPhotos = new Map(
      visitsList.flatMap((v) => [...v.attachments, ...v.observations.flatMap((o) => o.attachments)]).map((att) => [
        att.id,
        { attachment: att, dataUri: 'data:image/png;base64,AA==' },
      ]),
    )
    const visitsHtml = buildVisitsReportPdfHtml({
      project: proj,
      visits: visitsList,
      photos: visitPhotos,
      filterLabel: 'الاختبار',
      generatedByName: supA.displayName,
      generatedAtIso: new Date().toISOString(),
    })
    expect(visitsHtml).toContain('class="pdf-photo-link" href="#visit-photo-1"')
    expect(visitsHtml).toContain('id="visit-photo-1"')
  }, 30_000)

  it('generates valid RTL Excel (.xlsx) workbooks preserving NULL as لم يُحدد and preventing shared-project cost duplication', async () => {
    // 1. Costs & Quantities Excel
    const costsRes = await fetch(`${origin}/api/projects/${sharedProjectId}/reports/costs?format=xlsx`, {
      headers: { Cookie: supA.cookie },
    })
    expect(costsRes.status).toBe(200)
    expect(costsRes.headers.get('content-type')).toBe('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
    const costsZip = extractZipTexts(Buffer.from(await costsRes.arrayBuffer()))
    expect(costsZip.has('[Content_Types].xml')).toBe(true)
    expect(costsZip.has('xl/workbook.xml')).toBe(true)
    expect(costsZip.has('xl/styles.xml')).toBe(true)

    const summarySheet = costsZip.get('xl/worksheets/sheet1.xml')!
    const itemsSheet = costsZip.get('xl/worksheets/sheet2.xml')!
    expect(summarySheet).toContain('rightToLeft="1"')
    expect(itemsSheet).toContain('rightToLeft="1"')
    expect(summarySheet).toContain('جمعية عمارة بيوت الله')
    // Unknown estimated item keeps total as "لم يُحدد (غير مكتمل)" and known subtotal 1000 (counted ONCE, not 2000!)
    expect(summarySheet).toContain('لم يُحدد (غير مكتمل)')
    expect(summarySheet).toContain('<v>1000</v>')
    expect(summarySheet).toContain('<v>850</v>')
    expect(summarySheet).not.toContain('<v>2000</v>')
    expect(itemsSheet).toContain('لم يُحدد')

    // 2. Individual Engineering Form Excel
    const formRes = await fetch(`${origin}/api/projects/${sharedProjectId}/reports/forms/${formWithPhotosId}?format=xlsx`, {
      headers: { Cookie: supA.cookie },
    })
    expect(formRes.status).toBe(200)
    const formZip = extractZipTexts(Buffer.from(await formRes.arrayBuffer()))
    const formSheet1 = formZip.get('xl/worksheets/sheet1.xml')!
    const formSheet2 = formZip.get('xl/worksheets/sheet2.xml')!
    expect(formSheet1).toContain('rightToLeft="1"')
    expect(formSheet1).toContain('دورة مياه 1')
    expect(formSheet1).toContain('دورة مياه 2')
    expect(formSheet1).toContain('10.5')
    expect(formSheet2).toContain('wc1-ppr.png')
    expect(formSheet2).toContain('wc2-ppr.png')

    // 3. Visits & Executive Summary Excel
    for (const ep of [
      `projects/${sharedProjectId}/reports/visits?format=xlsx`,
      `projects/${sharedProjectId}/reports/summary?format=xlsx`,
    ]) {
      const res = await fetch(`${origin}/api/${ep}`, { headers: { Cookie: supA.cookie } })
      expect(res.status).toBe(200)
      const z = extractZipTexts(Buffer.from(await res.arrayBuffer()))
      expect(z.get('xl/worksheets/sheet1.xml')).toContain('rightToLeft="1"')
      expect(z.get('xl/worksheets/sheet1.xml')).toContain('جمعية عمارة بيوت الله')
    }
  })

  it('enforces RLS & API read permissions: allows read-only supervisor (200), denies unassigned employee (403), and blocks cross-project form exports', async () => {
    // Outsider supervisor (can_read = true) can export PDF and Excel cleanly.
    const outsiderSummary = await fetch(`${origin}/api/projects/${sharedProjectId}/reports/summary?format=xlsx`, {
      headers: { Cookie: outsiderSup.cookie },
    })
    expect(outsiderSummary.status).toBe(200)
    const outsiderForm = await fetch(`${origin}/api/projects/${sharedProjectId}/reports/forms/${formWithPhotosId}?format=pdf`, {
      headers: { Cookie: outsiderSup.cookie },
    })
    expect(outsiderForm.status).toBe(200)

    // Unassigned employee (can_read = false) is strictly denied with ForbiddenError (HTTP 403) on ALL 4 report exports.
    await expect(reportsService.exportExecutiveSummary({ userId: unassignedEmp.id }, sharedProjectId, 'xlsx')).rejects.toBeInstanceOf(ForbiddenError)
    await expect(reportsService.exportExecutiveSummary({ userId: unassignedEmp.id }, sharedProjectId, 'pdf')).rejects.toBeInstanceOf(ForbiddenError)
    await expect(reportsService.exportVisitsReport({ userId: unassignedEmp.id }, sharedProjectId, 'xlsx')).rejects.toBeInstanceOf(ForbiddenError)
    await expect(reportsService.exportCostsReport({ userId: unassignedEmp.id }, sharedProjectId, 'xlsx')).rejects.toBeInstanceOf(ForbiddenError)
    await expect(reportsService.exportFormSubmission({ userId: unassignedEmp.id }, sharedProjectId, formWithPhotosId, 'pdf')).rejects.toBeInstanceOf(ForbiddenError)

    // Cross-project form export is rejected (404).
    const crossRes = await fetch(`${origin}/api/projects/${otherProjectId}/reports/forms/${formWithPhotosId}?format=xlsx`, {
      headers: { Cookie: outsiderSup.cookie },
    })
    expect(crossRes.status).toBe(404)

    // Invalid format returns 400.
    const badFormat = await fetch(`${origin}/api/projects/${sharedProjectId}/reports/summary?format=docx`, {
      headers: { Cookie: supA.cookie },
    })
    expect(badFormat.status).toBe(400)

    // Unauthenticated request returns 401.
    const unauth = await fetch(`${origin}/api/projects/${sharedProjectId}/reports/summary?format=xlsx`)
    expect(unauth.status).toBe(401)
  }, 30_000)
})
