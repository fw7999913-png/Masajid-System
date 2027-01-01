// Server-side Rafid Export Service:
// - Builds UTF-8 ZIP bundles with numbered section folders (01_اللياسة/, 02_الكهرباء/),
//   date-prefixed filenames (YYYY-MM-DD_القسم_01.jpg), UTF-8 BOM summary text,
//   duplicate vs primary_only shared photo modes, and 100% internal ("داخلي") exclusion.
// - Builds Official A4 Arabic RTL pictorial PDF reports (4 large crisp photos per page per section)
//   with جمعية عمارة بيوت الله header, project name, date range, section notes, and 100% internal exclusion.
import type { Pool } from 'pg'
import {
  buildRafidBasketPlan,
  buildUtf8ZipBytes,
  resolveVisitSortingSummary,
  sanitizeFolderOrFileSegment,
  type RafidBasketPlan,
  type SharedPhotoMode,
  type Utf8ZipEntry,
} from '../../shared/rafidSorting.ts'
import { inputObject, uuid, ValidationError } from '../contracts/validation.ts'
import { withActor, type TrustedSession } from '../data/session.ts'
import { ForbiddenError } from '../domain/authorization.ts'
import { NotFoundError } from '../domain/errors.ts'
import type { StorageAdapter } from '../storage/storageAdapter.ts'
import type { FieldService } from './field.ts'
import {
  escapeHtml,
  formatSaudiDateTimeServer,
  getEmbeddedPdfAssets,
  renderHtmlToPdf,
} from './reports/pdfRenderer.ts'

export interface RafidExportRequest {
  visitIds: string[]
  sharedMode: SharedPhotoMode
  starredOnly: boolean
  onlySectionId?: string
  customLabels?: Record<string, string>
}

export function parseRafidExportRequest(input: unknown): RafidExportRequest {
  const obj = inputObject(input, ['visitIds', 'sharedMode', 'starredOnly', 'onlySectionId', 'customLabels'])
  if (!Array.isArray(obj.visitIds) || obj.visitIds.length === 0 || obj.visitIds.length > 100) {
    throw new ValidationError('visitIds: expected non-empty array of up to 100 visit IDs')
  }
  const visitIds = Array.from(new Set(obj.visitIds.map((v, idx) => uuid(v, `visitIds[${idx}]`))))
  const sharedMode: SharedPhotoMode =
    obj.sharedMode === 'primary_only' ? 'primary_only' : 'duplicate'
  const starredOnly = Boolean(obj.starredOnly)
  const onlySectionId =
    typeof obj.onlySectionId === 'string' && obj.onlySectionId.trim()
      ? obj.onlySectionId.trim().slice(0, 64)
      : undefined
  const customLabels: Record<string, string> = {}
  if (obj.customLabels && typeof obj.customLabels === 'object' && !Array.isArray(obj.customLabels)) {
    for (const [k, v] of Object.entries(obj.customLabels as Record<string, unknown>)) {
      if (typeof v === 'string' && k.trim() && v.trim()) {
        customLabels[k.trim().slice(0, 64)] = v.trim().slice(0, 80)
      }
    }
  }
  return { visitIds, sharedMode, starredOnly, onlySectionId, customLabels }
}

/**
 * Pure HTML builder for the Official A4 Rafid Pictorial Report (4 large photos per page per section).
 * Exported separately so unit tests can inspect exact HTML structure and verify 100% internal exclusion.
 */
