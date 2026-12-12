// Phase 8: Organized Project ZIP Archive & Incremental PC Sync Manifest Service.
// Strictly enforces PostgreSQL RLS (internal.can_read(project_id)), isolates every supervisor's
// mosques/projects without automatic merging, and produces UTF-8 cross-platform ZIP bundles.
import { createHash } from 'node:crypto'
import type { Pool } from 'pg'
import type {
  ProjectArchiveSummary,
  SyncManifestFile,
  SyncManifestProject,
  SyncManifestResponse,
} from '../../../shared/archive.ts'
import type { AttachmentRecord } from '../../../shared/field.ts'
import { uuid } from '../../contracts/validation.ts'
import { withActor, type TrustedSession } from '../../data/session.ts'
import { ForbiddenError } from '../../domain/authorization.ts'
import { NotFoundError } from '../../domain/errors.ts'
import type { StorageAdapter } from '../../storage/storageAdapter.ts'
import { DefectsService } from '../defects.ts'
import { FieldService } from '../field.ts'
import { FormsService } from '../forms.ts'
import { ProjectService } from '../projects.ts'
import { QuantitiesService } from '../quantities.ts'
import { formatSaudiDateOnly, formatSaudiDateTimeServer } from '../reports/pdfRenderer.ts'
import { ReportsService, type GeneratedReport } from '../reports/reportsService.ts'
import { buildZipArchive, sanitizeArchiveSegment, type ZipEntryInput } from './zipBuilder.ts'

const ZIP_MIME = 'application/zip'

function sha256(buf: Buffer): string {
  return createHash('sha256').update(buf).digest('hex')
}

function extForMediaType(mediaType: string): string {
  if (mediaType === 'image/jpeg') return 'jpg'
  if (mediaType === 'image/webp') return 'webp'
  return 'png'
}

function safePhotoFilename(att: AttachmentRecord): string {
  const ext = extForMediaType(att.mediaType)
  const rawBase = (att.originalFilename ?? 'photo').replace(/\.[^.]+$/, '')
  const clean = sanitizeArchiveSegment(rawBase, 'photo', 42)
  return `${clean}-${att.id.slice(0, 8)}.${ext}`
}

function latestIso(values: Array<string | null | undefined>): string | null {
  let best: string | null = null
  for (const v of values) {
    if (!v) continue
    if (!best || v > best) best = v
  }
  return best
}

function makeAttachmentArchivePath(
  att: AttachmentRecord,
  visitDates: Map<string, string>,
  formCodes: Map<string, string>,
): string {
  const file = safePhotoFilename(att)
  const roleDir = att.photoRole === 'after' ? 'بعد-الإصلاح' : 'قبل-الإصلاح'
  if (att.scopeType === 'visit' && att.visitId) {
    const day = visitDates.get(att.visitId) ?? 'زيارة'
    return `05-الصور-والمرفقات/زيارات/${day}_${att.visitId.slice(0, 8)}/عامة/${file}`
  }
  if (att.scopeType === 'observation' && att.observationId) {
    const day = (att.visitId && visitDates.get(att.visitId)) || 'زيارة'
    return `05-الصور-والمرفقات/زيارات/${day}_${(att.visitId ?? att.observationId).slice(0, 8)}/بنود/${att.observationId.slice(0, 8)}/${roleDir}/${file}`
  }
  if (att.scopeType === 'form_field' && att.formSubmissionId) {
    const code = sanitizeArchiveSegment(formCodes.get(att.formSubmissionId) ?? 'FORM', 'FORM', 16)
    const ctx = sanitizeArchiveSegment(att.formContextKey ?? 'main', 'main', 32)
    const fld = sanitizeArchiveSegment(att.formFieldKey ?? 'field', 'field', 32)
    return `05-الصور-والمرفقات/استمارات/${code}_${att.formSubmissionId.slice(0, 8)}/${ctx}/${fld}/${roleDir}/${file}`
  }
  if (att.scopeType === 'form_submission' && att.formSubmissionId) {
    const code = sanitizeArchiveSegment(formCodes.get(att.formSubmissionId) ?? 'FORM', 'FORM', 16)
    return `05-الصور-والمرفقات/استمارات/${code}_${att.formSubmissionId.slice(0, 8)}/عامة/${file}`
  }
  return `05-الصور-والمرفقات/أخرى/${file}`
}

export class ArchiveService {
  private readonly pool: Pool
  private readonly projects: ProjectService
  private readonly field: FieldService
  private readonly quantities: QuantitiesService
  private readonly forms: FormsService
  private readonly defects: DefectsService
  private readonly reports: ReportsService

