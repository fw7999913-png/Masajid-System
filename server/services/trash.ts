// Unified Soft Delete & Trash Bin server service.
// Soft delete / restore run strictly via PostgreSQL SECURITY DEFINER RPCs (015_soft_delete_and_trash.sql).
// Permanent deletion (single item, empty trash, retention cleanup) runs through the admin-only RPCs of
// 018_trash_permanent_purge.sql and then unlinks the removed rows' files from the storage directory.
import type { Pool } from 'pg'
import {
  DEFAULT_TRASH_RETENTION_DAYS,
  trashDaysRemaining,
  VALID_TRASH_ENTITY_TYPES,
  type PurgeResponse,
  type RestoreResponse,
  type SoftDeleteResponse,
  type TrashEntityType,
  type TrashItemRecord,
} from '../../shared/trash.ts'
import { inputObject, uuid, ValidationError } from '../contracts/validation.ts'
import { withActor, type TrustedSession } from '../data/session.ts'
import { ForbiddenError } from '../domain/authorization.ts'
import { NotFoundError } from '../domain/errors.ts'
import type { StorageAdapter } from '../storage/storageAdapter.ts'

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
  if (msg.includes('VIEWER_FORBIDDEN')) {
    throw new ForbiddenError('مستوى «مطّلع» لا يملك صلاحية الحذف أو الاستعادة في سلة المحذوفات.')
  }
  if (msg.includes('DEPT_MANAGER_REQUIRED')) {
    throw new ForbiddenError('الاستعادة والحذف النهائي مخصصان لمدير القسم أو مدير النظام فقط.')
  }
  if (msg.includes('FORM_LOCKED')) {
    throw new ForbiddenError('لا يمكن حذف استمارة معتمدة ومقفولة إلا بعد فك القفل من مدير القسم.')
  }
  if (msg.includes('FORM_OWNED_BY_OTHER')) {
    throw new ForbiddenError('لا يمكن حذف استمارة مستلَمة بواسطة مشرف آخر إلا لمدير القسم أو مدير النظام.')
  }
  if (msg.includes('OWNERSHIP_REQUIRED')) {
    throw new ForbiddenError('يمكنك حذف السجلات التي أنشأتها فقط؛ حذف سجلات الآخرين مخصص لمدير القسم أو مدير النظام.')
  }
  if (msg.includes('ADMIN_REQUIRED')) {
    throw new ForbiddenError('هذه العملية متاحة لمدير النظام فقط.')
  }
  if (msg.includes('NOT_IN_TRASH')) {
    throw new TrashConflictError('PARENT_DELETED', 'العنصر ليس في سلة المحذوفات.')
  }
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
  private readonly storage: StorageAdapter | undefined
  readonly retentionDays: number

  constructor(pool: Pool, storage?: StorageAdapter, retentionDays: number = DEFAULT_TRASH_RETENTION_DAYS) {
    this.pool = pool
    this.storage = storage
    this.retentionDays = Number.isInteger(retentionDays) && retentionDays >= 1 ? retentionDays : DEFAULT_TRASH_RETENTION_DAYS
  }

  /** Unlinks files after the DB transaction committed; a missing file (ENOENT) is never an error. */
  private async removeFiles(keys: readonly string[]): Promise<number> {
    if (!this.storage) return 0
    let removed = 0
    for (const key of new Set(keys)) {
      try {
        await this.storage.delete(key)
        removed += 1
      } catch (err) {
        console.error('trash purge: failed to remove stored file', key, err)
      }
    }
    return removed
  }

  private async finishPurge(result: { purged: number; storageKeys: string[] }): Promise<PurgeResponse> {
    const filesRemoved = await this.removeFiles(result.storageKeys)
    return { purged: result.purged, filesRemoved }
  }

  /** Admin only (enforced inside PostgreSQL): permanently delete one trashed item and its files. */
  async purgeEntity(session: TrustedSession, rawInput: unknown): Promise<PurgeResponse> {
    const data = inputObject(rawInput, ['entityType', 'entityId'])
    const entityType = parseEntityType(data.entityType)
    const entityId = uuid(data.entityId, 'entityId')
    try {
      const result = await withActor(this.pool, session, async (db) => {
        const res = await db.query<{ result: { purged: number; storageKeys: string[] } }>(
          'SELECT app.purge_trash_entity($1, $2) AS result',
          [entityType, entityId],
        )
        return res.rows[0]!.result
      })
      return await this.finishPurge(result)
    } catch (err) {
      mapPgTrashError(err)
    }
  }

  /** Admin only (enforced inside PostgreSQL): empty the whole trash and delete every related file. */
  async purgeAll(session: TrustedSession): Promise<PurgeResponse> {
    try {
      const result = await withActor(this.pool, session, async (db) => {
        const res = await db.query<{ result: { purged: number; storageKeys: string[] } }>(
          'SELECT app.purge_all_trash() AS result',
        )
        return res.rows[0]!.result
      })
      return await this.finishPurge(result)
    } catch (err) {
      mapPgTrashError(err)
    }
  }

  /** Scheduled cleanup: permanently deletes items trashed more than `retentionDays` days ago. */
  async purgeExpired(): Promise<PurgeResponse> {
    const client = await this.pool.connect()
    try {
      await client.query('BEGIN')
      const res = await client.query<{ result: { purged: number; storageKeys: string[] } }>(
        'SELECT app.purge_expired_trash($1) AS result',
        [this.retentionDays],
      )
      await client.query('COMMIT')
      return await this.finishPurge(res.rows[0]!.result)
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {})
      throw err
    } finally {
      client.release()
    }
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

      const now = new Date()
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
        purgeAt: new Date(new Date(toIso(r.deletedAt)).getTime() + this.retentionDays * 86_400_000).toISOString(),
        daysRemaining: trashDaysRemaining(toIso(r.deletedAt), this.retentionDays, now),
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
