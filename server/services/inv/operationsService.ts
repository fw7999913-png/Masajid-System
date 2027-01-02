import type { Pool, PoolClient } from 'pg'
import { withActor, type TrustedSession } from '../../data/session.ts'
import type { InvEsignSignatureSummaryDto } from '../../../src/features/inv/domain/esignSchema.ts'
import { mapAttachmentRow, type InvAttachmentDto } from './attachments.ts'
import { resolveInventoryUser } from './permissions.ts'
import { InvHttpError, type InvYearRow } from './service.ts'

export type InvOpType = 'dispense' | 'supply'
export type InvDispenseScope = 'internal' | 'external'
export type InvOperationStatus =
  | 'pending_approval'
  | 'pending_edit_approval'
  | 'awaiting_receipt'
  | 'completed'
  | 'rejected'

export interface InvOperationAuditEntryDto {
  id: string
  action: string
  actorId: string | null
  actorName: string | null
  actorRole: string | null
  details: Record<string, unknown>
  createdAt: string
}

export interface InvOperationItemDto {
  id: string
  operationId: string
  itemId: string | null
  itemCode: string | null
  itemNameAr: string
  categoryId: string | null
  categoryCode: string | null
  categoryNameAr: string | null
  customItemName: string | null
  isCustomItem: boolean
  quantity: number
  unit: string
  notes: string | null
  sortOrder: number
}

export interface InvOperationDto {
  id: string
  operationCode: string
  yearId: string
  yearNumber: number
  opType: InvOpType
  dispenseScope: InvDispenseScope | null
  status: InvOperationStatus
  mosqueName: string | null
  district: string | null
  imamName: string | null
  imamPhone: string | null
  delivererName: string | null
  receiverName: string | null
  receiverIdNumber: string | null
  registryNumber: string | null
  operationDate: string | null
  notes: string | null
  formTemplateKey: string | null
  createdBy: string | null
  createdByName: string | null
  approvedBy: string | null
  approvedByName: string | null
  approvedAt: string | null
  receivedConfirmedBy: string | null
  receivedConfirmedByName: string | null
  receivedConfirmedAt: string | null
  receiptMethod: string | null
  rejectionReason: string | null
  createdAt: string
  updatedAt: string
  items: InvOperationItemDto[]
  attachments: InvAttachmentDto[]
  decisionTrail: InvOperationAuditEntryDto[]
  esign: InvEsignSignatureSummaryDto | null
}

export interface InvOperationsListResponse {
  year: InvYearRow | null
  operations: InvOperationDto[]
  totalCount: number
}

export interface InvCreateOperationLineInput {
  id?: string | null
  itemId: string | null
  categoryId: string | null
  categoryCode: string | null
  customItemName: string | null
  quantity: number
  unit: string | null
  notes: string | null
}

export interface PreparedOperationLine {
  id: string | null
  itemId: string | null
  categoryId: string | null
  customItemName: string | null
  quantity: number
  unit: string
  notes: string | null
  sortOrder: number
}

export interface InvCreateOperationInput {
  yearNumber: number
  opType: InvOpType
  dispenseScope: InvDispenseScope | null
  mosqueName: string | null
  district: string | null
  imamName: string | null
  imamPhone: string | null
  delivererName: string | null
  receiverName: string | null
  receiverIdNumber: string | null
  registryNumber: string | null
  operationDate: string | null
  notes: string | null
  formTemplateKey: string | null
  items: InvCreateOperationLineInput[]
}

export interface RawOperationRow {
  id: string
  operation_code: string
  year_id: string
  year_number: number
  op_type: string
  dispense_scope: string | null
  status: string
  mosque_name: string | null
  district: string | null
  imam_name: string | null
  imam_phone: string | null
  deliverer_name: string | null
  receiver_name: string | null
  receiver_id_number: string | null
  registry_number: string | null
  operation_date: Date | string | null
  notes: string | null
  form_template_key: string | null
  created_by: string | null
  created_by_name: string | null
  approved_by: string | null
  approved_by_name: string | null
  approved_at: Date | string | null
  received_confirmed_by: string | null
  received_confirmed_by_name: string | null
  received_confirmed_at: Date | string | null
  receipt_method: string | null
  rejection_reason: string | null
  created_at: Date | string
  updated_at: Date | string
}

