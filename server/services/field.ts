import type { Pool, PoolClient } from 'pg'
import type {
  AllowedImageMediaType,
  AttachmentRecord,
  AttachmentScope,
  ObservationCategory,
  ObservationRecord,
  ObservationStatus,
  PhotoRole,
  VisitRecord,
} from '../../shared/field.ts'
import { inputObject, text, uuid, ValidationError } from '../contracts/validation.ts'
import { withActor, type TrustedSession } from '../data/session.ts'
import { ForbiddenError, requirePermission } from '../domain/authorization.ts'
import { NotFoundError } from '../domain/errors.ts'
import { createOpaqueStorageKey, sanitizeFilename, validateImageBuffer } from '../storage/imageValidation.ts'
import type { StorageAdapter } from '../storage/storageAdapter.ts'
import { applyFieldPhotoWatermark } from './watermark.ts'

const timestampPattern = /^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d{1,6})?)?(?:Z|[+-]\d\d:\d\d)$/
const validStatuses: readonly ObservationStatus[] = ['open', 'in_progress', 'resolved']
const validPhotoRoles: readonly PhotoRole[] = ['general', 'before', 'after']

function isoTimestamp(value: unknown, field: string): string {
  if (typeof value !== 'string' || !timestampPattern.test(value) || Number.isNaN(Date.parse(value))) {
    throw new ValidationError(`${field}: invalid timestamp`)
  }
  return value
}

function optionalText(value: unknown, field: string, max: number): string {
  if (value === undefined || value === null) return ''
  if (typeof value !== 'string' || value.trim().length > max) throw new ValidationError(`${field}: invalid text`)
  return value.trim()
}

function nullableText(value: unknown, field: string, max: number): string | null {
  if (value === undefined || value === null) return null
  if (typeof value !== 'string') throw new ValidationError(`${field}: invalid text`)
  const trimmed = value.trim()
  if (!trimmed) return null
  if (trimmed.length > max) throw new ValidationError(`${field}: text too long`)
  return trimmed
}

function observationStatus(value: unknown): ObservationStatus {
  if (typeof value !== 'string' || !validStatuses.includes(value as ObservationStatus)) {
    throw new ValidationError('status: invalid observation status')
  }
  return value as ObservationStatus
}

interface AttachmentRow {
  id: string
  projectId: string
  visitId: string | null
  observationId: string | null
  formSubmissionId?: string | null
  formFieldKey?: string | null
  formContextKey?: string | null
  scopeType: AttachmentScope
  photoRole?: PhotoRole
  mediaType: AllowedImageMediaType
  byteSize: string | number
  originalFilename: string | null
  caption: string | null
  createdBy: string
  createdByName: string
  createdAt: Date | string
  canEdit: boolean
}

function mapAttachment(row: AttachmentRow): AttachmentRecord {
  return {
    id: row.id,
    projectId: row.projectId,
    visitId: row.visitId,
    observationId: row.observationId,
    ...(row.formSubmissionId !== undefined ? { formSubmissionId: row.formSubmissionId } : {}),
    ...(row.formFieldKey !== undefined ? { formFieldKey: row.formFieldKey } : {}),
    ...(row.formContextKey !== undefined ? { formContextKey: row.formContextKey } : {}),
    scopeType: row.scopeType,
    photoRole: row.photoRole ?? 'general',
    mediaType: row.mediaType,
    byteSize: Number(row.byteSize),
    originalFilename: row.originalFilename,
    caption: row.caption,
    createdBy: row.createdBy,
    createdByName: row.createdByName,
    createdAt: row.createdAt instanceof Date ? row.createdAt.toISOString() : row.createdAt,
    canEdit: row.canEdit,
  }
}

async function assertCanReadProject(db: PoolClient, projectId: string): Promise<void> {
  const result = await db.query<{ exists: boolean; allowed: boolean }>(
    'SELECT EXISTS(SELECT 1 FROM app.projects WHERE id=$1) AS exists, internal.can_read($1) AS allowed',
    [projectId],
  )
  if (!result.rows[0]?.allowed) {
    if (result.rows[0]?.exists) throw new ForbiddenError('Permission denied')
    throw new NotFoundError('Project not found')
  }
}

async function assertProjectMember(db: PoolClient, projectId: string): Promise<void> {
  const result = await db.query<{ allowed: boolean }>('SELECT internal.member_of($1) AS allowed', [projectId])
  requirePermission(result.rows[0]?.allowed === true)
}

const attachmentCanEditSql = `CASE
  WHEN a.scope_type='observation' THEN internal.edits_observation(a.observation_id)
  WHEN a.scope_type IN ('form_field','form_submission') THEN internal.edits_form_submission(a.form_submission_id)
  ELSE internal.edits_visit(a.visit_id) END`