export function buildRafidPictorialPdfHtml(options: {
  mosqueName: string
  projectName: string
  generatedByName: string
  generatedAtIso: string
  plan: RafidBasketPlan
  photoDataUris: ReadonlyMap<string, string>
}): string {
  const assets = getEmbeddedPdfAssets()
  const { plan } = options

  const pagesHtml: string[] = []

  const headerBlock = `
    <header class="rpt-header">
      <div class="rpt-brand">
        <img class="rpt-logo" src="${assets.logoDataUri}" alt="شعار جمعية عمارة بيوت الله" />
        <div class="rpt-brand-text">
          <div class="rpt-org">جمعية عمارة بيوت الله</div>
          <div class="rpt-title">تقرير المتابعة الميدانية المصوّر — حزمة رافد</div>
        </div>
      </div>
      <div class="rpt-meta-box">
        <div><strong>المشروع:</strong> ${escapeHtml(options.mosqueName || options.projectName)}</div>
        <div><strong>الفترة الزمنية:</strong> <span dir="ltr" style="unicode-bidi:isolate;">${escapeHtml(plan.dateRangeLabel)}</span></div>
        <div><strong>الزيارات المشمولة:</strong> ${plan.selectedVisitIds.length} · <strong>الصور:</strong> ${plan.totalExportFiles}</div>
      </div>
    </header>
  `

  if (plan.folders.length === 0) {
    pagesHtml.push(`
      <section class="rpt-page">
        ${headerBlock}
        <div class="rpt-empty">لا توجد صور أو ملاحظات مصنّفة لرافد ضمن الزيارات المحددة.</div>
        <footer class="rpt-footer">
          <span>أُعد بواسطة: ${escapeHtml(options.generatedByName)}</span>
          <span>${escapeHtml(formatSaudiDateTimeServer(options.generatedAtIso))}</span>
        </footer>
      </section>
    `)
  } else {
    for (const folder of plan.folders) {
      const chunks: Array<typeof folder.photos> = []
      if (folder.photos.length === 0) {
        chunks.push([])
      } else {
        for (let i = 0; i < folder.photos.length; i += 4) {
          chunks.push(folder.photos.slice(i, i + 4))
        }
      }

      chunks.forEach((chunk, chunkIdx) => {
        const notesHtml =
          folder.mergedNotes.length > 0
            ? `<div class="rpt-sec-notes">${folder.mergedNotes.map((line) => `<div class="rpt-note-line">• ${escapeHtml(line)}</div>`).join('')}</div>`
            : `<div class="rpt-sec-notes"><div class="rpt-note-line">• تمت متابعة أعمال ${escapeHtml(folder.sectionLabel)} وتوثيقها ميدانيًا.</div></div>`

        const cardsHtml = chunk
          .map((item) => {
            const uri = options.photoDataUris.get(item.photo.attachment.id)
            const caption = item.photo.voiceNote || item.photo.visitReason || folder.sectionLabel
            return `
              <figure class="rpt-photo-card">
                <div class="rpt-photo-frame">
                  ${uri ? `<img src="${uri}" alt="${escapeHtml(folder.sectionLabel)}" />` : '<div class="rpt-photo-missing">تعذّر تحميل الصورة</div>'}
                  <span class="rpt-photo-date" dir="ltr">${escapeHtml(item.photo.visitDateYmd)}</span>
                </div>
                <figcaption class="rpt-photo-cap">
                  <strong>${escapeHtml(folder.sectionLabel)}</strong>
                  <span>${escapeHtml(caption)}</span>
                </figcaption>
              </figure>
            `
          })
          .join('')

        const pageCounterLabel =
          chunks.length > 1 ? ` (الجزء ${chunkIdx + 1} من ${chunks.length})` : ''

        pagesHtml.push(`
          <section class="rpt-page">
            ${headerBlock}
            <div class="rpt-sec-bar">
              <h2>${escapeHtml(folder.sectionLabel)}${escapeHtml(pageCounterLabel)}</h2>
              <span class="rpt-sec-pill">${folder.photos.length} صور في القسم</span>
            </div>
            ${chunkIdx === 0 ? notesHtml : ''}
            ${chunk.length > 0 ? `<div class="rpt-photo-grid">${cardsHtml}</div>` : '<div class="rpt-empty">قسم بملاحظات نصية بدون صور مرفقة.</div>'}
            <footer class="rpt-footer">
              <span>جمعية عمارة بيوت الله — نظام مساجد | أُعد بواسطة: ${escapeHtml(options.generatedByName)}</span>
              <span>${escapeHtml(formatSaudiDateTimeServer(options.generatedAtIso))}</span>
            </footer>
          </section>
        `)
      })
    }
  }

  return `<!doctype html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8" />
<style>
  @font-face {
    font-family: 'IBM Plex Sans Arabic';
    src: url(data:font/ttf;base64,${assets.fontRegularB64}) format('truetype');
    font-weight: 400;
    font-style: normal;
  }
  @font-face {
    font-family: 'IBM Plex Sans Arabic';
    src: url(data:font/ttf;base64,${assets.fontBoldB64}) format('truetype');
    font-weight: 700;
    font-style: normal;
  }
  @page { size: A4 portrait; margin: 10mm; }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    font-family: 'IBM Plex Sans Arabic', sans-serif;
    color: #11241d;
    background: #ffffff;
    direction: rtl;
  }
  .rpt-page {
    page-break-after: always;
    display: flex;
    flex-direction: column;
    min-height: 268mm;
  }
  .rpt-page:last-child { page-break-after: auto; }
  .rpt-header {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 14px;
    padding: 12px 16px;
    border-radius: 16px;
    background: #f8f5ee;
    border: 1.5px solid #d5e5dd;
    margin-bottom: 12px;
  }
  .rpt-brand { display: flex; align-items: center; gap: 12px; }
  .rpt-logo { width: 52px; height: 52px; object-fit: contain; border-radius: 10px; background: #fff; padding: 4px; }
  .rpt-org { font-size: 13px; font-weight: 700; color: #134e3a; }
  .rpt-title { font-size: 16px; font-weight: 700; color: #11241d; margin-top: 2px; }
  .rpt-meta-box {
    font-size: 11.5px;
    line-height: 1.6;
    color: #2d423a;
    text-align: right;
    background: #ffffff;
    padding: 8px 12px;
    border-radius: 12px;
    border: 1px solid #e2e9e6;
  }
  .rpt-sec-bar {
    display: flex;
    justify-content: space-between;
    align-items: center;
    padding: 8px 14px;
    border-radius: 12px;
    background: #134e3a;
    color: #ffffff;
    margin-bottom: 10px;
  }
  .rpt-sec-bar h2 { margin: 0; font-size: 15px; font-weight: 700; }
  .rpt-sec-pill {
    background: #e6f4ee;
    color: #134e3a;
    font-size: 11px;
    font-weight: 700;
    padding: 3px 10px;
    border-radius: 999px;
  }
  .rpt-sec-notes {
    background: #e6f4ee;
    border: 1px solid #c3dfd2;
    border-radius: 12px;
    padding: 9px 14px;
    margin-bottom: 12px;
    font-size: 12px;
    line-height: 1.6;
    color: #134e3a;
  }
  .rpt-note-line { margin-bottom: 2px; }
  .rpt-photo-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 12px;
    flex: 1 1 auto;
    align-content: start;
  }
  .rpt-photo-card {
    margin: 0;
    border: 1px solid #dce5e1;
    border-radius: 14px;
    overflow: hidden;
    background: #ffffff;
    display: flex;
    flex-direction: column;
  }
  .rpt-photo-frame {
    position: relative;
    width: 100%;
    height: 82mm;
    background: #f1f5f3;
    overflow: hidden;
  }
  .rpt-photo-frame img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    display: block;
  }
  .rpt-photo-missing {
    width: 100%;
    height: 100%;
    display: flex;
    align-items: center;
    justify-content: center;
    color: #64748b;
    font-size: 12px;
  }
  .rpt-photo-date {
    position: absolute;
    bottom: 8px;
    left: 8px;
    background: rgba(17, 36, 29, 0.82);
    color: #ffffff;
    font-size: 10.5px;
    font-weight: 700;
    padding: 3px 9px;
    border-radius: 999px;
  }
  .rpt-photo-cap {
    padding: 8px 12px;
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 8px;
    font-size: 11px;
    color: #334155;
    border-top: 1px solid #edf2f0;
  }
  .rpt-photo-cap strong { color: #134e3a; font-size: 11.5px; }
  .rpt-empty {
    padding: 30px;
    text-align: center;
    border-radius: 14px;
    background: #f8f5ee;
    color: #5a6d65;
    font-size: 13px;
  }
  .rpt-footer {
    margin-top: auto;
    padding-top: 10px;
    border-top: 1px solid #e2e8e5;
    display: flex;
    justify-content: space-between;
    font-size: 10px;
    color: #5a6d65;
  }
</style>
</head>
<body>
${pagesHtml.join('\n')}
</body>
</html>`
}

