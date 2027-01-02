// Phase 8: Saved user signatures, form submission approval signatures, and user watermark preferences.
// All data access executes under PostgreSQL RLS with StorageAdapter opaque keys and zero hard DELETE.
import type { Pool } from 'pg'
import type { AllowedImageMediaType } from '../../shared/field.ts'
import {
  sanitizeCustomLabelsPreferences,
  sanitizeLabelList,
  type CustomLabelsPreferences,
} from '../../shared/labels.ts'
import type {
  FormSignatureRecord,
  SavedSignatureRecord,
  SignatureSourceKind,
  SignerRole,
  UserPreferencesRecord,
} from '../../shared/signatures.ts'
import { inputObject, uuid, ValidationError } from '../contracts/validation.ts'
import { withActor, type TrustedSession } from '../data/session.ts'
import { requirePermission } from '../domain/authorization.ts'
import { NotFoundError } from '../domain/errors.ts'
import { createOpaqueStorageKey, PayloadTooLargeError, validateImageBuffer } from '../storage/imageValidation.ts'
import type { StorageAdapter } from '../storage/storageAdapter.ts'

const MAX_SIGNATURE_BYTES = 2 * 1024 * 1024 // 2 MB
const VALID_ROLES: readonly SignerRole[] = ['supervisor', 'contractor', 'imam', 'project_manager', 'other']

function toIso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : value
}

function sanitizeFilename(name: string | undefined): string | null {
  if (!name) return null
  const base = name.replace(/\\/g, '/').split('/').pop()?.trim() ?? ''
  if (!base) return null
  return base.slice(0, 255)
}

function parseSignerRole(raw: unknown): SignerRole {
  if (raw === undefined || raw === null || raw === '') return 'supervisor'
  if (typeof raw !== 'string' || !VALID_ROLES.includes(raw as SignerRole)) {
    throw new ValidationError('signerRole: invalid role')
  }
  return raw as SignerRole
}

function optionalText(value: unknown, field: string, max: number): string {
  if (value === undefined || value === null || value === '') return ''
  if (typeof value !== 'string') throw new ValidationError(`${field}: expected string`)
  const trimmed = value.trim()
  if (trimmed.length > max) throw new ValidationError(`${field}: exceeds ${max} characters`)
  return trimmed
}

function userLabelsKey(userId: string): string {
  const uid = uuid(userId, 'userId').toLowerCase()
  return `${uid.slice(0, 2)}/${uid}.json`
}

export class SignaturesService {
  private readonly pool: Pool
  private readonly storage: StorageAdapter

  constructor(pool: Pool, storage: StorageAdapter) {
    this.pool = pool
    this.storage = storage
  }

  private async readLegacyCustomLabels(userId: string): Promise<CustomLabelsPreferences> {
    try {
      const buf = await this.storage.get(userLabelsKey(userId))
      if (!buf) return {}
      const parsed: unknown = JSON.parse(buf.toString('utf8'))
      return sanitizeCustomLabelsPreferences(parsed)
    } catch {
      return {}
    }
  }

  async getPreferences(session: TrustedSession): Promise<UserPreferencesRecord> {
    const dbPref = await withActor(this.pool, session, async (db) => {
      const res = await db.query<{
        watermarkEnabled: boolean
        customLabels: unknown
        jobTitle: string
        updatedAt: Date | string
      }>(
        'SELECT watermark_enabled AS "watermarkEnabled", custom_labels AS "customLabels", COALESCE(job_title, \'\') AS "jobTitle", updated_at AS "updatedAt" FROM app.user_preferences WHERE user_id = internal.actor()',
      )
      const row = res.rows[0]
      return {
        hasRow: Boolean(row),
        watermarkEnabled: row ? row.watermarkEnabled : true,
        customLabels: row ? sanitizeCustomLabelsPreferences(row.customLabels) : {},
        jobTitle: row ? row.jobTitle : '',
        updatedAt: row ? toIso(row.updatedAt) : null,
      }
    })

    if (Object.keys(dbPref.customLabels).length > 0) {
      return {
        watermarkEnabled: dbPref.watermarkEnabled,
        updatedAt: dbPref.updatedAt,
        customLabels: dbPref.customLabels,
        jobTitle: dbPref.jobTitle,
      }
    }

    // One-time fallback migration from legacy per-user JSON file in StorageAdapter
    // so no supervisor loses previously customized daily visit tags.
    const legacyLabels = await this.readLegacyCustomLabels(session.userId)
    if (Object.keys(legacyLabels).length > 0) {
      const migrated = await withActor(this.pool, session, async (db) => {
        const res = await db.query<{ watermarkEnabled: boolean; updatedAt: Date | string }>(
          `INSERT INTO app.user_preferences(user_id, watermark_enabled, custom_labels)
           VALUES(internal.actor(), $1, $2::jsonb)
           ON CONFLICT (user_id) DO UPDATE
             SET custom_labels = CASE
               WHEN app.user_preferences.custom_labels = '{}'::jsonb THEN EXCLUDED.custom_labels
               ELSE app.user_preferences.custom_labels
             END
           RETURNING watermark_enabled AS "watermarkEnabled", updated_at AS "updatedAt"`,
          [dbPref.watermarkEnabled, JSON.stringify(legacyLabels)],
        )
        return {
          watermarkEnabled: res.rows[0]!.watermarkEnabled,
          updatedAt: toIso(res.rows[0]!.updatedAt),
        }
      })
      return {
        ...migrated,
        customLabels: legacyLabels,
        jobTitle: dbPref.jobTitle,
      }
    }

    return {
      watermarkEnabled: dbPref.watermarkEnabled,
      updatedAt: dbPref.updatedAt,
      customLabels: {},
      jobTitle: dbPref.jobTitle,
    }
  }