  constructor(pool: Pool, storage: StorageAdapter) {
    this.pool = pool
    this.projects = new ProjectService(pool)
    this.field = new FieldService(pool, storage)
    this.quantities = new QuantitiesService(pool)
    this.forms = new FormsService(pool)
    this.defects = new DefectsService(pool, storage)
    this.reports = new ReportsService(pool, storage)
  }

  private async assertCanRead(session: TrustedSession, projectId: string) {
    const pid = uuid(projectId, 'projectId')
    const meta = await withActor(this.pool, session, async (db) => {
      const r = await db.query<{ allowed: boolean; actorName: string }>(
        `SELECT internal.can_read($1) AS allowed,
                COALESCE((SELECT display_name FROM app.users WHERE id = internal.actor()), 'مستخدم') AS "actorName"`,
        [pid],
      )
      return r.rows[0]
    })
    if (!meta?.allowed) throw new ForbiddenError('Permission denied')
    const project = await this.projects.find(session, pid)
    if (!project) throw new NotFoundError('Project not found')
    return { pid, project, actorName: meta.actorName }
  }

  private async listAllProjectAttachments(session: TrustedSession, projectId: string): Promise<AttachmentRecord[]> {
    return withActor(this.pool, session, async (db) => {
      const res = await db.query<{
        id: string
        projectId: string
        visitId: string | null
        observationId: string | null
        formSubmissionId: string | null
        formFieldKey: string | null
        formContextKey: string | null
        scopeType: AttachmentRecord['scopeType']
        photoRole: AttachmentRecord['photoRole']
        mediaType: AttachmentRecord['mediaType']
        byteSize: string | number
        originalFilename: string | null
        caption: string | null
        createdBy: string
        createdByName: string
        createdAt: Date | string
      }>(
        `SELECT id, project_id AS "projectId", visit_id AS "visitId", observation_id AS "observationId",
                form_submission_id AS "formSubmissionId", form_field_key AS "formFieldKey", form_context_key AS "formContextKey",
                scope_type AS "scopeType", photo_role AS "photoRole", media_type AS "mediaType", byte_size AS "byteSize",
                original_filename AS "originalFilename", caption, created_by AS "createdBy",
                created_by_name AS "createdByName", created_at AS "createdAt"
         FROM app.attachments
         WHERE project_id = $1 AND archived_at IS NULL
         ORDER BY created_at ASC, id ASC`,
        [projectId],
      )
      return res.rows.map((r) => ({
        id: r.id,
        projectId: r.projectId,
        visitId: r.visitId,
        observationId: r.observationId,
        formSubmissionId: r.formSubmissionId,
        formFieldKey: r.formFieldKey,
        formContextKey: r.formContextKey,
        scopeType: r.scopeType,
        photoRole: r.photoRole ?? 'general',
        mediaType: r.mediaType,
        byteSize: Number(r.byteSize),
        originalFilename: r.originalFilename,
        caption: r.caption,
        createdBy: r.createdBy,
        createdByName: r.createdByName,
        createdAt: r.createdAt instanceof Date ? r.createdAt.toISOString() : r.createdAt,
        canEdit: false,
      }))
    })
  }

  async getProjectArchiveSummary(session: TrustedSession, projectId: string): Promise<ProjectArchiveSummary> {
    const { pid, project } = await this.assertCanRead(session, projectId)
    const [visits, observations, formsCatalog, defects, quantities, costs, attachments] = await Promise.all([
      this.field.listVisits(session, pid),
      this.field.listObservations(session, pid),
      this.forms.listProjectCatalog(session, pid),
      this.defects.listProjectDefects(session, pid),
      this.quantities.listQuantities(session, pid),
      this.quantities.listCosts(session, pid),
      this.listAllProjectAttachments(session, pid),
    ])

    const lastUpdatedAt = latestIso([
      ...visits.map((v) => v.updatedAt),
      ...observations.map((o) => o.updatedAt),
      ...formsCatalog.submissions.map((s) => s.updatedAt),
      ...quantities.map((q) => q.updatedAt),
      ...costs.items.map((c) => c.updatedAt),
      ...attachments.map((a) => a.createdAt),
    ])

    // 00 summary (PDF+XLSX+manifest) + 01 visits (PDF+XLSX) + 03 costs (PDF+XLSX) + 04 defects (PDF) = 8 base files
    const estimatedFileCount = 8 + formsCatalog.submissions.length * 2 + attachments.length

    return {
      projectId: pid,
      mosqueName: project.mosqueName,
      projectName: project.name,
      projectType: project.type,
      visitCount: visits.length,
      observationCount: observations.length,
      formSubmissionCount: formsCatalog.submissions.length,
      openDefectsCount: defects.openCount,
      resolvedDefectsCount: defects.resolvedCount,
      photoCount: attachments.length,
      quantityCount: quantities.length,
      costCount: costs.items.length,
      lastUpdatedAt,
      estimatedFileCount,
    }
  }