async function selectAttachments(db: PoolClient, projectId: string, visitId: string | null = null): Promise<AttachmentRecord[]> {
  const rows = await db.query<AttachmentRow>(
    `SELECT a.id, a.project_id AS "projectId", a.visit_id AS "visitId", a.observation_id AS "observationId",
      a.form_submission_id AS "formSubmissionId", a.form_field_key AS "formFieldKey", a.form_context_key AS "formContextKey",
      a.scope_type AS "scopeType", a.photo_role AS "photoRole", a.media_type AS "mediaType", a.byte_size AS "byteSize",
      a.original_filename AS "originalFilename", a.caption, a.created_by AS "createdBy",
      a.created_by_name AS "createdByName", a.created_at AS "createdAt",
      ${attachmentCanEditSql} AS "canEdit"
     FROM app.attachments a
     WHERE a.project_id=$1 AND a.archived_at IS NULL
       AND a.scope_type IN ('observation','visit')
       AND ($2::uuid IS NULL OR a.visit_id=$2)
     ORDER BY a.created_at ASC, a.id ASC`,
    [projectId, visitId],
  )
  return rows.rows.map(mapAttachment)
}

interface ObservationRow {
  id: string
  projectId: string
  visitId: string
  visitOccurredAt?: Date | string
  description: string
  notes: string
  categoryCode: string | null
  categoryLabel: string | null
  location: string | null
  status: ObservationStatus
  createdBy: string
  createdByName: string
  createdAt: Date | string
  updatedAt: Date | string
  canEdit: boolean
}

function toIso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : value
}

function mapObservation(row: ObservationRow, attachments: AttachmentRecord[]): ObservationRecord {
  return {
    id: row.id,
    projectId: row.projectId,
    visitId: row.visitId,
    ...(row.visitOccurredAt !== undefined ? { visitOccurredAt: toIso(row.visitOccurredAt) } : {}),
    description: row.description,
    notes: row.notes,
    categoryCode: row.categoryCode,
    categoryLabel: row.categoryLabel,
    location: row.location,
    status: row.status,
    createdBy: row.createdBy,
    createdByName: row.createdByName,
    createdAt: toIso(row.createdAt),
    updatedAt: toIso(row.updatedAt),
    canEdit: row.canEdit,
    attachments,
  }
}

async function selectVisits(db: PoolClient, projectId: string, visitId: string | null): Promise<VisitRecord[]> {
  const visitsResult = await db.query<{
    id: string; projectId: string; occurredAt: Date | string; notes: string; followUpActions: string
    createdBy: string; createdByName: string; createdAt: Date | string; updatedAt: Date | string; canEdit: boolean
  }>(
    `SELECT v.id, v.project_id AS "projectId", v.occurred_at AS "occurredAt", v.notes,
      v.follow_up_actions AS "followUpActions", v.created_by AS "createdBy",
      v.created_by_name AS "createdByName", v.created_at AS "createdAt",
      v.updated_at AS "updatedAt", internal.edits_visit(v.id) AS "canEdit"
     FROM app.visits v
     WHERE v.project_id=$1 AND v.archived_at IS NULL AND ($2::uuid IS NULL OR v.id=$2)
     ORDER BY v.occurred_at DESC, v.created_at DESC, v.id DESC`,
    [projectId, visitId],
  )
  if (visitsResult.rows.length === 0) return []

  const observationsResult = await db.query<ObservationRow>(
    `SELECT o.id, o.project_id AS "projectId", o.visit_id AS "visitId", o.description, o.notes,
      o.category_code AS "categoryCode", c.label AS "categoryLabel", o.location, o.status,
      o.created_by AS "createdBy", o.created_by_name AS "createdByName",
      o.created_at AS "createdAt", o.updated_at AS "updatedAt",
      internal.edits_observation(o.id) AS "canEdit"
     FROM app.observations o
     LEFT JOIN app.observation_categories c ON c.code = o.category_code
     WHERE o.project_id=$1 AND o.archived_at IS NULL AND ($2::uuid IS NULL OR o.visit_id=$2)
     ORDER BY o.created_at ASC, o.id ASC`,
    [projectId, visitId],
  )

  const attachments = await selectAttachments(db, projectId, visitId)
  const attachmentsByObs = new Map<string, AttachmentRecord[]>()
  const attachmentsByVisit = new Map<string, AttachmentRecord[]>()
  for (const attachment of attachments) {
    if (attachment.scopeType === 'observation' && attachment.observationId) {
      const list = attachmentsByObs.get(attachment.observationId) ?? []
      list.push(attachment)
      attachmentsByObs.set(attachment.observationId, list)
    } else if (attachment.scopeType === 'visit' && attachment.visitId) {
      const list = attachmentsByVisit.get(attachment.visitId) ?? []
      list.push(attachment)
      attachmentsByVisit.set(attachment.visitId, list)
    }
  }

  const observationsByVisit = new Map<string, ObservationRecord[]>()
  for (const row of observationsResult.rows) {
    const list = observationsByVisit.get(row.visitId) ?? []
    list.push(mapObservation(row, attachmentsByObs.get(row.id) ?? []))
    observationsByVisit.set(row.visitId, list)
  }

  return visitsResult.rows.map((v) => ({
    id: v.id,
    projectId: v.projectId,
    occurredAt: toIso(v.occurredAt),
    notes: v.notes,
    followUpActions: v.followUpActions,
    createdBy: v.createdBy,
    createdByName: v.createdByName,
    createdAt: toIso(v.createdAt),
    updatedAt: toIso(v.updatedAt),
    canEdit: v.canEdit,
    attachments: attachmentsByVisit.get(v.id) ?? [],
    observations: observationsByVisit.get(v.id) ?? [],
  }))
}