  async updatePreferences(session: TrustedSession, input: unknown): Promise<UserPreferencesRecord> {
    const data = inputObject(input, ['watermarkEnabled', 'customLabels', 'jobTitle'])
    const hasWatermark = data.watermarkEnabled !== undefined
    const hasLabels = data.customLabels !== undefined
    const hasJobTitle = data.jobTitle !== undefined
    if (!hasWatermark && !hasLabels && !hasJobTitle) {
      throw new ValidationError('At least one preference field is required')
    }
    if (hasWatermark && typeof data.watermarkEnabled !== 'boolean') {
      throw new ValidationError('watermarkEnabled: expected boolean')
    }
    const cleanJobTitle = hasJobTitle ? optionalText(data.jobTitle, 'jobTitle', 120) : undefined

    let labelPatch: Record<string, unknown> | undefined
    if (hasLabels) {
      if (data.customLabels === null || typeof data.customLabels !== 'object' || Array.isArray(data.customLabels)) {
        throw new ValidationError('customLabels: expected object')
      }
      labelPatch = data.customLabels as Record<string, unknown>
      const allowedScopes = new Set(['projectTypes', 'dailySections', 'lessonCategories'])
      for (const key of Object.keys(labelPatch)) {
        if (!allowedScopes.has(key)) throw new ValidationError(`customLabels.${key}: unknown scope`)
      }
    }

    // Read legacy labels before DB transaction only if needed for merge on first write
    const legacyFallback = labelPatch ? await this.readLegacyCustomLabels(session.userId) : {}

    return withActor(this.pool, session, async (db) => {
      const existingRes = await db.query<{ watermarkEnabled: boolean; customLabels: unknown; jobTitle: string }>(
        'SELECT watermark_enabled AS "watermarkEnabled", custom_labels AS "customLabels", COALESCE(job_title, \'\') AS "jobTitle" FROM app.user_preferences WHERE user_id = internal.actor()',
      )
      const existingRow = existingRes.rows[0]
      const currentDbLabels = existingRow ? sanitizeCustomLabelsPreferences(existingRow.customLabels) : {}
      const baseLabels = Object.keys(currentDbLabels).length > 0 ? currentDbLabels : legacyFallback

      const mergedLabels: CustomLabelsPreferences = { ...baseLabels }
      if (labelPatch) {
        for (const scope of ['projectTypes', 'dailySections', 'lessonCategories'] as const) {
          if (!(scope in labelPatch)) continue
          const rawVal = labelPatch[scope]
          if (rawVal === null) {
            delete mergedLabels[scope]
          } else {
            const cleaned = sanitizeLabelList(rawVal, scope)
            if (!cleaned) throw new ValidationError(`customLabels.${scope}: expected non-empty valid label array`)
            mergedLabels[scope] = cleaned
          }
        }
      }

      const nextWatermark = hasWatermark
        ? (data.watermarkEnabled as boolean)
        : (existingRow ? existingRow.watermarkEnabled : true)
      const nextJobTitle = hasJobTitle ? (cleanJobTitle ?? '') : (existingRow ? existingRow.jobTitle : '')

      const res = await db.query<{
        watermarkEnabled: boolean
        customLabels: unknown
        jobTitle: string
        updatedAt: Date | string
      }>(
        `INSERT INTO app.user_preferences(user_id, watermark_enabled, custom_labels, job_title)
         VALUES(internal.actor(), $1, $2::jsonb, $3)
         ON CONFLICT (user_id) DO UPDATE
           SET watermark_enabled = EXCLUDED.watermark_enabled,
               custom_labels = EXCLUDED.custom_labels,
               job_title = EXCLUDED.job_title
         RETURNING watermark_enabled AS "watermarkEnabled", custom_labels AS "customLabels", COALESCE(job_title, '') AS "jobTitle", updated_at AS "updatedAt"`,
        [nextWatermark, JSON.stringify(mergedLabels), nextJobTitle],
      )

      return {
        watermarkEnabled: res.rows[0]!.watermarkEnabled,
        updatedAt: toIso(res.rows[0]!.updatedAt),
        customLabels: sanitizeCustomLabelsPreferences(res.rows[0]!.customLabels),
        jobTitle: res.rows[0]!.jobTitle,
      }
    })
  }

