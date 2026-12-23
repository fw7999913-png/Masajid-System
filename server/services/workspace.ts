// Server service for Notebook (project & association-wide), Project Documents Vault,
// Project Issues (manual + automatic daily visit contractorDefects extraction),
// and Association-wide Lessons Learned Bank.
// Strictly enforces PostgreSQL RLS, soft-archive only (zero hard DELETE), and magic-byte file validation.
import type { Pool, PoolClient } from 'pg'
import {
  CONTRACTOR_DEFECTS_SECTION_ID,
  DAILY_VISIT_V2_PREFIX,
  type DailyVisitV2Payload,
} from '../../shared/dailyVisit.ts'
import type {
  AllowedDocumentMediaType,
  DocumentCategory,
  IssueDiscipline,
  IssuePhotoSummary,
  IssueStatus,
  LessonLearnedRecord,
  NotebookAttachmentRecord,
  NotebookNoteRecord,
  ProjectDocumentRecord,
  ProjectIssueRecord,
  ProjectWorkspaceSummary,
} from '../../shared/workspace.ts'
import {
  decodeLessonCustomCategory,
  encodeLessonCustomCategory,
  isBuiltinIssueDiscipline,
  isImageMediaType,
} from '../../shared/workspace.ts'
import { inputObject, uuid, ValidationError } from '../contracts/validation.ts'
import { withActor, type TrustedSession } from '../data/session.ts'
import { ForbiddenError, requirePermission } from '../domain/authorization.ts'
import { NotFoundError } from '../domain/errors.ts'
import {
  createOpaqueDocumentStorageKey,
  validateDocumentBuffer,
} from '../storage/documentValidation.ts'
import { createOpaqueStorageKey, sanitizeFilename, validateImageBuffer } from '../storage/imageValidation.ts'
import type { StorageAdapter } from '../storage/storageAdapter.ts'

const VALID_DOC_CATEGORIES: readonly DocumentCategory[] = [
  'contract',
  'plans',
  'permits',
  'boq',
  'minutes',
  'other',
]

const VALID_DISCIPLINES: readonly IssueDiscipline[] = [
  'plastering',
  'insulation',
  'plumbing',
  'concrete',
  'electrical',
  'finishing',
  'general',
]

function toIso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : value
}

function optionalText(value: unknown, field: string, max: number): string {
  if (value === undefined || value === null) return ''
  if (typeof value !== 'string') throw new ValidationError(`${field}: invalid text`)
  const trimmed = value.trim()
  if (trimmed.length > max) throw new ValidationError(`${field}: text too long`)
  return trimmed
}

function requiredText(value: unknown, field: string, max: number): string {
  const trimmed = optionalText(value, field, max)
  if (!trimmed) throw new ValidationError(`${field}: required`)
  return trimmed
}

function parseDocumentCategory(value: unknown): DocumentCategory {
  if (value === undefined || value === null || value === '') return 'other'
  if (typeof value !== 'string' || !VALID_DOC_CATEGORIES.includes(value as DocumentCategory)) {
    throw new ValidationError('category: invalid document category')
  }
  return value as DocumentCategory
}

function parseDiscipline(value: unknown): IssueDiscipline {
  if (value === undefined || value === null || value === '') return 'general'
  if (typeof value !== 'string' || !VALID_DISCIPLINES.includes(value as IssueDiscipline)) {
    throw new ValidationError('discipline: invalid issue discipline')
  }
  return value as IssueDiscipline
}

