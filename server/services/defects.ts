// Phase 8: Unified Project Defects aggregation (from Daily Follow-Up observations + 41 Forms needs_fix items)
// with before/after photo separation and RLS-enforced resolution tracking.
import type { Pool } from 'pg'
import type { DefectSourceType, DefectStatus, ProjectDefectRecord, ProjectDefectsResponse } from '../../shared/defects.ts'
import type { AttachmentRecord, PhotoRole } from '../../shared/field.ts'
import type { FormSchemaSnapshot, FormSubmissionPayload } from '../../shared/forms.ts'
import { inputObject, uuid, ValidationError } from '../contracts/validation.ts'
import { withActor, type TrustedSession } from '../data/session.ts'
import { requirePermission } from '../domain/authorization.ts'
import { NotFoundError } from '../domain/errors.ts'
import type { StorageAdapter } from '../storage/storageAdapter.ts'
import { FieldService } from './field.ts'

interface ResolutionRow {
  sourceType: DefectSourceType
  observationId: string | null
  formSubmissionId: string | null
  formContextKey: string | null
  formFieldKey: string | null
  status: DefectStatus
  resolutionNotes: string
  resolvedByName: string
  resolvedAt: Date | string
}

function toIso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : value
}

function splitBeforeAfter(photos: readonly AttachmentRecord[]): {
  beforePhotos: AttachmentRecord[]
  afterPhotos: AttachmentRecord[]
} {
  const beforePhotos: AttachmentRecord[] = []
  const afterPhotos: AttachmentRecord[] = []
  for (const p of photos) {
    if (p.photoRole === 'after') afterPhotos.push(p)
    else beforePhotos.push(p)
  }
  return { beforePhotos, afterPhotos }
}

export class DefectsService {
  private readonly pool: Pool
  private readonly field: FieldService

  constructor(pool: Pool, storage: StorageAdapter) {
    this.pool = pool
    this.field = new FieldService(pool, storage)
  }