export class RafidExportService {
  private readonly pool: Pool
  private readonly field: FieldService
  private readonly storage: StorageAdapter

  constructor(pool: Pool, field: FieldService, storage: StorageAdapter) {
    this.pool = pool
    this.field = field
    this.storage = storage
  }

  private async loadProjectAndPlan(
    session: TrustedSession,
    projectId: string,
    req: RafidExportRequest,
  ): Promise<{
    mosqueName: string
    projectName: string
    actorName: string
    plan: RafidBasketPlan
    storageKeys: Map<string, { storageKey: string; mediaType: string }>
  }> {
    const pid = uuid(projectId, 'projectId')
    const meta = await withActor(this.pool, session, async (db) => {
      const access = await db.query<{ exists: boolean; allowed: boolean }>(
        'SELECT EXISTS(SELECT 1 FROM app.projects WHERE id=$1) AS exists, internal.can_read($1) AS allowed',
        [pid],
      )
      if (!access.rows[0]?.allowed) {
        if (access.rows[0]?.exists) throw new ForbiddenError('Permission denied')
        throw new NotFoundError('Project not found')
      }

      const projRow = await db.query<{ projectName: string; mosqueName: string; actorName: string }>(
        `SELECT p.name AS "projectName",
                COALESCE(
                  (SELECT mf.name FROM app.project_mosque_links pml
                   JOIN app.mosque_files mf ON mf.id = pml.mosque_file_id
                   WHERE pml.project_id = p.id
                   ORDER BY mf.created_at ASC
                   LIMIT 1),
                  p.name
                ) AS "mosqueName",
                COALESCE((SELECT u.display_name FROM app.users u WHERE u.id = internal.actor()), 'موظف التوثيق') AS "actorName"
         FROM app.projects p WHERE p.id = $1`,
        [pid],
      )

      const attRows = await db.query<{ id: string; storageKey: string; mediaType: string }>(
        `SELECT id, storage_key AS "storageKey", media_type AS "mediaType"
         FROM app.attachments
         WHERE project_id = $1 AND archived_at IS NULL AND scope_type IN ('visit', 'observation')`,
        [pid],
      )

      const storageKeys = new Map<string, { storageKey: string; mediaType: string }>()
      for (const r of attRows.rows) storageKeys.set(r.id, { storageKey: r.storageKey, mediaType: r.mediaType })

      return {
        projectName: projRow.rows[0]?.projectName ?? 'مشروع',
        mosqueName: projRow.rows[0]?.mosqueName ?? 'مسجد',
        actorName: projRow.rows[0]?.actorName ?? 'موظف التوثيق',
        storageKeys,
      }
    })

    const visits = await this.field.listVisits(session, pid)
    const customLabelMap = new Map(Object.entries(req.customLabels ?? {}))
    const summaries = visits.map((v) => resolveVisitSortingSummary(v, customLabelMap))
    const plan = buildRafidBasketPlan({
      mosqueName: meta.mosqueName || meta.projectName,
      visitSummaries: summaries,
      selectedVisitIds: req.visitIds,
      sharedMode: req.sharedMode,
      starredOnly: req.starredOnly,
      onlySectionId: req.onlySectionId,
      customLabelMap,
    })

    return {
      mosqueName: meta.mosqueName,
      projectName: meta.projectName,
      actorName: meta.actorName,
      plan,
      storageKeys: meta.storageKeys,
    }
  }