interface RawOperationItemRow {
  id: string
  operation_id: string
  item_id: string | null
  item_code: string | null
  item_name_ar: string | null
  category_id: string | null
  category_code: string | null
  category_name_ar: string | null
  custom_item_name: string | null
  quantity: string | number
  unit: string
  notes: string | null
  sort_order: number
}

interface RawAttachmentRow {
  id: string
  operation_id: string
  attachment_type: string
  file_name: string
  file_path: string
  mime_type: string | null
  file_size: number | null
  uploaded_by: string | null
  created_at: Date | string
}

interface RawAuditLogRow {
  id: string
  entity_id: string
  action: string
  actor_id: string | null
  actor_name: string | null
  actor_role: string | null
  details: Record<string, unknown> | null
  created_at: Date | string
}

export const OPERATION_SELECT_SQL = `
  SELECT
    o.id,
    o.operation_code,
    o.year_id,
    y.year_number,
    o.op_type,
    o.dispense_scope,
    o.status,
    o.mosque_name,
    o.district,
    o.imam_name,
    o.imam_phone,
    o.deliverer_name,
    o.receiver_name,
    o.receiver_id_number,
    o.registry_number,
    o.operation_date,
    o.notes,
    o.form_template_key,
    o.created_by,
    uc.display_name AS created_by_name,
    o.approved_by,
    ua.display_name AS approved_by_name,
    o.approved_at,
    o.received_confirmed_by,
    ur.display_name AS received_confirmed_by_name,
    o.received_confirmed_at,
    o.receipt_method,
    o.rejection_reason,
    o.created_at,
    o.updated_at
  FROM app.inv_operations o
  JOIN app.inv_years y ON y.id = o.year_id
  LEFT JOIN app.users uc ON uc.id = o.created_by
  LEFT JOIN app.users ua ON ua.id = o.approved_by
  LEFT JOIN app.users ur ON ur.id = o.received_confirmed_by
`

const VALID_STATUSES = new Set<InvOperationStatus>([
  'pending_approval',
  'pending_edit_approval',
  'awaiting_receipt',
  'completed',
  'rejected',
])

const VALID_OP_TYPES = new Set<InvOpType>(['dispense', 'supply'])
const VALID_SCOPES = new Set<InvDispenseScope>(['internal', 'external'])

function toIsoString(value: Date | string | null | undefined): string {
  if (value instanceof Date) return value.toISOString()
  if (typeof value === 'string') return value
  return new Date().toISOString()
}

function toNullableIsoString(value: Date | string | null | undefined): string | null {
  if (value == null) return null
  return value instanceof Date ? value.toISOString() : String(value)
}

function toIsoDateOnly(value: Date | string | null | undefined): string | null {
  if (value == null) return null
  if (value instanceof Date) return value.toISOString().slice(0, 10)
  const str = String(value).trim()
  return str.length >= 10 ? str.slice(0, 10) : str || null
}

function toNumber(value: string | number | null | undefined): number {
  const n = typeof value === 'number' ? value : Number(value ?? 0)
  return Number.isFinite(n) ? Number(n.toFixed(2)) : 0
}

function mapOperationItemRow(row: RawOperationItemRow): InvOperationItemDto {
  const isCustomItem = row.item_id === null
  return {
    id: row.id,
    operationId: row.operation_id,
    itemId: row.item_id,
    itemCode: row.item_code,
    itemNameAr: row.item_name_ar ?? row.custom_item_name ?? 'بند غير مسمّى',
    categoryId: row.category_id,
    categoryCode: row.category_code,
    categoryNameAr: row.category_name_ar,
    customItemName: row.custom_item_name,
    isCustomItem,
    quantity: toNumber(row.quantity),
    unit: row.unit,
    notes: row.notes,
    sortOrder: Number(row.sort_order),
  }
}

function mapAuditRow(row: RawAuditLogRow): InvOperationAuditEntryDto {
  return {
    id: row.id,
    action: row.action,
    actorId: row.actor_id,
    actorName: row.actor_name,
    actorRole: row.actor_role,
    details: row.details && typeof row.details === 'object' ? row.details : {},
    createdAt: toIsoString(row.created_at),
  }
}

interface RawCompletedEsignRow {
  id: string
  operation_id: string
  signer_name: string | null
  signer_phone: string | null
  signer_role: string | null
  signed_at: Date | string | null
  used_at: Date | string | null
  signature_data: string | null
}

