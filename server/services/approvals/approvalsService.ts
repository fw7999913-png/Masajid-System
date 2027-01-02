// Unified Core Approvals & Direct PDF/Image Signing Service (projects / inventory / management).
// Enforces module authorization (blocking external accounts & viewer writes), PostgreSQL RLS,
// atomic sequential transitions, return-for-revision invalidation, and direct PDF/QR stamping.
import { randomBytes } from 'node:crypto'
import type { Pool, PoolClient } from 'pg'
import type {
  ApprovalCommitteeMember,
  ApprovalCommitteeRecord,
  ApprovalFixedFormRecord,
  ApprovalListFilter,
  ApprovalRequestDetail,
  ApprovalRequestSummary,
  ApprovalRoutingMode,
  ApprovalSignatureSource,
  ApprovalSignerCandidate,
  ApprovalSlotInput,
  ApprovalSourceMediaType,
  ApprovalStatus,
  ApprovalStepRecord,
  ApprovalStepStatus,
  ApprovalTemplateRecord,
  ApprovalTemplateSlot,
  ApprovalVerificationResult,
  OfficialStampStatusResponse,
} from '../../../shared/approvals.ts'
import type { ModuleAccessMap, ModuleKey } from '../../../shared/projects.ts'
import { inputObject, text, uuid, ValidationError } from '../../contracts/validation.ts'
import { withActor, type TrustedSession } from '../../data/session.ts'
import {
  canApplyOfficialStamp,
  canManageOfficialStampAsset,
  ForbiddenError,
  hasModuleAccess,
  isExternalAccount,
  requireModuleAccess,
  type ModuleAuthorizationActor,
} from '../../domain/authorization.ts'
import { NotFoundError } from '../../domain/errors.ts'
import {
  createOpaqueDocumentStorageKey,
  validateDocumentBuffer,
  type DocumentExtension,
} from '../../storage/documentValidation.ts'
import {
  createOpaqueStorageKey,
  PayloadTooLargeError,
  validateImageBuffer,
} from '../../storage/imageValidation.ts'
import type { StorageAdapter } from '../../storage/storageAdapter.ts'
import type { WebPushService } from '../push/webPushService.ts'
import {
  inspectSourceDocument,
  stampApprovalDocument,
  type DocumentInspectionResult,
  type SignatureStampEntry,
} from './pdfStamper.ts'

const VALID_MODULES: readonly ModuleKey[] = ['projects', 'inventory', 'management']
const VALID_ROUTING_MODES: readonly ApprovalRoutingMode[] = ['parallel', 'sequential']
const VALID_SOURCE_MIMES: readonly ApprovalSourceMediaType[] = [
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/webp',
]
const VALID_FILTERS: readonly ApprovalListFilter[] = ['all', 'mine', 'pending', 'approved', 'returned']
const STORAGE_KEY_RE = /^[0-9a-f]{2}\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp|pdf)$/
const MAX_SIGNATURE_BYTES = 2 * 1024 * 1024
const MAX_OFFICIAL_STAMP_BYTES = 5 * 1024 * 1024

export class ApprovalConflictError extends Error {
  readonly code: string
  constructor(code: string, message: string) {
    super(message)
    this.code = code
  }
}

export interface UploadedApprovalSource {
  storageKey: string
  mediaType: ApprovalSourceMediaType
  filename: string
  byteSize: number
  pageCount: number
  pages: DocumentInspectionResult['pages']
}

export interface ApprovalBinaryResult {
  mediaType: string
  extension: string
  originalFilename: string
  data: Buffer
}

function toIso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : value
}

function parseModuleKey(raw: unknown): ModuleKey {
  if (typeof raw === 'string' && VALID_MODULES.includes(raw as ModuleKey)) {
    return raw as ModuleKey
  }
  throw new ValidationError('moduleKey: expected projects, inventory, or management')
}

function parseRoutingMode(raw: unknown, fallback: ApprovalRoutingMode = 'parallel'): ApprovalRoutingMode {
  if (raw === undefined || raw === null || raw === '') return fallback
  if (typeof raw === 'string' && VALID_ROUTING_MODES.includes(raw as ApprovalRoutingMode)) {
    return raw as ApprovalRoutingMode
  }
  throw new ValidationError('routingMode: expected parallel or sequential')
}

function parseCommitteeMembers(raw: unknown): ApprovalCommitteeMember[] {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > 20) {
    throw new ValidationError('members: expected between 1 and 20 signers')
  }
  const seen = new Set<string>()
  const out: ApprovalCommitteeMember[] = []
  for (let idx = 0; idx < raw.length; idx += 1) {
    const obj = inputObject(raw[idx], ['signerUserId', 'signerRoleLabel'])
    const signerUserId = uuid(obj.signerUserId, `members[${idx}].signerUserId`)
    if (seen.has(signerUserId)) continue
    seen.add(signerUserId)
    out.push({
      signerUserId,
      signerRoleLabel: parseOptionalText(obj.signerRoleLabel, `members[${idx}].signerRoleLabel`, 120),
    })
  }
  if (out.length === 0) {
    throw new ValidationError('members: expected at least one signer')
  }
  return out
}

function parseFilter(raw: unknown): ApprovalListFilter {
  if (raw === undefined || raw === null || raw === '') return 'all'
  if (typeof raw === 'string' && VALID_FILTERS.includes(raw as ApprovalListFilter)) {
    return raw as ApprovalListFilter
  }
  throw new ValidationError('filter: invalid approval filter')
}

function parseOptionalText(raw: unknown, field: string, max: number): string {
  if (raw === undefined || raw === null || raw === '') return ''
  if (typeof raw !== 'string') throw new ValidationError(`${field}: expected string`)
  const trimmed = raw.trim()
  if (trimmed.length > max) throw new ValidationError(`${field}: exceeds ${max} characters`)
  return trimmed
}

function parsePct(raw: unknown, field: string, min: number, max: number, fallback?: number): number {
  if ((raw === undefined || raw === null) && fallback !== undefined) return fallback
  const n = typeof raw === 'number' ? raw : Number(raw)
  if (!Number.isFinite(n) || n < min || n > max) {
    throw new ValidationError(`${field}: expected number between ${min} and ${max}`)
  }
  return Math.round(n * 100) / 100
}

function parsePositiveInt(raw: unknown, field: string, min: number, max: number): number {
  const n = typeof raw === 'number' ? raw : Number(raw)
  if (!Number.isInteger(n) || n < min || n > max) {
    throw new ValidationError(`${field}: expected integer between ${min} and ${max}`)
  }
  return n
}

function sanitizeFilename(raw: string | undefined, fallbackExt: string): string {
  const base = (raw ?? '').replace(/\\/g, '/').split('/').pop()?.trim() ?? ''
  if (!base) return `document.${fallbackExt}`
  return base.slice(0, 255)
}

function parseStorageKey(raw: unknown, field: string): string {
  if (typeof raw !== 'string' || !STORAGE_KEY_RE.test(raw)) {
    throw new ValidationError(`${field}: invalid storage key`)
  }
  return raw
}

function parseSourceMediaType(raw: unknown): ApprovalSourceMediaType {
  if (typeof raw === 'string' && VALID_SOURCE_MIMES.includes(raw as ApprovalSourceMediaType)) {
    return raw as ApprovalSourceMediaType
  }
  throw new ValidationError('sourceMediaType: expected pdf or png/jpeg/webp image')
}

function parseSlots(raw: unknown, pageCount: number): ApprovalSlotInput[] {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > 20) {
    throw new ValidationError('steps: expected between 1 and 20 signers')
  }
  return raw.map((item, idx) => {
    const obj = inputObject(item, [
      'stepOrder',
      'signerUserId',
      'signerRoleLabel',
      'coordPage',
      'coordXPct',
      'coordYPct',
      'boxWPct',
      'boxHPct',
    ])
    return {
      stepOrder: idx + 1,
      signerUserId: uuid(obj.signerUserId, `steps[${idx}].signerUserId`),
      signerRoleLabel: parseOptionalText(obj.signerRoleLabel, `steps[${idx}].signerRoleLabel`, 120),
      coordPage: parsePositiveInt(obj.coordPage ?? 1, `steps[${idx}].coordPage`, 1, Math.max(1, pageCount)),
      coordXPct: parsePct(obj.coordXPct, `steps[${idx}].coordXPct`, 0, 100, 10),
      coordYPct: parsePct(obj.coordYPct, `steps[${idx}].coordYPct`, 0, 100, 80),
      boxWPct: parsePct(obj.boxWPct, `steps[${idx}].boxWPct`, 4, 100, 24),
      boxHPct: parsePct(obj.boxHPct, `steps[${idx}].boxHPct`, 3, 100, 12),
    }
  })
}

function parseTemplateSlots(raw: unknown): ApprovalTemplateSlot[] {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > 20) {
    throw new ValidationError('slots: expected between 1 and 20 template slots')
  }
  return raw.map((item, idx) => {
    const obj = inputObject(item, [
      'stepOrder',
      'signerUserId',
      'signerRoleLabel',
      'coordPage',
      'coordXPct',
      'coordYPct',
      'boxWPct',
      'boxHPct',
    ])
    const signerId = obj.signerUserId ? uuid(obj.signerUserId, `slots[${idx}].signerUserId`) : null
    return {
      stepOrder: idx + 1,
      signerUserId: signerId,
      signerRoleLabel: parseOptionalText(obj.signerRoleLabel, `slots[${idx}].signerRoleLabel`, 120),
      coordPage: parsePositiveInt(obj.coordPage ?? 1, `slots[${idx}].coordPage`, 1, 200),
      coordXPct: parsePct(obj.coordXPct, `slots[${idx}].coordXPct`, 0, 100, 10),
      coordYPct: parsePct(obj.coordYPct, `slots[${idx}].coordYPct`, 0, 100, 80),
      boxWPct: parsePct(obj.boxWPct, `slots[${idx}].boxWPct`, 4, 100, 24),
      boxHPct: parsePct(obj.boxHPct, `slots[${idx}].boxHPct`, 3, 100, 12),
    }
  })
}

function generateVerificationCode(): string {
  const now = new Date()
  const y = now.getUTCFullYear()
  const m = String(now.getUTCMonth() + 1).padStart(2, '0')
  const d = String(now.getUTCDate()).padStart(2, '0')
  const token = randomBytes(4).toString('hex').toUpperCase()
  return `MSJ-${y}${m}${d}-${token}`
}

function extensionForMediaType(mediaType: string): DocumentExtension {
  switch (mediaType) {
    case 'application/pdf':
      return 'pdf'
    case 'image/png':
      return 'png'
    case 'image/jpeg':
      return 'jpg'
    case 'image/webp':
      return 'webp'
    default:
      return 'pdf'
  }
}

interface RawRequestRow {
  id: string
  moduleKey: ModuleKey
  projectId: string | null
  projectName: string | null
  title: string
  description: string
  status: ApprovalStatus
  routingMode?: ApprovalRoutingMode
  sourceStorageKey: string
  sourceMediaType: ApprovalSourceMediaType
  sourceFilename: string
  sourceByteSize: number | string
  pageCount: number | string
  stampedStorageKey: string | null
  appendSignaturePage: boolean
  verificationCode: string | null
  lockedAt: Date | string | null
  returnReason: string | null
  rejectionReason: string | null
  cycleNumber: number | string
  createdBy: string
  createdByName: string
  createdAt: Date | string
  updatedAt: Date | string
}