async function selectSingleObservation(db: PoolClient, projectId: string, observationId: string): Promise<ObservationRecord | undefined> {
  const result = await db.query<ObservationRow>(
    `SELECT o.id, o.project_id AS "projectId", o.visit_id AS "visitId", v.occurred_at AS "visitOccurredAt",
      o.description, o.notes, o.category_code AS "categoryCode", c.label AS "categoryLabel",
      o.location, o.status, o.created_by AS "createdBy", o.created_by_name AS "createdByName",
      o.created_at AS "createdAt", o.updated_at AS "updatedAt",
      internal.edits_observation(o.id) AS "canEdit"
     FROM app.observations o
     JOIN app.visits v ON v.project_id=o.project_id AND v.id=o.visit_id
     LEFT JOIN app.observation_categories c ON c.code=o.category_code
     WHERE o.project_id=$1 AND o.id=$2 AND o.archived_at IS NULL`,
    [projectId, observationId],
  )
  const row = result.rows[0]
  if (!row) return undefined
  const attachments = (await selectAttachments(db, projectId, row.visitId)).filter(
    (a) => a.scopeType === 'observation' && a.observationId === row.id,
  )
  return mapObservation(row, attachments)
}

export interface UploadAttachmentInput {
  visitId?: string
  observationId?: string
  formSubmissionId?: string
  formFieldKey?: string
  formContextKey?: string
  photoRole?: PhotoRole
  watermark?: boolean
  replaceAttachmentId?: string
  clientRequestId?: string
  caption?: string
  originalFilename?: string
  declaredMediaType?: string
}

export class FieldService {
  private readonly pool: Pool
  private readonly storage: StorageAdapter

  constructor(pool: Pool, storage: StorageAdapter) {
    this.pool = pool
    this.storage = storage
  }

  async listCategories(session: TrustedSession): Promise<ObservationCategory[]> {
    return withActor(this.pool, session, async (db) => {
      const result = await db.query<ObservationCategory>('SELECT code, label FROM app.observation_categories ORDER BY code')
      return result.rows
    })
  }

  async listVisits(session: TrustedSession, projectId: string): Promise<VisitRecord[]> {
    const pid = uuid(projectId, 'projectId')
    return withActor(this.pool, session, async (db) => {
      await assertCanReadProject(db, pid)
      return selectVisits(db, pid, null)
    })
  }

  async findVisit(session: TrustedSession, projectId: string, visitId: string): Promise<VisitRecord | undefined> {
    const pid = uuid(projectId, 'projectId')
    const vid = uuid(visitId, 'visitId')
    return withActor(this.pool, session, async (db) => {
      await assertCanReadProject(db, pid)
      return (await selectVisits(db, pid, vid))[0]
    })
  }

  async createVisit(
    session: TrustedSession,
    projectId: string,
    input: unknown,
  ): Promise<{ visit: VisitRecord; deduplicated: boolean }> {
    const pid = uuid(projectId, 'projectId')
    const data = inputObject(input, ['occurredAt', 'notes', 'followUpActions', 'clientRequestId'])
    const occurredAt = isoTimestamp(data.occurredAt, 'occurredAt')
    const notes = optionalText(data.notes, 'notes', 10000)
    const followUpActions = optionalText(data.followUpActions, 'followUpActions', 10000)
    const clientRequestId = data.clientRequestId === undefined ? null : uuid(data.clientRequestId, 'clientRequestId')

    return withActor(this.pool, session, async (db) => {
      await assertProjectMember(db, pid)
      if (clientRequestId) {
        const existing = await db.query<{ id: string }>(
          'SELECT id FROM app.visits WHERE project_id=$1 AND created_by=internal.actor() AND client_request_id=$2',
          [pid, clientRequestId],
        )
        const hit = existing.rows[0]
        if (hit) {
          const visit = (await selectVisits(db, pid, hit.id))[0]!
          return { visit, deduplicated: true }
        }
      }
      const inserted = await db.query<{ id: string }>(
        `INSERT INTO app.visits(project_id, occurred_at, notes, follow_up_actions, client_request_id)
         VALUES($1, $2, $3, $4, $5)
         ON CONFLICT (project_id, created_by, client_request_id) WHERE client_request_id IS NOT NULL DO NOTHING
         RETURNING id`,
        [pid, occurredAt, notes, followUpActions, clientRequestId],
      )
      const createdId = inserted.rows[0]?.id
      if (createdId) {
        const visit = (await selectVisits(db, pid, createdId))[0]!
        return { visit, deduplicated: false }
      }
      if (clientRequestId) {
        const raced = await db.query<{ id: string }>(
          'SELECT id FROM app.visits WHERE project_id=$1 AND created_by=internal.actor() AND client_request_id=$2',
          [pid, clientRequestId],
        )
        const hit = raced.rows[0]
        if (hit) {
          const visit = (await selectVisits(db, pid, hit.id))[0]!
          return { visit, deduplicated: true }
        }
      }
      throw new Error('Failed to create visit')
    })
  }