function mapOperationRow(
  row: RawOperationRow,
  items: InvOperationItemDto[],
  attachments: InvAttachmentDto[],
  decisionTrail: InvOperationAuditEntryDto[],
  esign: InvEsignSignatureSummaryDto | null,
): InvOperationDto {
  return {
    id: row.id,
    operationCode: row.operation_code,
    yearId: row.year_id,
    yearNumber: Number(row.year_number),
    opType: row.op_type as InvOpType,
    dispenseScope: (row.dispense_scope as InvDispenseScope | null) ?? null,
    status: row.status as InvOperationStatus,
    mosqueName: row.mosque_name,
    district: row.district,
    imamName: row.imam_name,
    imamPhone: row.imam_phone,
    delivererName: row.deliverer_name,
    receiverName: row.receiver_name,
    receiverIdNumber: row.receiver_id_number,
    registryNumber: row.registry_number,
    operationDate: toIsoDateOnly(row.operation_date),
    notes: row.notes,
    formTemplateKey: row.form_template_key,
    createdBy: row.created_by,
    createdByName: row.created_by_name,
    approvedBy: row.approved_by,
    approvedByName: row.approved_by_name,
    approvedAt: toNullableIsoString(row.approved_at),
    receivedConfirmedBy: row.received_confirmed_by,
    receivedConfirmedByName: row.received_confirmed_by_name,
    receivedConfirmedAt: toNullableIsoString(row.received_confirmed_at),
    receiptMethod: row.receipt_method,
    rejectionReason: row.rejection_reason,
    createdAt: toIsoString(row.created_at),
    updatedAt: toIsoString(row.updated_at),
    items,
    attachments,
    decisionTrail,
    esign,
  }
}

export async function writeOperationAuditLog(
  client: PoolClient,
  actor: { id: string | null; fullName: string; invRole: string },
  operationId: string,
  action: string,
  details: Record<string, unknown>,
): Promise<void> {
  await client.query(
    `
    INSERT INTO app.inv_audit_logs (entity_type, entity_id, action, actor_id, actor_name, actor_role, details)
    VALUES ('inv_operation', $1, $2, $3, $4, $5, $6::jsonb)
    `,
    [operationId, action, actor.id, actor.fullName, actor.invRole, JSON.stringify(details)],
  )
}

