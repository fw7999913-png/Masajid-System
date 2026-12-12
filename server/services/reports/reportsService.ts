// RLS-enforced official report generation service (PDF & Excel) for Phase 7.
// All reads execute under the authenticated actor via PostgreSQL RLS (internal.can_read(project_id)).
import type { Pool } from 'pg'
import type { AttachmentRecord } from '../../../shared/field.ts'
import { signerRoleLabels } from '../../../shared/signatures.ts'
import { uuid, ValidationError } from '../../contracts/validation.ts'
import { withActor, type TrustedSession } from '../../data/session.ts'
import { ForbiddenError } from '../../domain/authorization.ts'
import { NotFoundError } from '../../domain/errors.ts'
import type { StorageAdapter } from '../../storage/storageAdapter.ts'
import { DefectsService } from '../defects.ts'
import { FieldService } from '../field.ts'
import { FormsService } from '../forms.ts'
import { ProjectService } from '../projects.ts'
import { QuantitiesService } from '../quantities.ts'
import { SignaturesService } from '../signatures.ts'
import { formatSaudiDateOnly, renderHtmlToPdf, type EmbeddedSignatureBox } from './pdfRenderer.ts'
import {
  buildCostsReportPdfHtml,
  buildCostsReportXlsxSheets,
  buildDefectsContractorPdfHtml,
  buildExecutiveSummaryPdfHtml,
  buildExecutiveSummaryXlsxSheets,
  buildFormSubmissionPdfHtml,
  buildFormSubmissionXlsxSheets,
  buildVisitsReportPdfHtml,
  buildVisitsReportXlsxSheets,
  type EmbeddedPhoto,
} from './templates.ts'
import { buildXlsxWorkbook } from './xlsxBuilder.ts'

export type ReportFormat = 'pdf' | 'xlsx'

export interface GeneratedReport {
  buffer: Buffer
  contentType: string
  filename: string
  asciiFilename: string
}

const PDF_MIME = 'application/pdf'
const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
const datePattern = /^\d{4}-\d{2}-\d{2}$/

export function parseReportFormat(raw: string | null | undefined): ReportFormat {
  if (raw === 'pdf' || raw === 'xlsx') return raw
  throw new ValidationError('format: expected pdf or xlsx')
}

export class ReportsService {
  private readonly pool: Pool
  private readonly projects: ProjectService
  private readonly field: FieldService
  private readonly quantities: QuantitiesService
  private readonly forms: FormsService
  private readonly defects: DefectsService
  private readonly signatures: SignaturesService

  constructor(pool: Pool, storage: StorageAdapter) {
    this.pool = pool
    this.projects = new ProjectService(pool)
    this.field = new FieldService(pool, storage)
    this.quantities = new QuantitiesService(pool)
    this.forms = new FormsService(pool)
    this.defects = new DefectsService(pool, storage)
    this.signatures = new SignaturesService(pool, storage)
  }

  private async resolveActorAndProject(session: TrustedSession, projectId: string) {
    const pid = uuid(projectId, 'projectId')
    const meta = await withActor(this.pool, session, async (db) => {
      const check = await db.query<{ allowed: boolean; actorName: string }>(
        `SELECT internal.can_read($1) AS allowed,
                COALESCE((SELECT display_name FROM app.users WHERE id=internal.actor()), 'مستخدم') AS "actorName"`,
        [pid],
      )
      return check.rows[0]
    })
    if (!meta?.allowed) {
      throw new ForbiddenError('Permission denied')
    }
    const project = await this.projects.find(session, pid)
    if (!project) throw new NotFoundError('Project not found')
    return { pid, project, actorName: meta.actorName }
  }

  private async loadEmbeddedPhotos(
    session: TrustedSession,
    attachments: readonly AttachmentRecord[],
  ): Promise<Map<string, EmbeddedPhoto>> {
    const map = new Map<string, EmbeddedPhoto>()
    for (const att of attachments) {
      if (map.has(att.id)) continue
      try {
        const content = await this.field.readAttachmentContent(session, att.id)
        map.set(att.id, {
          attachment: att,
          dataUri: `data:${content.mediaType};base64,${content.data.toString('base64')}`,
        })
      } catch {
        map.set(att.id, { attachment: att, dataUri: null })
      }
    }
    return map
  }