  async updateVisit(session: TrustedSession, projectId: string, visitId: string, input: unknown): Promise<VisitRecord> {
    const pid = uuid(projectId, 'projectId')
    const vid = uuid(visitId, 'visitId')
    const data = inputObject(input, ['occurredAt', 'notes', 'followUpActions'])
    if (data.occurredAt === undefined && data.notes === undefined && data.followUpActions === undefined) {
      throw new ValidationError('At least one visit field is required')
    }
    const occurredAt = data.occurredAt === undefined ? null : isoTimestamp(data.occurredAt, 'occurredAt')
    const notes = data.notes === undefined ? null : optionalText(data.notes, 'notes', 10000)
    const followUpActions = data.followUpActions === undefined ? null : optionalText(data.followUpActions, 'followUpActions', 10000)

    return withActor(this.pool, session, async (db) => {
      const check = await db.query<{ exists: boolean; allowed: boolean }>(
        'SELECT EXISTS(SELECT 1 FROM app.visits WHERE project_id=$1 AND id=$2) AS exists, internal.edits_visit($2) AS allowed',
        [pid, vid],
      )
      if (!check.rows[0]?.exists) throw new NotFoundError('Visit not found')
      requirePermission(check.rows[0]?.allowed === true)
      const updated = await db.query(
        `UPDATE app.visits
         SET occurred_at = COALESCE($3, occurred_at),
             notes = COALESCE($4, notes),
             follow_up_actions = COALESCE($5, follow_up_actions)
         WHERE project_id=$1 AND id=$2`,
        [pid, vid, occurredAt, notes, followUpActions],
      )
      if (updated.rowCount !== 1) throw new NotFoundError('Visit not found')
      return (await selectVisits(db, pid, vid))[0]!
    })
  }

  async listObservations(session: TrustedSession, projectId: string): Promise<ObservationRecord[]> {
    const pid = uuid(projectId, 'projectId')
    return withActor(this.pool, session, async (db) => {
      await assertCanReadProject(db, pid)
      const obsResult = await db.query<ObservationRow>(
        `SELECT o.id, o.project_id AS "projectId", o.visit_id AS "visitId", v.occurred_at AS "visitOccurredAt",
          o.description, o.notes, o.category_code AS "categoryCode", c.label AS "categoryLabel",
          o.location, o.status, o.created_by AS "createdBy", o.created_by_name AS "createdByName",
          o.created_at AS "createdAt", o.updated_at AS "updatedAt",
          internal.edits_observation(o.id) AS "canEdit"
         FROM app.observations o
         JOIN app.visits v ON v.project_id=o.project_id AND v.id=o.visit_id
         LEFT JOIN app.observation_categories c ON c.code=o.category_code
         WHERE o.project_id=$1 AND o.archived_at IS NULL
         ORDER BY o.created_at DESC, o.id DESC`,
        [pid],
      )
      const attachments = await selectAttachments(db, pid, null)
      const byObs = new Map<string, AttachmentRecord[]>()
      for (const a of attachments) {
        if (a.scopeType === 'observation' && a.observationId) {
          const list = byObs.get(a.observationId) ?? []
          list.push(a)
          byObs.set(a.observationId, list)
        }
      }
      return obsResult.rows.map((row) => mapObservation(row, byObs.get(row.id) ?? []))
    })
  }