export async function hydrateOperations(
  client: PoolClient,
  opRows: RawOperationRow[],
): Promise<InvOperationDto[]> {
  if (opRows.length === 0) return []
  const opIds = opRows.map((o) => o.id)

  const [itemsRes, attachmentsRes, auditRes, esignRes] = await Promise.all([
    client.query<RawOperationItemRow>(
      `
      SELECT
        oi.id,
        oi.operation_id,
        oi.item_id,
        i.item_code,
        i.name_ar AS item_name_ar,
        oi.category_id,
        c.code AS category_code,
        c.name_ar AS category_name_ar,
        oi.custom_item_name,
        oi.quantity,
        oi.unit,
        oi.notes,
        oi.sort_order
      FROM app.inv_operation_items oi
      LEFT JOIN app.inv_items i ON i.id = oi.item_id
      LEFT JOIN app.inv_categories c ON c.id = COALESCE(oi.category_id, i.category_id)
      WHERE oi.operation_id = ANY($1::uuid[])
        AND oi.deleted_at IS NULL
      ORDER BY oi.sort_order ASC, oi.id ASC
      `,
      [opIds],
    ),
    client.query<RawAttachmentRow>(
      `
      SELECT
        id,
        operation_id,
        attachment_type,
        file_name,
        file_path,
        mime_type,
        file_size,
        uploaded_by,
        created_at
      FROM app.inv_attachments
      WHERE operation_id = ANY($1::uuid[])
        AND deleted_at IS NULL
      ORDER BY created_at DESC, id DESC
      `,
      [opIds],
    ),
    client.query<RawAuditLogRow>(
      `
      SELECT
        id,
        entity_id,
        action,
        actor_id,
        actor_name,
        actor_role,
        details,
        created_at
      FROM app.inv_audit_logs
      WHERE entity_type = 'inv_operation'
        AND entity_id = ANY($1::text[])
      ORDER BY created_at ASC, id ASC
      `,
      [opIds],
    ),
    client.query<RawCompletedEsignRow>(
      `
      SELECT DISTINCT ON (operation_id)
        id,
        operation_id,
        signer_name,
        signer_phone,
        signer_role,
        signed_at,
        used_at,
        signature_data
      FROM app.inv_esign_tokens
      WHERE operation_id = ANY($1::uuid[])
        AND deleted_at IS NULL
        AND used_at IS NOT NULL
        AND signature_data IS NOT NULL
      ORDER BY operation_id, signed_at DESC NULLS LAST, created_at DESC
      `,
      [opIds],
    ),
  ])

  const itemsByOp = new Map<string, InvOperationItemDto[]>()
  for (const row of itemsRes.rows) {
    const list = itemsByOp.get(row.operation_id) ?? []
    list.push(mapOperationItemRow(row))
    itemsByOp.set(row.operation_id, list)
  }

  const attachmentsByOp = new Map<string, InvAttachmentDto[]>()
  for (const row of attachmentsRes.rows) {
    const list = attachmentsByOp.get(row.operation_id) ?? []
    list.push(mapAttachmentRow(row))
    attachmentsByOp.set(row.operation_id, list)
  }

  const trailByOp = new Map<string, InvOperationAuditEntryDto[]>()
  for (const row of auditRes.rows) {
    const list = trailByOp.get(row.entity_id) ?? []
    list.push(mapAuditRow(row))
    trailByOp.set(row.entity_id, list)
  }

  const esignByOp = new Map<string, InvEsignSignatureSummaryDto>()
  for (const row of esignRes.rows) {
    esignByOp.set(row.operation_id, {
      id: row.id,
      signerName: row.signer_name,
      signerPhone: row.signer_phone,
      signerRole: row.signer_role,
      signedAt: toNullableIsoString(row.signed_at ?? row.used_at),
      signatureData: row.signature_data,
    })
  }

  return opRows.map((op) =>
    mapOperationRow(
      op,
      itemsByOp.get(op.id) ?? [],
      attachmentsByOp.get(op.id) ?? [],
      trailByOp.get(op.id) ?? [],
      esignByOp.get(op.id) ?? null,
    ),
  )
}

export async function fetchOperationByIdTx(
  client: PoolClient,
  operationId: string,
): Promise<InvOperationDto | null> {
  const res = await client.query<RawOperationRow>(
    `${OPERATION_SELECT_SQL} WHERE o.id = $1 AND o.deleted_at IS NULL`,
    [operationId],
  )
  const row = res.rows[0]
  if (!row) return null
  const hydrated = await hydrateOperations(client, [row])
  return hydrated[0] ?? null
}