  async listProjectDefects(session: TrustedSession, projectId: string): Promise<ProjectDefectsResponse> {
    const pid = uuid(projectId, 'projectId')
    await withActor(this.pool, session, async (db) => {
      const check = await db.query<{ allowed: boolean }>('SELECT internal.can_read($1) AS allowed', [pid])
      requirePermission(check.rows[0]?.allowed === true)
    })
    const observations = await this.field.listObservations(session, pid)

    const { formSubmissions, formAttachments, resolutions } = await withActor(this.pool, session, async (db) => {

      const subs = await db.query<{
        id: string
        templateCode: string
        templateTitle: string
        title: string
        schemaSnapshot: FormSchemaSnapshot
        payload: FormSubmissionPayload
        createdByName: string
        createdAt: Date | string
        canEdit: boolean
      }>(
        `SELECT s.id, s.template_code AS "templateCode", t.title AS "templateTitle", s.title,
                v.schema_snapshot AS "schemaSnapshot", s.payload,
                s.created_by_name AS "createdByName", s.created_at AS "createdAt",
                internal.edits_form_submission(s.id) AS "canEdit"
         FROM app.engineering_form_submissions s
         JOIN app.engineering_form_templates t ON t.id = s.template_id
         JOIN app.engineering_form_template_versions v ON v.id = s.template_version_id
         WHERE s.project_id = $1 AND s.archived_at IS NULL
         ORDER BY s.updated_at DESC, s.created_at DESC`,
        [pid],
      )

      const attRows = await db.query<{
        id: string
        projectId: string
        visitId: string | null
        observationId: string | null
        formSubmissionId: string | null
        formFieldKey: string | null
        formContextKey: string | null
        scopeType: AttachmentRecord['scopeType']
        photoRole: PhotoRole
        mediaType: AttachmentRecord['mediaType']
        byteSize: string | number
        originalFilename: string | null
        caption: string | null
        createdBy: string
        createdByName: string
        createdAt: Date | string
        canEdit: boolean
      }>(
        `SELECT a.id, a.project_id AS "projectId", a.visit_id AS "visitId", a.observation_id AS "observationId",
                a.form_submission_id AS "formSubmissionId", a.form_field_key AS "formFieldKey", a.form_context_key AS "formContextKey",
                a.scope_type AS "scopeType", a.photo_role AS "photoRole", a.media_type AS "mediaType", a.byte_size AS "byteSize",
                a.original_filename AS "originalFilename", a.caption, a.created_by AS "createdBy",
                a.created_by_name AS "createdByName", a.created_at AS "createdAt",
                internal.edits_form_submission(a.form_submission_id) AS "canEdit"
         FROM app.attachments a
         WHERE a.project_id = $1 AND a.scope_type = 'form_field' AND a.archived_at IS NULL
         ORDER BY a.created_at ASC, a.id ASC`,
        [pid],
      )

      const resRows = await db.query<ResolutionRow>(
        `SELECT source_type AS "sourceType", observation_id AS "observationId",
                form_submission_id AS "formSubmissionId", form_context_key AS "formContextKey",
                form_field_key AS "formFieldKey", status, resolution_notes AS "resolutionNotes",
                resolved_by_name AS "resolvedByName", resolved_at AS "resolvedAt"
         FROM app.defect_resolutions
         WHERE project_id = $1 AND archived_at IS NULL`,
        [pid],
      )

      return {
        formSubmissions: subs.rows,
        formAttachments: attRows.rows.map((r): AttachmentRecord => ({
          id: r.id,
          projectId: r.projectId,
          visitId: r.visitId,
          observationId: r.observationId,
          formSubmissionId: r.formSubmissionId,
          formFieldKey: r.formFieldKey,
          formContextKey: r.formContextKey,
          scopeType: r.scopeType,
          photoRole: r.photoRole,
          mediaType: r.mediaType,
          byteSize: Number(r.byteSize),
          originalFilename: r.originalFilename,
          caption: r.caption,
          createdBy: r.createdBy,
          createdByName: r.createdByName,
          createdAt: toIso(r.createdAt),
          canEdit: r.canEdit,
        })),
        resolutions: resRows.rows,
      }
    })

    const obsResMap = new Map<string, ResolutionRow>()
    const formResMap = new Map<string, ResolutionRow>()
    for (const r of resolutions) {
      if (r.sourceType === 'observation' && r.observationId) {
        obsResMap.set(r.observationId, r)
      } else if (r.sourceType === 'form_field' && r.formSubmissionId && r.formContextKey && r.formFieldKey) {
        formResMap.set(`${r.formSubmissionId}:${r.formContextKey}:${r.formFieldKey}`, r)
      }
    }

    const formAttMap = new Map<string, AttachmentRecord[]>()
    for (const a of formAttachments) {
      if (a.formSubmissionId && a.formContextKey && a.formFieldKey) {
        const k = `${a.formSubmissionId}:${a.formContextKey}:${a.formFieldKey}`
        const list = formAttMap.get(k) ?? []
        list.push(a)
        formAttMap.set(k, list)
      }
    }

    const items: ProjectDefectRecord[] = []

    // 1. Observations from Daily Follow-Up (open, in_progress, OR resolved with resolution/after photo).
    for (const obs of observations) {
      const res = obsResMap.get(obs.id)
      const { beforePhotos, afterPhotos } = splitBeforeAfter(obs.attachments)
      const isResolved = obs.status === 'resolved' || res?.status === 'resolved'
      // Include all open/in_progress observations, plus resolved ones so users can review resolved defects & before/after.
      items.push({
        key: `obs:${obs.id}`,
        projectId: pid,
        sourceType: 'observation',
        sourceBadge: 'زيارة يومية',
        status: isResolved ? 'resolved' : 'open',
        title: obs.description,
        location: obs.location,
        notes: obs.notes,
        observationId: obs.id,
        visitId: obs.visitId,
        formSubmissionId: null,
        formTemplateCode: null,
        formTemplateTitle: null,
        formContextKey: null,
        formContextLabel: null,
        formFieldKey: null,
        formFieldLabel: null,
        createdByName: obs.createdByName,
        createdAt: obs.createdAt,
        resolutionNotes: res?.resolutionNotes ?? '',
        resolvedByName: isResolved ? (res?.resolvedByName ?? obs.createdByName) : null,
        resolvedAt: isResolved ? (res ? toIso(res.resolvedAt) : obs.updatedAt) : null,
        canEdit: obs.canEdit,
        beforePhotos,
        afterPhotos,
      })
    }

    // 2. All items marked needs_fix in the 41 Engineering Forms.
    for (const sub of formSubmissions) {
      const sections = sub.schemaSnapshot?.sections ?? []
      for (const sec of sections) {
        const instances = sub.payload?.contexts?.[sec.key] ?? []
        const fieldByKey = new Map(sec.fields.map((f) => [f.key, f]))
        for (const inst of instances) {
          const notesVal = typeof inst.values?.notes === 'string' ? inst.values.notes : ''
          for (const [fKey, fVal] of Object.entries(inst.values ?? {})) {
            if (fVal !== 'needs_fix') continue
            const fieldDef = fieldByKey.get(fKey)
            if (!fieldDef || fieldDef.type !== 'status') continue
            const compositeKey = `${sub.id}:${inst.contextKey}:${fKey}`
            const res = formResMap.get(compositeKey)
            const photos = formAttMap.get(compositeKey) ?? []
            const { beforePhotos, afterPhotos } = splitBeforeAfter(photos)
            const isResolved = res?.status === 'resolved'
            items.push({
              key: `form:${compositeKey}`,
              projectId: pid,
              sourceType: 'form_field',
              sourceBadge: `${sub.templateCode}${sec.repeatable ? ` · ${inst.label}` : ''}`,
              status: isResolved ? 'resolved' : 'open',
              title: fieldDef.label,
              location: sec.repeatable ? `${sec.title} — ${inst.label}` : sec.title,
              notes: notesVal,
              observationId: null,
              visitId: null,
              formSubmissionId: sub.id,
              formTemplateCode: sub.templateCode,
              formTemplateTitle: sub.templateTitle,
              formContextKey: inst.contextKey,
              formContextLabel: inst.label,
              formFieldKey: fKey,
              formFieldLabel: fieldDef.label,
              createdByName: sub.createdByName,
              createdAt: toIso(sub.createdAt),
              resolutionNotes: res?.resolutionNotes ?? '',
              resolvedByName: isResolved && res ? res.resolvedByName : null,
              resolvedAt: isResolved && res ? toIso(res.resolvedAt) : null,
              canEdit: sub.canEdit,
              beforePhotos,
              afterPhotos,
            })
          }
        }
      }
    }

    // Sort: open defects first, then newest first.
    items.sort((a, b) => {
      if (a.status !== b.status) return a.status === 'open' ? -1 : 1
      return b.createdAt.localeCompare(a.createdAt)
    })

    const openCount = items.filter((i) => i.status === 'open').length
    const resolvedCount = items.length - openCount
    return { projectId: pid, openCount, resolvedCount, items }
  }