  async exportFormSubmission(
    session: TrustedSession,
    projectId: string,
    submissionId: string,
    format: ReportFormat,
  ): Promise<GeneratedReport> {
    const { pid, project, actorName } = await this.resolveActorAndProject(session, projectId)
    const sid = uuid(submissionId, 'submissionId')
    const submission = await this.forms.getSubmission(session, pid, sid)
    const templateDetail = await this.forms.getTemplateDetail(session, pid, submission.templateId)
    const generatedAtIso = new Date().toISOString()

    const photos = format === 'pdf' ? await this.loadEmbeddedPhotos(session, submission.attachments) : new Map<string, EmbeddedPhoto>()
    let embeddedSignatures: EmbeddedSignatureBox[] | undefined
    if (format === 'pdf') {
      const sigRows = await this.signatures.listFormSignatures(session, pid, sid)
      if (sigRows.length > 0) {
        embeddedSignatures = []
        for (const sig of sigRows) {
          let dataUri: string | null
          try {
            const bin = await this.signatures.readFormSignatureContent(session, pid, sid, sig.id)
            dataUri = `data:${bin.mediaType};base64,${bin.data.toString('base64')}`
          } catch {
            dataUri = null
          }
          embeddedSignatures.push({
            signerRoleLabel: signerRoleLabels[sig.signerRole] ?? sig.signerRole,
            signerName: sig.signerName,
            signerTitle: sig.signerTitle || undefined,
            signedAtIso: sig.createdAt,
            dataUri,
          })
        }
      }
    }

    const input = {
      project,
      submission,
      customization: templateDetail.customization,
      photos,
      embeddedSignatures,
      generatedByName: actorName,
      generatedAtIso,
    }

    const shortCode = submission.templateCode
    if (format === 'pdf') {
      const html = buildFormSubmissionPdfHtml(input)
      const buffer = await renderHtmlToPdf(html)
      return {
        buffer,
        contentType: PDF_MIME,
        filename: `استمارة-${shortCode}-${project.id.slice(0, 8)}.pdf`,
        asciiFilename: `form-${shortCode}-${project.id.slice(0, 8)}.pdf`,
      }
    }

    const sheets = buildFormSubmissionXlsxSheets(input)
    return {
      buffer: buildXlsxWorkbook(sheets),
      contentType: XLSX_MIME,
      filename: `استمارة-${shortCode}-${project.id.slice(0, 8)}.xlsx`,
      asciiFilename: `form-${shortCode}-${project.id.slice(0, 8)}.xlsx`,
    }
  }

  async exportVisitsReport(
    session: TrustedSession,
    projectId: string,
    format: ReportFormat,
    options: { visitId?: string; fromDate?: string; toDate?: string; includePhotos?: boolean } = {},
  ): Promise<GeneratedReport> {
    const { pid, project, actorName } = await this.resolveActorAndProject(session, projectId)
    const visitId = options.visitId ? uuid(options.visitId, 'visitId') : undefined
    const fromDate = options.fromDate?.trim() || undefined
    const toDate = options.toDate?.trim() || undefined
    if (fromDate && !datePattern.test(fromDate)) throw new ValidationError('fromDate: expected YYYY-MM-DD')
    if (toDate && !datePattern.test(toDate)) throw new ValidationError('toDate: expected YYYY-MM-DD')
    if (fromDate && toDate && fromDate > toDate) throw new ValidationError('fromDate must be before toDate')

    const allVisits = await this.field.listVisits(session, pid)
    const filtered = allVisits.filter((v) => {
      if (visitId && v.id !== visitId) return false
      const saudiDay = formatSaudiDateOnly(v.occurredAt)
      if (fromDate && saudiDay < fromDate) return false
      if (toDate && saudiDay > toDate) return false
      return true
    })

    const filterLabel = visitId
      ? 'تقرير زيارة ميدانية محددة'
      : fromDate || toDate
        ? `الفترة: من ${fromDate ?? 'البداية'} إلى ${toDate ?? 'اليوم'}`
        : 'جميع الزيارات والمتابعات اليومية المسجلة'

    const includePhotos = options.includePhotos !== false
    let photos = new Map<string, EmbeddedPhoto>()
    if (format === 'pdf' && includePhotos) {
      const allAtts: AttachmentRecord[] = []
      for (const v of filtered) {
        allAtts.push(...v.attachments)
        for (const obs of v.observations) allAtts.push(...obs.attachments)
      }
      photos = await this.loadEmbeddedPhotos(session, allAtts)
    }

    const generatedAtIso = new Date().toISOString()
    const input = {
      project,
      visits: filtered,
      photos,
      filterLabel,
      generatedByName: actorName,
      generatedAtIso,
    }

    if (format === 'pdf') {
      const html = buildVisitsReportPdfHtml(input)
      return {
        buffer: await renderHtmlToPdf(html),
        contentType: PDF_MIME,
        filename: `تقرير-الزيارات-والمتابعة-${project.id.slice(0, 8)}.pdf`,
        asciiFilename: `visits-report-${project.id.slice(0, 8)}.pdf`,
      }
    }

    return {
      buffer: buildXlsxWorkbook(buildVisitsReportXlsxSheets(input)),
      contentType: XLSX_MIME,
      filename: `تقرير-الزيارات-والمتابعة-${project.id.slice(0, 8)}.xlsx`,
      asciiFilename: `visits-report-${project.id.slice(0, 8)}.xlsx`,
    }
  }