export async function validateAndPrepareOperationLines(
  client: PoolClient,
  params: {
    yearId: string
    yearNumber: number
    opType: InvOpType
    dispenseScope: InvDispenseScope | null
    items: InvCreateOperationLineInput[]
  },
): Promise<PreparedOperationLine[]> {
  if (!params.items || params.items.length === 0) {
    throw new InvHttpError(400, 'يجب إضافة بند واحد على الأقل للعملية.')
  }
  if (params.items.length > 100) {
    throw new InvHttpError(400, 'الحد الأقصى للبنود في العملية الواحدة هو 100 بند.')
  }

  const referencedItemIds = Array.from(
    new Set(params.items.map((l) => l.itemId).filter((id): id is string => Boolean(id))),
  )

  const itemsMap = new Map<
    string,
    { id: string; category_id: string; unit: string; name_ar: string }
  >()

  if (referencedItemIds.length > 0) {
    const itemsRes = await client.query<{
      id: string
      category_id: string
      unit: string
      name_ar: string
    }>(
      `
      SELECT id, category_id, unit, name_ar
      FROM app.inv_items
      WHERE id = ANY($1::uuid[])
        AND year_id = $2
        AND deleted_at IS NULL
        AND is_active = true
      `,
      [referencedItemIds, params.yearId],
    )
    for (const row of itemsRes.rows) {
      itemsMap.set(row.id, row)
    }
  }

  const catsRes = await client.query<{ id: string; code: string }>(
    'SELECT id, code FROM app.inv_categories',
  )
  const catById = new Map<string, string>()
  const catByCode = new Map<string, string>()
  for (const c of catsRes.rows) {
    catById.set(c.id, c.id)
    catByCode.set(c.code, c.id)
  }

  const preparedLines: PreparedOperationLine[] = []
  const isExternal = params.opType === 'dispense' && params.dispenseScope === 'external'

  for (let index = 0; index < params.items.length; index++) {
    const line = params.items[index]!
    const lineNum = index + 1

    if (!Number.isFinite(line.quantity) || line.quantity <= 0) {
      throw new InvHttpError(400, `الكمية في السطر رقم ${lineNum} يجب أن تكون أكبر من صفر.`)
    }

    if (!isExternal) {
      if (!line.itemId) {
        throw new InvHttpError(
          400,
          `السطر رقم ${lineNum} يجب أن يرتبط بصنف مسجّل في المستودع.`,
        )
      }
      const matchedItem = itemsMap.get(line.itemId)
      if (!matchedItem) {
        throw new InvHttpError(
          400,
          `الصنف المحدد في السطر رقم ${lineNum} غير موجود أو غير مفعّل في السنة المالية ${params.yearNumber}.`,
        )
      }
      preparedLines.push({
        id: line.id ?? null,
        itemId: matchedItem.id,
        categoryId: matchedItem.category_id,
        customItemName: null,
        quantity: Number(line.quantity.toFixed(2)),
        unit: (line.unit?.trim() || matchedItem.unit || 'عدد').slice(0, 64),
        notes: line.notes,
        sortOrder: lineNum,
      })
    } else if (line.itemId) {
      const matchedItem = itemsMap.get(line.itemId)
      if (!matchedItem) {
        throw new InvHttpError(
          400,
          `الصنف المحدد في السطر رقم ${lineNum} غير موجود أو غير مفعّل في السنة المالية ${params.yearNumber}.`,
        )
      }
      preparedLines.push({
        id: line.id ?? null,
        itemId: matchedItem.id,
        categoryId: matchedItem.category_id,
        customItemName: null,
        quantity: Number(line.quantity.toFixed(2)),
        unit: (line.unit?.trim() || matchedItem.unit || 'عدد').slice(0, 64),
        notes: line.notes,
        sortOrder: lineNum,
      })
    } else {
      const customName = line.customItemName?.trim() ?? ''
      if (!customName) {
        throw new InvHttpError(
          400,
          `في الصرف الخارجي (السطر رقم ${lineNum}) يجب اختيار صنف مسجّل أو كتابة اسم البند الخارجي.`,
        )
      }
      let resolvedCategoryId: string | null = null
      if (line.categoryId) {
        if (!catById.has(line.categoryId)) {
          throw new InvHttpError(400, `القسم المحدد في السطر رقم ${lineNum} غير صالح.`)
        }
        resolvedCategoryId = line.categoryId
      } else if (line.categoryCode) {
        const found = catByCode.get(line.categoryCode)
        if (!found) {
          throw new InvHttpError(400, `القسم المحدد في السطر رقم ${lineNum} غير صالح.`)
        }
        resolvedCategoryId = found
      }

      preparedLines.push({
        id: line.id ?? null,
        itemId: null,
        categoryId: resolvedCategoryId,
        customItemName: customName.slice(0, 300),
        quantity: Number(line.quantity.toFixed(2)),
        unit: (line.unit?.trim() || 'عدد').slice(0, 64),
        notes: line.notes,
        sortOrder: lineNum,
      })
    }
  }

  return preparedLines
}

async function generateNextOperationCode(
  client: PoolClient,
  yearId: string,
  yearNumber: number,
): Promise<string> {
  // Transaction-scoped advisory lock prevents concurrent code collisions for the same year
  await client.query(`SELECT pg_advisory_xact_lock(hashtext('inv_op_code_' || $1::text))`, [
    String(yearNumber),
  ])

  const seqRes = await client.query<{ max_seq: number }>(
    `
    SELECT COALESCE(
      MAX(
        CASE
          WHEN operation_code ~ ('^OP-' || $1::text || '-[0-9]+$')
          THEN substring(operation_code FROM '[0-9]+$')::int
          ELSE 0
        END
      ),
      0
    )::int AS max_seq
    FROM app.inv_operations
    WHERE year_id = $2
    `,
    [String(yearNumber), yearId],
  )

  const nextSeq = Number(seqRes.rows[0]?.max_seq ?? 0) + 1
  return `OP-${yearNumber}-${String(nextSeq).padStart(3, '0')}`
}

export class InvOperationsService {
  private readonly pool: Pool