function parseIssueStatus(value: unknown): IssueStatus {
  if (value !== 'open' && value !== 'resolved') {
    throw new ValidationError('status: invalid issue status')
  }
  return value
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

interface ExtractedVisitDefect {
  visitId: string
  occurredAt: string
  notes: string
  attachmentIds: string[]
  createdBy: string
  createdByName: string
  canEdit: boolean
}

function extractContractorDefectsFromVisit(row: {
  id: string
  occurredAt: Date | string
  followUpActions: string
  createdBy: string
  createdByName: string
  canEdit: boolean
}): ExtractedVisitDefect | null {
  const raw = row.followUpActions?.trim() ?? ''
  if (!raw.startsWith(DAILY_VISIT_V2_PREFIX)) return null
  try {
    const parsed = JSON.parse(raw.slice(DAILY_VISIT_V2_PREFIX.length)) as Partial<DailyVisitV2Payload>
    const defectSection = Array.isArray(parsed.sections)
      ? parsed.sections.find((s) => s && s.id === CONTRACTOR_DEFECTS_SECTION_ID)
      : undefined
    const notes = (
      (typeof parsed.contractorDefects?.notes === 'string' && parsed.contractorDefects.notes)
      || (typeof defectSection?.note === 'string' && defectSection.note)
      || ''
    ).trim()

    const attachmentIdsSet = new Set<string>()
    if (Array.isArray(parsed.contractorDefects?.attachmentIds)) {
      for (const id of parsed.contractorDefects.attachmentIds) {
        if (typeof id === 'string' && id.trim()) attachmentIdsSet.add(id.trim())
      }
    }
    if (parsed.photoSections && typeof parsed.photoSections === 'object') {
      for (const [attId, sids] of Object.entries(parsed.photoSections)) {
        if (Array.isArray(sids) && sids.includes(CONTRACTOR_DEFECTS_SECTION_ID)) {
          attachmentIdsSet.add(attId)
        }
      }
    }

    const attachmentIds = Array.from(attachmentIdsSet)
    if (!notes && attachmentIds.length === 0) return null

    return {
      visitId: row.id,
      occurredAt: toIso(row.occurredAt),
      notes,
      attachmentIds,
      createdBy: row.createdBy,
      createdByName: row.createdByName,
      canEdit: row.canEdit,
    }
  } catch {
    return null
  }
}

export interface BinaryContentResult {
  data: Buffer
  mediaType: string
  originalFilename: string | null
  extension: string
}

function extensionFromMediaType(mediaType: string): string {
  switch (mediaType) {
    case 'image/jpeg': return 'jpg'
    case 'image/png': return 'png'
    case 'image/webp': return 'webp'
    case 'application/pdf': return 'pdf'
    case 'application/msword': return 'doc'
    case 'application/vnd.openxmlformats-officedocument.wordprocessingml.document': return 'docx'
    case 'application/vnd.ms-excel': return 'xls'
    case 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': return 'xlsx'
    default: return 'bin'
  }
}

export class WorkspaceService {
  private readonly pool: Pool
  private readonly storage: StorageAdapter

  constructor(pool: Pool, storage: StorageAdapter) {
    this.pool = pool
    this.storage = storage
  }

  // ==================== SUMMARY ====================

  async getProjectWorkspaceSummary(session: TrustedSession, projectId: string): Promise<ProjectWorkspaceSummary> {
    const pid = uuid(projectId, 'projectId')
    const issues = await this.listProjectIssues(session, pid)
    const openIssuesCount = issues.filter((i) => i.status === 'open').length

    const counts = await withActor(this.pool, session, async (db) => {
      await assertCanReadProject(db, pid)
      const noteRes = await db.query<{ cnt: string }>(
        'SELECT count(*)::text AS cnt FROM app.notebook_notes WHERE project_id=$1 AND archived_at IS NULL',
        [pid],
      )
      const docRes = await db.query<{ cnt: string }>(
        'SELECT count(*)::text AS cnt FROM app.project_documents WHERE project_id=$1 AND archived_at IS NULL',
        [pid],
      )
      return {
        notebookCount: Number(noteRes.rows[0]?.cnt ?? 0),
        documentsCount: Number(docRes.rows[0]?.cnt ?? 0),
      }
    })

    return {
      notebookCount: counts.notebookCount,
      documentsCount: counts.documentsCount,
      openIssuesCount,
    }
  }

  // ==================== NOTEBOOK ====================

  async listNotebookNotes(session: TrustedSession, projectId: string | null): Promise<NotebookNoteRecord[]> {
    const pid = projectId ? uuid(projectId, 'projectId') : null
    return withActor(this.pool, session, async (db) => {
      if (pid) await assertCanReadProject(db, pid)

      const noteRows = await db.query<{
        id: string
        projectId: string | null
        title: string
        body: string
        pinned: boolean
        createdBy: string
        createdByName: string
        createdAt: Date | string
        updatedAt: Date | string
        canEdit: boolean
      }>(
        `SELECT n.id, n.project_id AS "projectId", n.title, n.body, n.pinned,
                n.created_by AS "createdBy", n.created_by_name AS "createdByName",
                n.created_at AS "createdAt", n.updated_at AS "updatedAt",
                internal.edits_notebook_note(n.id) AS "canEdit"
         FROM app.notebook_notes n
         WHERE n.archived_at IS NULL
           AND (($1::uuid IS NULL AND n.project_id IS NULL) OR n.project_id = $1)
         ORDER BY n.pinned DESC, n.updated_at DESC, n.created_at DESC`,
        [pid],
      )

      if (noteRows.rows.length === 0) return []
      const noteIds = noteRows.rows.map((r) => r.id)
      const attRows = await db.query<{
        id: string
        noteId: string
        projectId: string | null
        mediaType: AllowedDocumentMediaType
        byteSize: string | number
        originalFilename: string | null
        createdBy: string
        createdAt: Date | string
        canEdit: boolean
      }>(
        `SELECT a.id, a.note_id AS "noteId", a.project_id AS "projectId",
                a.media_type AS "mediaType", a.byte_size AS "byteSize",
                a.original_filename AS "originalFilename",
                a.created_by AS "createdBy", a.created_at AS "createdAt",
                internal.edits_notebook_note(a.note_id) AS "canEdit"
         FROM app.notebook_attachments a
         WHERE a.note_id = ANY($1::uuid[]) AND a.archived_at IS NULL
         ORDER BY a.created_at ASC, a.id ASC`,
        [noteIds],
      )

      const byNote = new Map<string, NotebookAttachmentRecord[]>()
      for (const a of attRows.rows) {
        const list = byNote.get(a.noteId) ?? []
        list.push({
          id: a.id,
          noteId: a.noteId,
          projectId: a.projectId,
          mediaType: a.mediaType,
          byteSize: Number(a.byteSize),
          originalFilename: a.originalFilename,
          isImage: isImageMediaType(a.mediaType),
          createdBy: a.createdBy,
          createdAt: toIso(a.createdAt),
          canEdit: a.canEdit,
        })
        byNote.set(a.noteId, list)
      }

      return noteRows.rows.map((r): NotebookNoteRecord => ({
        id: r.id,
        projectId: r.projectId,
        title: r.title,
        body: r.body,
        pinned: r.pinned,
        createdBy: r.createdBy,
        createdByName: r.createdByName,
        createdAt: toIso(r.createdAt),
        updatedAt: toIso(r.updatedAt),
        canEdit: r.canEdit,
        attachments: byNote.get(r.id) ?? [],
      }))
    })
  }

  async createNotebookNote(session: TrustedSession, projectId: string | null, rawInput: unknown): Promise<NotebookNoteRecord> {
    const pid = projectId ? uuid(projectId, 'projectId') : null
    const input = inputObject(rawInput, ['title', 'body', 'pinned'])
    const title = optionalText(input.title, 'title', 200)
    const bodyText = optionalText(input.body, 'body', 20000)
    if (!title && !bodyText) {
      throw new ValidationError('body: note title or body is required')
    }
    const pinned = input.pinned === true

    return withActor(this.pool, session, async (db) => {
      if (pid) {
        await assertCanReadProject(db, pid)
        await assertProjectMember(db, pid)
      }
      const res = await db.query<{
        id: string
        projectId: string | null
        title: string
        body: string
        pinned: boolean
        createdBy: string
        createdByName: string
        createdAt: Date | string
        updatedAt: Date | string
      }>(
        `INSERT INTO app.notebook_notes(project_id, title, body, pinned)
         VALUES ($1, $2, $3, $4)
         RETURNING id, project_id AS "projectId", title, body, pinned,
                   created_by AS "createdBy", created_by_name AS "createdByName",
                   created_at AS "createdAt", updated_at AS "updatedAt"`,
        [pid, title, bodyText, pinned],
      )
      const r = res.rows[0]!
      return {
        id: r.id,
        projectId: r.projectId,
        title: r.title,
        body: r.body,
        pinned: r.pinned,
        createdBy: r.createdBy,
        createdByName: r.createdByName,
        createdAt: toIso(r.createdAt),
        updatedAt: toIso(r.updatedAt),
        canEdit: true,
        attachments: [],
      }
    })
  }

  async updateNotebookNote(session: TrustedSession, noteId: string, rawInput: unknown): Promise<NotebookNoteRecord> {
    const nid = uuid(noteId, 'noteId')
    const input = inputObject(rawInput, ['title', 'body', 'pinned'])

    return withActor(this.pool, session, async (db) => {
      const existing = await db.query<{
        id: string
        projectId: string | null
        title: string
        body: string
        pinned: boolean
        canEdit: boolean
      }>(
        `SELECT id, project_id AS "projectId", title, body, pinned,
                internal.edits_notebook_note(id) AS "canEdit"
         FROM app.notebook_notes
         WHERE id = $1 AND archived_at IS NULL`,
        [nid],
      )
      const current = existing.rows[0]
      if (!current) throw new NotFoundError('Notebook note not found')
      requirePermission(current.canEdit)

      const nextTitle = input.title !== undefined ? optionalText(input.title, 'title', 200) : current.title
      const nextBody = input.body !== undefined ? optionalText(input.body, 'body', 20000) : current.body
      const nextPinned = typeof input.pinned === 'boolean' ? input.pinned : current.pinned
      if (!nextTitle && !nextBody) {
        throw new ValidationError('body: note title or body is required')
      }

      const res = await db.query<{
        id: string
        projectId: string | null
        title: string
        body: string
        pinned: boolean
        createdBy: string
        createdByName: string
        createdAt: Date | string
        updatedAt: Date | string
      }>(
        `UPDATE app.notebook_notes
         SET title = $2, body = $3, pinned = $4
         WHERE id = $1
         RETURNING id, project_id AS "projectId", title, body, pinned,
                   created_by AS "createdBy", created_by_name AS "createdByName",
                   created_at AS "createdAt", updated_at AS "updatedAt"`,
        [nid, nextTitle, nextBody, nextPinned],
      )
      const r = res.rows[0]!

      const attRows = await db.query<{
        id: string
        noteId: string
        projectId: string | null
        mediaType: AllowedDocumentMediaType
        byteSize: string | number
        originalFilename: string | null
        createdBy: string
        createdAt: Date | string
      }>(
        `SELECT id, note_id AS "noteId", project_id AS "projectId",
                media_type AS "mediaType", byte_size AS "byteSize",
                original_filename AS "originalFilename",
                created_by AS "createdBy", created_at AS "createdAt"
         FROM app.notebook_attachments
         WHERE note_id = $1 AND archived_at IS NULL
         ORDER BY created_at ASC, id ASC`,
        [nid],
      )

      return {
        id: r.id,
        projectId: r.projectId,
        title: r.title,
        body: r.body,
        pinned: r.pinned,
        createdBy: r.createdBy,
        createdByName: r.createdByName,
        createdAt: toIso(r.createdAt),
        updatedAt: toIso(r.updatedAt),
        canEdit: true,
        attachments: attRows.rows.map((a) => ({
          id: a.id,
          noteId: a.noteId,
          projectId: a.projectId,
          mediaType: a.mediaType,
          byteSize: Number(a.byteSize),
          originalFilename: a.originalFilename,
          isImage: isImageMediaType(a.mediaType),
          createdBy: a.createdBy,
          createdAt: toIso(a.createdAt),
          canEdit: true,
        })),
      }
    })
  }

  async archiveNotebookNote(session: TrustedSession, noteId: string): Promise<void> {
    const nid = uuid(noteId, 'noteId')
    await withActor(this.pool, session, async (db) => {
      const existing = await db.query<{ canEdit: boolean }>(
        'SELECT internal.edits_notebook_note(id) AS "canEdit" FROM app.notebook_notes WHERE id=$1 AND archived_at IS NULL',
        [nid],
      )
      if (!existing.rows[0]) throw new NotFoundError('Notebook note not found')
      requirePermission(existing.rows[0].canEdit)
      await db.query('UPDATE app.notebook_notes SET archived_at = clock_timestamp() WHERE id = $1', [nid])
    })
  }

  async uploadNotebookAttachment(
    session: TrustedSession,
    noteId: string,
    data: Buffer,
    declaredMediaType?: string,
    originalFilename?: string,
  ): Promise<NotebookAttachmentRecord> {
    const nid = uuid(noteId, 'noteId')
    const safeName = sanitizeFilename(originalFilename)
    const validated = validateDocumentBuffer(data, declaredMediaType, safeName)

    const noteMeta = await withActor(this.pool, session, async (db) => {
      const check = await db.query<{ projectId: string | null; canEdit: boolean }>(
        `SELECT project_id AS "projectId", internal.edits_notebook_note(id) AS "canEdit"
         FROM app.notebook_notes
         WHERE id = $1 AND archived_at IS NULL`,
        [nid],
      )
      if (!check.rows[0]) throw new NotFoundError('Notebook note not found')
      requirePermission(check.rows[0].canEdit)
      return check.rows[0]
    })

    const storageKey = createOpaqueDocumentStorageKey(validated.extension)
    await this.storage.put(storageKey, data)

    try {
      return await withActor(this.pool, session, async (db) => {
        const res = await db.query<{
          id: string
          noteId: string
          projectId: string | null
          mediaType: AllowedDocumentMediaType
          byteSize: string | number
          originalFilename: string | null
          createdBy: string
          createdAt: Date | string
        }>(
          `INSERT INTO app.notebook_attachments(note_id, project_id, storage_key, media_type, byte_size, original_filename)
           VALUES ($1, $2, $3, $4, $5, $6)
           RETURNING id, note_id AS "noteId", project_id AS "projectId",
                     media_type AS "mediaType", byte_size AS "byteSize",
                     original_filename AS "originalFilename",
                     created_by AS "createdBy", created_at AS "createdAt"`,
          [nid, noteMeta.projectId, storageKey, validated.mediaType, validated.byteSize, safeName],
        )
        const a = res.rows[0]!
        return {
          id: a.id,
          noteId: a.noteId,
          projectId: a.projectId,
          mediaType: a.mediaType,
          byteSize: Number(a.byteSize),
          originalFilename: a.originalFilename,
          isImage: isImageMediaType(a.mediaType),
          createdBy: a.createdBy,
          createdAt: toIso(a.createdAt),
          canEdit: true,
        }
      })
    } catch (error) {
      await this.storage.delete(storageKey).catch(() => {})
      throw error
    }
  }

  async getNotebookAttachmentContent(session: TrustedSession, attachmentId: string): Promise<BinaryContentResult> {
    const aid = uuid(attachmentId, 'attachmentId')
    const row = await withActor(this.pool, session, async (db) => {
      const res = await db.query<{
        storageKey: string
        mediaType: string
        originalFilename: string | null
      }>(
        `SELECT storage_key AS "storageKey", media_type AS "mediaType", original_filename AS "originalFilename"
         FROM app.notebook_attachments
         WHERE id = $1 AND archived_at IS NULL`,
        [aid],
      )
      return res.rows[0]
    })
    if (!row) throw new NotFoundError('Notebook attachment not found')
    const data = await this.storage.get(row.storageKey)
    if (!data) throw new NotFoundError('Attachment binary not found')
    return {
      data,
      mediaType: row.mediaType,
      originalFilename: row.originalFilename,
      extension: extensionFromMediaType(row.mediaType),
    }
  }

  async archiveNotebookAttachment(session: TrustedSession, attachmentId: string): Promise<void> {
    const aid = uuid(attachmentId, 'attachmentId')
    await withActor(this.pool, session, async (db) => {
      const res = await db.query<{ canEdit: boolean }>(
        `SELECT internal.edits_notebook_note(note_id) AS "canEdit"
         FROM app.notebook_attachments
         WHERE id = $1 AND archived_at IS NULL`,
        [aid],
      )
      if (!res.rows[0]) throw new NotFoundError('Notebook attachment not found')
      requirePermission(res.rows[0].canEdit)
      await db.query('UPDATE app.notebook_attachments SET archived_at = clock_timestamp() WHERE id = $1', [aid])
    })
  }

  // ==================== PROJECT DOCUMENTS VAULT ====================

  async listProjectDocuments(session: TrustedSession, projectId: string): Promise<ProjectDocumentRecord[]> {
    const pid = uuid(projectId, 'projectId')
    return withActor(this.pool, session, async (db) => {
      await assertCanReadProject(db, pid)
      const res = await db.query<{
        id: string
        projectId: string
        title: string
        category: DocumentCategory
        notes: string
        pinned: boolean
        mediaType: AllowedDocumentMediaType
        byteSize: string | number
        originalFilename: string | null
        createdBy: string
        createdByName: string
        createdAt: Date | string
        updatedAt: Date | string
        canEdit: boolean
      }>(
        `SELECT d.id, d.project_id AS "projectId", d.title, d.category, d.notes, d.pinned,
                d.media_type AS "mediaType", d.byte_size AS "byteSize",
                d.original_filename AS "originalFilename",
                d.created_by AS "createdBy", d.created_by_name AS "createdByName",
                d.created_at AS "createdAt", d.updated_at AS "updatedAt",
                internal.edits_project_document(d.id) AS "canEdit"
         FROM app.project_documents d
         WHERE d.project_id = $1 AND d.archived_at IS NULL
         ORDER BY d.pinned DESC, d.updated_at DESC, d.created_at DESC`,
        [pid],
      )
      return res.rows.map((r) => ({
        id: r.id,
        projectId: r.projectId,
        title: r.title,
        category: r.category,
        notes: r.notes,
        pinned: r.pinned,
        mediaType: r.mediaType,
        byteSize: Number(r.byteSize),
        originalFilename: r.originalFilename,
        createdBy: r.createdBy,
        createdByName: r.createdByName,
        createdAt: toIso(r.createdAt),
        updatedAt: toIso(r.updatedAt),
        canEdit: r.canEdit,
      }))
    })
  }

  async uploadProjectDocument(
    session: TrustedSession,
    projectId: string,
    data: Buffer,
    declaredMediaType: string | undefined,
    originalFilename: string | undefined,
    meta: { title?: string; category?: string; notes?: string; pinned?: boolean },
  ): Promise<ProjectDocumentRecord> {
    const pid = uuid(projectId, 'projectId')
    const safeName = sanitizeFilename(originalFilename)
    const validated = validateDocumentBuffer(data, declaredMediaType, safeName)
    const fallbackTitle = safeName ? safeName.replace(/\.[^.]+$/, '') : 'ملف مرجعي'
    const title = requiredText(meta.title?.trim() || fallbackTitle, 'title', 200)
    const category = parseDocumentCategory(meta.category)
    const notes = optionalText(meta.notes, 'notes', 2000)
    const pinned = meta.pinned === true

    await withActor(this.pool, session, async (db) => {
      await assertCanReadProject(db, pid)
      await assertProjectMember(db, pid)
    })

    const storageKey = createOpaqueDocumentStorageKey(validated.extension)
    await this.storage.put(storageKey, data)

    try {
      return await withActor(this.pool, session, async (db) => {
        const res = await db.query<{
          id: string
          projectId: string
          title: string
          category: DocumentCategory
          notes: string
          pinned: boolean
          mediaType: AllowedDocumentMediaType
          byteSize: string | number
          originalFilename: string | null
          createdBy: string
          createdByName: string
          createdAt: Date | string
          updatedAt: Date | string
        }>(
          `INSERT INTO app.project_documents(
             project_id, title, category, notes, pinned,
             storage_key, media_type, byte_size, original_filename
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
           RETURNING id, project_id AS "projectId", title, category, notes, pinned,
                     media_type AS "mediaType", byte_size AS "byteSize",
                     original_filename AS "originalFilename",
                     created_by AS "createdBy", created_by_name AS "createdByName",
                     created_at AS "createdAt", updated_at AS "updatedAt"`,
          [pid, title, category, notes, pinned, storageKey, validated.mediaType, validated.byteSize, safeName],
        )
        const r = res.rows[0]!
        return {
          id: r.id,
          projectId: r.projectId,
          title: r.title,
          category: r.category,
          notes: r.notes,
          pinned: r.pinned,
          mediaType: r.mediaType,
          byteSize: Number(r.byteSize),
          originalFilename: r.originalFilename,
          createdBy: r.createdBy,
          createdByName: r.createdByName,
          createdAt: toIso(r.createdAt),
          updatedAt: toIso(r.updatedAt),
          canEdit: true,
        }
      })
    } catch (error) {
      await this.storage.delete(storageKey).catch(() => {})
      throw error
    }
  }

  async updateProjectDocument(
    session: TrustedSession,
    projectId: string,
    documentId: string,
    rawInput: unknown,
  ): Promise<ProjectDocumentRecord> {
    const pid = uuid(projectId, 'projectId')
    const did = uuid(documentId, 'documentId')
    const input = inputObject(rawInput, ['title', 'category', 'notes', 'pinned'])

    return withActor(this.pool, session, async (db) => {
      await assertCanReadProject(db, pid)
      const existing = await db.query<{
        title: string
        category: DocumentCategory
        notes: string
        pinned: boolean
        canEdit: boolean
      }>(
        `SELECT title, category, notes, pinned, internal.edits_project_document(id) AS "canEdit"
         FROM app.project_documents
         WHERE id = $1 AND project_id = $2 AND archived_at IS NULL`,
        [did, pid],
      )
      const cur = existing.rows[0]
      if (!cur) throw new NotFoundError('Project document not found')
      requirePermission(cur.canEdit)

      const nextTitle = input.title !== undefined ? requiredText(input.title, 'title', 200) : cur.title
      const nextCategory = input.category !== undefined ? parseDocumentCategory(input.category) : cur.category
      const nextNotes = input.notes !== undefined ? optionalText(input.notes, 'notes', 2000) : cur.notes
      const nextPinned = typeof input.pinned === 'boolean' ? input.pinned : cur.pinned

      const res = await db.query<{
        id: string
        projectId: string
        title: string
        category: DocumentCategory
        notes: string
        pinned: boolean
        mediaType: AllowedDocumentMediaType
        byteSize: string | number
        originalFilename: string | null
        createdBy: string
        createdByName: string
        createdAt: Date | string
        updatedAt: Date | string
      }>(
        `UPDATE app.project_documents
         SET title = $2, category = $3, notes = $4, pinned = $5
         WHERE id = $1
         RETURNING id, project_id AS "projectId", title, category, notes, pinned,
                   media_type AS "mediaType", byte_size AS "byteSize",
                   original_filename AS "originalFilename",
                   created_by AS "createdBy", created_by_name AS "createdByName",
                   created_at AS "createdAt", updated_at AS "updatedAt"`,
        [did, nextTitle, nextCategory, nextNotes, nextPinned],
      )
      const r = res.rows[0]!
      return {
        id: r.id,
        projectId: r.projectId,
        title: r.title,
        category: r.category,
        notes: r.notes,
        pinned: r.pinned,
        mediaType: r.mediaType,
        byteSize: Number(r.byteSize),
        originalFilename: r.originalFilename,
        createdBy: r.createdBy,
        createdByName: r.createdByName,
        createdAt: toIso(r.createdAt),
        updatedAt: toIso(r.updatedAt),
        canEdit: true,
      }
    })
  }

  async archiveProjectDocument(session: TrustedSession, projectId: string, documentId: string): Promise<void> {
    const pid = uuid(projectId, 'projectId')
    const did = uuid(documentId, 'documentId')
    await withActor(this.pool, session, async (db) => {
      await assertCanReadProject(db, pid)
      const existing = await db.query<{ canEdit: boolean }>(
        `SELECT internal.edits_project_document(id) AS "canEdit"
         FROM app.project_documents
         WHERE id = $1 AND project_id = $2 AND archived_at IS NULL`,
        [did, pid],
      )
      if (!existing.rows[0]) throw new NotFoundError('Project document not found')
      requirePermission(existing.rows[0].canEdit)
      await db.query('UPDATE app.project_documents SET archived_at = clock_timestamp() WHERE id = $1', [did])
    })
  }

  async getProjectDocumentContent(
    session: TrustedSession,
    projectId: string,
    documentId: string,
  ): Promise<BinaryContentResult> {
    const pid = uuid(projectId, 'projectId')
    const did = uuid(documentId, 'documentId')
    const row = await withActor(this.pool, session, async (db) => {
      await assertCanReadProject(db, pid)
      const res = await db.query<{
        storageKey: string
        mediaType: string
        originalFilename: string | null
      }>(
        `SELECT storage_key AS "storageKey", media_type AS "mediaType", original_filename AS "originalFilename"
         FROM app.project_documents
         WHERE id = $1 AND project_id = $2 AND archived_at IS NULL`,
        [did, pid],
      )
      return res.rows[0]
    })
    if (!row) throw new NotFoundError('Project document not found')
    const data = await this.storage.get(row.storageKey)
    if (!data) throw new NotFoundError('Document binary not found')
    return {
      data,
      mediaType: row.mediaType,
      originalFilename: row.originalFilename,
      extension: extensionFromMediaType(row.mediaType),
    }
  }

  // ==================== PROJECT ISSUES (MANUAL + DAILY VISIT DEFECTS) ====================

  async listProjectIssues(session: TrustedSession, projectId: string): Promise<ProjectIssueRecord[]> {
    const pid = uuid(projectId, 'projectId')
    const encodedPid = encodeURIComponent(pid)

    return withActor(this.pool, session, async (db) => {
      await assertCanReadProject(db, pid)
      const memberRes = await db.query<{ allowed: boolean }>('SELECT internal.member_of($1) AS allowed', [pid])
      const isMember = memberRes.rows[0]?.allowed === true

      const issueRows = await db.query<{
        id: string
        projectId: string
        sourceType: 'manual' | 'daily_visit'
        sourceVisitId: string | null
        discipline: IssueDiscipline
        title: string
        description: string
        status: IssueStatus
        resolutionNotes: string
        resolvedAt: Date | string | null
        resolvedByName: string | null
        photoStorageKey: string | null
        photoOriginalFilename: string | null
        createdBy: string
        createdByName: string
        createdAt: Date | string
        updatedAt: Date | string
        canEdit: boolean
        lessonId: string | null
      }>(
        `SELECT i.id, i.project_id AS "projectId", i.source_type AS "sourceType",
                i.source_visit_id AS "sourceVisitId", i.discipline, i.title, i.description,
                i.status, i.resolution_notes AS "resolutionNotes",
                i.resolved_at AS "resolvedAt", i.resolved_by_name AS "resolvedByName",
                i.photo_storage_key AS "photoStorageKey",
                i.photo_original_filename AS "photoOriginalFilename",
                i.created_by AS "createdBy", i.created_by_name AS "createdByName",
                i.created_at AS "createdAt", i.updated_at AS "updatedAt",
                internal.edits_project_issue(i.id) AS "canEdit",
                (SELECT l.id FROM app.lessons_learned l
                 WHERE l.source_issue_id = i.id AND l.archived_at IS NULL
                 ORDER BY l.created_at DESC LIMIT 1) AS "lessonId"
         FROM app.project_issues i
         WHERE i.project_id = $1 AND i.archived_at IS NULL
         ORDER BY i.status ASC, i.updated_at DESC, i.created_at DESC`,
        [pid],
      )

      const visitRows = await db.query<{
        id: string
        occurredAt: Date | string
        followUpActions: string
        createdBy: string
        createdByName: string
        canEdit: boolean
      }>(
        `SELECT v.id, v.occurred_at AS "occurredAt", v.follow_up_actions AS "followUpActions",
                v.created_by AS "createdBy", v.created_by_name AS "createdByName",
                internal.edits_visit(v.id) AS "canEdit"
         FROM app.visits v
         WHERE v.project_id = $1 AND v.archived_at IS NULL
         ORDER BY v.occurred_at DESC, v.id DESC`,
        [pid],
      )

      const attRows = await db.query<{
        id: string
        visitId: string | null
        originalFilename: string | null
        caption: string | null
      }>(
        `SELECT id, visit_id AS "visitId", original_filename AS "originalFilename", caption
         FROM app.attachments
         WHERE project_id = $1 AND archived_at IS NULL AND scope_type IN ('visit', 'observation')`,
        [pid],
      )

      const attById = new Map(attRows.rows.map((a) => [a.id, a]))
      const issueByVisitId = new Map<string, (typeof issueRows.rows)[number]>()
      const manualItems: ProjectIssueRecord[] = []

      for (const r of issueRows.rows) {
        if (r.sourceType === 'daily_visit' && r.sourceVisitId) {
          issueByVisitId.set(r.sourceVisitId, r)
        } else {
          const photos: IssuePhotoSummary[] = r.photoStorageKey
            ? [{
                id: r.id,
                url: `/api/projects/${encodedPid}/issues/${encodeURIComponent(r.id)}/photo`,
                originalFilename: r.photoOriginalFilename,
                caption: null,
              }]
            : []
          manualItems.push({
            id: r.id,
            projectId: r.projectId,
            sourceType: 'manual',
            sourceVisitId: null,
            sourceVisitOccurredAt: null,
            discipline: r.discipline,
            title: r.title,
            description: r.description,
            status: r.status,
            resolutionNotes: r.resolutionNotes,
            resolvedAt: r.resolvedAt ? toIso(r.resolvedAt) : null,
            resolvedByName: r.resolvedByName,
            photos,
            lessonId: r.lessonId,
            createdBy: r.createdBy,
            createdByName: r.createdByName,
            createdAt: toIso(r.createdAt),
            updatedAt: toIso(r.updatedAt),
            canEdit: r.canEdit,
          })
        }
      }

      const visitItems: ProjectIssueRecord[] = []
      for (const vr of visitRows.rows) {
        const extracted = extractContractorDefectsFromVisit(vr)
        if (!extracted) continue
        const tracked = issueByVisitId.get(extracted.visitId)
        const photos: IssuePhotoSummary[] = extracted.attachmentIds
          .filter((attId) => attById.has(attId))
          .map((attId) => {
            const att = attById.get(attId)!
            return {
              id: att.id,
              url: `/api/projects/${encodedPid}/attachments/${encodeURIComponent(att.id)}/content`,
              originalFilename: att.originalFilename,
              caption: att.caption,
            }
          })

        const firstLine = extracted.notes.split('\n')[0]?.trim() || 'عيب مقاول من المتابعة اليومية'
        const defaultTitle = firstLine.length > 90 ? `${firstLine.slice(0, 87)}…` : firstLine

        visitItems.push({
          id: tracked ? tracked.id : `visit:${extracted.visitId}`,
          projectId: pid,
          sourceType: 'daily_visit',
          sourceVisitId: extracted.visitId,
          sourceVisitOccurredAt: extracted.occurredAt,
          discipline: tracked?.discipline ?? 'general',
          title: tracked?.title ?? defaultTitle,
          description: tracked?.description || extracted.notes || 'صور عيب مقاول مسجلة في المتابعة اليومية',
          status: tracked?.status ?? 'open',
          resolutionNotes: tracked?.resolutionNotes ?? '',
          resolvedAt: tracked?.resolvedAt ? toIso(tracked.resolvedAt) : null,
          resolvedByName: tracked?.resolvedByName ?? null,
          photos,
          lessonId: tracked?.lessonId ?? null,
          createdBy: extracted.createdBy,
          createdByName: extracted.createdByName,
          createdAt: extracted.occurredAt,
          updatedAt: tracked ? toIso(tracked.updatedAt) : extracted.occurredAt,
          canEdit: tracked ? tracked.canEdit : isMember,
        })
      }

      const merged = [...manualItems, ...visitItems]
      merged.sort((a, b) => {
        if (a.status !== b.status) return a.status === 'open' ? -1 : 1
        return new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
      })
      return merged
    })
  }

  async createManualProjectIssue(
    session: TrustedSession,
    projectId: string,
    rawInput: unknown,
  ): Promise<ProjectIssueRecord> {
    const pid = uuid(projectId, 'projectId')
    const input = inputObject(rawInput, ['title', 'description', 'discipline'])
    const title = requiredText(input.title, 'title', 240)
    const description = optionalText(input.description, 'description', 10000)
    const discipline = parseDiscipline(input.discipline)

    return withActor(this.pool, session, async (db) => {
      await assertCanReadProject(db, pid)
      await assertProjectMember(db, pid)

      const res = await db.query<{
        id: string
        projectId: string
        discipline: IssueDiscipline
        title: string
        description: string
        status: IssueStatus
        resolutionNotes: string
        createdBy: string
        createdByName: string
        createdAt: Date | string
        updatedAt: Date | string
      }>(
        `INSERT INTO app.project_issues(project_id, source_type, discipline, title, description, status)
         VALUES ($1, 'manual', $2, $3, $4, 'open')
         RETURNING id, project_id AS "projectId", discipline, title, description, status,
                   resolution_notes AS "resolutionNotes",
                   created_by AS "createdBy", created_by_name AS "createdByName",
                   created_at AS "createdAt", updated_at AS "updatedAt"`,
        [pid, discipline, title, description],
      )
      const r = res.rows[0]!
      return {
        id: r.id,
        projectId: r.projectId,
        sourceType: 'manual',
        sourceVisitId: null,
        sourceVisitOccurredAt: null,
        discipline: r.discipline,
        title: r.title,
        description: r.description,
        status: r.status,
        resolutionNotes: r.resolutionNotes,
        resolvedAt: null,
        resolvedByName: null,
        photos: [],
        lessonId: null,
        createdBy: r.createdBy,
        createdByName: r.createdByName,
        createdAt: toIso(r.createdAt),
        updatedAt: toIso(r.updatedAt),
        canEdit: true,
      }
    })
  }

  async uploadProjectIssuePhoto(
    session: TrustedSession,
    projectId: string,
    issueId: string,
    data: Buffer,
    declaredMediaType?: string,
    originalFilename?: string,
  ): Promise<IssuePhotoSummary> {
    const pid = uuid(projectId, 'projectId')
    const iid = uuid(issueId, 'issueId')
    const safeName = sanitizeFilename(originalFilename)
    const validated = validateImageBuffer(data, declaredMediaType)

    await withActor(this.pool, session, async (db) => {
      await assertCanReadProject(db, pid)
      const check = await db.query<{ canEdit: boolean }>(
        `SELECT internal.edits_project_issue(id) AS "canEdit"
         FROM app.project_issues
         WHERE id = $1 AND project_id = $2 AND archived_at IS NULL`,
        [iid, pid],
      )
      if (!check.rows[0]) throw new NotFoundError('Project issue not found')
      requirePermission(check.rows[0].canEdit)
    })

    const storageKey = createOpaqueStorageKey(validated.extension)
    await this.storage.put(storageKey, data)

    try {
      await withActor(this.pool, session, async (db) => {
        await db.query(
          `UPDATE app.project_issues
           SET photo_storage_key = $2, photo_media_type = $3, photo_byte_size = $4, photo_original_filename = $5
           WHERE id = $1 AND project_id = $6`,
          [iid, storageKey, validated.mediaType, validated.byteSize, safeName, pid],
        )
      })
      return {
        id: iid,
        url: `/api/projects/${encodeURIComponent(pid)}/issues/${encodeURIComponent(iid)}/photo`,
        originalFilename: safeName,
        caption: null,
      }
    } catch (error) {
      await this.storage.delete(storageKey).catch(() => {})
      throw error
    }
  }

  async getProjectIssuePhotoContent(
    session: TrustedSession,
    projectId: string,
    issueId: string,
  ): Promise<BinaryContentResult> {
    const pid = uuid(projectId, 'projectId')
    const iid = uuid(issueId, 'issueId')
    const row = await withActor(this.pool, session, async (db) => {
      await assertCanReadProject(db, pid)
      const res = await db.query<{
        storageKey: string | null
        mediaType: string | null
        originalFilename: string | null
      }>(
        `SELECT photo_storage_key AS "storageKey", photo_media_type AS "mediaType",
                photo_original_filename AS "originalFilename"
         FROM app.project_issues
         WHERE id = $1 AND project_id = $2 AND archived_at IS NULL`,
        [iid, pid],
      )
      return res.rows[0]
    })
    if (!row?.storageKey || !row.mediaType) throw new NotFoundError('Issue photo not found')
    const data = await this.storage.get(row.storageKey)
    if (!data) throw new NotFoundError('Issue photo binary not found')
    return {
      data,
      mediaType: row.mediaType,
      originalFilename: row.originalFilename,
      extension: extensionFromMediaType(row.mediaType),
    }
  }

  async updateProjectIssue(
    session: TrustedSession,
    projectId: string,
    issueIdOrVisitRef: string,
    rawInput: unknown,
  ): Promise<ProjectIssueRecord> {
    const pid = uuid(projectId, 'projectId')
    const input = inputObject(rawInput, ['title', 'description', 'discipline', 'status', 'resolutionNotes'])

    await withActor(this.pool, session, async (db) => {
      await assertCanReadProject(db, pid)
      await assertProjectMember(db, pid)

      if (issueIdOrVisitRef.startsWith('visit:')) {
        const visitId = uuid(issueIdOrVisitRef.slice('visit:'.length), 'visitId')
        const visitRes = await db.query<{
          id: string
          occurredAt: Date | string
          followUpActions: string
          createdBy: string
          createdByName: string
          canEdit: boolean
        }>(
          `SELECT id, occurred_at AS "occurredAt", follow_up_actions AS "followUpActions",
                  created_by AS "createdBy", created_by_name AS "createdByName",
                  internal.edits_visit(id) AS "canEdit"
           FROM app.visits WHERE id = $1 AND project_id = $2`,
          [visitId, pid],
        )
        const vRow = visitRes.rows[0]
        if (!vRow) throw new NotFoundError('Visit not found')
        const extracted = extractContractorDefectsFromVisit(vRow)
        const fallbackNotes = extracted?.notes || 'عيب مقاول مسجل في المتابعة اليومية'
        const firstLine = fallbackNotes.split('\n')[0]?.trim() || 'عيب مقاول من المتابعة اليومية'
        const defaultTitle = firstLine.length > 90 ? `${firstLine.slice(0, 87)}…` : firstLine

        const existing = await db.query<{
          id: string
          discipline: IssueDiscipline
          title: string
          description: string
          status: IssueStatus
          resolutionNotes: string
        }>(
          `SELECT id, discipline, title, description, status, resolution_notes AS "resolutionNotes"
           FROM app.project_issues
           WHERE project_id = $1 AND source_type = 'daily_visit' AND source_visit_id = $2 AND archived_at IS NULL`,
          [pid, visitId],
        )

        const status = input.status !== undefined ? parseIssueStatus(input.status) : (existing.rows[0]?.status ?? 'open')
        const discipline = input.discipline !== undefined ? parseDiscipline(input.discipline) : (existing.rows[0]?.discipline ?? 'general')
        const title = input.title !== undefined ? requiredText(input.title, 'title', 240) : (existing.rows[0]?.title ?? defaultTitle)
        const description = input.description !== undefined ? optionalText(input.description, 'description', 10000) : (existing.rows[0]?.description ?? fallbackNotes)
        const resolutionNotes = input.resolutionNotes !== undefined
          ? optionalText(input.resolutionNotes, 'resolutionNotes', 5000)
          : (existing.rows[0]?.resolutionNotes ?? '')

        if (existing.rows[0]) {
          await db.query(
            `UPDATE app.project_issues
             SET discipline = $2, title = $3, description = $4, status = $5, resolution_notes = $6
             WHERE id = $1`,
            [existing.rows[0].id, discipline, title, description, status, resolutionNotes],
          )
        } else {
          await db.query(
            `INSERT INTO app.project_issues(
               project_id, source_type, source_visit_id, discipline, title, description, status, resolution_notes
             ) VALUES ($1, 'daily_visit', $2, $3, $4, $5, $6, $7)`,
            [pid, visitId, discipline, title, description, status, resolutionNotes],
          )
        }
        return
      }

      const iid = uuid(issueIdOrVisitRef, 'issueId')
      const existing = await db.query<{
        discipline: IssueDiscipline
        title: string
        description: string
        status: IssueStatus
        resolutionNotes: string
        canEdit: boolean
      }>(
        `SELECT discipline, title, description, status, resolution_notes AS "resolutionNotes",
                internal.edits_project_issue(id) AS "canEdit"
         FROM app.project_issues
         WHERE id = $1 AND project_id = $2 AND archived_at IS NULL`,
        [iid, pid],
      )
      const cur = existing.rows[0]
      if (!cur) throw new NotFoundError('Project issue not found')
      requirePermission(cur.canEdit)

      const nextDiscipline = input.discipline !== undefined ? parseDiscipline(input.discipline) : cur.discipline
      const nextTitle = input.title !== undefined ? requiredText(input.title, 'title', 240) : cur.title
      const nextDescription = input.description !== undefined ? optionalText(input.description, 'description', 10000) : cur.description
      const nextStatus = input.status !== undefined ? parseIssueStatus(input.status) : cur.status
      const nextResolution = input.resolutionNotes !== undefined
        ? optionalText(input.resolutionNotes, 'resolutionNotes', 5000)
        : cur.resolutionNotes

      await db.query(
        `UPDATE app.project_issues
         SET discipline = $2, title = $3, description = $4, status = $5, resolution_notes = $6
         WHERE id = $1`,
        [iid, nextDiscipline, nextTitle, nextDescription, nextStatus, nextResolution],
      )
    })

    const all = await this.listProjectIssues(session, pid)
    const found = issueIdOrVisitRef.startsWith('visit:')
      ? all.find((item) => item.sourceVisitId === issueIdOrVisitRef.slice('visit:'.length))
      : all.find((item) => item.id === issueIdOrVisitRef)
    if (!found) throw new NotFoundError('Project issue not found')
    return found
  }

  async archiveProjectIssue(session: TrustedSession, projectId: string, issueId: string): Promise<void> {
    const pid = uuid(projectId, 'projectId')
    const iid = uuid(issueId, 'issueId')
    await withActor(this.pool, session, async (db) => {
      await assertCanReadProject(db, pid)
      const existing = await db.query<{ canEdit: boolean; sourceType: string }>(
        `SELECT source_type AS "sourceType", internal.edits_project_issue(id) AS "canEdit"
         FROM app.project_issues
         WHERE id = $1 AND project_id = $2 AND archived_at IS NULL`,
        [iid, pid],
      )
      if (!existing.rows[0]) throw new NotFoundError('Project issue not found')
      requirePermission(existing.rows[0].canEdit)
      await db.query('UPDATE app.project_issues SET archived_at = clock_timestamp() WHERE id = $1', [iid])
    })
  }

  // ==================== ASSOCIATION LESSONS LEARNED BANK ====================

  async listLessonsLearned(session: TrustedSession): Promise<LessonLearnedRecord[]> {
    return withActor(this.pool, session, async (db) => {
      const res = await db.query<{
        id: string
        sourceProjectId: string | null
        sourceProjectName: string
        sourceMosqueName: string
        sourceIssueId: string | null
        discipline: IssueDiscipline
        title: string
        mistakeSummary: string
        preventionTip: string
        createdBy: string
        createdByName: string
        createdAt: Date | string
        updatedAt: Date | string
        canEdit: boolean
      }>(
        `SELECT l.id, l.source_project_id AS "sourceProjectId",
                l.source_project_name AS "sourceProjectName",
                l.source_mosque_name AS "sourceMosqueName",
                l.source_issue_id AS "sourceIssueId",
                l.discipline, l.title, l.mistake_summary AS "mistakeSummary",
                l.prevention_tip AS "preventionTip",
                l.created_by AS "createdBy", l.created_by_name AS "createdByName",
                l.created_at AS "createdAt", l.updated_at AS "updatedAt",
                internal.edits_lesson_learned(l.id) AS "canEdit"
         FROM app.lessons_learned l
         WHERE l.archived_at IS NULL
         ORDER BY l.updated_at DESC, l.created_at DESC`,
      )
      return res.rows.map((r) => {
        const decoded = decodeLessonCustomCategory(r.preventionTip, r.discipline)
        return {
          id: r.id,
          sourceProjectId: r.sourceProjectId,
          sourceProjectName: r.sourceProjectName,
          sourceMosqueName: r.sourceMosqueName,
          sourceIssueId: r.sourceIssueId,
          discipline: r.discipline,
          categoryId: decoded.categoryId,
          categoryLabel: decoded.categoryLabel,
          title: r.title,
          mistakeSummary: r.mistakeSummary,
          preventionTip: decoded.preventionTip,
          createdBy: r.createdBy,
          createdByName: r.createdByName,
          createdAt: toIso(r.createdAt),
          updatedAt: toIso(r.updatedAt),
          canEdit: r.canEdit,
        }
      })
    })
  }

  async createLessonLearned(session: TrustedSession, rawInput: unknown): Promise<LessonLearnedRecord> {
    const input = inputObject(rawInput, [
      'sourceProjectId',
      'sourceProjectName',
      'sourceMosqueName',
      'sourceIssueId',
      'discipline',
      'categoryId',
      'categoryLabel',
      'title',
      'mistakeSummary',
      'preventionTip',
    ])
    const rawCatId = optionalText(input.categoryId, 'categoryId', 64)
    const rawCatLabel = optionalText(input.categoryLabel, 'categoryLabel', 60)
    const discipline: IssueDiscipline =
      rawCatId && isBuiltinIssueDiscipline(rawCatId)
        ? rawCatId
        : rawCatId
          ? 'general'
          : parseDiscipline(input.discipline)
    const title = requiredText(input.title, 'title', 240)
    const mistakeSummary = requiredText(input.mistakeSummary, 'mistakeSummary', 5000)
    const rawPrevention = requiredText(input.preventionTip, 'preventionTip', 5000)
    const storedPrevention = encodeLessonCustomCategory(rawPrevention, rawCatId || discipline, rawCatLabel)
    const sourceProjectId = typeof input.sourceProjectId === 'string' && input.sourceProjectId.trim()
      ? uuid(input.sourceProjectId, 'sourceProjectId')
      : null
    let sourceIssueId: string | null = null
    const rawIssueId = typeof input.sourceIssueId === 'string' ? input.sourceIssueId.trim() : ''

    return withActor(this.pool, session, async (db) => {
      let sourceProjectName = optionalText(input.sourceProjectName, 'sourceProjectName', 200)
      let sourceMosqueName = optionalText(input.sourceMosqueName, 'sourceMosqueName', 200)

      if (sourceProjectId) {
        await assertCanReadProject(db, sourceProjectId)
        const pRes = await db.query<{ name: string; mosqueName: string }>(
          `SELECT p.name, coalesce(
             (SELECT mf.name FROM app.project_mosque_files pmf
              JOIN app.mosque_files mf ON mf.id = pmf.mosque_file_id
              WHERE pmf.project_id = p.id ORDER BY pmf.created_at ASC LIMIT 1),
             p.name
           ) AS "mosqueName"
           FROM app.projects p WHERE p.id = $1`,
          [sourceProjectId],
        )
        if (pRes.rows[0]) {
          sourceProjectName = pRes.rows[0].name
          sourceMosqueName = pRes.rows[0].mosqueName
        }
      }

      if (rawIssueId && !rawIssueId.startsWith('visit:')) {
        sourceIssueId = uuid(rawIssueId, 'sourceIssueId')
      } else if (rawIssueId.startsWith('visit:') && sourceProjectId) {
        // Ensure a tracking row exists in project_issues for daily_visit so lessonId links cleanly
        const visitId = uuid(rawIssueId.slice('visit:'.length), 'visitId')
        const existingIssue = await db.query<{ id: string }>(
          `SELECT id FROM app.project_issues
           WHERE project_id = $1 AND source_type = 'daily_visit' AND source_visit_id = $2 AND archived_at IS NULL`,
          [sourceProjectId, visitId],
        )
        if (existingIssue.rows[0]) {
          sourceIssueId = existingIssue.rows[0].id
        } else {
          const isMemberRes = await db.query<{ allowed: boolean }>('SELECT internal.member_of($1) AS allowed', [sourceProjectId])
          if (isMemberRes.rows[0]?.allowed === true) {
            const ins = await db.query<{ id: string }>(
              `INSERT INTO app.project_issues(project_id, source_type, source_visit_id, discipline, title, description, status)
               VALUES ($1, 'daily_visit', $2, $3, $4, $5, 'open')
               RETURNING id`,
              [sourceProjectId, visitId, discipline, title, mistakeSummary],
            )
            sourceIssueId = ins.rows[0]?.id ?? null
          }
        }
      }

      const res = await db.query<{
        id: string
        sourceProjectId: string | null
        sourceProjectName: string
        sourceMosqueName: string
        sourceIssueId: string | null
        discipline: IssueDiscipline
        title: string
        mistakeSummary: string
        preventionTip: string
        createdBy: string
        createdByName: string
        createdAt: Date | string
        updatedAt: Date | string
      }>(
        `INSERT INTO app.lessons_learned(
           source_project_id, source_project_name, source_mosque_name, source_issue_id,
           discipline, title, mistake_summary, prevention_tip
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         RETURNING id, source_project_id AS "sourceProjectId",
                   source_project_name AS "sourceProjectName",
                   source_mosque_name AS "sourceMosqueName",
                   source_issue_id AS "sourceIssueId",
                   discipline, title, mistake_summary AS "mistakeSummary",
                   prevention_tip AS "preventionTip",
                   created_by AS "createdBy", created_by_name AS "createdByName",
                   created_at AS "createdAt", updated_at AS "updatedAt"`,
        [
          sourceProjectId,
          sourceProjectName,
          sourceMosqueName,
          sourceIssueId,
          discipline,
          title,
          mistakeSummary,
          storedPrevention,
        ],
      )
      const r = res.rows[0]!
      const decoded = decodeLessonCustomCategory(r.preventionTip, r.discipline)
      return {
        id: r.id,
        sourceProjectId: r.sourceProjectId,
        sourceProjectName: r.sourceProjectName,
        sourceMosqueName: r.sourceMosqueName,
        sourceIssueId: r.sourceIssueId,
        discipline: r.discipline,
        categoryId: decoded.categoryId,
        categoryLabel: decoded.categoryLabel,
        title: r.title,
        mistakeSummary: r.mistakeSummary,
        preventionTip: decoded.preventionTip,
        createdBy: r.createdBy,
        createdByName: r.createdByName,
        createdAt: toIso(r.createdAt),
        updatedAt: toIso(r.updatedAt),
        canEdit: true,
      }
    })
  }

  async updateLessonLearned(
    session: TrustedSession,
    lessonId: string,
    rawInput: unknown,
  ): Promise<LessonLearnedRecord> {
    const lid = uuid(lessonId, 'lessonId')
    const input = inputObject(rawInput, ['discipline', 'categoryId', 'categoryLabel', 'title', 'mistakeSummary', 'preventionTip'])

    return withActor(this.pool, session, async (db) => {
      const existing = await db.query<{
        discipline: IssueDiscipline
        title: string
        mistakeSummary: string
        preventionTip: string
        canEdit: boolean
      }>(
        `SELECT discipline, title, mistake_summary AS "mistakeSummary",
                prevention_tip AS "preventionTip", internal.edits_lesson_learned(id) AS "canEdit"
         FROM app.lessons_learned
         WHERE id = $1 AND archived_at IS NULL`,
        [lid],
      )
      const cur = existing.rows[0]
      if (!cur) throw new NotFoundError('Lesson learned not found')
      requirePermission(cur.canEdit)

      const prevDecoded = decodeLessonCustomCategory(cur.preventionTip, cur.discipline)
      const hasCategoryPatch = input.categoryId !== undefined
      const rawCatId = hasCategoryPatch ? optionalText(input.categoryId, 'categoryId', 64) : prevDecoded.categoryId
      const rawCatLabel = input.categoryLabel !== undefined
        ? optionalText(input.categoryLabel, 'categoryLabel', 60)
        : prevDecoded.categoryLabel

      const nextDiscipline: IssueDiscipline = hasCategoryPatch
        ? (rawCatId && isBuiltinIssueDiscipline(rawCatId) ? rawCatId : 'general')
        : input.discipline !== undefined
          ? parseDiscipline(input.discipline)
          : cur.discipline
      const nextTitle = input.title !== undefined ? requiredText(input.title, 'title', 240) : cur.title
      const nextMistake = input.mistakeSummary !== undefined
        ? requiredText(input.mistakeSummary, 'mistakeSummary', 5000)
        : cur.mistakeSummary
      const nextPlainPrevention = input.preventionTip !== undefined
        ? requiredText(input.preventionTip, 'preventionTip', 5000)
        : prevDecoded.preventionTip
      const effectiveCatId = hasCategoryPatch
        ? rawCatId
        : input.discipline !== undefined
          ? nextDiscipline
          : prevDecoded.categoryId
      const storedPrevention = encodeLessonCustomCategory(nextPlainPrevention, effectiveCatId, rawCatLabel)

      const res = await db.query<{
        id: string
        sourceProjectId: string | null
        sourceProjectName: string
        sourceMosqueName: string
        sourceIssueId: string | null
        discipline: IssueDiscipline
        title: string
        mistakeSummary: string
        preventionTip: string
        createdBy: string
        createdByName: string
        createdAt: Date | string
        updatedAt: Date | string
      }>(
        `UPDATE app.lessons_learned
         SET discipline = $2, title = $3, mistake_summary = $4, prevention_tip = $5
         WHERE id = $1
         RETURNING id, source_project_id AS "sourceProjectId",
                   source_project_name AS "sourceProjectName",
                   source_mosque_name AS "sourceMosqueName",
                   source_issue_id AS "sourceIssueId",
                   discipline, title, mistake_summary AS "mistakeSummary",
                   prevention_tip AS "preventionTip",
                   created_by AS "createdBy", created_by_name AS "createdByName",
                   created_at AS "createdAt", updated_at AS "updatedAt"`,
        [lid, nextDiscipline, nextTitle, nextMistake, storedPrevention],
      )
      const r = res.rows[0]!
      const decoded = decodeLessonCustomCategory(r.preventionTip, r.discipline)
      return {
        id: r.id,
        sourceProjectId: r.sourceProjectId,
        sourceProjectName: r.sourceProjectName,
        sourceMosqueName: r.sourceMosqueName,
        sourceIssueId: r.sourceIssueId,
        discipline: r.discipline,
        categoryId: decoded.categoryId,
        categoryLabel: decoded.categoryLabel,
        title: r.title,
        mistakeSummary: r.mistakeSummary,
        preventionTip: decoded.preventionTip,
        createdBy: r.createdBy,
        createdByName: r.createdByName,
        createdAt: toIso(r.createdAt),
        updatedAt: toIso(r.updatedAt),
        canEdit: true,
      }
    })
  }

  async archiveLessonLearned(session: TrustedSession, lessonId: string): Promise<void> {
    const lid = uuid(lessonId, 'lessonId')
    await withActor(this.pool, session, async (db) => {
      const existing = await db.query<{ canEdit: boolean }>(
        'SELECT internal.edits_lesson_learned(id) AS "canEdit" FROM app.lessons_learned WHERE id=$1 AND archived_at IS NULL',
        [lid],
      )
      if (!existing.rows[0]) throw new NotFoundError('Lesson learned not found')
      requirePermission(existing.rows[0].canEdit)
      await db.query('UPDATE app.lessons_learned SET archived_at = clock_timestamp() WHERE id = $1', [lid])
    })
  }
}