  async createObservation(
    session: TrustedSession,
    projectId: string,
    input: unknown,
  ): Promise<{ observation: ObservationRecord; deduplicated: boolean }> {
    const pid = uuid(projectId, 'projectId')
    const data = inputObject(input, ['visitId', 'description', 'notes', 'location', 'categoryCode', 'status', 'clientRequestId'])
    const visitId = uuid(data.visitId, 'visitId')
    const description = text(data.description, 'description', 10000)
    const notes = optionalText(data.notes, 'notes', 10000)
    const location = nullableText(data.location, 'location', 500)
    const categoryCode = nullableText(data.categoryCode, 'categoryCode', 50)
    const status = data.status === undefined ? 'open' : observationStatus(data.status)
    const clientRequestId = data.clientRequestId === undefined ? null : uuid(data.clientRequestId, 'clientRequestId')

    return withActor(this.pool, session, async (db) => {
      await assertProjectMember(db, pid)
      if (clientRequestId) {
        const existing = await db.query<{ id: string }>(
          'SELECT id FROM app.observations WHERE project_id=$1 AND visit_id=$2 AND created_by=internal.actor() AND client_request_id=$3',
          [pid, visitId, clientRequestId],
        )
        const hit = existing.rows[0]
        if (hit) {
          const obs = await selectSingleObservation(db, pid, hit.id)
          if (obs) return { observation: obs, deduplicated: true }
        }
      }
      const inserted = await db.query<{ id: string }>(
        `INSERT INTO app.observations(project_id, visit_id, description, notes, location, category_code, status, client_request_id)
         VALUES($1, $2, $3, $4, $5, $6, $7, $8)
         ON CONFLICT (project_id, visit_id, created_by, client_request_id) WHERE client_request_id IS NOT NULL DO NOTHING
         RETURNING id`,
        [pid, visitId, description, notes, location, categoryCode, status, clientRequestId],
      )
      const createdId = inserted.rows[0]?.id
      if (createdId) {
        return { observation: (await selectSingleObservation(db, pid, createdId))!, deduplicated: false }
      }
      if (clientRequestId) {
        const raced = await db.query<{ id: string }>(
          'SELECT id FROM app.observations WHERE project_id=$1 AND visit_id=$2 AND created_by=internal.actor() AND client_request_id=$3',
          [pid, visitId, clientRequestId],
        )
        const hit = raced.rows[0]
        if (hit) {
          return { observation: (await selectSingleObservation(db, pid, hit.id))!, deduplicated: true }
        }
      }
      throw new Error('Failed to create observation')
    })
  }

  async updateObservation(
    session: TrustedSession,
    projectId: string,
    observationId: string,
    input: unknown,
  ): Promise<ObservationRecord> {
    const pid = uuid(projectId, 'projectId')
    const oid = uuid(observationId, 'observationId')
    const data = inputObject(input, ['description', 'notes', 'location', 'categoryCode', 'status'])
    if (
      data.description === undefined &&
      data.notes === undefined &&
      data.location === undefined &&
      data.categoryCode === undefined &&
      data.status === undefined
    ) {
      throw new ValidationError('At least one observation field is required')
    }
    const description = data.description === undefined ? undefined : text(data.description, 'description', 10000)
    const notes = data.notes === undefined ? undefined : optionalText(data.notes, 'notes', 10000)
    const hasLocation = Object.prototype.hasOwnProperty.call(data, 'location')
    const location = hasLocation ? nullableText(data.location, 'location', 500) : undefined
    const hasCategory = Object.prototype.hasOwnProperty.call(data, 'categoryCode')
    const categoryCode = hasCategory ? nullableText(data.categoryCode, 'categoryCode', 50) : undefined
    const status = data.status === undefined ? undefined : observationStatus(data.status)

    return withActor(this.pool, session, async (db) => {
      const check = await db.query<{ exists: boolean; allowed: boolean }>(
        'SELECT EXISTS(SELECT 1 FROM app.observations WHERE project_id=$1 AND id=$2 AND archived_at IS NULL) AS exists, internal.edits_observation($2) AS allowed',
        [pid, oid],
      )
      if (!check.rows[0]?.exists) throw new NotFoundError('Observation not found')
      requirePermission(check.rows[0]?.allowed === true)

      const sets: string[] = []
      const params: unknown[] = [pid, oid]
      const add = (col: string, val: unknown) => {
        params.push(val)
        sets.push(`${col}=$${params.length}`)
      }
      if (description !== undefined) add('description', description)
      if (notes !== undefined) add('notes', notes)
      if (hasLocation) add('location', location)
      if (hasCategory) add('category_code', categoryCode)
      if (status !== undefined) add('status', status)

      const result = await db.query(
        `UPDATE app.observations SET ${sets.join(', ')} WHERE project_id=$1 AND id=$2 AND archived_at IS NULL`,
        params,
      )
      if (result.rowCount !== 1) throw new NotFoundError('Observation not found')
      return (await selectSingleObservation(db, pid, oid))!
    })
  }