  constructor(pool: Pool) {
    this.pool = pool
  }

  async createOperation(
    session: TrustedSession,
    input: InvCreateOperationInput,
    fallbackDisplayName?: string,
  ): Promise<InvOperationDto> {
    if (!input.items || input.items.length === 0) {
      throw new InvHttpError(400, 'يجب إضافة بند واحد على الأقل للعملية.')
    }
    if (input.items.length > 100) {
      throw new InvHttpError(400, 'الحد الأقصى للبنود في العملية الواحدة هو 100 بند.')
    }

    const opType = input.opType
    let dispenseScope: InvDispenseScope | null = null
    if (opType === 'dispense') {
      if (input.dispenseScope !== 'internal' && input.dispenseScope !== 'external') {
        throw new InvHttpError(400, 'يجب تحديد نطاق الصرف (داخلي أو خارجي).')
      }
      dispenseScope = input.dispenseScope
    } else {
      dispenseScope = null
    }

    return withActor(this.pool, session, async (client) => {
      const actor = await resolveInventoryUser(client, session.userId, fallbackDisplayName)
      if (!actor.permissions.canCreateOperations) {
        throw new InvHttpError(403, 'ليست لديك صلاحية إنشاء عمليات الصرف أو التوريد.')
      }

      const yearRes = await client.query<{ id: string; year_number: number; is_closed: boolean }>(
        'SELECT id, year_number, is_closed FROM app.inv_years WHERE year_number = $1',
        [input.yearNumber],
      )
      const yearRow = yearRes.rows[0]
      if (!yearRow) {
        throw new InvHttpError(404, `السنة المالية ${input.yearNumber} غير موجودة.`)
      }
      if (yearRow.is_closed) {
        throw new InvHttpError(
          409,
          `السنة المالية ${yearRow.year_number} مغلقة للقراءة فقط ولا يمكن إنشاء عمليات جديدة فيها.`,
        )
      }

      const preparedLines = await validateAndPrepareOperationLines(client, {
        yearId: yearRow.id,
        yearNumber: Number(yearRow.year_number),
        opType,
        dispenseScope,
        items: input.items,
      })

      // Server-enforced auto-fill from active user's account display_name
      const activeUserName = actor.fullName
      const resolvedDelivererName = opType === 'dispense' ? activeUserName : input.delivererName
      const resolvedReceiverName = opType === 'supply' ? activeUserName : input.receiverName

      const operationDate = input.operationDate ?? new Date().toISOString().slice(0, 10)
      const operationCode = await generateNextOperationCode(
        client,
        yearRow.id,
        Number(yearRow.year_number),
      )

      // Always starts in `pending_approval`. Stock balances in `app.inv_items` are NOT modified here.
      const insertOpRes = await client.query<{ id: string }>(
        `
        INSERT INTO app.inv_operations (
          operation_code,
          year_id,
          op_type,
          dispense_scope,
          status,
          mosque_name,
          district,
          imam_name,
          imam_phone,
          deliverer_name,
          receiver_name,
          receiver_id_number,
          registry_number,
          operation_date,
          notes,
          form_template_key,
          created_by
        )
        VALUES (
          $1, $2, $3, $4, 'pending_approval',
          $5, $6, $7, $8, $9, $10, $11, $12, $13::date, $14, $15, $16
        )
        RETURNING id
        `,
        [
          operationCode,
          yearRow.id,
          opType,
          dispenseScope,
          input.mosqueName,
          input.district,
          input.imamName,
          input.imamPhone,
          resolvedDelivererName,
          resolvedReceiverName,
          input.receiverIdNumber,
          input.registryNumber,
          operationDate,
          input.notes,
          input.formTemplateKey,
          actor.id,
        ],
      )

      const opId = insertOpRes.rows[0]!.id

      for (const line of preparedLines) {
        await client.query(
          `
          INSERT INTO app.inv_operation_items (
            operation_id,
            item_id,
            category_id,
            custom_item_name,
            quantity,
            unit,
            notes,
            sort_order
          )
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
          `,
          [
            opId,
            line.itemId,
            line.categoryId,
            line.customItemName,
            line.quantity,
            line.unit,
            line.notes,
            line.sortOrder,
          ],
        )
      }

      await writeOperationAuditLog(client, actor, opId, 'operation_created', {
        operationCode,
        yearNumber: Number(yearRow.year_number),
        opType,
        dispenseScope,
        status: 'pending_approval',
        itemsCount: preparedLines.length,
        delivererName: resolvedDelivererName,
        receiverName: resolvedReceiverName,
        mosqueName: input.mosqueName,
      })

      const created = await fetchOperationByIdTx(client, opId)
      if (!created) {
        throw new InvHttpError(500, 'تعذّر استرجاع العملية بعد إنشائها.')
      }
      return created
    })
  }