  async resolveDefect(
    session: TrustedSession,
    projectId: string,
    input: unknown,
  ): Promise<ProjectDefectRecord> {
    const pid = uuid(projectId, 'projectId')
    const data = inputObject(input, [
      'sourceType',
      'observationId',
      'formSubmissionId',
      'formContextKey',
      'formFieldKey',
      'resolutionNotes',
      'status',
    ])
    const sourceType = data.sourceType
    if (sourceType !== 'observation' && sourceType !== 'form_field') {
      throw new ValidationError('sourceType: expected observation or form_field')
    }
    const nextStatus: DefectStatus = data.status === 'open' ? 'open' : 'resolved'
    const resolutionNotes =
      typeof data.resolutionNotes === 'string'
        ? data.resolutionNotes.trim()
        : data.resolutionNotes === undefined || data.resolutionNotes === null
          ? ''
          : (() => { throw new ValidationError('resolutionNotes: expected string') })()
    if (resolutionNotes.length > 5000) throw new ValidationError('resolutionNotes: exceeds 5000 chars')

    if (sourceType === 'observation') {
      const obsId = uuid(data.observationId, 'observationId')
      await withActor(this.pool, session, async (db) => {
        const check = await db.query<{ allowed: boolean }>(
          'SELECT internal.edits_observation(id) AS allowed FROM app.observations WHERE project_id=$1 AND id=$2 AND archived_at IS NULL',
          [pid, obsId],
        )
        if (!check.rows[0]) throw new NotFoundError('Observation not found')
        requirePermission(check.rows[0].allowed === true)

        await db.query(
          'UPDATE app.observations SET status = $3 WHERE project_id=$1 AND id=$2 AND archived_at IS NULL',
          [pid, obsId, nextStatus === 'resolved' ? 'resolved' : 'open'],
        )

        const existing = await db.query<{ id: string }>(
          `SELECT id FROM app.defect_resolutions
           WHERE project_id=$1 AND source_type='observation' AND observation_id=$2 AND archived_at IS NULL`,
          [pid, obsId],
        )
        if (existing.rows[0]) {
          await db.query(
            `UPDATE app.defect_resolutions
             SET status=$2, resolution_notes=$3, resolved_by=internal.actor()
             WHERE id=$1`,
            [existing.rows[0].id, nextStatus, resolutionNotes],
          )
        } else {
          await db.query(
            `INSERT INTO app.defect_resolutions(project_id, source_type, observation_id, status, resolution_notes)
             VALUES($1, 'observation', $2, $3, $4)`,
            [pid, obsId, nextStatus, resolutionNotes],
          )
        }
      })

      const refreshed = await this.listProjectDefects(session, pid)
      const hit = refreshed.items.find((i) => i.key === `obs:${obsId}`)
      if (!hit) throw new NotFoundError('Defect not found')
      return hit
    }

    const subId = uuid(data.formSubmissionId, 'formSubmissionId')
    const ctxKey = typeof data.formContextKey === 'string' ? data.formContextKey.trim() : ''
    const fieldKey = typeof data.formFieldKey === 'string' ? data.formFieldKey.trim() : ''
    if (!/^[a-zA-Z0-9_-]{1,64}$/.test(ctxKey)) throw new ValidationError('formContextKey: invalid key')
    if (!/^[a-z][a-z0-9_]{0,63}$/.test(fieldKey)) throw new ValidationError('formFieldKey: invalid key')

    await withActor(this.pool, session, async (db) => {
      const check = await db.query<{ allowed: boolean }>(
        'SELECT internal.edits_form_submission(id) AS allowed FROM app.engineering_form_submissions WHERE project_id=$1 AND id=$2 AND archived_at IS NULL',
        [pid, subId],
      )
      if (!check.rows[0]) throw new NotFoundError('Form submission not found')
      requirePermission(check.rows[0].allowed === true)

      const existing = await db.query<{ id: string }>(
        `SELECT id FROM app.defect_resolutions
         WHERE project_id=$1 AND source_type='form_field'
           AND form_submission_id=$2 AND form_context_key=$3 AND form_field_key=$4
           AND archived_at IS NULL`,
        [pid, subId, ctxKey, fieldKey],
      )
      if (existing.rows[0]) {
        await db.query(
          `UPDATE app.defect_resolutions
           SET status=$2, resolution_notes=$3, resolved_by=internal.actor()
           WHERE id=$1`,
          [existing.rows[0].id, nextStatus, resolutionNotes],
        )
      } else {
        await db.query(
          `INSERT INTO app.defect_resolutions(
            project_id, source_type, form_submission_id, form_context_key, form_field_key, status, resolution_notes
           ) VALUES($1, 'form_field', $2, $3, $4, $5, $6)`,
          [pid, subId, ctxKey, fieldKey, nextStatus, resolutionNotes],
        )
      }
    })

    const refreshed = await this.listProjectDefects(session, pid)
    const hit = refreshed.items.find((i) => i.key === `form:${subId}:${ctxKey}:${fieldKey}`)
    if (!hit) throw new NotFoundError('Defect not found')
    return hit
  }
}