  async getSavedSignature(session: TrustedSession): Promise<SavedSignatureRecord | null> {
    return withActor(this.pool, session, async (db) => {
      const res = await db.query<{
        id: string
        mediaType: AllowedImageMediaType
        byteSize: number | string
        originalFilename: string | null
        inkColor: string | null
        strokeWidth: 'thin' | 'medium' | 'thick' | null
        sourceMode: 'draw' | 'upload' | null
        createdAt: Date | string
      }>(
        `SELECT id, media_type AS "mediaType", byte_size AS "byteSize",
                original_filename AS "originalFilename",
                ink_color AS "inkColor", stroke_width AS "strokeWidth", source_mode AS "sourceMode",
                created_at AS "createdAt"
         FROM app.user_signatures
         WHERE user_id = internal.actor() AND archived_at IS NULL`,
      )
      const row = res.rows[0]
      if (!row) return null
      return {
        id: row.id,
        mediaType: row.mediaType,
        byteSize: Number(row.byteSize),
        originalFilename: row.originalFilename,
        inkColor: row.inkColor,
        strokeWidth: row.strokeWidth,
        sourceMode: row.sourceMode,
        createdAt: toIso(row.createdAt),
      }
    })
  }

  async readSavedSignatureContent(session: TrustedSession): Promise<{
    mediaType: AllowedImageMediaType
    byteSize: number
    data: Buffer
    originalFilename: string | null
  }> {
    const meta = await withActor(this.pool, session, async (db) => {
      const res = await db.query<{
        storageKey: string
        mediaType: AllowedImageMediaType
        byteSize: number | string
        originalFilename: string | null
      }>(
        `SELECT storage_key AS "storageKey", media_type AS "mediaType",
                byte_size AS "byteSize", original_filename AS "originalFilename"
         FROM app.user_signatures
         WHERE user_id = internal.actor() AND archived_at IS NULL`,
      )
      return res.rows[0]
    })
    if (!meta) throw new NotFoundError('Saved signature not found')
    const data = await this.storage.get(meta.storageKey)
    if (!data) throw new NotFoundError('Saved signature binary not found')
    return {
      mediaType: meta.mediaType,
      byteSize: Number(meta.byteSize),
      data,
      originalFilename: meta.originalFilename,
    }
  }

