// Phase 8 Server & PostgreSQL 17 integration tests:
// - Migration 011 RLS & NO hard DELETE for masajid_runtime
// - Automatic Arabic photo watermarking + disable preference + annotation replacement
// - Unified Defects aggregation (observations + 41 forms needs_fix), resolution with after photo, Contractor PDF (zero costs!)
// - Personal saved signatures & drawn form signatures + historical immutability + PDF embedding
// - Organized UTF-8 project archive.zip (verified with Python zipfile!) & incremental PC sync CLI (sync-pc.mjs)
import { execFile, execFileSync } from 'node:child_process'
import { randomBytes, randomUUID } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { ProjectDefectsResponse } from '../../shared/defects.ts'
import type { FormSubmissionRecord, ProjectFormsCatalogResponse } from '../../shared/forms.ts'
import type { FormSignatureRecord } from '../../shared/signatures.ts'
import { hashPassword } from '../../server/auth/password.ts'
import { ForbiddenError } from '../../server/domain/authorization.ts'
import { createApi } from '../../server/http/api.ts'
import { ArchiveService } from '../../server/services/archive/archiveService.ts'
import { DefectsService } from '../../server/services/defects.ts'
import { FieldService } from '../../server/services/field.ts'
import { FormsService } from '../../server/services/forms.ts'
import { ProjectService } from '../../server/services/projects.ts'
import { QuantitiesService } from '../../server/services/quantities.ts'
import { closePdfRenderer } from '../../server/services/reports/pdfRenderer.ts'
import { buildDefectsContractorPdfHtml } from '../../server/services/reports/templates.ts'
import { LocalDiskStorageAdapter } from '../../server/storage/localStorage.ts'

const TINY_PNG = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360000000020001e221bc330000000049454e44ae426082',
  'hex',
)
const REAL_PNG = readFileSync(path.resolve('src/assets/association-logo.png'))

const owner = new pg.Pool({ connectionString: process.env.PHASE2_OWNER_URL })
const runtime = new pg.Pool({ connectionString: process.env.PHASE2_RUNTIME_URL })
const storageDir = mkdtempSync(path.join(tmpdir(), 'masajid-phase8-store-'))
const syncDir = mkdtempSync(path.join(tmpdir(), 'masajid-phase8-sync-'))
const storage = new LocalDiskStorageAdapter(storageDir)
const projectService = new ProjectService(runtime)
const fieldService = new FieldService(runtime, storage)
const formsService = new FormsService(runtime)
const quantitiesService = new QuantitiesService(runtime)
const defectsService = new DefectsService(runtime, storage)
const archiveService = new ArchiveService(runtime, storage)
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
  return { id, file, login, password, displayName, cookie }
}

type Account = Awaited<ReturnType<typeof createAccount>>
let supA: Account
let outsiderSup: Account
let unassignedEmp: Account
let projectId: string
let emptyProjectId: string
let visitId: string
let obsId: string
let formSubId: string