  async exportProjectArchiveZip(session: TrustedSession, projectId: string): Promise<GeneratedReport> {
    const { pid, project, actorName } = await this.assertCanRead(session, projectId)
    const [visits, formsCatalog, defects, attachments] = await Promise.all([
      this.field.listVisits(session, pid),
      this.forms.listProjectCatalog(session, pid),
      this.defects.listProjectDefects(session, pid),
      this.listAllProjectAttachments(session, pid),
    ])

    const visitDates = new Map<string, string>()
    for (const v of visits) visitDates.set(v.id, formatSaudiDateOnly(v.occurredAt))
    const formCodes = new Map<string, string>()
    for (const s of formsCatalog.submissions) formCodes.set(s.id, s.templateCode)

    const [
      summaryPdf,
      summaryXlsx,
      visitsPdf,
      visitsXlsx,
      costsPdf,
      costsXlsx,
      defectsPdf,
    ] = await Promise.all([
      this.reports.exportExecutiveSummary(session, pid, 'pdf'),
      this.reports.exportExecutiveSummary(session, pid, 'xlsx'),
      this.reports.exportVisitsReport(session, pid, 'pdf'),
      this.reports.exportVisitsReport(session, pid, 'xlsx'),
      this.reports.exportCostsReport(session, pid, 'pdf'),
      this.reports.exportCostsReport(session, pid, 'xlsx'),
      this.reports.exportContractorDefectsPdf(session, pid),
    ])

    const entries: ZipEntryInput[] = [
      { path: '00-ملخص-المشروع/التقرير-الشامل-للمشروع.pdf', data: summaryPdf.buffer },
      { path: '00-ملخص-المشروع/التقرير-الشامل-للمشروع.xlsx', data: summaryXlsx.buffer },
      { path: '01-المتابعة-اليومية/تقرير-الزيارات-والمتابعة.pdf', data: visitsPdf.buffer },
      { path: '01-المتابعة-اليومية/تقرير-الزيارات-والمتابعة.xlsx', data: visitsXlsx.buffer },
      { path: '03-المقاسات-والتكاليف/تقرير-الكميات-والتكاليف.pdf', data: costsPdf.buffer },
      { path: '03-المقاسات-والتكاليف/تقرير-الكميات-والتكاليف.xlsx', data: costsXlsx.buffer },
      { path: '04-العيوب-والملاحظات-المفتوحة/تقرير-العيوب-للمقاول.pdf', data: defectsPdf.buffer },
    ]

    for (const sub of formsCatalog.submissions) {
      const safeTitle = sanitizeArchiveSegment(sub.templateTitle, 'استمارة', 36)
      const stem = `${sub.templateCode}-${safeTitle}-${sub.id.slice(0, 8)}`
      const [fPdf, fXlsx] = await Promise.all([
        this.reports.exportFormSubmission(session, pid, sub.id, 'pdf'),
        this.reports.exportFormSubmission(session, pid, sub.id, 'xlsx'),
      ])
      entries.push(
        { path: `02-الاستمارات-الهندسية/${stem}.pdf`, data: fPdf.buffer },
        { path: `02-الاستمارات-الهندسية/${stem}.xlsx`, data: fXlsx.buffer },
      )
    }

    for (const att of attachments) {
      try {
        const bin = await this.field.readAttachmentContent(session, att.id)
        entries.push({
          path: makeAttachmentArchivePath(att, visitDates, formCodes),
          data: bin.data,
          store: true,
        })
      } catch {
        // Skip missing binary gracefully so archive generation remains resilient.
      }
    }

    const exportedAtIso = new Date().toISOString()
    const manifest = {
      schemaVersion: 1,
      organization: 'جمعية عمارة بيوت الله',
      system: 'نظام مساجد — أرشيف المشروع المنظم',
      exportedAtIso,
      exportedAtSaudi: formatSaudiDateTimeServer(exportedAtIso),
      exportedByName: actorName,
      project: {
        id: project.id,
        name: project.name,
        mosqueName: project.mosqueName,
        type: project.type,
        status: project.status,
        supervisors: project.supervisors.map((s) => ({ id: s.id, name: s.name })),
      },
      counts: {
        visits: visits.length,
        forms: formsCatalog.submissions.length,
        openDefects: defects.openCount,
        resolvedDefects: defects.resolvedCount,
        photos: attachments.length,
      },
      files: entries.map((e) => {
        const buf = typeof e.data === 'string' ? Buffer.from(e.data, 'utf8') : e.data
        return {
          path: e.path,
          byteSize: buf.length,
          sha256: sha256(buf),
        }
      }),
    }

    entries.unshift({
      path: '00-ملخص-المشروع/manifest.json',
      data: JSON.stringify(manifest, null, 2),
    })

    const zipBuffer = buildZipArchive(entries)
    const safeProj = sanitizeArchiveSegment(`${project.mosqueName}-${project.name}`, 'project', 40)
    return {
      buffer: zipBuffer,
      contentType: ZIP_MIME,
      filename: `أرشيف-${safeProj}-${project.id.slice(0, 8)}.zip`,
      asciiFilename: `masajid-archive-${project.id.slice(0, 8)}.zip`,
    }
  }