  async uploadSavedSignature(
    session: TrustedSession,
    data: Buffer,
    meta: {
      declaredMediaType?: string
      originalFilename?: string
      inkColor?: string
      strokeWidth?: string
      sourceMode?: string
    },
  ): Promise<SavedSignatureRecord> {
    if (data.length > MAX_SIGNATURE_BYTES) throw new PayloadTooLargeError('Signature exceeds 2MB limit')
    const verified = validateImageBuffer(data, meta.declaredMediaType)
    const originalFilename = sanitizeFilename(meta.originalFilename)
    const storageKey = createOpaqueStorageKey(verified.extension)
    const inkColor = meta.inkColor && /^#[0-9a-fA-F]{6}$/.test(meta.inkColor.trim()) ? meta.inkColor.trim() : null
    const strokeWidth =
      meta.strokeWidth === 'thin' || meta.strokeWidth === 'medium' || meta.strokeWidth === 'thick'
        ? meta.strokeWidth
        : null
    const sourceMode = meta.sourceMode === 'draw' || meta.sourceMode === 'upload' ? meta.sourceMode : null

    await this.storage.put(storageKey, data)
    try {
      return await withActor(this.pool, session, async (db) => {
        await db.query(
          'UPDATE app.user_signatures SET archived_at = clock_timestamp() WHERE user_id = internal.actor() AND archived_at IS NULL',
        )
        const inserted = await db.query<{
          id: string
          mediaType: AllowedImageMediaType
          byteSize: number | string
          originalFilename: string | null
          inkColor: string | null
          strokeWidth: 'thin' | 'medium' | 'thick' | null
          sourceMode: 'draw' | 'upload' | null
          createdAt: Date | string
        }>(
          `INSERT INTO app.user_signatures(storage_key, media_type, byte_size, original_filename, ink_color, stroke_width, source_mode)
           VALUES($1, $2, $3, $4, $5, $6, $7)
           RETURNING id, media_type AS "mediaType", byte_size AS "byteSize",
                     original_filename AS "originalFilename",
                     ink_color AS "inkColor", stroke_width AS "strokeWidth", source_mode AS "sourceMode",
                     created_at AS "createdAt"`,
          [storageKey, verified.mediaType, verified.byteSize, originalFilename, inkColor, strokeWidth, sourceMode],
        )
        const row = inserted.rows[0]!
        return {
          id: row.id,
          mediaType: row.mediaType,
          byteSize: Number(row.byteSize),
          originalFilename: row.originalFilename,
          inkColor: row.inkColor,
          strokeWidth: row.strokeWidth,
          sourceMode: row.sourceMode,
          createdAt: toIso(row.createdAt),
        }
      })
    } catch (err) {
      await this.storage.delete(storageKey).catch(() => {})
      throw err
    }
  }

  async archiveSavedSignature(session: TrustedSession): Promise<void> {
    await withActor(this.pool, session, async (db) => {
      await db.query(
        'UPDATE app.user_signatures SET archived_at = clock_timestamp() WHERE user_id = internal.actor() AND archived_at IS NULL',
      )
    })
  }

  async listFormSignatures(
    session: TrustedSession,
    projectId: string,
    submissionId: string,
  ): Promise<FormSignatureRecord[]> {
    const pid = uuid(projectId, 'projectId')
    const sid = uuid(submissionId, 'submissionId')
    return withActor(this.pool, session, async (db) => {
      const check = await db.query<{ allowed: boolean }>('SELECT internal.can_read($1) AS allowed', [pid])
      requirePermission(check.rows[0]?.allowed === true)
      const res = await db.query<{
        id: string
        projectId: string
        formSubmissionId: string
        signerRole: SignerRole
        signerName: string
        signerTitle: string
        sourceKind: SignatureSourceKind
        mediaType: AllowedImageMediaType
        byteSize: number | string
        createdBy: string
        createdByName: string
        createdAt: Date | string
        canEdit: boolean
      }>(
        `SELECT s.id, s.project_id AS "projectId", s.form_submission_id AS "formSubmissionId",
                s.signer_role AS "signerRole", s.signer_name AS "signerName", s.signer_title AS "signerTitle",
                s.source_kind AS "sourceKind", s.media_type AS "mediaType", s.byte_size AS "byteSize",
                s.created_by AS "createdBy", s.created_by_name AS "createdByName", s.created_at AS "createdAt",
                internal.edits_form_submission(s.form_submission_id) AS "canEdit"
         FROM app.form_signatures s
         WHERE s.project_id = $1 AND s.form_submission_id = $2 AND s.archived_at IS NULL
         ORDER BY s.created_at ASC, s.id ASC`,
        [pid, sid],
      )
      return res.rows.map((r) => ({
        id: r.id,
        projectId: r.projectId,
        formSubmissionId: r.formSubmissionId,
        signerRole: r.signerRole,
        signerName: r.signerName,
        signerTitle: r.signerTitle,
        sourceKind: r.sourceKind,
        mediaType: r.mediaType,
        byteSize: Number(r.byteSize),
        createdBy: r.createdBy,
        createdByName: r.createdByName,
        createdAt: toIso(r.createdAt),
        canEdit: r.canEdit,
      }))
    })
  }

