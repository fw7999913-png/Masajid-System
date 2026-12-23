// Unified Soft Delete & Trash Bin server service.
// Executes strictly via PostgreSQL SECURITY DEFINER RPCs (015_soft_delete_and_trash.sql)
// with zero hard DELETE and zero physical deletion of disk attachments.
import type { Pool } from 'pg'
import {
  VALID_TRASH_ENTITY_TYPES,
  type RestoreResponse,
  type SoftDeleteResponse,
  type TrashEntityType,
  type TrashItemRecord,
} from '../../shared/trash.ts'
import { inputObject, uuid, ValidationError } from '../contracts/validation.ts'
import { withActor, type TrustedSession } from '../data/session.ts'
import { ForbiddenError } from '../domain/authorization.ts'
import { NotFoundError } from '../domain/errors.ts'

export class TrashConflictError extends Error {
  readonly code: 'MOSQUE_HAS_ACTIVE_PROJECTS' | 'PARENT_DELETED'
  constructor(code: 'MOSQUE_HAS_ACTIVE_PROJECTS' | 'PARENT_DELETED', message: string) {
    super(message)
    this.code = code
  }
}

function toIso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : value
}

function parseEntityType(raw: unknown): TrashEntityType {
  if (typeof raw !== 'string') throw new ValidationError('entityType: expected string')
  const trimmed = raw.trim()
  if (
    trimmed === 'form_template' ||
    trimmed === 'engineering_form_template' ||
    trimmed === 'engineering_form_templates'
  ) {
    throw new ForbiddenError('قوالب الاستمارات الهندسية الـ 41 الأصلية محمية ولا يمكن حذفها.')
  }
  if (!VALID_TRASH_ENTITY_TYPES.includes(trimmed as TrashEntityType)) {
    throw new ValidationError('entityType: unsupported entity type')
  }
  return trimmed as TrashEntityType
}

function mapPgTrashError(err: unknown): never {
  const msg = err && typeof err === 'object' && 'message' in err ? String(err.message) : ''
  if (msg.includes('SYSTEM_TEMPLATE_PROTECTED')) {
    throw new ForbiddenError('قوالب الاستمارات الهندسية الـ 41 الأصلية محمية ولا يمكن حذفها.')
  }
  if (msg.includes('MOSQUE_HAS_ACTIVE_PROJECTS')) {
    throw new TrashConflictError(
      'MOSQUE_HAS_ACTIVE_PROJECTS',
      'لا يمكن حذف ملف المسجد لوجود مشاريع نشطة مرتبطة به. احذف أو انقل مشاريعه النشطة أولًا.',
    )
  }
  if (msg.includes('PARENT_PROJECT_DELETED')) {
    throw new TrashConflictError(
      'PARENT_DELETED',
      'المشروع الأب لهذا العنصر محذوف حاليًا. استعد المشروع الأب أولًا أو اختر استعادتهما معًا.',
    )
  }
  if (msg.includes('PARENT_VISIT_DELETED')) {
    throw new TrashConflictError(
      'PARENT_DELETED',
      'الزيارة الأب لهذا العنصر محذوفة حاليًا. استعد الزيارة أولًا أو اختر استعادتهما معًا.',
    )
  }
  if (msg.includes('PARENT_NOTE_DELETED')) {
    throw new TrashConflictError(
      'PARENT_DELETED',
      'الملاحظة الأب لهذا المرفق محذوفة حاليًا. استعد الملاحظة أولًا أو اختر استعادتهما معًا.',
    )
  }
  if (msg.includes('ENTITY_NOT_FOUND')) {
    throw new NotFoundError('العنصر غير موجود أو تم نقله بالفعل.')
  }
  throw err
}

export class TrashService {
  private readonly pool: Pool

  constructor(pool: Pool) {
    this.pool = pool
  }

  async listTrash(session: TrustedSession): Promise<TrashItemRecord[]> {
    return withActor(this.pool, session, async (db) => {
      const res = await db.query<{
        entityType: TrashEntityType
        entityId: string
        title: string
        subtitle: string
        projectId: string | null
        projectName: string
        parentDeleted: boolean
        parentDeletedLabel: string
        deletedAt: Date | string
        deletedBy: string | null
        deletedByName: string
      }>('SELECT * FROM app.list_trash()')

      return res.rows.map((r) => ({
        entityType: r.entityType,
        entityId: r.entityId,
        title: r.title,
        subtitle: r.subtitle,
        projectId: r.projectId,
        projectName: r.projectName,
        parentDeleted: r.parentDeleted,
        parentDeletedLabel: r.parentDeletedLabel,
        deletedAt: toIso(r.deletedAt),
        deletedBy: r.deletedBy,
        deletedByName: r.deletedByName || 'مستخدم النظام',
      }))
    })
  }

  async softDelete(session: TrustedSession, rawInput: unknown): Promise<SoftDeleteResponse> {
    const data = inputObject(rawInput, ['entityType', 'entityId'])
    const entityType = parseEntityType(data.entityType)
    const entityId = uuid(data.entityId, 'entityId')

    try {
      return await withActor(this.pool, session, async (db) => {
        const res = await db.query<{ result: SoftDeleteResponse }>(
          'SELECT app.soft_delete_entity($1, $2) AS result',
          [entityType, entityId],
        )
        return res.rows[0]!.result
      })
    } catch (err) {
      mapPgTrashError(err)
    }
  }

  async restore(session: TrustedSession, rawInput: unknown): Promise<RestoreResponse> {
    const data = inputObject(rawInput, ['entityType', 'entityId', 'restoreParent'])
    const entityType = parseEntityType(data.entityType)
    const entityId = uuid(data.entityId, 'entityId')
    const restoreParent = data.restoreParent === true
    if (data.restoreParent !== undefined && typeof data.restoreParent !== 'boolean') {
      throw new ValidationError('restoreParent: expected boolean')
    }

    try {
      return await withActor(this.pool, session, async (db) => {
        const res = await db.query<{ result: RestoreResponse }>(
          'SELECT app.restore_entity($1, $2, $3) AS result',
          [entityType, entityId, restoreParent],
        )
        return res.rows[0]!.result
      })
    } catch (err) {
      mapPgTrashError(err)
    }
  }
}