interface RawStepRow {
  id: string
  requestId: string
  cycleNumber: number | string
  stepOrder: number | string
  signerUserId: string
  signerName: string
  signerRoleLabel: string
  status: ApprovalStepStatus
  coordPage: number | string
  coordXPct: number | string
  coordYPct: number | string
  boxWPct: number | string
  boxHPct: number | string
  signatureStorageKey: string | null
  signatureSource: ApprovalSignatureSource | null
  showStampMeta?: boolean
  applyOfficialStamp?: boolean
  actionNote: string | null
  actedAt: Date | string | null
}

function mapStepRow(row: RawStepRow): ApprovalStepRecord {
  return {
    id: row.id,
    requestId: row.requestId,
    cycleNumber: Number(row.cycleNumber),
    stepOrder: Number(row.stepOrder),
    signerUserId: row.signerUserId,
    signerName: row.signerName,
    signerRoleLabel: row.signerRoleLabel,
    status: row.status,
    coordPage: Number(row.coordPage),
    coordXPct: Number(row.coordXPct),
    coordYPct: Number(row.coordYPct),
    boxWPct: Number(row.boxWPct),
    boxHPct: Number(row.boxHPct),
    signatureSource: row.signatureSource,
    showStampMeta: row.showStampMeta === true,
    applyOfficialStamp: row.applyOfficialStamp === true,
    actionNote: row.actionNote,
    actedAt: row.actedAt ? toIso(row.actedAt) : null,
  }
}

function buildSummary(
  row: RawRequestRow,
  currentSteps: readonly ApprovalStepRecord[],
  actorId: string,
  actor?: ModuleAuthorizationActor,
): ApprovalRequestSummary {
  const activeSteps = currentSteps.filter((s) => s.status === 'active')
  const myActiveStep = activeSteps.find((s) => s.signerUserId === actorId) ?? null
  const primaryActiveStep = myActiveStep ?? activeSteps[0] ?? null
  const approvedSteps = currentSteps.filter((s) => s.status === 'approved').length
  const remainingSteps = currentSteps.filter((s) => s.status === 'active' || s.status === 'waiting')
  const remainingSignerNames = remainingSteps.map((s) => s.signerName).filter(Boolean)
  const activeSignerIds = activeSteps.map((s) => s.signerUserId)
  const routingMode: ApprovalRoutingMode = row.routingMode === 'parallel' ? 'parallel' : 'sequential'

  const canArchive = actor
    ? actor.isAdmin || (!row.lockedAt && (row.createdBy === actorId || hasModuleAccess(actor, row.moduleKey, 'dept_manager')))
    : false
  const canResubmit = actor
    ? !row.lockedAt &&
      (row.status === 'draft' || row.status === 'returned') &&
      (actor.isAdmin ||
        hasModuleAccess(actor, row.moduleKey, 'dept_manager') ||
        (row.createdBy === actorId && hasModuleAccess(actor, row.moduleKey, 'supervisor')))
    : false

  return {
    id: row.id,
    moduleKey: row.moduleKey,
    projectId: row.projectId,
    projectName: row.projectName,
    title: row.title,
    description: row.description,
    status: row.status,
    routingMode,
    sourceMediaType: row.sourceMediaType,
    sourceFilename: row.sourceFilename,
    sourceByteSize: Number(row.sourceByteSize),
    pageCount: Number(row.pageCount),
    hasStampedFile: Boolean(row.stampedStorageKey),
    appendSignaturePage: row.appendSignaturePage,
    verificationCode: row.verificationCode,
    lockedAt: row.lockedAt ? toIso(row.lockedAt) : null,
    returnReason: row.returnReason,
    rejectionReason: row.rejectionReason,
    cycleNumber: Number(row.cycleNumber),
    createdBy: row.createdBy,
    createdByName: row.createdByName,
    createdAt: toIso(row.createdAt),
    updatedAt: toIso(row.updatedAt),
    totalSteps: currentSteps.length,
    approvedSteps,
    currentStepOrder: primaryActiveStep ? primaryActiveStep.stepOrder : null,
    currentSignerId: primaryActiveStep ? primaryActiveStep.signerUserId : null,
    currentSignerName: primaryActiveStep ? primaryActiveStep.signerName : null,
    activeSignerIds,
    remainingSignerNames,
    isMyTurn: Boolean(myActiveStep && row.status === 'pending'),
    canArchive,
    canResubmit,
  }
}

export class ApprovalsService {
  private readonly pool: Pool
  private readonly storage: StorageAdapter
  private readonly webPush?: WebPushService

  constructor(pool: Pool, storage: StorageAdapter, _appOrigin = '', webPush?: WebPushService) {
    this.pool = pool
    this.storage = storage
    this.webPush = webPush
    void _appOrigin
  }

  private firePushNotification(
    session: TrustedSession,
    recipientIds: readonly string[],
    title: string,
    bodyText: string,
    requestId: string,
  ): void {
    if (!this.webPush || recipientIds.length === 0) return
    void this.webPush
      .notifyUsers(session, recipientIds, {
        title,
        body: bodyText,
        url: `/approvals/${encodeURIComponent(requestId)}`,
        tag: `approval-${requestId}`,
      })
      .catch(() => {})
  }

  private assertInternal(actor: ModuleAuthorizationActor): void {
    if (isExternalAccount(actor)) {
      throw new ForbiddenError('حسابات المقاولين والاستشاريين محجوبة عن نظام الاعتمادات.')
    }
  }

  private canManageRequest(actor: ModuleAuthorizationActor, userId: string, req: { createdBy: string; moduleKey: ModuleKey; lockedAt: Date | string | null }): boolean {
    if (req.lockedAt) return false
    if (actor.isAdmin) return true
    if (hasModuleAccess(actor, req.moduleKey, 'dept_manager')) return true
    return req.createdBy === userId && hasModuleAccess(actor, req.moduleKey, 'supervisor')
  }

  private canArchiveRequest(actor: ModuleAuthorizationActor, userId: string, req: { createdBy: string; moduleKey: ModuleKey; lockedAt: Date | string | null }): boolean {
    if (actor.isAdmin) return true
    if (req.lockedAt) return false
    if (hasModuleAccess(actor, req.moduleKey, 'dept_manager')) return true
    return req.createdBy === userId
  }

  async listInternalSigners(
    session: TrustedSession,
    actor: ModuleAuthorizationActor,
  ): Promise<ApprovalSignerCandidate[]> {
    this.assertInternal(actor)
    return withActor(this.pool, session, async (db) => {
      const res = await db.query<{
        id: string
        displayName: string
        isSystemAdmin: boolean
        canApplyOfficialStamp: boolean
        moduleAccess: ModuleAccessMap
        jobTitle: string
      }>(
        `SELECT id, display_name AS "displayName",
                is_system_admin AS "isSystemAdmin",
                can_apply_official_stamp AS "canApplyOfficialStamp",
                module_access AS "moduleAccess",
                job_title AS "jobTitle"
         FROM internal.list_approval_signers_v2()`,
      )
      return res.rows.map((r) => ({
        id: r.id,
        name: r.displayName,
        jobTitle: r.jobTitle || '',
        isAdmin: r.isSystemAdmin,
        canApplyOfficialStamp: r.canApplyOfficialStamp === true,
        moduleAccess: r.moduleAccess,
      }))
    })
  }

  async uploadSourceDocument(
    session: TrustedSession,
    actor: ModuleAuthorizationActor,
    moduleKeyRaw: unknown,
    data: Buffer,
    declaredMediaType?: string,
    originalFilename?: string,
  ): Promise<UploadedApprovalSource> {
    this.assertInternal(actor)
    const moduleKey = parseModuleKey(moduleKeyRaw)
    if (!actor.isAdmin) {
      requireModuleAccess(actor, moduleKey, 'supervisor')
    }

    const validated = validateDocumentBuffer(data, declaredMediaType, originalFilename)
    if (!VALID_SOURCE_MIMES.includes(validated.mediaType as ApprovalSourceMediaType)) {
      throw new ValidationError('source: expected PDF or PNG/JPEG/WebP image only')
    }
    const mediaType = validated.mediaType as ApprovalSourceMediaType
    const inspection = await inspectSourceDocument(data, mediaType)
    if (inspection.pageCount < 1 || inspection.pageCount > 200) {
      throw new ValidationError('source: PDF page count must be between 1 and 200')
    }

    const storageKey = createOpaqueDocumentStorageKey(validated.extension)
    const filename = sanitizeFilename(originalFilename, validated.extension)
    await this.storage.put(storageKey, data)

    // Verify session is active in DB as well
    try {
      await withActor(this.pool, session, async (db) => {
        const chk = await db.query<{ ok: boolean }>('SELECT internal.is_internal_active_user() AS ok')
        if (!chk.rows[0]?.ok) throw new ForbiddenError('ليست لديك صلاحية رفع وثائق الاعتماد.')
      })
    } catch (err) {
      await this.storage.delete(storageKey).catch(() => {})
      throw err
    }

    return {
      storageKey,
      mediaType,
      filename,
      byteSize: validated.byteSize,
      pageCount: inspection.pageCount,
      pages: inspection.pages,
    }
  }