  async listOperations(
    session: TrustedSession,
    options: {
      yearNumber?: number
      status?: string
      opType?: string
      scope?: string
      limit?: number
      fallbackDisplayName?: string
    } = {},
  ): Promise<InvOperationsListResponse> {
    return withActor(this.pool, session, async (client) => {
      await resolveInventoryUser(client, session.userId, options.fallbackDisplayName)

      const yearsResult = await client.query<{
        id: string
        year_number: number
        is_closed: boolean
        closed_at: Date | string | null
        closed_by: string | null
        created_at: Date | string
      }>(`
        SELECT id, year_number, is_closed, closed_at, closed_by, created_at
        FROM app.inv_years
        ORDER BY year_number DESC
      `)

      const years: InvYearRow[] = yearsResult.rows.map((r) => ({
        id: r.id,
        year_number: Number(r.year_number),
        is_closed: Boolean(r.is_closed),
        closed_at: toNullableIsoString(r.closed_at),
        closed_by: r.closed_by,
        created_at: toIsoString(r.created_at),
      }))

      const activeYear =
        (options.yearNumber !== undefined
          ? years.find((y) => y.year_number === options.yearNumber)
          : undefined)
        ?? years.find((y) => y.year_number === 2026)
        ?? years.find((y) => !y.is_closed)
        ?? years[0]
        ?? null

      if (!activeYear) {
        return { year: null, operations: [], totalCount: 0 }
      }

      const params: unknown[] = [activeYear.id]
      const conditions: string[] = ['o.year_id = $1', 'o.deleted_at IS NULL']

      const statusClean = options.status?.trim()
      if (statusClean && statusClean !== 'all') {
        if (!VALID_STATUSES.has(statusClean as InvOperationStatus)) {
          throw new InvHttpError(400, 'حالة العملية المطلوبة للتصفية غير صالحة.')
        }
        params.push(statusClean)
        conditions.push(`o.status = $${params.length}`)
      }

      const opTypeClean = options.opType?.trim()
      if (opTypeClean && opTypeClean !== 'all') {
        if (!VALID_OP_TYPES.has(opTypeClean as InvOpType)) {
          throw new InvHttpError(400, 'نوع العملية المطلوب للتصفية غير صالح.')
        }
        params.push(opTypeClean)
        conditions.push(`o.op_type = $${params.length}`)
      }

      const scopeClean = options.scope?.trim()
      if (scopeClean && scopeClean !== 'all') {
        if (!VALID_SCOPES.has(scopeClean as InvDispenseScope)) {
          throw new InvHttpError(400, 'نطاق الصرف المطلوب للتصفية غير صالح.')
        }
        params.push(scopeClean)
        conditions.push(`o.dispense_scope = $${params.length}`)
      }

      const limitClause =
        options.limit !== undefined && options.limit > 0
          ? `LIMIT ${Math.min(500, Math.floor(options.limit))}`
          : 'LIMIT 500'

      const opsRes = await client.query<RawOperationRow>(
        `
        ${OPERATION_SELECT_SQL}
        WHERE ${conditions.join(' AND ')}
        ORDER BY o.created_at DESC, o.operation_code DESC
        ${limitClause}
        `,
        params,
      )

      const operations = await hydrateOperations(client, opsRes.rows)
      return {
        year: activeYear,
        operations,
        totalCount: operations.length,
      }
    })
  }

  async getOperationById(
    session: TrustedSession,
    operationId: string,
    fallbackDisplayName?: string,
  ): Promise<InvOperationDto> {
    return withActor(this.pool, session, async (client) => {
      await resolveInventoryUser(client, session.userId, fallbackDisplayName)

      const op = await fetchOperationByIdTx(client, operationId)
      if (!op) {
        throw new InvHttpError(404, 'العملية المطلوبة غير موجودة.')
      }
      return op
    })
  }
}