beforeAll(async () => {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  origin = 'http://127.0.0.1:' + (server.address() as AddressInfo).port
  server.on('request', createApi(runtime, origin, storage))

  supA = await createAccount('p8-sup-a', 'م. أحمد المرحلة الثامنة', ['supervisor'])
  outsiderSup = await createAccount('p8-sup-out', 'م. قارئ المرحلة الثامنة', ['supervisor'])
  unassignedEmp = await createAccount('p8-emp', 'موظف غير مكلف 8', ['employee'], false)

  projectId = await projectService.create(
    { userId: supA.id },
    { name: 'مشروع ترميم شامل 8', kind: 'independent', mosqueIds: [supA.file], managerIds: [supA.id] },
  )
  emptyProjectId = await projectService.create(
    { userId: supA.id },
    { name: 'مشروع فارغ للأرشفة', kind: 'independent', mosqueIds: [supA.file], managerIds: [supA.id] },
  )

  const v = await fieldService.createVisit({ userId: supA.id }, projectId, {
    occurredAt: '2026-12-11T08:00:00.000Z',
    notes: 'متابعة يومية 8',
    followUpActions: 'إصلاح الرطوبة',
  })
  visitId = v.visit.id
  const obs = await fieldService.createObservation({ userId: supA.id }, projectId, {
    visitId,
    description: 'رطوبة جدار المواضي الشرقية',
    location: 'المواضي الشرقية',
    status: 'open',
  })
  obsId = obs.observation.id

  // Add secret financial cost item to verify Contractor PDF excludes all costs!
  const q = await quantitiesService.createQuantity({ userId: supA.id }, projectId, {
    description: 'بند مالي سري داخلي',
    unit: 'm2',
    quantity: '100',
  })
  await quantitiesService.createCost({ userId: supA.id }, projectId, {
    quantityId: q.quantityItem.id,
    kind: 'estimated',
    directAmount: '98765',
    currency: 'SAR',
  })

  // Seed F16 form with a needs_fix defect
  const catalog: ProjectFormsCatalogResponse = await formsService.listProjectCatalog({ userId: supA.id }, projectId)
  const f16 = catalog.templates.find((t) => t.code === 'F16')!
  const createdForm: FormSubmissionRecord = (
    await formsService.createSubmission({ userId: supA.id }, projectId, {
      templateId: f16.id,
      visitId,
      title: 'فحص سباكة 8',
      status: 'completed',
      payload: {
        contexts: {
          plumbing_zones: [
            { contextKey: 'wc_1', label: 'دورة مياه 1', values: { supply_pipes_ppr: 'needs_fix' } },
          ],
        },
      },
    })
  ).submission
  formSubId = createdForm.id
})

afterAll(async () => {
  await closePdfRenderer()
  server.close()
  await runtime.end()
  await owner.end()
  rmSync(storageDir, { recursive: true, force: true })
  rmSync(syncDir, { recursive: true, force: true })
})