  async uploadAttachment(
    session: TrustedSession,
    projectId: string,
    input: UploadAttachmentInput,
    data: Buffer,
  ): Promise<{ attachment: AttachmentRecord; deduplicated: boolean }> {
    const pid = uuid(projectId, 'projectId')
    const observationId = input.observationId ? uuid(input.observationId, 'observationId') : null
    const requestedVisitId = input.visitId ? uuid(input.visitId, 'visitId') : null
    const formSubmissionId = input.formSubmissionId ? uuid(input.formSubmissionId, 'formSubmissionId') : null
    const formFieldKey = input.formFieldKey?.trim() || null
    const formContextKey = input.formContextKey?.trim() || null

    if (formFieldKey && !/^[a-z][a-z0-9_]{0,63}$/.test(formFieldKey)) {
      throw new ValidationError('formFieldKey: invalid key')
    }
    if (formContextKey && !/^[a-zA-Z0-9_-]{1,64}$/.test(formContextKey)) {
      throw new ValidationError('formContextKey: invalid key')
    }

    let scopeType: AttachmentScope
    if (formSubmissionId) {
      if (observationId) throw new ValidationError('Cannot combine formSubmissionId with observationId')
      if ((formFieldKey && !formContextKey) || (!formFieldKey && formContextKey)) {
        throw new ValidationError('Both formFieldKey and formContextKey are required for field attachments')
      }
      scopeType = formFieldKey ? 'form_field' : 'form_submission'
    } else if (observationId) {
      if (formFieldKey || formContextKey) throw new ValidationError('Form keys require formSubmissionId')
      scopeType = 'observation'
    } else if (requestedVisitId) {
      if (formFieldKey || formContextKey) throw new ValidationError('Form keys require formSubmissionId')
      scopeType = 'visit'
    } else {
      throw new ValidationError('A visit, observation, or form submission target is required')
    }

    const replaceId = input.replaceAttachmentId ? uuid(input.replaceAttachmentId, 'replaceAttachmentId') : null
    const clientRequestId = input.clientRequestId ? uuid(input.clientRequestId, 'clientRequestId') : null
    const caption = nullableText(input.caption, 'caption', 300)
    const originalFilename = sanitizeFilename(input.originalFilename)
    if (input.photoRole !== undefined && !validPhotoRoles.includes(input.photoRole)) {
      throw new ValidationError('photoRole: expected general, before, or after')
    }
    const requestedPhotoRole = input.photoRole
    const verified = validateImageBuffer(data, input.declaredMediaType)

    // Pre-check permissions, target existence, watermark preference, and idempotency before writing to storage.
    const precheck = await withActor(this.pool, session, async (db) => {
      if (clientRequestId) {
        const existing = await db.query<AttachmentRow>(
          `SELECT a.id, a.project_id AS "projectId", a.visit_id AS "visitId", a.observation_id AS "observationId",
            a.form_submission_id AS "formSubmissionId", a.form_field_key AS "formFieldKey", a.form_context_key AS "formContextKey",
            a.scope_type AS "scopeType", a.photo_role AS "photoRole", a.media_type AS "mediaType", a.byte_size AS "byteSize",
            a.original_filename AS "originalFilename", a.caption, a.created_by AS "createdBy",
            a.created_by_name AS "createdByName", a.created_at AS "createdAt",
            ${attachmentCanEditSql} AS "canEdit"
           FROM app.attachments a
           WHERE a.project_id=$1 AND a.created_by=internal.actor() AND a.client_request_id=$2`,
          [pid, clientRequestId],
        )
        if (existing.rows[0]) {
          return {
            existing: mapAttachment(existing.rows[0]),
            resolvedVisitId: existing.rows[0].visitId,
            resolvedPhotoRole: (existing.rows[0].photoRole ?? 'general') as PhotoRole,
            shouldWatermark: false,
            mosqueName: '',
            projectName: '',
          }
        }
      }

      let resolvedVisitId: string | null
      if (scopeType === 'observation') {
        const target = await db.query<{ visitId: string; allowed: boolean }>(
          'SELECT visit_id AS "visitId", internal.edits_observation(id) AS allowed FROM app.observations WHERE project_id=$1 AND id=$2 AND archived_at IS NULL',
          [pid, observationId],
        )
        if (!target.rows[0]) throw new NotFoundError('Observation not found')
        requirePermission(target.rows[0].allowed === true)
        if (requestedVisitId && requestedVisitId !== target.rows[0].visitId) {
          throw new ValidationError('visitId does not match observation visit')
        }
        resolvedVisitId = target.rows[0].visitId
      } else if (scopeType === 'visit') {
        const target = await db.query<{ allowed: boolean }>(
          'SELECT internal.edits_visit(id) AS allowed FROM app.visits WHERE project_id=$1 AND id=$2',
          [pid, requestedVisitId],
        )
        if (!target.rows[0]) throw new NotFoundError('Visit not found')
        requirePermission(target.rows[0].allowed === true)
        resolvedVisitId = requestedVisitId!
      } else {
        const target = await db.query<{ visitId: string | null; allowed: boolean }>(
          'SELECT visit_id AS "visitId", internal.edits_form_submission(id) AS allowed FROM app.engineering_form_submissions WHERE project_id=$1 AND id=$2 AND archived_at IS NULL',
          [pid, formSubmissionId],
        )
        if (!target.rows[0]) throw new NotFoundError('Form submission not found')
        requirePermission(target.rows[0].allowed === true)
        if (requestedVisitId && target.rows[0].visitId && requestedVisitId !== target.rows[0].visitId) {
          throw new ValidationError('visitId does not match form submission visit')
        }
        resolvedVisitId = requestedVisitId ?? target.rows[0].visitId
      }

      let resolvedPhotoRole: PhotoRole = requestedPhotoRole ?? 'general'
      if (replaceId) {
        const prev = await db.query<{
          scopeType: AttachmentScope
          photoRole: PhotoRole
          visitId: string | null
          observationId: string | null
          formSubmissionId: string | null
          formFieldKey: string | null
          formContextKey: string | null
        }>(
          `SELECT scope_type AS "scopeType", photo_role AS "photoRole", visit_id AS "visitId", observation_id AS "observationId",
            form_submission_id AS "formSubmissionId", form_field_key AS "formFieldKey", form_context_key AS "formContextKey"
           FROM app.attachments WHERE project_id=$1 AND id=$2 AND archived_at IS NULL`,
          [pid, replaceId],
        )
        const old = prev.rows[0]
        if (
          !old
          || old.scopeType !== scopeType
          || old.visitId !== resolvedVisitId
          || old.observationId !== observationId
          || old.formSubmissionId !== formSubmissionId
          || old.formFieldKey !== formFieldKey
          || old.formContextKey !== formContextKey
        ) {
          throw new NotFoundError('Attachment to replace not found')
        }
        if (!requestedPhotoRole) resolvedPhotoRole = old.photoRole ?? 'general'
      }

      const prefRow = await db.query<{ watermarkEnabled: boolean }>(
        'SELECT watermark_enabled AS "watermarkEnabled" FROM app.user_preferences WHERE user_id = internal.actor()',
      )
      const prefEnabled = prefRow.rows[0] ? prefRow.rows[0].watermarkEnabled : true
      const shouldWatermark = input.watermark === undefined ? prefEnabled : input.watermark

      let mosqueName = ''
      let projectName = ''
      if (shouldWatermark) {
        const projInfo = await db.query<{ projectName: string; mosqueName: string }>(
          `SELECT p.name AS "projectName",
                  COALESCE(
                    (SELECT mf.name FROM app.project_mosque_links pml
                     JOIN app.mosque_files mf ON mf.id = pml.mosque_file_id
                     JOIN app.workspaces w ON w.id = mf.workspace_id
                     WHERE pml.project_id = p.id
                     ORDER BY (w.owner_id = internal.actor()) DESC, mf.created_at ASC
                     LIMIT 1),
                    'مسجد'
                  ) AS "mosqueName"
           FROM app.projects p WHERE p.id = $1`,
          [pid],
        )
        mosqueName = projInfo.rows[0]?.mosqueName ?? 'مسجد'
        projectName = projInfo.rows[0]?.projectName ?? ''
      }

      return { existing: undefined, resolvedVisitId, resolvedPhotoRole, shouldWatermark, mosqueName, projectName }
    })

    if (precheck.existing) {
      return { attachment: precheck.existing, deduplicated: true }
    }

    let finalBuffer = data
    let finalVerified = verified
    if (precheck.shouldWatermark) {
      const stamped = await applyFieldPhotoWatermark(data, verified.mediaType, {
        mosqueName: precheck.mosqueName,
        projectName: precheck.projectName,
      })
      if (stamped.watermarked) {
        finalBuffer = stamped.data
        finalVerified = validateImageBuffer(finalBuffer, stamped.mediaType)
      }
    }

    const storageKey = createOpaqueStorageKey(finalVerified.extension)
    await this.storage.put(storageKey, finalBuffer)

    try {
      const attachment = await withActor(this.pool, session, async (db) => {
        const inserted = await db.query<AttachmentRow>(
          `INSERT INTO app.attachments(
            project_id, visit_id, observation_id, form_submission_id, form_field_key, form_context_key,
            scope_type, photo_role, storage_key, media_type, byte_size, original_filename, caption, client_request_id
           )
           VALUES($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
           RETURNING id, project_id AS "projectId", visit_id AS "visitId", observation_id AS "observationId",
             form_submission_id AS "formSubmissionId", form_field_key AS "formFieldKey", form_context_key AS "formContextKey",
             scope_type AS "scopeType", photo_role AS "photoRole", media_type AS "mediaType", byte_size AS "byteSize",
             original_filename AS "originalFilename", caption, created_by AS "createdBy",
             created_by_name AS "createdByName", created_at AS "createdAt",
             CASE WHEN scope_type='observation' THEN internal.edits_observation(observation_id)
                  WHEN scope_type IN ('form_field','form_submission') THEN internal.edits_form_submission(form_submission_id)
                  ELSE internal.edits_visit(visit_id) END AS "canEdit"`,
          [
            pid,
            precheck.resolvedVisitId,
            observationId,
            formSubmissionId,
            formFieldKey,
            formContextKey,
            scopeType,
            precheck.resolvedPhotoRole,
            storageKey,
            finalVerified.mediaType,
            finalVerified.byteSize,
            originalFilename,
            caption,
            clientRequestId,
          ],
        )
        if (replaceId) {
          const archived = await db.query(
            'UPDATE app.attachments SET archived_at=clock_timestamp() WHERE project_id=$1 AND id=$2 AND archived_at IS NULL',
            [pid, replaceId],
          )
          if (archived.rowCount !== 1) throw new NotFoundError('Attachment to replace not found')
        }
        return mapAttachment(inserted.rows[0]!)
      })
      return { attachment, deduplicated: false }
    } catch (error) {
      await this.storage.delete(storageKey).catch(() => {})
      const code = error && typeof error === 'object' && 'code' in error ? String(error.code) : ''
      if (code === '23505' && clientRequestId) {
        const existing = await withActor(this.pool, session, async (db) => {
          const hit = await db.query<AttachmentRow>(
            `SELECT a.id, a.project_id AS "projectId", a.visit_id AS "visitId", a.observation_id AS "observationId",
              a.form_submission_id AS "formSubmissionId", a.form_field_key AS "formFieldKey", a.form_context_key AS "formContextKey",
              a.scope_type AS "scopeType", a.photo_role AS "photoRole", a.media_type AS "mediaType", a.byte_size AS "byteSize",
              a.original_filename AS "originalFilename", a.caption, a.created_by AS "createdBy",
              a.created_by_name AS "createdByName", a.created_at AS "createdAt",
              ${attachmentCanEditSql} AS "canEdit"
             FROM app.attachments a
             WHERE a.project_id=$1 AND a.created_by=internal.actor() AND a.client_request_id=$2`,
            [pid, clientRequestId],
          )
          return hit.rows[0] ? mapAttachment(hit.rows[0]) : undefined
        })
        if (existing) return { attachment: existing, deduplicated: true }
      }
      throw error
    }
  }