  async createRequest(
    session: TrustedSession,
    actor: ModuleAuthorizationActor,
    rawBody: unknown,
  ): Promise<ApprovalRequestDetail> {
    this.assertInternal(actor)
    const body = inputObject(rawBody, [
      'moduleKey',
      'projectId',
      'title',
      'description',
      'routingMode',
      'sourceStorageKey',
      'sourceMediaType',
      'sourceFilename',
      'sourceByteSize',
      'pageCount',
      'appendSignaturePage',
      'steps',
      'saveAsDraft',
    ])

    const moduleKey = parseModuleKey(body.moduleKey)
    if (!actor.isAdmin) {
      requireModuleAccess(actor, moduleKey, 'supervisor')
    }

    const title = text(body.title, 'title', 240)
    const description = parseOptionalText(body.description, 'description', 4000)
    const routingMode = parseRoutingMode(body.routingMode, 'sequential')
    const projectId = body.projectId ? uuid(body.projectId, 'projectId') : null
    const sourceStorageKey = parseStorageKey(body.sourceStorageKey, 'sourceStorageKey')
    const sourceMediaType = parseSourceMediaType(body.sourceMediaType)
    const sourceFilename = sanitizeFilename(
      typeof body.sourceFilename === 'string' ? body.sourceFilename : undefined,
      extensionForMediaType(sourceMediaType),
    )
    const sourceByteSize = parsePositiveInt(body.sourceByteSize, 'sourceByteSize', 1, 20_971_520)
    const pageCount = parsePositiveInt(body.pageCount ?? 1, 'pageCount', 1, 200)
    const appendSignaturePage = body.appendSignaturePage === true
    const saveAsDraft = body.saveAsDraft === true
    const slots = parseSlots(body.steps, pageCount)

    // Verify source file actually exists in storage
    const existingBytes = await this.storage.get(sourceStorageKey)
    if (!existingBytes) {
      throw new ValidationError('sourceStorageKey: uploaded source document not found')
    }

    const requestId = await withActor(this.pool, session, async (db) => {
      const inserted = await db.query<{ id: string }>(
        `INSERT INTO app.approval_requests(
          module_key, project_id, title, description, status, routing_mode,
          source_storage_key, source_media_type, source_filename, source_byte_size,
          page_count, append_signature_page, cycle_number
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, 1)
         RETURNING id`,
        [
          moduleKey,
          projectId,
          title,
          description,
          saveAsDraft ? 'draft' : 'pending',
          routingMode,
          sourceStorageKey,
          sourceMediaType,
          sourceFilename,
          sourceByteSize,
          pageCount,
          appendSignaturePage,
        ],
      )
      const id = inserted.rows[0]!.id

      for (const slot of slots) {
        const isActive = !saveAsDraft && (routingMode === 'parallel' || slot.stepOrder === 1)
        const stepStatus: ApprovalStepStatus = isActive ? 'active' : 'waiting'
        await db.query(
          `INSERT INTO app.approval_steps(
            request_id, cycle_number, step_order, signer_user_id, signer_role_label,
            status, coord_page, coord_x_pct, coord_y_pct, box_w_pct, box_h_pct
           ) VALUES ($1, 1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
          [
            id,
            slot.stepOrder,
            slot.signerUserId,
            slot.signerRoleLabel ?? '',
            stepStatus,
            slot.coordPage,
            slot.coordXPct,
            slot.coordYPct,
            slot.boxWPct ?? 24,
            slot.boxHPct ?? 12,
          ],
        )
      }
      return id
    })

    if (!saveAsDraft) {
      const notifyIds = (routingMode === 'parallel'
        ? slots.map((s) => s.signerUserId)
        : [slots[0]!.signerUserId]
      ).filter((uid) => uid !== session.userId)
      this.firePushNotification(
        session,
        notifyIds,
        'طلب اعتماد بانتظار توقيعك',
        `وصل طلب اعتماد جديد: «${title}»`,
        requestId,
      )
    }

    return this.getRequestDetail(session, actor, requestId)
  }

  private async loadStepsMap(
    db: PoolClient,
    requestIds: readonly string[],
  ): Promise<Map<string, RawStepRow[]>> {
    const map = new Map<string, RawStepRow[]>()
    if (requestIds.length === 0) return map
    const res = await db.query<RawStepRow>(
      `SELECT s.id, s.request_id AS "requestId", s.cycle_number AS "cycleNumber",
              s.step_order AS "stepOrder", s.signer_user_id AS "signerUserId",
              u.display_name AS "signerName", s.signer_role_label AS "signerRoleLabel",
              s.status, s.coord_page AS "coordPage",
              s.coord_x_pct AS "coordXPct", s.coord_y_pct AS "coordYPct",
              s.box_w_pct AS "boxWPct", s.box_h_pct AS "boxHPct",
              s.signature_storage_key AS "signatureStorageKey",
              s.signature_source AS "signatureSource",
              s.show_stamp_meta AS "showStampMeta",
              s.apply_official_stamp AS "applyOfficialStamp",
              s.action_note AS "actionNote", s.acted_at AS "actedAt"
       FROM app.approval_steps s
       JOIN app.users u ON u.id = s.signer_user_id
       WHERE s.request_id = ANY($1::uuid[])
       ORDER BY s.cycle_number ASC, s.step_order ASC`,
      [requestIds],
    )
    for (const row of res.rows) {
      const list = map.get(row.requestId) ?? []
      list.push(row)
      map.set(row.requestId, list)
    }
    return map
  }

  async listRequests(
    session: TrustedSession,
    actor: ModuleAuthorizationActor,
    options: {
      moduleKey?: unknown
      filter?: unknown
      projectId?: unknown
      query?: unknown
    } = {},
  ): Promise<ApprovalRequestSummary[]> {
    this.assertInternal(actor)
    const moduleKey = options.moduleKey ? parseModuleKey(options.moduleKey) : null
    if (moduleKey && !actor.isAdmin) {
      requireModuleAccess(actor, moduleKey, 'viewer')
    }
    const filter = parseFilter(options.filter)
    const projectId = options.projectId ? uuid(options.projectId, 'projectId') : null
    const q = parseOptionalText(options.query, 'q', 120).toLowerCase()

    return withActor(this.pool, session, async (db) => {
      const params: unknown[] = []
      const where: string[] = ['r.archived_at IS NULL']
      if (moduleKey) {
        params.push(moduleKey)
        where.push(`r.module_key = $${params.length}`)
      }
      if (projectId) {
        params.push(projectId)
        where.push(`r.project_id = $${params.length}`)
      }
      if (filter === 'pending') {
        where.push(`r.status = 'pending'`)
      } else if (filter === 'approved') {
        where.push(`r.status = 'approved'`)
      } else if (filter === 'returned') {
        where.push(`r.status IN ('returned', 'rejected')`)
      } else if (filter === 'mine') {
        where.push(
          `r.status = 'pending' AND EXISTS (
             SELECT 1 FROM app.approval_steps s
             WHERE s.request_id = r.id
               AND s.cycle_number = r.cycle_number
               AND s.signer_user_id = internal.actor()
               AND s.status = 'active'
           )`,
        )
      }

      const res = await db.query<RawRequestRow>(
        `SELECT r.id, r.module_key AS "moduleKey", r.project_id AS "projectId",
                p.name AS "projectName", r.title, r.description, r.status,
                r.routing_mode AS "routingMode",
                r.source_storage_key AS "sourceStorageKey",
                r.source_media_type AS "sourceMediaType",
                r.source_filename AS "sourceFilename",
                r.source_byte_size AS "sourceByteSize",
                r.page_count AS "pageCount",
                r.stamped_storage_key AS "stampedStorageKey",
                r.append_signature_page AS "appendSignaturePage",
                r.verification_code AS "verificationCode",
                r.locked_at AS "lockedAt",
                r.return_reason AS "returnReason",
                r.rejection_reason AS "rejectionReason",
                r.cycle_number AS "cycleNumber",
                r.created_by AS "createdBy",
                u.display_name AS "createdByName",
                r.created_at AS "createdAt",
                r.updated_at AS "updatedAt"
         FROM app.approval_requests r
         JOIN app.users u ON u.id = r.created_by
         LEFT JOIN app.projects p ON p.id = r.project_id
         WHERE ${where.join(' AND ')}
         ORDER BY r.updated_at DESC, r.created_at DESC
         LIMIT 200`,
        params,
      )

      const stepsMap = await this.loadStepsMap(
        db,
        res.rows.map((r) => r.id),
      )

      let summaries = res.rows.map((row) => {
        const allSteps = stepsMap.get(row.id) ?? []
        const currentSteps = allSteps
          .filter((s) => Number(s.cycleNumber) === Number(row.cycleNumber))
          .map(mapStepRow)
        return buildSummary(row, currentSteps, session.userId, actor)
      })

      if (q) {
        summaries = summaries.filter(
          (item) =>
            item.title.toLowerCase().includes(q) ||
            item.createdByName.toLowerCase().includes(q) ||
            (item.projectName?.toLowerCase().includes(q) ?? false) ||
            (item.currentSignerName?.toLowerCase().includes(q) ?? false) ||
            (item.remainingSignerNames?.some((n) => n.toLowerCase().includes(q)) ?? false),
        )
      }

      return summaries
    })
  }

  async listPendingMine(
    session: TrustedSession,
    actor: ModuleAuthorizationActor,
  ): Promise<ApprovalRequestSummary[]> {
    return this.listRequests(session, actor, { filter: 'mine' })
  }

  async getRequestDetail(
    session: TrustedSession,
    actor: ModuleAuthorizationActor,
    requestIdRaw: unknown,
  ): Promise<ApprovalRequestDetail> {
    this.assertInternal(actor)
    const requestId = uuid(requestIdRaw, 'requestId')

    return withActor(this.pool, session, async (db) => {
      const res = await db.query<RawRequestRow>(
        `SELECT r.id, r.module_key AS "moduleKey", r.project_id AS "projectId",
                p.name AS "projectName", r.title, r.description, r.status,
                r.routing_mode AS "routingMode",
                r.source_storage_key AS "sourceStorageKey",
                r.source_media_type AS "sourceMediaType",
                r.source_filename AS "sourceFilename",
                r.source_byte_size AS "sourceByteSize",
                r.page_count AS "pageCount",
                r.stamped_storage_key AS "stampedStorageKey",
                r.append_signature_page AS "appendSignaturePage",
                r.verification_code AS "verificationCode",
                r.locked_at AS "lockedAt",
                r.return_reason AS "returnReason",
                r.rejection_reason AS "rejectionReason",
                r.cycle_number AS "cycleNumber",
                r.created_by AS "createdBy",
                u.display_name AS "createdByName",
                r.created_at AS "createdAt",
                r.updated_at AS "updatedAt"
         FROM app.approval_requests r
         JOIN app.users u ON u.id = r.created_by
         LEFT JOIN app.projects p ON p.id = r.project_id
         WHERE r.id = $1 AND r.archived_at IS NULL`,
        [requestId],
      )
      const row = res.rows[0]
      if (!row) throw new NotFoundError('Approval request not found')

      const stepsMap = await this.loadStepsMap(db, [row.id])
      const allSteps = (stepsMap.get(row.id) ?? []).map(mapStepRow)
      const cycle = Number(row.cycleNumber)
      const currentSteps = allSteps.filter((s) => s.cycleNumber === cycle)
      const previousCycleSteps = allSteps.filter((s) => s.cycleNumber < cycle)
      const summary = buildSummary(row, currentSteps, session.userId, actor)
      const canManage = this.canManageRequest(actor, session.userId, row)
      const canArchive = this.canArchiveRequest(actor, session.userId, row)

      return {
        ...summary,
        steps: currentSteps,
        previousCycleSteps,
        canSignNow: summary.isMyTurn && !row.lockedAt,
        canEdit: canManage && (row.status === 'draft' || row.status === 'returned'),
        canResubmit: canManage && (row.status === 'draft' || row.status === 'returned'),
        canArchive,
      }
    })
  }

  async updateRequest(
    session: TrustedSession,
    actor: ModuleAuthorizationActor,
    requestIdRaw: unknown,
    rawBody: unknown,
  ): Promise<ApprovalRequestDetail> {
    this.assertInternal(actor)
    const requestId = uuid(requestIdRaw, 'requestId')
    const body = inputObject(rawBody, [
      'title',
      'description',
      'routingMode',
      'projectId',
      'sourceStorageKey',
      'sourceMediaType',
      'sourceFilename',
      'sourceByteSize',
      'pageCount',
      'appendSignaturePage',
      'steps',
    ])

    await withActor(this.pool, session, async (db) => {
      const existingRes = await db.query<{
        id: string
        moduleKey: ModuleKey
        status: ApprovalStatus
        lockedAt: Date | string | null
        createdBy: string
        pageCount: number | string
        cycleNumber: number | string
      }>(
        `SELECT id, module_key AS "moduleKey", status, locked_at AS "lockedAt",
                created_by AS "createdBy", page_count AS "pageCount", cycle_number AS "cycleNumber"
         FROM app.approval_requests
         WHERE id = $1 AND archived_at IS NULL
         FOR UPDATE`,
        [requestId],
      )
      const existing = existingRes.rows[0]
      if (!existing) throw new NotFoundError('Approval request not found')
      if (existing.lockedAt) {
        throw new ApprovalConflictError('APPROVAL_LOCKED', 'الوثيقة مقفولة نهائيًا ولا يمكن تعديلها.')
      }
      if (!this.canManageRequest(actor, session.userId, existing)) {
        throw new ForbiddenError('ليست لديك صلاحية تعديل هذا الطلب.')
      }
      if (existing.status !== 'draft' && existing.status !== 'returned') {
        throw new ApprovalConflictError(
          'INVALID_STATE',
          'يمكن تعديل الطلب فقط عندما يكون مسودة أو مُعادًا للتعديل.',
        )
      }

      const updates: string[] = []
      const params: unknown[] = []
      let effectivePageCount = Number(existing.pageCount)

      if (body.title !== undefined) {
        params.push(text(body.title, 'title', 240))
        updates.push(`title = $${params.length}`)
      }
      if (body.description !== undefined) {
        params.push(parseOptionalText(body.description, 'description', 4000))
        updates.push(`description = $${params.length}`)
      }
      if (body.routingMode !== undefined) {
        params.push(parseRoutingMode(body.routingMode, 'parallel'))
        updates.push(`routing_mode = $${params.length}`)
      }
      if (body.projectId !== undefined) {
        params.push(body.projectId ? uuid(body.projectId, 'projectId') : null)
        updates.push(`project_id = $${params.length}`)
      }
      if (body.appendSignaturePage !== undefined) {
        params.push(Boolean(body.appendSignaturePage))
        updates.push(`append_signature_page = $${params.length}`)
      }
      if (body.sourceStorageKey !== undefined) {
        const key = parseStorageKey(body.sourceStorageKey, 'sourceStorageKey')
        const bytes = await this.storage.get(key)
        if (!bytes) throw new ValidationError('sourceStorageKey: uploaded source document not found')
        const mediaType = parseSourceMediaType(body.sourceMediaType)
        const filename = sanitizeFilename(
          typeof body.sourceFilename === 'string' ? body.sourceFilename : undefined,
          extensionForMediaType(mediaType),
        )
        const byteSize = parsePositiveInt(body.sourceByteSize, 'sourceByteSize', 1, 20_971_520)
        effectivePageCount = parsePositiveInt(body.pageCount ?? 1, 'pageCount', 1, 200)
        params.push(key, mediaType, filename, byteSize, effectivePageCount)
        const base = params.length - 4
        updates.push(
          `source_storage_key = $${base}`,
          `source_media_type = $${base + 1}`,
          `source_filename = $${base + 2}`,
          `source_byte_size = $${base + 3}`,
          `page_count = $${base + 4}`,
          `stamped_storage_key = NULL`,
        )
      }

      if (updates.length > 0) {
        params.push(requestId)
        await db.query(
          `UPDATE app.approval_requests SET ${updates.join(', ')} WHERE id = $${params.length}`,
          params,
        )
      }

      if (body.steps !== undefined) {
        const slots = parseSlots(body.steps, effectivePageCount)
        const nextCycle = Number(existing.cycleNumber) + 1
        await db.query(
          `UPDATE app.approval_steps
           SET status = 'invalidated'
           WHERE request_id = $1 AND cycle_number = $2 AND status <> 'invalidated'`,
          [requestId, Number(existing.cycleNumber)],
        )
        await db.query(
          `UPDATE app.approval_requests SET cycle_number = $2, stamped_storage_key = NULL WHERE id = $1`,
          [requestId, nextCycle],
        )
        for (const slot of slots) {
          await db.query(
            `INSERT INTO app.approval_steps(
              request_id, cycle_number, step_order, signer_user_id, signer_role_label,
              status, coord_page, coord_x_pct, coord_y_pct, box_w_pct, box_h_pct
             ) VALUES ($1, $2, $3, $4, $5, 'waiting', $6, $7, $8, $9, $10)`,
            [
              requestId,
              nextCycle,
              slot.stepOrder,
              slot.signerUserId,
              slot.signerRoleLabel ?? '',
              slot.coordPage,
              slot.coordXPct,
              slot.coordYPct,
              slot.boxWPct ?? 24,
              slot.boxHPct ?? 12,
            ],
          )
        }
      }
    })

    return this.getRequestDetail(session, actor, requestId)
  }

  async resubmitRequest(
    session: TrustedSession,
    actor: ModuleAuthorizationActor,
    requestIdRaw: unknown,
    rawBody?: unknown,
  ): Promise<ApprovalRequestDetail> {
    this.assertInternal(actor)
    const requestId = uuid(requestIdRaw, 'requestId')
    const body = rawBody && typeof rawBody === 'object'
      ? inputObject(rawBody, ['steps', 'appendSignaturePage', 'routingMode'])
      : {}

    const pushMeta = await withActor(this.pool, session, async (db) => {
      const existingRes = await db.query<{
        id: string
        moduleKey: ModuleKey
        title: string
        status: ApprovalStatus
        routingMode: ApprovalRoutingMode
        lockedAt: Date | string | null
        createdBy: string
        pageCount: number | string
        cycleNumber: number | string
      }>(
        `SELECT id, module_key AS "moduleKey", title, status, routing_mode AS "routingMode",
                locked_at AS "lockedAt", created_by AS "createdBy",
                page_count AS "pageCount", cycle_number AS "cycleNumber"
         FROM app.approval_requests
         WHERE id = $1 AND archived_at IS NULL
         FOR UPDATE`,
        [requestId],
      )
      const existing = existingRes.rows[0]
      if (!existing) throw new NotFoundError('Approval request not found')
      if (existing.lockedAt) {
        throw new ApprovalConflictError('APPROVAL_LOCKED', 'الوثيقة مقفولة نهائيًا.')
      }
      if (!this.canManageRequest(actor, session.userId, existing)) {
        throw new ForbiddenError('ليست لديك صلاحية إعادة إرسال هذا الطلب.')
      }
      if (existing.status !== 'returned' && existing.status !== 'draft') {
        throw new ApprovalConflictError(
          'INVALID_STATE',
          'يمكن إعادة الإرسال فقط للطلبات المسودة أو المُعادة للتعديل.',
        )
      }

      const effectiveRoutingMode =
        body.routingMode !== undefined
          ? parseRoutingMode(body.routingMode, existing.routingMode)
          : existing.routingMode

      const currentCycle = Number(existing.cycleNumber)
      const prevStepsRes = await db.query<RawStepRow>(
        `SELECT id, request_id AS "requestId", cycle_number AS "cycleNumber",
                step_order AS "stepOrder", signer_user_id AS "signerUserId",
                '' AS "signerName", signer_role_label AS "signerRoleLabel",
                status, coord_page AS "coordPage",
                coord_x_pct AS "coordXPct", coord_y_pct AS "coordYPct",
                box_w_pct AS "boxWPct", box_h_pct AS "boxHPct",
                signature_storage_key AS "signatureStorageKey",
                signature_source AS "signatureSource",
                action_note AS "actionNote", acted_at AS "actedAt"
         FROM app.approval_steps
         WHERE request_id = $1 AND cycle_number = $2
         ORDER BY step_order ASC`,
        [requestId, currentCycle],
      )

      const slots: ApprovalSlotInput[] =
        body.steps !== undefined
          ? parseSlots(body.steps, Number(existing.pageCount))
          : prevStepsRes.rows.map((s, idx) => ({
              stepOrder: idx + 1,
              signerUserId: s.signerUserId,
              signerRoleLabel: s.signerRoleLabel,
              coordPage: Number(s.coordPage),
              coordXPct: Number(s.coordXPct),
              coordYPct: Number(s.coordYPct),
              boxWPct: Number(s.boxWPct),
              boxHPct: Number(s.boxHPct),
            }))

      if (slots.length === 0) {
        throw new ValidationError('steps: at least one signer is required to resubmit')
      }

      // Invalidate any non-invalidated steps from the previous cycle
      await db.query(
        `UPDATE app.approval_steps
         SET status = 'invalidated'
         WHERE request_id = $1 AND cycle_number = $2 AND status <> 'invalidated'`,
        [requestId, currentCycle],
      )

      const nextCycle = currentCycle + 1
      await db.query(
        `UPDATE app.approval_requests
         SET status = 'pending',
             routing_mode = $3,
             cycle_number = $2,
             stamped_storage_key = NULL,
             return_reason = NULL,
             rejection_reason = NULL
             ${body.appendSignaturePage !== undefined ? ', append_signature_page = $4' : ''}
         WHERE id = $1`,
        body.appendSignaturePage !== undefined
          ? [requestId, nextCycle, effectiveRoutingMode, Boolean(body.appendSignaturePage)]
          : [requestId, nextCycle, effectiveRoutingMode],
      )

      for (const slot of slots) {
        const status: ApprovalStepStatus =
          effectiveRoutingMode === 'parallel' || slot.stepOrder === 1 ? 'active' : 'waiting'
        await db.query(
          `INSERT INTO app.approval_steps(
            request_id, cycle_number, step_order, signer_user_id, signer_role_label,
            status, coord_page, coord_x_pct, coord_y_pct, box_w_pct, box_h_pct
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
          [
            requestId,
            nextCycle,
            slot.stepOrder,
            slot.signerUserId,
            slot.signerRoleLabel ?? '',
            status,
            slot.coordPage,
            slot.coordXPct,
            slot.coordYPct,
            slot.boxWPct ?? 24,
            slot.boxHPct ?? 12,
          ],
        )
      }

      return {
        title: existing.title,
        routingMode: effectiveRoutingMode,
        signerIds:
          effectiveRoutingMode === 'parallel'
            ? slots.map((s) => s.signerUserId)
            : [slots[0]!.signerUserId],
      }
    })

    const notifyIds = pushMeta.signerIds.filter((uid) => uid !== session.userId)
    this.firePushNotification(
      session,
      notifyIds,
      'طلب اعتماد بانتظار توقيعك',
      `تمت إعادة إرسال الطلب للتوقيع: «${pushMeta.title}»`,
      requestId,
    )

    return this.getRequestDetail(session, actor, requestId)
  }

  async archiveRequest(
    session: TrustedSession,
    actor: ModuleAuthorizationActor,
    requestIdRaw: unknown,
  ): Promise<void> {
    this.assertInternal(actor)
    const requestId = uuid(requestIdRaw, 'requestId')

    await withActor(this.pool, session, async (db) => {
      const res = await db.query<{
        id: string
        moduleKey: ModuleKey
        createdBy: string
        lockedAt: Date | string | null
      }>(
        `SELECT id, module_key AS "moduleKey", created_by AS "createdBy", locked_at AS "lockedAt"
         FROM app.approval_requests
         WHERE id = $1 AND archived_at IS NULL
         FOR UPDATE`,
        [requestId],
      )
      const row = res.rows[0]
      if (!row) throw new NotFoundError('Approval request not found')
      if (row.lockedAt && !actor.isAdmin) {
        throw new ApprovalConflictError('APPROVAL_LOCKED', 'لا يمكن حذف وثيقة معتمدة ومقفولة نهائيًا.')
      }
      if (!this.canArchiveRequest(actor, session.userId, row)) {
        throw new ForbiddenError('ليست لديك صلاحية حذف هذا الطلب.')
      }
      await db.query(
        'UPDATE app.approval_requests SET archived_at = clock_timestamp() WHERE id = $1',
        [requestId],
      )
    })
  }

  async signCurrentStep(
    session: TrustedSession,
    actor: ModuleAuthorizationActor,
    requestIdRaw: unknown,
    rawBody: unknown,
  ): Promise<ApprovalRequestDetail> {
    this.assertInternal(actor)
    const requestId = uuid(requestIdRaw, 'requestId')
    const body = inputObject(rawBody ?? {}, [
      'useSavedSignature',
      'liveSignatureBase64',
      'liveSignatureMediaType',
      'note',
      'showStampMeta',
      'applyOfficialStamp',
    ])
    const note = parseOptionalText(body.note, 'note', 2000) || null
    const showStampMeta = body.showStampMeta === true
    const applyOfficialStamp = body.applyOfficialStamp === true

    // Strict server-side CEO-only guard (403 Forbidden for any non-CEO account)
    if (applyOfficialStamp && !canApplyOfficialStamp(actor)) {
      throw new ForbiddenError('ختم الجمعية الرسمي متاح لحساب المدير التنفيذي (CEO) فقط.')
    }

    // 1. Resolve signature binary (either live base64 PNG/JPG or user's saved signature)
    let signatureStorageKey: string | null = null
    let signatureSource: ApprovalSignatureSource = 'saved'
    let newLiveKeyToCleanup: string | null = null
    let currentSigBuffer: Buffer | null = null
    let currentSigMediaType = 'image/png'

    if (typeof body.liveSignatureBase64 === 'string' && body.liveSignatureBase64.trim().length > 0) {
      const cleaned = body.liveSignatureBase64.replace(/^data:image\/[a-z+]+;base64,/i, '').trim()
      const buf = Buffer.from(cleaned, 'base64')
      if (buf.length === 0) throw new ValidationError('liveSignatureBase64: empty signature image')
      if (buf.length > MAX_SIGNATURE_BYTES) {
        throw new PayloadTooLargeError('Signature exceeds 2MB limit')
      }
      const verified = validateImageBuffer(
        buf,
        typeof body.liveSignatureMediaType === 'string' ? body.liveSignatureMediaType : 'image/png',
      )
      signatureStorageKey = createOpaqueStorageKey(verified.extension)
      signatureSource = 'live'
      currentSigBuffer = buf
      currentSigMediaType = verified.mediaType
      await this.storage.put(signatureStorageKey, buf)
      newLiveKeyToCleanup = signatureStorageKey
    }

    // 2. Read request + current cycle steps + verify actor is the active signer
    let stampedStorageKeyToCleanup: string | null = null
    try {
      const preState = await withActor(this.pool, session, async (db) => {
        const reqRes = await db.query<RawRequestRow>(
          `SELECT r.id, r.module_key AS "moduleKey", r.project_id AS "projectId",
                  p.name AS "projectName", r.title, r.description, r.status,
                  r.routing_mode AS "routingMode",
                  r.source_storage_key AS "sourceStorageKey",
                  r.source_media_type AS "sourceMediaType",
                  r.source_filename AS "sourceFilename",
                  r.source_byte_size AS "sourceByteSize",
                  r.page_count AS "pageCount",
                  r.stamped_storage_key AS "stampedStorageKey",
                  r.append_signature_page AS "appendSignaturePage",
                  r.verification_code AS "verificationCode",
                  r.locked_at AS "lockedAt",
                  r.return_reason AS "returnReason",
                  r.rejection_reason AS "rejectionReason",
                  r.cycle_number AS "cycleNumber",
                  r.created_by AS "createdBy",
                  u.display_name AS "createdByName",
                  r.created_at AS "createdAt",
                  r.updated_at AS "updatedAt"
           FROM app.approval_requests r
           JOIN app.users u ON u.id = r.created_by
           LEFT JOIN app.projects p ON p.id = r.project_id
           WHERE r.id = $1 AND r.archived_at IS NULL`,
          [requestId],
        )
        const reqRow = reqRes.rows[0]
        if (!reqRow) throw new NotFoundError('Approval request not found')
        if (reqRow.lockedAt || reqRow.status === 'approved') {
          throw new ApprovalConflictError('APPROVAL_LOCKED', 'تم اعتماد هذه الوثيقة وقفلها نهائيًا.')
        }
        if (reqRow.status !== 'pending') {
          throw new ApprovalConflictError('INVALID_STATE', 'الطلب ليس في حالة انتظار التوقيع.')
        }

        const stepsRes = await db.query<RawStepRow>(
          `SELECT s.id, s.request_id AS "requestId", s.cycle_number AS "cycleNumber",
                  s.step_order AS "stepOrder", s.signer_user_id AS "signerUserId",
                  u.display_name AS "signerName", s.signer_role_label AS "signerRoleLabel",
                  s.status, s.coord_page AS "coordPage",
                  s.coord_x_pct AS "coordXPct", s.coord_y_pct AS "coordYPct",
                  s.box_w_pct AS "boxWPct", s.box_h_pct AS "boxHPct",
                  s.signature_storage_key AS "signatureStorageKey",
                  s.signature_source AS "signatureSource",
                  s.show_stamp_meta AS "showStampMeta",
                  s.apply_official_stamp AS "applyOfficialStamp",
                  s.action_note AS "actionNote", s.acted_at AS "actedAt"
           FROM app.approval_steps s
           JOIN app.users u ON u.id = s.signer_user_id
           WHERE s.request_id = $1 AND s.cycle_number = $2
           ORDER BY s.step_order ASC`,
          [requestId, Number(reqRow.cycleNumber)],
        )
        const activeStep = stepsRes.rows.find(
          (s) => s.status === 'active' && s.signerUserId === session.userId,
        )
        if (!activeStep) {
          throw new ApprovalConflictError(
            'NOT_CURRENT_SIGNER',
            'الدور الحالي للتوقيع مخصص لموقّع آخر أو تم توقيعك بالفعل.',
          )
        }

        let savedSig: { storageKey: string; mediaType: string } | null = null
        if (!signatureStorageKey) {
          const sigRes = await db.query<{ storageKey: string; mediaType: string }>(
            `SELECT storage_key AS "storageKey", media_type AS "mediaType"
             FROM app.user_signatures
             WHERE user_id = internal.actor() AND archived_at IS NULL`,
          )
          savedSig = sigRes.rows[0] ?? null
          if (!savedSig) {
            throw new ApprovalConflictError(
              'NO_SAVED_SIGNATURE',
              'لا يوجد توقيع شخصي محفوظ. احفظ توقيعك في البروفايل أو ارسم توقيعًا حيًا الآن.',
            )
          }
        }

        const needsOfficialStamp =
          applyOfficialStamp ||
          stepsRes.rows.some((s) => s.status === 'approved' && s.applyOfficialStamp === true)

        let officialStampMeta: { storageKey: string; mediaType: string } | null = null
        if (needsOfficialStamp) {
          const stampRes = await db.query<{ storageKey: string; mediaType: string }>(
            `SELECT storage_key AS "storageKey", media_type AS "mediaType"
             FROM app.organization_stamps
             WHERE stamp_key = 'official_association_stamp' AND archived_at IS NULL`,
          )
          officialStampMeta = stampRes.rows[0] ?? null
          if (applyOfficialStamp && !officialStampMeta) {
            throw new ApprovalConflictError(
              'NO_OFFICIAL_STAMP',
              'لم يتم رفع صورة ختم الجمعية الرسمي الشفافة بعد. يرجى رفعها من البروفايل أو إدارة النظام.',
            )
          }
        }

        return { reqRow, steps: stepsRes.rows, activeStep, savedSig, officialStampMeta }
      })

      if (!signatureStorageKey && preState.savedSig) {
        signatureStorageKey = preState.savedSig.storageKey
        currentSigMediaType = preState.savedSig.mediaType
        const savedBuf = await this.storage.get(signatureStorageKey)
        if (!savedBuf) {
          throw new ApprovalConflictError(
            'NO_SAVED_SIGNATURE',
            'تعذّر قراءة ملف التوقيع المحفوظ. أعد حفظ توقيعك أو استخدم التوقيع الحي.',
          )
        }
        currentSigBuffer = savedBuf
      }

      let officialStampBuffer: Buffer | null = null
      let officialStampMediaType: string | null = null
      if (preState.officialStampMeta) {
        const stampBuf = await this.storage.get(preState.officialStampMeta.storageKey)
        if (stampBuf) {
          officialStampBuffer = stampBuf
          officialStampMediaType = preState.officialStampMeta.mediaType
        } else if (applyOfficialStamp) {
          throw new ApprovalConflictError(
            'NO_OFFICIAL_STAMP',
            'تعذّر قراءة ملف ختم الجمعية الرسمي. يرجى إعادة رفعه من الإعدادات.',
          )
        }
      }

      const sourceBuffer = await this.storage.get(preState.reqRow.sourceStorageKey)
      if (!sourceBuffer) {
        throw new NotFoundError('Original document file not found in storage')
      }

      const nowIso = new Date().toISOString()
      const routingMode: ApprovalRoutingMode =
        preState.reqRow.routingMode === 'parallel' ? 'parallel' : 'sequential'
      const nextStep =
        routingMode === 'sequential'
          ? preState.steps.find(
              (s) => Number(s.stepOrder) > Number(preState.activeStep.stepOrder) && s.status === 'waiting',
            )
          : undefined
      const remainingOtherSteps = preState.steps.filter(
        (s) => s.id !== preState.activeStep.id && (s.status === 'active' || s.status === 'waiting'),
      )
      const isFinalStep = routingMode === 'parallel' ? remainingOtherSteps.length === 0 : !nextStep
      const verificationCode = isFinalStep ? generateVerificationCode() : null

      // Collect all approved stamps (previously approved in this cycle + current step)
      const stamps: SignatureStampEntry[] = []
      for (const step of preState.steps) {
        if (step.status === 'approved' && step.signatureStorageKey) {
          const buf = await this.storage.get(step.signatureStorageKey)
          if (buf) {
            const mediaType = step.signatureStorageKey.endsWith('.jpg')
              ? 'image/jpeg'
              : step.signatureStorageKey.endsWith('.webp')
                ? 'image/webp'
                : 'image/png'
            stamps.push({
              stepOrder: Number(step.stepOrder),
              signerName: step.signerName,
              signerRoleLabel: step.signerRoleLabel,
              signedAtIso: step.actedAt ? toIso(step.actedAt) : nowIso,
              signaturePngBuffer: buf,
              signatureMediaType: mediaType,
              coordPage: Number(step.coordPage),
              coordXPct: Number(step.coordXPct),
              coordYPct: Number(step.coordYPct),
              boxWPct: Number(step.boxWPct),
              boxHPct: Number(step.boxHPct),
              showStampMeta: step.showStampMeta === true,
              officialStampBuffer: step.applyOfficialStamp === true ? officialStampBuffer : null,
              officialStampMediaType: step.applyOfficialStamp === true ? officialStampMediaType : null,
            })
          }
        } else if (step.id === preState.activeStep.id && currentSigBuffer) {
          stamps.push({
            stepOrder: Number(step.stepOrder),
            signerName: step.signerName,
            signerRoleLabel: step.signerRoleLabel,
            signedAtIso: nowIso,
            signaturePngBuffer: currentSigBuffer,
            signatureMediaType: currentSigMediaType,
            coordPage: Number(step.coordPage),
            coordXPct: Number(step.coordXPct),
            coordYPct: Number(step.coordYPct),
            boxWPct: Number(step.boxWPct),
            boxHPct: Number(step.boxHPct),
            showStampMeta,
            officialStampBuffer: applyOfficialStamp ? officialStampBuffer : null,
            officialStampMediaType: applyOfficialStamp ? officialStampMediaType : null,
          })
        }
      }

      // 3. Generate stamped PDF directly over original document (pure transparent ink, zero QR)
      const stampedPdfBuffer = await stampApprovalDocument({
        sourceBuffer,
        sourceMediaType: preState.reqRow.sourceMediaType,
        documentTitle: preState.reqRow.title,
        stamps,
        appendSignaturePage: preState.reqRow.appendSignaturePage,
        lockedAtIso: isFinalStep ? nowIso : null,
      })

      const stampedKey = createOpaqueDocumentStorageKey('pdf')
      await this.storage.put(stampedKey, stampedPdfBuffer)
      stampedStorageKeyToCleanup = stampedKey

      // 4. Commit atomic state transition in PostgreSQL (single writable CTE preserves active-signer RLS snapshot!)
      await withActor(this.pool, session, async (db) => {
        if (isFinalStep) {
          const finalRes = await db.query<{ id: string }>(
            `WITH step_upd AS (
               UPDATE app.approval_steps
               SET status = 'approved',
                   signature_storage_key = $3,
                   signature_source = $4,
                   action_note = $5,
                   show_stamp_meta = $8,
                   apply_official_stamp = $9,
                   acted_at = clock_timestamp()
               WHERE id = $1
                 AND request_id = $2
                 AND signer_user_id = internal.actor()
                 AND status = 'active'
               RETURNING id
             )
             UPDATE app.approval_requests r
             SET status = 'approved',
                 stamped_storage_key = $6,
                 verification_code = $7,
                 locked_at = clock_timestamp()
             FROM step_upd
             WHERE r.id = $2 AND r.locked_at IS NULL
             RETURNING r.id`,
            [
              preState.activeStep.id,
              requestId,
              signatureStorageKey,
              signatureSource,
              note,
              stampedKey,
              verificationCode,
              showStampMeta,
              applyOfficialStamp,
            ],
          )
          if (finalRes.rowCount === 0) {
            throw new ApprovalConflictError(
              'NOT_CURRENT_SIGNER',
              'تعذّر إتمام التوقيع؛ تغيّرت حالة الخطوة بالفعل.',
            )
          }
        } else if (routingMode === 'parallel') {
          const parallelRes = await db.query<{ id: string }>(
            `WITH step_upd AS (
               UPDATE app.approval_steps
               SET status = 'approved',
                   signature_storage_key = $3,
                   signature_source = $4,
                   action_note = $5,
                   show_stamp_meta = $7,
                   apply_official_stamp = $8,
                   acted_at = clock_timestamp()
               WHERE id = $1
                 AND request_id = $2
                 AND signer_user_id = internal.actor()
                 AND status = 'active'
               RETURNING id
             )
             UPDATE app.approval_requests r
             SET stamped_storage_key = $6
             FROM step_upd
             WHERE r.id = $2 AND r.locked_at IS NULL
             RETURNING r.id`,
            [
              preState.activeStep.id,
              requestId,
              signatureStorageKey,
              signatureSource,
              note,
              stampedKey,
              showStampMeta,
              applyOfficialStamp,
            ],
          )
          if (parallelRes.rowCount === 0) {
            throw new ApprovalConflictError(
              'NOT_CURRENT_SIGNER',
              'تعذّر إتمام التوقيع؛ تغيّرت حالة الخطوة بالفعل.',
            )
          }
        } else {
          const midRes = await db.query<{ id: string }>(
            `WITH step_upd AS (
               UPDATE app.approval_steps
               SET status = 'approved',
                   signature_storage_key = $3,
                   signature_source = $4,
                   action_note = $5,
                   show_stamp_meta = $8,
                   apply_official_stamp = $9,
                   acted_at = clock_timestamp()
               WHERE id = $1
                 AND request_id = $2
                 AND signer_user_id = internal.actor()
                 AND status = 'active'
               RETURNING id
             ),
             next_upd AS (
               UPDATE app.approval_steps ns
               SET status = 'active'
               FROM step_upd
               WHERE ns.id = $6 AND ns.request_id = $2 AND ns.status = 'waiting'
               RETURNING ns.id
             )
             UPDATE app.approval_requests r
             SET stamped_storage_key = $7
             FROM step_upd
             WHERE r.id = $2 AND r.locked_at IS NULL
             RETURNING r.id`,
            [
              preState.activeStep.id,
              requestId,
              signatureStorageKey,
              signatureSource,
              note,
              nextStep!.id,
              stampedKey,
              showStampMeta,
              applyOfficialStamp,
            ],
          )
          if (midRes.rowCount === 0) {
            throw new ApprovalConflictError(
              'NOT_CURRENT_SIGNER',
              'تعذّر إتمام التوقيع؛ تغيّرت حالة الخطوة بالفعل.',
            )
          }
        }
      })

      stampedStorageKeyToCleanup = null
      newLiveKeyToCleanup = null

      // Fire-and-forget Web Push notification
      if (isFinalStep) {
        this.firePushNotification(
          session,
          [preState.reqRow.createdBy],
          'اكتمل اعتماد الطلب',
          `اكتملت جميع التواقيع على «${preState.reqRow.title}» وأصبح الملف المعتمد جاهزًا.`,
          requestId,
        )
      } else if (routingMode === 'sequential' && nextStep && nextStep.signerUserId !== session.userId) {
        this.firePushNotification(
          session,
          [nextStep.signerUserId],
          'طلب اعتماد بانتظار توقيعك',
          `وصل دورك لتوقيع «${preState.reqRow.title}»`,
          requestId,
        )
      }
    } finally {
      if (stampedStorageKeyToCleanup) {
        await this.storage.delete(stampedStorageKeyToCleanup).catch(() => {})
      }
      if (newLiveKeyToCleanup) {
        await this.storage.delete(newLiveKeyToCleanup).catch(() => {})
      }
    }

    return this.getRequestDetail(session, actor, requestId)
  }

  async returnCurrentStep(
    session: TrustedSession,
    actor: ModuleAuthorizationActor,
    requestIdRaw: unknown,
    rawBody: unknown,
  ): Promise<ApprovalRequestDetail> {
    this.assertInternal(actor)
    const requestId = uuid(requestIdRaw, 'requestId')
    const body = inputObject(rawBody, ['reason'])
    const reason = text(body.reason, 'reason', 2000)

    await withActor(this.pool, session, async (db) => {
      const activeRes = await db.query<{ id: string; lockedAt: Date | string | null; status: ApprovalStatus }>(
        `SELECT s.id, r.locked_at AS "lockedAt", r.status
         FROM app.approval_requests r
         LEFT JOIN app.approval_steps s
           ON s.request_id = r.id
          AND s.cycle_number = r.cycle_number
          AND s.status = 'active'
          AND s.signer_user_id = internal.actor()
         WHERE r.id = $1 AND r.archived_at IS NULL`,
        [requestId],
      )
      const row = activeRes.rows[0]
      if (!row) throw new NotFoundError('Approval request not found')
      if (row.lockedAt) {
        throw new ApprovalConflictError('APPROVAL_LOCKED', 'الوثيقة مقفولة نهائيًا ولا يمكن إعادتها.')
      }
      if (row.status !== 'pending' || !row.id) {
        throw new ApprovalConflictError('NOT_CURRENT_SIGNER', 'إجراء الإعادة للتعديل متاح للموقّع الحالي فقط.')
      }

      const res = await db.query<{ id: string }>(
        `WITH act_step AS (
           UPDATE app.approval_steps
           SET status = 'returned', action_note = $3, acted_at = clock_timestamp()
           WHERE id = $1 AND request_id = $2 AND signer_user_id = internal.actor() AND status = 'active'
           RETURNING id, cycle_number
         ),
         inv_steps AS (
           UPDATE app.approval_steps s
           SET status = 'invalidated'
           FROM act_step a
           WHERE s.request_id = $2
             AND s.cycle_number = a.cycle_number
             AND s.id <> a.id
             AND s.status IN ('approved', 'waiting', 'active')
           RETURNING s.id
         )
         UPDATE app.approval_requests r
         SET status = 'returned',
             return_reason = $3,
             stamped_storage_key = NULL
         FROM act_step
         WHERE r.id = $2 AND r.locked_at IS NULL
         RETURNING r.id`,
        [row.id, requestId, reason],
      )
      if (res.rowCount === 0) {
        throw new ApprovalConflictError('NOT_CURRENT_SIGNER', 'تعذّر تنفيذ الإعادة للتعديل.')
      }
    })

    return this.getRequestDetail(session, actor, requestId)
  }

  async rejectCurrentStep(
    session: TrustedSession,
    actor: ModuleAuthorizationActor,
    requestIdRaw: unknown,
    rawBody: unknown,
  ): Promise<ApprovalRequestDetail> {
    this.assertInternal(actor)
    const requestId = uuid(requestIdRaw, 'requestId')
    const body = inputObject(rawBody, ['reason'])
    const reason = text(body.reason, 'reason', 2000)

    await withActor(this.pool, session, async (db) => {
      const activeRes = await db.query<{ id: string; lockedAt: Date | string | null; status: ApprovalStatus }>(
        `SELECT s.id, r.locked_at AS "lockedAt", r.status
         FROM app.approval_requests r
         LEFT JOIN app.approval_steps s
           ON s.request_id = r.id
          AND s.cycle_number = r.cycle_number
          AND s.status = 'active'
          AND s.signer_user_id = internal.actor()
         WHERE r.id = $1 AND r.archived_at IS NULL`,
        [requestId],
      )
      const row = activeRes.rows[0]
      if (!row) throw new NotFoundError('Approval request not found')
      if (row.lockedAt) {
        throw new ApprovalConflictError('APPROVAL_LOCKED', 'الوثيقة مقفولة نهائيًا ولا يمكن رفضها.')
      }
      if (row.status !== 'pending' || !row.id) {
        throw new ApprovalConflictError('NOT_CURRENT_SIGNER', 'إجراء الرفض متاح للموقّع الحالي فقط.')
      }

      const res = await db.query<{ id: string }>(
        `WITH act_step AS (
           UPDATE app.approval_steps
           SET status = 'rejected', action_note = $3, acted_at = clock_timestamp()
           WHERE id = $1 AND request_id = $2 AND signer_user_id = internal.actor() AND status = 'active'
           RETURNING id, cycle_number
         ),
         inv_steps AS (
           UPDATE app.approval_steps s
           SET status = 'invalidated'
           FROM act_step a
           WHERE s.request_id = $2
             AND s.cycle_number = a.cycle_number
             AND s.id <> a.id
             AND s.status IN ('waiting', 'active')
           RETURNING s.id
         )
         UPDATE app.approval_requests r
         SET status = 'rejected',
             rejection_reason = $3
         FROM act_step
         WHERE r.id = $2 AND r.locked_at IS NULL
         RETURNING r.id`,
        [row.id, requestId, reason],
      )
      if (res.rowCount === 0) {
        throw new ApprovalConflictError('NOT_CURRENT_SIGNER', 'تعذّر تنفيذ الرفض.')
      }
    })

    return this.getRequestDetail(session, actor, requestId)
  }

  async readSourceFile(
    session: TrustedSession,
    actor: ModuleAuthorizationActor,
    requestIdRaw: unknown,
  ): Promise<ApprovalBinaryResult> {
    this.assertInternal(actor)
    const requestId = uuid(requestIdRaw, 'requestId')
    const meta = await withActor(this.pool, session, async (db) => {
      const res = await db.query<{
        storageKey: string
        mediaType: ApprovalSourceMediaType
        filename: string
      }>(
        `SELECT source_storage_key AS "storageKey",
                source_media_type AS "mediaType",
                source_filename AS "filename"
         FROM app.approval_requests
         WHERE id = $1 AND archived_at IS NULL`,
        [requestId],
      )
      return res.rows[0]
    })
    if (!meta) throw new NotFoundError('Approval request not found')
    const data = await this.storage.get(meta.storageKey)
    if (!data) throw new NotFoundError('Source file binary not found')
    return {
      mediaType: meta.mediaType,
      extension: extensionForMediaType(meta.mediaType),
      originalFilename: meta.filename,
      data,
    }
  }

  async readStampedFile(
    session: TrustedSession,
    actor: ModuleAuthorizationActor,
    requestIdRaw: unknown,
  ): Promise<ApprovalBinaryResult> {
    this.assertInternal(actor)
    const requestId = uuid(requestIdRaw, 'requestId')
    const meta = await withActor(this.pool, session, async (db) => {
      const res = await db.query<{
        stampedStorageKey: string | null
        title: string
      }>(
        `SELECT stamped_storage_key AS "stampedStorageKey", title
         FROM app.approval_requests
         WHERE id = $1 AND archived_at IS NULL`,
        [requestId],
      )
      return res.rows[0]
    })
    if (!meta || !meta.stampedStorageKey) {
      throw new NotFoundError('Stamped PDF not available yet')
    }
    const data = await this.storage.get(meta.stampedStorageKey)
    if (!data) throw new NotFoundError('Stamped PDF binary not found')
    return {
      mediaType: 'application/pdf',
      extension: 'pdf',
      originalFilename: `${meta.title}-معتمد.pdf`,
      data,
    }
  }

  async verifyByCode(
    session: TrustedSession,
    actor: ModuleAuthorizationActor,
    codeRaw: unknown,
  ): Promise<ApprovalVerificationResult> {
    this.assertInternal(actor)
    const code = text(codeRaw, 'code', 64)
    return withActor(this.pool, session, async (db) => {
      const res = await db.query<{
        id: string
        moduleKey: ModuleKey
        title: string
        status: ApprovalStatus
        verificationCode: string
        lockedAt: Date | string
        createdByName: string
        signersSummary: ApprovalVerificationResult['signers']
      }>(
        `SELECT id, module_key AS "moduleKey", title, status,
                verification_code AS "verificationCode",
                locked_at AS "lockedAt",
                created_by_name AS "createdByName",
                signers_summary AS "signersSummary"
         FROM internal.verify_approval_code($1)`,
        [code],
      )
      const row = res.rows[0]
      if (!row) throw new NotFoundError('Verification code not found')
      return {
        id: row.id,
        moduleKey: row.moduleKey,
        title: row.title,
        status: row.status,
        verificationCode: row.verificationCode,
        lockedAt: toIso(row.lockedAt),
        createdByName: row.createdByName,
        signers: Array.isArray(row.signersSummary) ? row.signersSummary : [],
      }
    })
  }

  async listTemplates(
    session: TrustedSession,
    actor: ModuleAuthorizationActor,
    moduleKeyRaw?: unknown,
  ): Promise<ApprovalTemplateRecord[]> {
    this.assertInternal(actor)
    const moduleKey = moduleKeyRaw ? parseModuleKey(moduleKeyRaw) : null
    if (moduleKey && !actor.isAdmin) {
      requireModuleAccess(actor, moduleKey, 'viewer')
    }
    return withActor(this.pool, session, async (db) => {
      const res = await db.query<{
        id: string
        moduleKey: ModuleKey
        name: string
        appendSignaturePage: boolean
        slotsJson: ApprovalTemplateSlot[]
        createdBy: string
        createdByName: string
        createdAt: Date | string
        updatedAt: Date | string
      }>(
        `SELECT t.id, t.module_key AS "moduleKey", t.name,
                t.append_signature_page AS "appendSignaturePage",
                t.slots_json AS "slotsJson",
                t.created_by AS "createdBy",
                u.display_name AS "createdByName",
                t.created_at AS "createdAt",
                t.updated_at AS "updatedAt"
         FROM app.approval_templates t
         JOIN app.users u ON u.id = t.created_by
         WHERE t.archived_at IS NULL
           ${moduleKey ? 'AND t.module_key = $1' : ''}
         ORDER BY t.updated_at DESC, t.created_at DESC
         LIMIT 100`,
        moduleKey ? [moduleKey] : [],
      )
      return res.rows.map((r) => ({
        id: r.id,
        moduleKey: r.moduleKey,
        name: r.name,
        appendSignaturePage: r.appendSignaturePage,
        slots: Array.isArray(r.slotsJson) ? r.slotsJson : [],
        createdBy: r.createdBy,
        createdByName: r.createdByName,
        createdAt: toIso(r.createdAt),
        updatedAt: toIso(r.updatedAt),
      }))
    })
  }

  async createTemplate(
    session: TrustedSession,
    actor: ModuleAuthorizationActor,
    rawBody: unknown,
  ): Promise<ApprovalTemplateRecord> {
    this.assertInternal(actor)
    const body = inputObject(rawBody, ['moduleKey', 'name', 'appendSignaturePage', 'slots'])
    const moduleKey = parseModuleKey(body.moduleKey)
    if (!actor.isAdmin) {
      requireModuleAccess(actor, moduleKey, 'supervisor')
    }
    const name = text(body.name, 'name', 180)
    const appendSignaturePage = body.appendSignaturePage === true
    const slots = parseTemplateSlots(body.slots)

    return withActor(this.pool, session, async (db) => {
      const inserted = await db.query<{
        id: string
        moduleKey: ModuleKey
        name: string
        appendSignaturePage: boolean
        slotsJson: ApprovalTemplateSlot[]
        createdBy: string
        createdAt: Date | string
        updatedAt: Date | string
      }>(
        `INSERT INTO app.approval_templates(module_key, name, append_signature_page, slots_json)
         VALUES ($1, $2, $3, $4::jsonb)
         RETURNING id, module_key AS "moduleKey", name,
                   append_signature_page AS "appendSignaturePage",
                   slots_json AS "slotsJson", created_by AS "createdBy",
                   created_at AS "createdAt", updated_at AS "updatedAt"`,
        [moduleKey, name, appendSignaturePage, JSON.stringify(slots)],
      )
      const row = inserted.rows[0]!
      const userRes = await db.query<{ displayName: string }>(
        'SELECT display_name AS "displayName" FROM app.users WHERE id = $1',
        [row.createdBy],
      )
      return {
        id: row.id,
        moduleKey: row.moduleKey,
        name: row.name,
        appendSignaturePage: row.appendSignaturePage,
        slots: row.slotsJson,
        createdBy: row.createdBy,
        createdByName: userRes.rows[0]?.displayName ?? '',
        createdAt: toIso(row.createdAt),
        updatedAt: toIso(row.updatedAt),
      }
    })
  }

  async updateTemplate(
    session: TrustedSession,
    actor: ModuleAuthorizationActor,
    templateIdRaw: unknown,
    rawBody: unknown,
  ): Promise<ApprovalTemplateRecord> {
    this.assertInternal(actor)
    const templateId = uuid(templateIdRaw, 'templateId')
    const body = inputObject(rawBody, ['name', 'appendSignaturePage', 'slots'])

    return withActor(this.pool, session, async (db) => {
      const existing = await db.query<{ id: string; moduleKey: ModuleKey; createdBy: string }>(
        `SELECT id, module_key AS "moduleKey", created_by AS "createdBy"
         FROM app.approval_templates
         WHERE id = $1 AND archived_at IS NULL`,
        [templateId],
      )
      const row = existing.rows[0]
      if (!row) throw new NotFoundError('Approval template not found')
      if (!this.canManageRequest(actor, session.userId, { ...row, lockedAt: null })) {
        throw new ForbiddenError('ليست لديك صلاحية تعديل هذا القالب.')
      }

      const updates: string[] = []
      const params: unknown[] = []
      if (body.name !== undefined) {
        params.push(text(body.name, 'name', 180))
        updates.push(`name = $${params.length}`)
      }
      if (body.appendSignaturePage !== undefined) {
        params.push(Boolean(body.appendSignaturePage))
        updates.push(`append_signature_page = $${params.length}`)
      }
      if (body.slots !== undefined) {
        params.push(JSON.stringify(parseTemplateSlots(body.slots)))
        updates.push(`slots_json = $${params.length}::jsonb`)
      }
      if (updates.length > 0) {
        params.push(templateId)
        await db.query(
          `UPDATE app.approval_templates SET ${updates.join(', ')} WHERE id = $${params.length}`,
          params,
        )
      }

      const reloaded = await db.query<{
        id: string
        moduleKey: ModuleKey
        name: string
        appendSignaturePage: boolean
        slotsJson: ApprovalTemplateSlot[]
        createdBy: string
        createdByName: string
        createdAt: Date | string
        updatedAt: Date | string
      }>(
        `SELECT t.id, t.module_key AS "moduleKey", t.name,
                t.append_signature_page AS "appendSignaturePage",
                t.slots_json AS "slotsJson",
                t.created_by AS "createdBy",
                u.display_name AS "createdByName",
                t.created_at AS "createdAt",
                t.updated_at AS "updatedAt"
         FROM app.approval_templates t
         JOIN app.users u ON u.id = t.created_by
         WHERE t.id = $1`,
        [templateId],
      )
      const r = reloaded.rows[0]!
      return {
        id: r.id,
        moduleKey: r.moduleKey,
        name: r.name,
        appendSignaturePage: r.appendSignaturePage,
        slots: r.slotsJson,
        createdBy: r.createdBy,
        createdByName: r.createdByName,
        createdAt: toIso(r.createdAt),
        updatedAt: toIso(r.updatedAt),
      }
    })
  }

  async archiveTemplate(
    session: TrustedSession,
    actor: ModuleAuthorizationActor,
    templateIdRaw: unknown,
  ): Promise<void> {
    this.assertInternal(actor)
    const templateId = uuid(templateIdRaw, 'templateId')
    await withActor(this.pool, session, async (db) => {
      const existing = await db.query<{ id: string; moduleKey: ModuleKey; createdBy: string }>(
        `SELECT id, module_key AS "moduleKey", created_by AS "createdBy"
         FROM app.approval_templates
         WHERE id = $1 AND archived_at IS NULL`,
        [templateId],
      )
      const row = existing.rows[0]
      if (!row) throw new NotFoundError('Approval template not found')
      if (!this.canManageRequest(actor, session.userId, { ...row, lockedAt: null })) {
        throw new ForbiddenError('ليست لديك صلاحية أرشفة هذا القالب.')
      }
      await db.query(
        'UPDATE app.approval_templates SET archived_at = clock_timestamp() WHERE id = $1',
        [templateId],
      )
    })
  }

  async getOfficialStampStatus(
    session: TrustedSession,
    actor: ModuleAuthorizationActor,
  ): Promise<OfficialStampStatusResponse> {
    this.assertInternal(actor)
    const row = await withActor(this.pool, session, async (db) => {
      const res = await db.query<{
        originalFilename: string
        mediaType: string
        byteSize: number | string
        updatedAt: Date | string
      }>(
        `SELECT original_filename AS "originalFilename",
                media_type AS "mediaType",
                byte_size AS "byteSize",
                updated_at AS "updatedAt"
         FROM app.organization_stamps
         WHERE stamp_key = 'official_association_stamp' AND archived_at IS NULL`,
      )
      return res.rows[0] ?? null
    })
    return {
      stamp: row
        ? {
            originalFilename: row.originalFilename,
            mediaType: row.mediaType,
            byteSize: Number(row.byteSize),
            updatedAt: toIso(row.updatedAt),
          }
        : null,
      canManage: canManageOfficialStampAsset(actor),
      canApply: canApplyOfficialStamp(actor),
    }
  }

  async readOfficialStampContent(
    session: TrustedSession,
    actor: ModuleAuthorizationActor,
  ): Promise<ApprovalBinaryResult> {
    this.assertInternal(actor)
    const meta = await withActor(this.pool, session, async (db) => {
      const res = await db.query<{
        storageKey: string
        mediaType: string
        originalFilename: string
      }>(
        `SELECT storage_key AS "storageKey",
                media_type AS "mediaType",
                original_filename AS "originalFilename"
         FROM app.organization_stamps
         WHERE stamp_key = 'official_association_stamp' AND archived_at IS NULL`,
      )
      return res.rows[0] ?? null
    })
    if (!meta) throw new NotFoundError('Official association stamp not configured yet')
    const data = await this.storage.get(meta.storageKey)
    if (!data) throw new NotFoundError('Official association stamp binary not found')
    return {
      mediaType: meta.mediaType,
      extension: extensionForMediaType(meta.mediaType),
      originalFilename: meta.originalFilename,
      data,
    }
  }

  async uploadOfficialStamp(
    session: TrustedSession,
    actor: ModuleAuthorizationActor,
    data: Buffer,
    declaredMediaType?: string,
    originalFilename?: string,
  ): Promise<OfficialStampStatusResponse> {
    this.assertInternal(actor)
    if (!canManageOfficialStampAsset(actor)) {
      throw new ForbiddenError('تحديث ختم الجمعية الرسمي متاح للمدير التنفيذي أو مدير النظام فقط.')
    }
    if (data.length === 0) {
      throw new ValidationError('stamp: empty image file')
    }
    if (data.length > MAX_OFFICIAL_STAMP_BYTES) {
      throw new PayloadTooLargeError('Official stamp exceeds 5MB limit')
    }
    const verified = validateImageBuffer(data, declaredMediaType || 'image/png')
    if (verified.mediaType !== 'image/png' && verified.mediaType !== 'image/webp') {
      throw new ValidationError('stamp: expected transparent PNG or WebP image')
    }

    const storageKey = createOpaqueStorageKey(verified.extension)
    const filename = sanitizeFilename(originalFilename, verified.extension)
    await this.storage.put(storageKey, data)

    try {
      const updated = await withActor(this.pool, session, async (db) => {
        const res = await db.query<{
          originalFilename: string
          mediaType: string
          byteSize: number | string
          updatedAt: Date | string
        }>(
          `INSERT INTO app.organization_stamps(
             stamp_key, storage_key, media_type, original_filename, byte_size, archived_at
           ) VALUES ('official_association_stamp', $1, $2, $3, $4, NULL)
           ON CONFLICT (stamp_key) DO UPDATE
             SET storage_key = EXCLUDED.storage_key,
                 media_type = EXCLUDED.media_type,
                 original_filename = EXCLUDED.original_filename,
                 byte_size = EXCLUDED.byte_size,
                 archived_at = NULL
           RETURNING original_filename AS "originalFilename",
                     media_type AS "mediaType",
                     byte_size AS "byteSize",
                     updated_at AS "updatedAt"`,
          [storageKey, verified.mediaType, filename, verified.byteSize],
        )
        return res.rows[0]!
      })
      return {
        stamp: {
          originalFilename: updated.originalFilename,
          mediaType: updated.mediaType,
          byteSize: Number(updated.byteSize),
          updatedAt: toIso(updated.updatedAt),
        },
        canManage: true,
        canApply: canApplyOfficialStamp(actor),
      }
    } catch (err) {
      await this.storage.delete(storageKey).catch(() => {})
      throw err
    }
  }

  async archiveOfficialStamp(
    session: TrustedSession,
    actor: ModuleAuthorizationActor,
  ): Promise<void> {
    this.assertInternal(actor)
    if (!canManageOfficialStampAsset(actor)) {
      throw new ForbiddenError('حذف ختم الجمعية الرسمي متاح للمدير التنفيذي أو مدير النظام فقط.')
    }
    await withActor(this.pool, session, async (db) => {
      await db.query(
        `UPDATE app.organization_stamps
         SET archived_at = clock_timestamp()
         WHERE stamp_key = 'official_association_stamp' AND archived_at IS NULL`,
      )
    })
  }

  async listCommittees(
    session: TrustedSession,
    actor: ModuleAuthorizationActor,
    moduleKeyRaw?: unknown,
  ): Promise<ApprovalCommitteeRecord[]> {
    this.assertInternal(actor)
    const moduleKey = moduleKeyRaw ? parseModuleKey(moduleKeyRaw) : null
    if (moduleKey && !actor.isAdmin) {
      requireModuleAccess(actor, moduleKey, 'viewer')
    }
    return withActor(this.pool, session, async (db) => {
      const res = await db.query<{
        id: string
        moduleKey: ModuleKey
        name: string
        routingMode: ApprovalRoutingMode
        membersJson: ApprovalCommitteeMember[]
        createdBy: string
        createdByName: string
        createdAt: Date | string
        updatedAt: Date | string
      }>(
        `SELECT c.id, c.module_key AS "moduleKey", c.name,
                c.routing_mode AS "routingMode",
                c.members_json AS "membersJson",
                c.created_by AS "createdBy",
                u.display_name AS "createdByName",
                c.created_at AS "createdAt",
                c.updated_at AS "updatedAt"
         FROM app.approval_committees c
         JOIN app.users u ON u.id = c.created_by
         WHERE c.archived_at IS NULL
           ${moduleKey ? 'AND c.module_key = $1' : ''}
         ORDER BY c.updated_at DESC, c.created_at DESC
         LIMIT 100`,
        moduleKey ? [moduleKey] : [],
      )
      return res.rows.map((r) => ({
        id: r.id,
        moduleKey: r.moduleKey,
        name: r.name,
        routingMode: r.routingMode === 'sequential' ? 'sequential' : 'parallel',
        members: Array.isArray(r.membersJson) ? r.membersJson : [],
        createdBy: r.createdBy,
        createdByName: r.createdByName,
        createdAt: toIso(r.createdAt),
        updatedAt: toIso(r.updatedAt),
      }))
    })
  }

  async createCommittee(
    session: TrustedSession,
    actor: ModuleAuthorizationActor,
    rawBody: unknown,
  ): Promise<ApprovalCommitteeRecord> {
    this.assertInternal(actor)
    const body = inputObject(rawBody, ['moduleKey', 'name', 'routingMode', 'members'])
    const moduleKey = parseModuleKey(body.moduleKey)
    if (!actor.isAdmin) {
      requireModuleAccess(actor, moduleKey, 'supervisor')
    }
    const name = text(body.name, 'name', 180)
    const routingMode = parseRoutingMode(body.routingMode, 'parallel')
    const members = parseCommitteeMembers(body.members)

    return withActor(this.pool, session, async (db) => {
      const inserted = await db.query<{
        id: string
        moduleKey: ModuleKey
        name: string
        routingMode: ApprovalRoutingMode
        membersJson: ApprovalCommitteeMember[]
        createdBy: string
        createdAt: Date | string
        updatedAt: Date | string
      }>(
        `INSERT INTO app.approval_committees(module_key, name, routing_mode, members_json)
         VALUES ($1, $2, $3, $4::jsonb)
         RETURNING id, module_key AS "moduleKey", name, routing_mode AS "routingMode",
                   members_json AS "membersJson", created_by AS "createdBy",
                   created_at AS "createdAt", updated_at AS "updatedAt"`,
        [moduleKey, name, routingMode, JSON.stringify(members)],
      )
      const row = inserted.rows[0]!
      const userRes = await db.query<{ displayName: string }>(
        'SELECT display_name AS "displayName" FROM app.users WHERE id = $1',
        [row.createdBy],
      )
      return {
        id: row.id,
        moduleKey: row.moduleKey,
        name: row.name,
        routingMode: row.routingMode,
        members: Array.isArray(row.membersJson) ? row.membersJson : [],
        createdBy: row.createdBy,
        createdByName: userRes.rows[0]?.displayName ?? '',
        createdAt: toIso(row.createdAt),
        updatedAt: toIso(row.updatedAt),
      }
    })
  }

  async archiveCommittee(
    session: TrustedSession,
    actor: ModuleAuthorizationActor,
    committeeIdRaw: unknown,
  ): Promise<void> {
    this.assertInternal(actor)
    const committeeId = uuid(committeeIdRaw, 'committeeId')
    await withActor(this.pool, session, async (db) => {
      const existing = await db.query<{ id: string; moduleKey: ModuleKey; createdBy: string }>(
        `SELECT id, module_key AS "moduleKey", created_by AS "createdBy"
         FROM app.approval_committees
         WHERE id = $1 AND archived_at IS NULL`,
        [committeeId],
      )
      const row = existing.rows[0]
      if (!row) throw new NotFoundError('Approval committee not found')
      if (!this.canManageRequest(actor, session.userId, { ...row, lockedAt: null })) {
        throw new ForbiddenError('ليست لديك صلاحية حذف هذه اللجنة.')
      }
      await db.query(
        'UPDATE app.approval_committees SET archived_at = clock_timestamp() WHERE id = $1',
        [committeeId],
      )
    })
  }

  async listFixedForms(
    session: TrustedSession,
    actor: ModuleAuthorizationActor,
    moduleKeyRaw?: unknown,
  ): Promise<ApprovalFixedFormRecord[]> {
    this.assertInternal(actor)
    const moduleKey = moduleKeyRaw ? parseModuleKey(moduleKeyRaw) : null
    if (moduleKey && !actor.isAdmin) {
      requireModuleAccess(actor, moduleKey, 'viewer')
    }
    return withActor(this.pool, session, async (db) => {
      const res = await db.query<{
        id: string
        code: string
        moduleKey: ModuleKey
        title: string
        category: string
        description: string
        defaultRoutingMode: ApprovalRoutingMode
        schemaJson: Record<string, unknown>
        signaturePresets: ApprovalTemplateSlot[]
        isActive: boolean
        sortOrder: number | string
        createdAt: Date | string
        updatedAt: Date | string
      }>(
        `SELECT id, code, module_key AS "moduleKey", title, category, description,
                default_routing_mode AS "defaultRoutingMode",
                schema_json AS "schemaJson",
                signature_presets_json AS "signaturePresets",
                is_active AS "isActive",
                sort_order AS "sortOrder",
                created_at AS "createdAt",
                updated_at AS "updatedAt"
         FROM app.approval_fixed_forms
         WHERE archived_at IS NULL AND is_active = true
           ${moduleKey ? 'AND module_key = $1' : ''}
         ORDER BY sort_order ASC, created_at DESC
         LIMIT 100`,
        moduleKey ? [moduleKey] : [],
      )
      return res.rows.map((r) => ({
        id: r.id,
        code: r.code,
        moduleKey: r.moduleKey,
        title: r.title,
        category: r.category,
        description: r.description,
        defaultRoutingMode: r.defaultRoutingMode === 'sequential' ? 'sequential' : 'parallel',
        schemaJson: r.schemaJson && typeof r.schemaJson === 'object' ? r.schemaJson : {},
        signaturePresets: Array.isArray(r.signaturePresets) ? r.signaturePresets : [],
        isActive: r.isActive,
        sortOrder: Number(r.sortOrder),
        createdAt: toIso(r.createdAt),
        updatedAt: toIso(r.updatedAt),
      }))
    })
  }
}