  async readFormSignatureContent(
    session: TrustedSession,
    projectId: string,
    submissionId: string,
    signatureId: string,
  ): Promise<{ mediaType: AllowedImageMediaType; byteSize: number; data: Buffer }> {
    const pid = uuid(projectId, 'projectId')
    const sid = uuid(submissionId, 'submissionId')
    const sigId = uuid(signatureId, 'signatureId')
    const meta = await withActor(this.pool, session, async (db) => {
      const check = await db.query<{ allowed: boolean }>('SELECT internal.can_read($1) AS allowed', [pid])
      requirePermission(check.rows[0]?.allowed === true)
      const res = await db.query<{
        storageKey: string
        mediaType: AllowedImageMediaType
        byteSize: number | string
      }>(
        `SELECT storage_key AS "storageKey", media_type AS "mediaType", byte_size AS "byteSize"
         FROM app.form_signatures
         WHERE project_id = $1 AND form_submission_id = $2 AND id = $3 AND archived_at IS NULL`,
        [pid, sid, sigId],
      )
      return res.rows[0]
    })
    if (!meta) throw new NotFoundError('Form signature not found')
    const data = await this.storage.get(meta.storageKey)
    if (!data) throw new NotFoundError('Form signature binary not found')
    return { mediaType: meta.mediaType, byteSize: Number(meta.byteSize), data }
  }

  async applySavedSignatureToForm(
    session: TrustedSession,
    projectId: string,
    submissionId: string,
    input: unknown,
  ): Promise<FormSignatureRecord> {
    const pid = uuid(projectId, 'projectId')
    const sid = uuid(submissionId, 'submissionId')
    const data = input === undefined ? {} : inputObject(input, ['signerRole', 'signerName', 'signerTitle'])
    const signerRole = parseSignerRole(data.signerRole)
    const customName = optionalText(data.signerName, 'signerName', 120)
    const signerTitle = optionalText(data.signerTitle, 'signerTitle', 120)

    // Pre-check edit permission and load the user's current saved signature.
    const pre = await withActor(this.pool, session, async (db) => {
      const sub = await db.query<{ allowed: boolean }>(
        'SELECT internal.edits_form_submission(id) AS allowed FROM app.engineering_form_submissions WHERE project_id=$1 AND id=$2 AND archived_at IS NULL',
        [pid, sid],
      )
      if (!sub.rows[0]) throw new NotFoundError('Form submission not found')
      requirePermission(sub.rows[0].allowed === true)

      const userRow = await db.query<{ name: string }>('SELECT display_name AS name FROM app.users WHERE id = internal.actor()')
      const sigRow = await db.query<{
        storageKey: string
        mediaType: AllowedImageMediaType
        byteSize: number | string
      }>(
        'SELECT storage_key AS "storageKey", media_type AS "mediaType", byte_size AS "byteSize" FROM app.user_signatures WHERE user_id = internal.actor() AND archived_at IS NULL',
      )
      if (!sigRow.rows[0]) throw new NotFoundError('No saved signature configured for user')
      return {
        signerName: customName || userRow.rows[0]?.name || 'المشرف',
        savedKey: sigRow.rows[0].storageKey,
        mediaType: sigRow.rows[0].mediaType,
      }
    })

    const savedBytes = await this.storage.get(pre.savedKey)
    if (!savedBytes) throw new NotFoundError('Saved signature binary missing')
    const verified = validateImageBuffer(savedBytes, pre.mediaType)
    // Copy into an independent immutable storage key so future saved-signature changes never alter historical forms!
    const snapshotKey = createOpaqueStorageKey(verified.extension)
    await this.storage.put(snapshotKey, savedBytes)

    try {
      return await this.insertFormSignatureRow(session, pid, sid, {
        signerRole,
        signerName: pre.signerName,
        signerTitle,
        sourceKind: 'saved',
        storageKey: snapshotKey,
        mediaType: verified.mediaType,
        byteSize: verified.byteSize,
      })
    } catch (err) {
      await this.storage.delete(snapshotKey).catch(() => {})
      throw err
    }
  }