  async readAttachmentContent(
    session: TrustedSession,
    attachmentId: string,
  ): Promise<{ mediaType: AllowedImageMediaType; byteSize: number; data: Buffer; originalFilename: string | null }> {
    const aid = uuid(attachmentId, 'attachmentId')
    const meta = await withActor(this.pool, session, async (db) => {
      const result = await db.query<{
        storageKey: string
        mediaType: AllowedImageMediaType
        byteSize: string | number
        originalFilename: string | null
      }>(
        `SELECT storage_key AS "storageKey", media_type AS "mediaType", byte_size AS "byteSize",
          original_filename AS "originalFilename"
         FROM app.attachments
         WHERE id=$1 AND archived_at IS NULL`,
        [aid],
      )
      return result.rows[0]
    })
    if (!meta) throw new NotFoundError('Attachment not found')
    const data = await this.storage.get(meta.storageKey)
    if (!data) throw new NotFoundError('Attachment binary not found')
    return {
      mediaType: meta.mediaType,
      byteSize: Number(meta.byteSize),
      data,
      originalFilename: meta.originalFilename,
    }
  }

  async archiveAttachment(session: TrustedSession, projectId: string, attachmentId: string): Promise<void> {
    const pid = uuid(projectId, 'projectId')
    const aid = uuid(attachmentId, 'attachmentId')
    await withActor(this.pool, session, async (db) => {
      const check = await db.query<{ allowed: boolean }>(
        `SELECT CASE WHEN scope_type='observation' THEN internal.edits_observation(observation_id)
                     WHEN scope_type IN ('form_field','form_submission') THEN internal.edits_form_submission(form_submission_id)
                     ELSE internal.edits_visit(visit_id) END AS allowed
         FROM app.attachments
         WHERE project_id=$1 AND id=$2 AND archived_at IS NULL`,
        [pid, aid],
      )
      if (!check.rows[0]) throw new NotFoundError('Attachment not found')
      requirePermission(check.rows[0].allowed === true)
      const result = await db.query(
        'UPDATE app.attachments SET archived_at=clock_timestamp() WHERE project_id=$1 AND id=$2 AND archived_at IS NULL',
        [pid, aid],
      )
      if (result.rowCount !== 1) throw new NotFoundError('Attachment not found')
    })
  }

  async setVisitRafidStatus(
    session: TrustedSession,
    projectId: string,
    visitId: string,
    input: unknown,
  ): Promise<{ visitId: string; rafidStatus: 'pending' | 'uploaded'; rafidUploadedAt: string | null }> {
    const pid = uuid(projectId, 'projectId')
    const vid = uuid(visitId, 'visitId')
    const obj = inputObject(input, ['rafidStatus'])
    const status = obj.rafidStatus === 'uploaded' ? 'uploaded' : obj.rafidStatus === 'pending' ? 'pending' : null
    if (!status) {
      throw new ValidationError('rafidStatus: expected pending or uploaded')
    }
    return withActor(this.pool, session, async (db) => {
      try {
        const res = await db.query<{
          result: { visitId: string; rafidStatus: 'pending' | 'uploaded'; rafidUploadedAt: string | null }
        }>('SELECT app.set_visit_rafid_status($1, $2, $3) AS result', [pid, vid, status])
        return res.rows[0]!.result
      } catch (err) {
        const msg = err && typeof err === 'object' && 'message' in err ? String(err.message) : ''
        if (msg.includes('ENTITY_NOT_FOUND')) throw new NotFoundError('Visit not found')
        throw err
      }
    })
  }
}