describe('Phase 8 — Watermark, Annotation, Defects Before/After, Signatures, ZIP Archive & PC Sync', () => {
  it('enforces NO hard DELETE on new migration 011 tables for masajid_runtime', async () => {
    for (const table of ['app.defect_resolutions', 'app.user_signatures', 'app.form_signatures', 'app.user_preferences']) {
      await expect(runtime.query(`DELETE FROM ${table}`)).rejects.toThrow()
    }
  })

  it('automatically stamps watermark on real photos, honors user preference toggle, and supports annotated replacement', async () => {
    // 1. Default preference is watermarkEnabled = true -> real 400x400 PNG gets stamped (bytes change!).
    const prefRes = await apiJson('me/preferences', 'GET', supA.cookie)
    expect(prefRes.status).toBe(200)
    expect(((await prefRes.json()) as { watermarkEnabled: boolean }).watermarkEnabled).toBe(true)

    const wmUpload = await fieldService.uploadAttachment(
      { userId: supA.id },
      projectId,
      { visitId, observationId: obsId, originalFilename: 'real-before.png', declaredMediaType: 'image/png' },
      REAL_PNG,
    )
    const wmContent = await fieldService.readAttachmentContent({ userId: supA.id }, wmUpload.attachment.id)
    expect(wmContent.data.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]))).toBe(true)
    expect(wmContent.data.equals(REAL_PNG)).toBe(false) // Watermark bar modified image pixels!

    // 2. Disable watermark via PATCH /api/me/preferences -> upload stays identical byte-for-byte.
    const toggleOff = await apiJson('me/preferences', 'PATCH', supA.cookie, { watermarkEnabled: false })
    expect(toggleOff.status).toBe(200)
    expect(((await toggleOff.json()) as { watermarkEnabled: boolean }).watermarkEnabled).toBe(false)

    const plainUpload = await fieldService.uploadAttachment(
      { userId: supA.id },
      projectId,
      { formSubmissionId: formSubId, formContextKey: 'wc_1', formFieldKey: 'supply_pipes_ppr', originalFilename: 'form-before.png', declaredMediaType: 'image/png' },
      REAL_PNG,
    )
    const plainContent = await fieldService.readAttachmentContent({ userId: supA.id }, plainUpload.attachment.id)
    expect(plainContent.data.equals(REAL_PNG)).toBe(true)

    // 3. Replace with annotated image (watermark: false) archives old photo cleanly.
    const annotated = await fieldService.uploadAttachment(
      { userId: supA.id },
      projectId,
      {
        visitId,
        observationId: obsId,
        replaceAttachmentId: wmUpload.attachment.id,
        watermark: false,
        originalFilename: 'annotated-before.png',
        declaredMediaType: 'image/png',
      },
      TINY_PNG,
    )
    expect(annotated.attachment.id).not.toBe(wmUpload.attachment.id)
    await expect(fieldService.readAttachmentContent({ userId: supA.id }, wmUpload.attachment.id)).rejects.toThrow()

    // Restore watermarkEnabled = true
    await apiJson('me/preferences', 'PATCH', supA.cookie, { watermarkEnabled: true })
  }, 30_000)

  it('aggregates defects from visits & 41 forms, resolves with before/after photos, and generates zero-cost Contractor PDF', async () => {
    const listRes = await apiJson(`projects/${projectId}/defects`, 'GET', supA.cookie)
    expect(listRes.status).toBe(200)
    const list = (await listRes.json()) as ProjectDefectsResponse
    expect(list.openCount).toBe(2)
    expect(list.items.some((i) => i.sourceType === 'observation' && i.sourceBadge === 'زيارة يومية')).toBe(true)
    expect(list.items.some((i) => i.sourceType === 'form_field' && i.sourceBadge.includes('F16'))).toBe(true)

    // Read-only supervisor can read defects (200) but CANNOT resolve (403).
    const readRes = await apiJson(`projects/${projectId}/defects`, 'GET', outsiderSup.cookie)
    expect(readRes.status).toBe(200)
    const denyResolve = await apiJson(`projects/${projectId}/defects/resolve`, 'POST', outsiderSup.cookie, {
      sourceType: 'observation',
      observationId: obsId,
      resolutionNotes: 'محاولة غير مصرح بها',
    })
    expect(denyResolve.status).toBe(403)

    // Unassigned employee denied (ForbiddenError).
    await expect(defectsService.listProjectDefects({ userId: unassignedEmp.id }, projectId)).rejects.toBeInstanceOf(ForbiddenError)

    // Upload AFTER photo for the observation defect and resolve it.
    await fieldService.uploadAttachment(
      { userId: supA.id },
      projectId,
      { visitId, observationId: obsId, photoRole: 'after', watermark: false, originalFilename: 'obs-after.png', declaredMediaType: 'image/png' },
      TINY_PNG,
    )
    const resolveRes = await apiJson(`projects/${projectId}/defects/resolve`, 'POST', supA.cookie, {
      sourceType: 'observation',
      observationId: obsId,
      resolutionNotes: 'تمت إعادة العزل واللياسة بنجاح',
    })
    expect(resolveRes.status).toBe(200)

    const afterList = await defectsService.listProjectDefects({ userId: supA.id }, projectId)
    expect(afterList.openCount).toBe(1)
    expect(afterList.resolvedCount).toBe(1)
    const resolvedObs = afterList.items.find((i) => i.observationId === obsId)!
    expect(resolvedObs.beforePhotos.length).toBeGreaterThanOrEqual(1)
    expect(resolvedObs.afterPhotos.length).toBe(1)
    expect(resolvedObs.resolvedByName).toBe(supA.displayName)

    // Verify Contractor Defects HTML strictly excludes ALL financial/cost data!
    const project = (await projectService.find({ userId: supA.id }, projectId))!
    const contractorHtml = buildDefectsContractorPdfHtml({
      project,
      defects: afterList.items,
      photos: new Map(),
      generatedByName: supA.displayName,
      generatedAtIso: new Date().toISOString(),
    })
    expect(contractorHtml).toContain('تقرير العيوب والملاحظات للمقاول')
    expect(contractorHtml).not.toContain('98765')
    expect(contractorHtml).not.toContain('بند مالي سري داخلي')
    expect(contractorHtml).not.toContain('التكلفة التقديرية')

    // Verify HTTP Contractor PDF endpoint returns valid PDF
    const pdfRes = await fetch(`${origin}/api/projects/${projectId}/reports/defects`, { headers: { Cookie: supA.cookie } })
    expect(pdfRes.status).toBe(200)
    expect(pdfRes.headers.get('content-type')).toBe('application/pdf')
    const pdfBuf = Buffer.from(await pdfRes.arrayBuffer())
    expect(pdfBuf.subarray(0, 5).toString('ascii')).toBe('%PDF-')
  }, 30_000)

  it('manages private saved signatures and drawn form signatures with historical immutability and PDF embedding', async () => {
    // Upload personal saved signature for supA
    const upRes = await fetch(`${origin}/api/me/signature`, {
      method: 'POST',
      headers: {
        Cookie: supA.cookie,
        Origin: origin,
        'X-Masajid-Upload': '1',
        'Content-Type': 'image/png',
        'X-Filename': encodeURIComponent('my-sig.png'),
      },
      body: TINY_PNG,
    })
    expect(upRes.status).toBe(201)

    // Private isolation: outsiderSup has NO saved signature of their own
    const outSig = await apiJson('me/signature', 'GET', outsiderSup.cookie)
    expect(((await outSig.json()) as { signature: unknown }).signature).toBeNull()

    // Apply saved signature to F16 form
    const applyRes = await apiJson(`projects/${projectId}/forms/submissions/${formSubId}/signatures/apply-saved`, 'POST', supA.cookie, {
      signerRole: 'supervisor',
    })
    expect(applyRes.status).toBe(201)
    const savedApplied = (await applyRes.json()) as FormSignatureRecord

    // Add finger-drawn contractor signature
    const drawRes = await fetch(`${origin}/api/projects/${projectId}/forms/submissions/${formSubId}/signatures/draw`, {
      method: 'POST',
      headers: {
        Cookie: supA.cookie,
        Origin: origin,
        'X-Masajid-Upload': '1',
        'Content-Type': 'image/png',
        'X-Signer-Role': 'contractor',
        'X-Signer-Name': encodeURIComponent('مقاول السباكة'),
      },
      body: TINY_PNG,
    })
    expect(drawRes.status).toBe(201)

    // Read-only supervisor cannot sign (403)
    const denySign = await apiJson(`projects/${projectId}/forms/submissions/${formSubId}/signatures/apply-saved`, 'POST', outsiderSup.cookie, {})
    expect(denySign.status).toBe(403)

    // Archive supA's personal saved signature -> historical form signature snapshot MUST remain intact!
    const archPersonal = await apiJson('me/signature/archive', 'POST', supA.cookie, {})
    expect(archPersonal.status).toBe(204)
    const formSigBin = await fetch(
      `${origin}/api/projects/${projectId}/forms/submissions/${formSubId}/signatures/${savedApplied.id}/content`,
      { headers: { Cookie: outsiderSup.cookie } },
    )
    expect(formSigBin.status).toBe(200)

    // Export signed F16 PDF -> valid PDF with IBM Plex Sans Arabic & embedded signatures
    const formPdfRes = await fetch(`${origin}/api/projects/${projectId}/reports/forms/${formSubId}?format=pdf`, {
      headers: { Cookie: supA.cookie },
    })
    expect(formPdfRes.status).toBe(200)
    const buf = Buffer.from(await formPdfRes.arrayBuffer())
    expect(buf.subarray(0, 5).toString('ascii')).toBe('%PDF-')
    expect(buf.length).toBeGreaterThan(20000)
  }, 30_000)

  it('generates valid UTF-8 project archive.zip (Python zipfile verified) and runs incremental PC sync CLI cleanly', async () => {
    // 1. Archive ZIP for populated project + edge case empty project + RLS check
    await expect(archiveService.exportProjectArchiveZip({ userId: unassignedEmp.id }, projectId)).rejects.toBeInstanceOf(ForbiddenError)

    const zipRes = await fetch(`${origin}/api/projects/${projectId}/archive.zip`, { headers: { Cookie: supA.cookie } })
    expect(zipRes.status).toBe(200)
    expect(zipRes.headers.get('content-type')).toBe('application/zip')
    const zipBuf = Buffer.from(await zipRes.arrayBuffer())
    expect(zipBuf.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04]))).toBe(true)

    const zipFile = path.join(syncDir, 'test-archive.zip')
    writeFileSync(zipFile, zipBuf)

    // Verify ZIP integrity, UTF-8 Arabic folder structure, valid manifest.json, and embedded PDF/XLSX via Python zipfile!
    const pyCheck = execFileSync(
      'python3',
      [
        '-c',
        `
import zipfile, json, sys
with zipfile.ZipFile(sys.argv[1], 'r') as z:
    assert z.testzip() is None, 'ZIP CRC failed'
    names = z.namelist()
    assert '00-ملخص-المشروع/manifest.json' in names, names
    assert '00-ملخص-المشروع/التقرير-الشامل-للمشروع.pdf' in names
    assert '01-المتابعة-اليومية/تقرير-الزيارات-والمتابعة.pdf' in names
    assert any(n.startswith('02-الاستمارات-الهندسية/F16-') and n.endswith('.pdf') for n in names)
    assert '03-المقاسات-والتكاليف/تقرير-الكميات-والتكاليف.xlsx' in names
    assert '04-العيوب-والملاحظات-المفتوحة/تقرير-العيوب-للمقاول.pdf' in names
    assert any(n.startswith('05-الصور-والمرفقات/') for n in names)
    manifest = json.loads(z.read('00-ملخص-المشروع/manifest.json').decode('utf-8'))
    assert manifest['organization'] == 'جمعية عمارة بيوت الله'
    assert len(manifest['files']) >= 9
    print('OK', len(names))
`,
        zipFile,
      ],
      { encoding: 'utf8' },
    )
    expect(pyCheck.trim().startsWith('OK')).toBe(true)

    // Empty project edge case zips cleanly without errors
    const emptyZipRes = await fetch(`${origin}/api/projects/${emptyProjectId}/archive.zip`, { headers: { Cookie: supA.cookie } })
    expect(emptyZipRes.status).toBe(200)

    // 2. Incremental PC Sync CLI (scripts/local/sync-pc.mjs) Round 1 -> downloads all; Round 2 -> skips ALL unchanged!
    const pcFolder = path.join(syncDir, 'pc-out')
    const cliArgs = [
      path.resolve('scripts/local/sync-pc.mjs'),
      '--url', origin,
      '--dir', pcFolder,
      '--login', supA.login,
      '--password', supA.password,
      '--scope', 'assigned',
    ]
    const { stdout: out1 } = await execFileAsync(process.execPath, cliArgs, { encoding: 'utf8' })
    expect(out1).toContain('2 مشروع')
    expect(out1).toContain('إخفاقات: 0')
    expect(existsSync(path.join(pcFolder, '.masajid-sync-state.json'))).toBe(true)

    const { stdout: out2 } = await execFileAsync(process.execPath, cliArgs, { encoding: 'utf8' })
    expect(out2).toContain('تم تنزيل 0 ملف جديد/محدّث')
    expect(out2).toContain('إخفاقات: 0')
  }, 60_000)
})