  async exportZip(
    session: TrustedSession,
    projectId: string,
    input: unknown,
  ): Promise<{ filename: string; data: Buffer; exportedFiles: number; exportedSections: number }> {
    const req = parseRafidExportRequest(input)
    const { mosqueName, projectName, plan, storageKeys } = await this.loadProjectAndPlan(
      session,
      projectId,
      req,
    )

    const entries: Utf8ZipEntry[] = []
    const encoder = new TextEncoder()
    entries.push({
      path: 'نصوص_تقارير_رافد.txt',
      data: encoder.encode(`\uFEFF${plan.mergedSummaryText}\r\n`),
    })

    const bytesCache = new Map<string, Uint8Array>()
    let exportedFiles = 0

    for (const folder of plan.folders) {
      for (const item of folder.photos) {
        const attId = item.photo.attachment.id
        let bytes = bytesCache.get(attId)
        if (!bytes) {
          const info = storageKeys.get(attId)
          if (!info) continue
          const buf = await this.storage.get(info.storageKey)
          if (!buf) continue
          bytes = new Uint8Array(buf)
          bytesCache.set(attId, bytes)
        }
        entries.push({
          path: `${folder.folderName}/${item.fileName}`,
          data: bytes,
        })
        exportedFiles += 1
      }
    }

    const zipBytes = buildUtf8ZipBytes(entries)
    const safeMosque = sanitizeFolderOrFileSegment(mosqueName || projectName).slice(0, 32)
    const safeRange = sanitizeFolderOrFileSegment(plan.dateRangeLabel).slice(0, 28)
    return {
      filename: `حزمة_رافد_${safeMosque}_${safeRange}.zip`,
      data: Buffer.from(zipBytes),
      exportedFiles,
      exportedSections: plan.folders.length,
    }
  }

  async exportPdf(
    session: TrustedSession,
    projectId: string,
    input: unknown,
  ): Promise<{ filename: string; data: Buffer }> {
    const req = parseRafidExportRequest(input)
    const { mosqueName, projectName, actorName, plan, storageKeys } = await this.loadProjectAndPlan(
      session,
      projectId,
      req,
    )

    const photoDataUris = new Map<string, string>()
    for (const folder of plan.folders) {
      for (const item of folder.photos) {
        const attId = item.photo.attachment.id
        if (photoDataUris.has(attId)) continue
        const info = storageKeys.get(attId)
        if (!info) continue
        const buf = await this.storage.get(info.storageKey)
        if (!buf) continue
        photoDataUris.set(attId, `data:${info.mediaType};base64,${buf.toString('base64')}`)
      }
    }

    const html = buildRafidPictorialPdfHtml({
      mosqueName,
      projectName,
      generatedByName: actorName,
      generatedAtIso: new Date().toISOString(),
      plan,
      photoDataUris,
    })

    const pdfBuffer = await renderHtmlToPdf(html)
    const safeMosque = sanitizeFolderOrFileSegment(mosqueName || projectName).slice(0, 32)
    const safeRange = sanitizeFolderOrFileSegment(plan.dateRangeLabel).slice(0, 28)
    return {
      filename: `تقرير_رافد_المصوّر_${safeMosque}_${safeRange}.pdf`,
      data: pdfBuffer,
    }
  }
}