  async getSyncManifest(
    session: TrustedSession,
    options: { scope?: 'assigned' | 'all'; projectId?: string } = {},
  ): Promise<SyncManifestResponse> {
    const scope = options.scope === 'all' ? 'all' : 'assigned'
    const filterProjectId = options.projectId ? uuid(options.projectId, 'projectId') : undefined

    const actorInfo = await withActor(this.pool, session, async (db) => {
      const r = await db.query<{ id: string; name: string }>(
        'SELECT id, display_name AS name FROM app.users WHERE id = internal.actor()',
      )
      return r.rows[0] ?? { id: session.userId, name: 'مستخدم' }
    })

    let allProjects = await this.projects.list(session)
    if (filterProjectId) {
      // Explicit project filter: verify can_read (throws ForbiddenError for unassigned employees).
      await this.assertCanRead(session, filterProjectId)
      allProjects = allProjects.filter((p) => p.id === filterProjectId)
    } else if (scope === 'assigned') {
      allProjects = allProjects.filter((p) => p.assigned)
    }

    const syncProjects: SyncManifestProject[] = []
    for (const proj of allProjects) {
      const [visits, observations, formsCatalog, defects, quantities, costs, attachments] = await Promise.all([
        this.field.listVisits(session, proj.id),
        this.field.listObservations(session, proj.id),
        this.forms.listProjectCatalog(session, proj.id),
        this.defects.listProjectDefects(session, proj.id),
        this.quantities.listQuantities(session, proj.id),
        this.quantities.listCosts(session, proj.id),
        this.listAllProjectAttachments(session, proj.id),
      ])

      const visitDates = new Map<string, string>()
      for (const v of visits) visitDates.set(v.id, formatSaudiDateOnly(v.occurredAt))
      const formCodes = new Map<string, string>()
      for (const s of formsCatalog.submissions) formCodes.set(s.id, s.templateCode)

      const visitsRev = latestIso([
        ...visits.map((v) => v.updatedAt),
        ...observations.map((o) => o.updatedAt),
        ...attachments.filter((a) => a.scopeType === 'visit' || a.scopeType === 'observation').map((a) => a.createdAt),
      ]) ?? 'empty'
      const costsRev = latestIso([
        ...quantities.map((q) => q.updatedAt),
        ...costs.items.map((c) => c.updatedAt),
      ]) ?? 'empty'
      const defectsRev = `${defects.openCount}:${defects.resolvedCount}:${latestIso([
        ...defects.items.map((d) => d.resolvedAt ?? d.createdAt),
        ...attachments.filter((a) => a.photoRole === 'after').map((a) => a.createdAt),
      ]) ?? 'empty'}`
      const projectRev = latestIso([
        visitsRev === 'empty' ? null : visitsRev,
        costsRev === 'empty' ? null : costsRev,
        ...formsCatalog.submissions.map((s) => s.updatedAt),
        ...attachments.map((a) => a.createdAt),
      ])

      const overallKey = `${proj.name}|${proj.status}|${projectRev ?? 'empty'}|${formsCatalog.submissions.length}|${defectsRev}`
      const files: SyncManifestFile[] = [
        {
          relativePath: '00-ملخص-المشروع/التقرير-الشامل-للمشروع.pdf',
          downloadPath: `/api/projects/${proj.id}/reports/summary?format=pdf`,
          revisionKey: `summary-pdf:${overallKey}`,
          updatedAt: projectRev ?? new Date(0).toISOString(),
          kind: 'report_pdf',
        },
        {
          relativePath: '00-ملخص-المشروع/التقرير-الشامل-للمشروع.xlsx',
          downloadPath: `/api/projects/${proj.id}/reports/summary?format=xlsx`,
          revisionKey: `summary-xlsx:${overallKey}`,
          updatedAt: projectRev ?? new Date(0).toISOString(),
          kind: 'report_xlsx',
        },
        {
          relativePath: '01-المتابعة-اليومية/تقرير-الزيارات-والمتابعة.pdf',
          downloadPath: `/api/projects/${proj.id}/reports/visits?format=pdf`,
          revisionKey: `visits-pdf:${visits.length}:${observations.length}:${visitsRev}`,
          updatedAt: visitsRev === 'empty' ? new Date(0).toISOString() : visitsRev,
          kind: 'report_pdf',
        },
        {
          relativePath: '01-المتابعة-اليومية/تقرير-الزيارات-والمتابعة.xlsx',
          downloadPath: `/api/projects/${proj.id}/reports/visits?format=xlsx`,
          revisionKey: `visits-xlsx:${visits.length}:${observations.length}:${visitsRev}`,
          updatedAt: visitsRev === 'empty' ? new Date(0).toISOString() : visitsRev,
          kind: 'report_xlsx',
        },
        {
          relativePath: '03-المقاسات-والتكاليف/تقرير-الكميات-والتكاليف.pdf',
          downloadPath: `/api/projects/${proj.id}/reports/costs?format=pdf`,
          revisionKey: `costs-pdf:${quantities.length}:${costs.items.length}:${costsRev}`,
          updatedAt: costsRev === 'empty' ? new Date(0).toISOString() : costsRev,
          kind: 'report_pdf',
        },
        {
          relativePath: '03-المقاسات-والتكاليف/تقرير-الكميات-والتكاليف.xlsx',
          downloadPath: `/api/projects/${proj.id}/reports/costs?format=xlsx`,
          revisionKey: `costs-xlsx:${quantities.length}:${costs.items.length}:${costsRev}`,
          updatedAt: costsRev === 'empty' ? new Date(0).toISOString() : costsRev,
          kind: 'report_xlsx',
        },
        {
          relativePath: '04-العيوب-والملاحظات-المفتوحة/تقرير-العيوب-للمقاول.pdf',
          downloadPath: `/api/projects/${proj.id}/reports/defects?format=pdf`,
          revisionKey: `defects-pdf:${defectsRev}`,
          updatedAt: projectRev ?? new Date(0).toISOString(),
          kind: 'report_pdf',
        },
      ]

      for (const sub of formsCatalog.submissions) {
        const safeTitle = sanitizeArchiveSegment(sub.templateTitle, 'استمارة', 36)
        const stem = `${sub.templateCode}-${safeTitle}-${sub.id.slice(0, 8)}`
        const subKey = `${sub.id}:${sub.updatedAt}:${sub.attachmentCount}`
        files.push(
          {
            relativePath: `02-الاستمارات-الهندسية/${stem}.pdf`,
            downloadPath: `/api/projects/${proj.id}/reports/forms/${sub.id}?format=pdf`,
            revisionKey: `form-pdf:${subKey}`,
            updatedAt: sub.updatedAt,
            kind: 'report_pdf',
          },
          {
            relativePath: `02-الاستمارات-الهندسية/${stem}.xlsx`,
            downloadPath: `/api/projects/${proj.id}/reports/forms/${sub.id}?format=xlsx`,
            revisionKey: `form-xlsx:${subKey}`,
            updatedAt: sub.updatedAt,
            kind: 'report_xlsx',
          },
        )
      }

      for (const att of attachments) {
        files.push({
          relativePath: makeAttachmentArchivePath(att, visitDates, formCodes),
          downloadPath: `/api/attachments/${att.id}/content`,
          revisionKey: `photo:${att.id}:${att.byteSize}`,
          updatedAt: att.createdAt,
          kind: 'photo',
        })
      }

      const mosqueFolder = sanitizeArchiveSegment(proj.mosqueName, 'مسجد', 36)
      const projectFolder = sanitizeArchiveSegment(proj.name, 'مشروع', 36)
      // Always include stable project short ID so distinct projects or identically-named mosques NEVER collide/merge!
      const folderName = `${mosqueFolder}/${projectFolder}-${proj.id.slice(0, 8)}`

      syncProjects.push({
        projectId: proj.id,
        mosqueName: proj.mosqueName,
        projectName: proj.name,
        projectType: proj.type,
        assigned: proj.assigned,
        folderName,
        lastUpdatedAt: projectRev,
        files,
      })
    }

    return {
      generatedAt: new Date().toISOString(),
      userId: actorInfo.id,
      userName: actorInfo.name,
      scope,
      projects: syncProjects,
    }
  }
}