  async addDrawnSignatureToForm(
    session: TrustedSession,
    projectId: string,
    submissionId: string,
    bytes: Buffer,
    meta: { declaredMediaType?: string; signerRole?: string; signerName?: string; signerTitle?: string },
  ): Promise<FormSignatureRecord> {
    const pid = uuid(projectId, 'projectId')
    const sid = uuid(submissionId, 'submissionId')
    if (bytes.length > MAX_SIGNATURE_BYTES) throw new PayloadTooLargeError('Signature exceeds 2MB limit')
    const verified = validateImageBuffer(bytes, meta.declaredMediaType)
    const signerRole = parseSignerRole(meta.signerRole)
    const customName = optionalText(meta.signerName, 'signerName', 120)
    const signerTitle = optionalText(meta.signerTitle, 'signerTitle', 120)

    const resolvedName = await withActor(this.pool, session, async (db) => {
      const sub = await db.query<{ allowed: boolean }>(
        'SELECT internal.edits_form_submission(id) AS allowed FROM app.engineering_form_submissions WHERE project_id=$1 AND id=$2 AND archived_at IS NULL',
        [pid, sid],
      )
      if (!sub.rows[0]) throw new NotFoundError('Form submission not found')
      requirePermission(sub.rows[0].allowed === true)
      if (customName) return customName
      const u = await db.query<{ name: string }>('SELECT display_name AS name FROM app.users WHERE id = internal.actor()')
      return u.rows[0]?.name || 'المشرف'
    })

    const storageKey = createOpaqueStorageKey(verified.extension)
    await this.storage.put(storageKey, bytes)
    try {
      return await this.insertFormSignatureRow(session, pid, sid, {
        signerRole,
        signerName: resolvedName,
        signerTitle,
        sourceKind: 'drawn',
        storageKey,
        mediaType: verified.mediaType,
        byteSize: verified.byteSize,
      })
    } catch (err) {
      await this.storage.delete(storageKey).catch(() => {})
      throw err
    }
  }

  private async insertFormSignatureRow(
    session: TrustedSession,
    pid: string,
    sid: string,
    row: {
      signerRole: SignerRole
      signerName: string
      signerTitle: string
      sourceKind: SignatureSourceKind
      storageKey: string
      mediaType: AllowedImageMediaType
      byteSize: number
    },
  ): Promise<FormSignatureRecord> {
    return withActor(this.pool, session, async (db) => {
      const inserted = await db.query<{
        id: string
        projectId: string
        formSubmissionId: string
        signerRole: SignerRole
        signerName: string
        signerTitle: string
        sourceKind: SignatureSourceKind
        mediaType: AllowedImageMediaType
        byteSize: number | string
        createdBy: string
        createdByName: string
        createdAt: Date | string
        canEdit: boolean
      }>(
        `INSERT INTO app.form_signatures(
          project_id, form_submission_id, signer_role, signer_name, signer_title,
          source_kind, storage_key, media_type, byte_size
         )
         VALUES($1, $2, $3, $4, $5, $6, $7, $8, $9)
         RETURNING id, project_id AS "projectId", form_submission_id AS "formSubmissionId",
                   signer_role AS "signerRole", signer_name AS "signerName", signer_title AS "signerTitle",
                   source_kind AS "sourceKind", media_type AS "mediaType", byte_size AS "byteSize",
                   created_by AS "createdBy", created_by_name AS "createdByName", created_at AS "createdAt",
                   internal.edits_form_submission(form_submission_id) AS "canEdit"`,
        [
          pid,
          sid,
          row.signerRole,
          row.signerName,
          row.signerTitle,
          row.sourceKind,
          row.storageKey,
          row.mediaType,
          row.byteSize,
        ],
      )
      const r = inserted.rows[0]!
      return {
        id: r.id,
        projectId: r.projectId,
        formSubmissionId: r.formSubmissionId,
        signerRole: r.signerRole,
        signerName: r.signerName,
        signerTitle: r.signerTitle,
        sourceKind: r.sourceKind,
        mediaType: r.mediaType,
        byteSize: Number(r.byteSize),
        createdBy: r.createdBy,
        createdByName: r.createdByName,
        createdAt: toIso(r.createdAt),
        canEdit: r.canEdit,
      }
    })
  }

  async archiveFormSignature(
    session: TrustedSession,
    projectId: string,
    submissionId: string,
    signatureId: string,
  ): Promise<void> {
    const pid = uuid(projectId, 'projectId')
    const sid = uuid(submissionId, 'submissionId')
    const sigId = uuid(signatureId, 'signatureId')
    await withActor(this.pool, session, async (db) => {
      const check = await db.query<{ allowed: boolean }>(
        'SELECT internal.edits_form_submission(form_submission_id) AS allowed FROM app.form_signatures WHERE project_id=$1 AND form_submission_id=$2 AND id=$3 AND archived_at IS NULL',
        [pid, sid, sigId],
      )
      if (!check.rows[0]) throw new NotFoundError('Form signature not found')
      requirePermission(check.rows[0].allowed === true)
      await db.query(
        'UPDATE app.form_signatures SET archived_at = clock_timestamp() WHERE project_id=$1 AND form_submission_id=$2 AND id=$3 AND archived_at IS NULL',
        [pid, sid, sigId],
      )
    })
  }
}