  async exportCostsReport(
    session: TrustedSession,
    projectId: string,
    format: ReportFormat,
  ): Promise<GeneratedReport> {
    const { pid, project, actorName } = await this.resolveActorAndProject(session, projectId)
    const [measurements, quantities, costs] = await Promise.all([
      this.quantities.listMeasurements(session, pid),
      this.quantities.listQuantities(session, pid),
      this.quantities.listCosts(session, pid),
    ])

    const generatedAtIso = new Date().toISOString()
    const input = {
      project,
      measurements,
      quantities,
      costs,
      generatedByName: actorName,
      generatedAtIso,
    }

    if (format === 'pdf') {
      const html = buildCostsReportPdfHtml(input)
      return {
        buffer: await renderHtmlToPdf(html),
        contentType: PDF_MIME,
        filename: `تقرير-الكميات-والتكاليف-${project.id.slice(0, 8)}.pdf`,
        asciiFilename: `costs-report-${project.id.slice(0, 8)}.pdf`,
      }
    }

    return {
      buffer: buildXlsxWorkbook(buildCostsReportXlsxSheets(input)),
      contentType: XLSX_MIME,
      filename: `تقرير-الكميات-والتكاليف-${project.id.slice(0, 8)}.xlsx`,
      asciiFilename: `costs-report-${project.id.slice(0, 8)}.xlsx`,
    }
  }

  async exportExecutiveSummary(
    session: TrustedSession,
    projectId: string,
    format: ReportFormat,
  ): Promise<GeneratedReport> {
    const { pid, project, actorName } = await this.resolveActorAndProject(session, projectId)
    const [visits, observations, formsCatalog, quantities, costs] = await Promise.all([
      this.field.listVisits(session, pid),
      this.field.listObservations(session, pid),
      this.forms.listProjectCatalog(session, pid),
      this.quantities.listQuantities(session, pid),
      this.quantities.listCosts(session, pid),
    ])

    const generatedAtIso = new Date().toISOString()
    const input = {
      project,
      visits,
      observations,
      formsCatalog,
      quantities,
      costs,
      generatedByName: actorName,
      generatedAtIso,
    }

    if (format === 'pdf') {
      const html = buildExecutiveSummaryPdfHtml(input)
      return {
        buffer: await renderHtmlToPdf(html),
        contentType: PDF_MIME,
        filename: `التقرير-الشامل-للمشروع-${project.id.slice(0, 8)}.pdf`,
        asciiFilename: `executive-summary-${project.id.slice(0, 8)}.pdf`,
      }
    }

    return {
      buffer: buildXlsxWorkbook(buildExecutiveSummaryXlsxSheets(input)),
      contentType: XLSX_MIME,
      filename: `التقرير-الشامل-للمشروع-${project.id.slice(0, 8)}.xlsx`,
      asciiFilename: `executive-summary-${project.id.slice(0, 8)}.xlsx`,
    }
  }

  async exportContractorDefectsPdf(
    session: TrustedSession,
    projectId: string,
    options: { onlyOpen?: boolean } = {},
  ): Promise<GeneratedReport> {
    const { pid, project, actorName } = await this.resolveActorAndProject(session, projectId)
    const defectsRes = await this.defects.listProjectDefects(session, pid)
    const targetList = options.onlyOpen ? defectsRes.items.filter((d) => d.status === 'open') : defectsRes.items
    const allAtts: AttachmentRecord[] = []
    for (const d of targetList) {
      allAtts.push(...d.beforePhotos, ...d.afterPhotos)
    }
    const photos = await this.loadEmbeddedPhotos(session, allAtts)
    const html = buildDefectsContractorPdfHtml({
      project,
      defects: targetList,
      photos,
      onlyOpen: options.onlyOpen,
      generatedByName: actorName,
      generatedAtIso: new Date().toISOString(),
    })
    return {
      buffer: await renderHtmlToPdf(html),
      contentType: PDF_MIME,
      filename: `تقرير-العيوب-للمقاول-${project.id.slice(0, 8)}.pdf`,
      asciiFilename: `contractor-defects-${project.id.slice(0, 8)}.pdf`,
    }
  }
}
