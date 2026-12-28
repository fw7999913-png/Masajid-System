import type { Pool, PoolClient } from 'pg'
import { withActor, type TrustedSession } from '../../data/session.ts'
import {
  aggregateRegisteredLineQuantities,
  evaluateApproveTransition,
  evaluateCompleteReceiptTransition,
  evaluateEditTransition,
  evaluateRejectTransition,
  evaluateRestoreTransition,
  resolvePreservedPartyNamesOnEdit,
  roundInvQty,
  validateSufficientStockForDispense,
  type InvSmReceiptMethod,
  type InvSmStockItem,
} from './approvalsStateMachine.ts'
import {
  fetchOperationByIdTx,
  validateAndPrepareOperationLines,
  writeOperationAuditLog,
  type InvCreateOperationLineInput,
  type InvDispenseScope,
  type InvOperationDto,
  type InvOperationStatus,
  type InvOpType,
} from './operationsService.ts'
import { resolveInventoryUser } from './permissions.ts'
import { InvHttpError } from './service.ts'

export interface InvUpdateOperationInput {
  dispenseScope?: InvDispenseScope | null
  mosqueName?: string | null
  district?: string | null
  imamName?: string | null
  imamPhone?: string | null
  delivererName?: string | null
  receiverName?: string | null
  receiverIdNumber?: string | null
  registryNumber?: string | null
  operationDate?: string | null
  notes?: string | null
  formTemplateKey?: string | null
  items?: InvCreateOperationLineInput[]
}

export interface CompleteDispenseReceiptActor {
  id: string | null
  fullName: string
  invRole: string
}

export interface CompleteDispenseReceiptTxParams {
  client: PoolClient
  operationId: string
  receiptMethod: InvSmReceiptMethod
  actor: CompleteDispenseReceiptActor
  auditDetails?: Record<string, unknown>
}

interface LockedOperationRow {
  id: string
  operation_code: string
  year_id: string
  year_number: number
  is_closed: boolean
  op_type: InvOpType
  dispense_scope: InvDispenseScope | null
  status: InvOperationStatus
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
}

interface ActiveLineRow {
  id: string
  item_id: string | null
  category_id: string | null
  custom_item_name: string | null
  quantity: string | number
  unit: string
  notes: string | null
  sort_order: number
}

interface LockedStockItemRow {
  id: string
  name_ar: string
  opening_balance: string | number
  supplied_qty: string | number
  dispensed_qty: string | number
  adjustment_qty: string | number
}

const VALID_RECEIPT_METHODS = new Set<InvSmReceiptMethod>([
  'manual_attachment',
  'electronic_direct',
  'electronic_qr',
])

function toDateOnly(value: Date | string | null | undefined): string | null {
  if (value == null) return null
  if (value instanceof Date) return value.toISOString().slice(0, 10)
  const clean = String(value).trim()
  return clean.length >= 10 ? clean.slice(0, 10) : clean || null
}

function toNum(value: string | number | null | undefined): number {
  const n = typeof value === 'number' ? value : Number(value ?? 0)
  return roundInvQty(n)
}

async function lockOperationRow(
  client: PoolClient,
  operationId: string,
): Promise<LockedOperationRow> {
  const res = await client.query<LockedOperationRow>(
    `
    SELECT
      o.id,
      o.operation_code,
      o.year_id,
      y.year_number,
      y.is_closed,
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
      uc.display_name AS created_by_name
    FROM app.inv_operations o
    JOIN app.inv_years y ON y.id = o.year_id
    LEFT JOIN app.users uc ON uc.id = o.created_by
    WHERE o.id = $1 AND o.deleted_at IS NULL
    FOR UPDATE OF o
    `,
    [operationId],
  )
  const row = res.rows[0]
  if (!row) {
    throw new InvHttpError(404, 'العملية المطلوبة غير موجودة.')
  }
  return row
}

async function fetchActiveOperationLines(
  client: PoolClient,
  operationId: string,
  lockRows = false,
): Promise<ActiveLineRow[]> {
  const res = await client.query<ActiveLineRow>(
    `
    SELECT
      id,
      item_id,
      category_id,
      custom_item_name,
      quantity,
      unit,
      notes,
      sort_order
    FROM app.inv_operation_items
    WHERE operation_id = $1
      AND deleted_at IS NULL
    ORDER BY sort_order ASC, id ASC
    ${lockRows ? 'FOR UPDATE' : ''}
    `,
    [operationId],
  )
  return res.rows
}

async function lockStockItemsSorted(
  client: PoolClient,
  itemIds: string[],
  requireActiveNotDeleted: boolean,
): Promise<Map<string, InvSmStockItem>> {
  const map = new Map<string, InvSmStockItem>()
  if (itemIds.length === 0) return map

  const sortedIds = Array.from(new Set(itemIds)).sort((a, b) => a.localeCompare(b))
  const res = await client.query<LockedStockItemRow>(
    `
    SELECT
      id,
      name_ar,
      opening_balance,
      supplied_qty,
      dispensed_qty,
      adjustment_qty
    FROM app.inv_items
    WHERE id = ANY($1::uuid[])
      ${requireActiveNotDeleted ? 'AND deleted_at IS NULL' : ''}
    ORDER BY id ASC
    FOR UPDATE
    `,
    [sortedIds],
  )

  for (const row of res.rows) {
    map.set(row.id, {
      id: row.id,
      nameAr: row.name_ar,
      openingBalance: toNum(row.opening_balance),
      suppliedQty: toNum(row.supplied_qty),
      dispensedQty: toNum(row.dispensed_qty),
      adjustmentQty: toNum(row.adjustment_qty),
    })
  }
  return map
}

async function revokeUnusedEsignTokensTx(
  client: PoolClient,
  operationId: string,
): Promise<number> {
  const res = await client.query(
    `
    UPDATE app.inv_esign_tokens
    SET is_revoked = true
    WHERE operation_id = $1
      AND used_at IS NULL
      AND is_revoked = false
      AND deleted_at IS NULL
    `,
    [operationId],
  )
  return res.rowCount ?? 0
}

/**
 * Shared atomic helper to finalize receipt confirmation for a dispense operation.
 *
 * Designed to be invoked inside an existing PostgreSQL transaction by:
 * - Batch 6: manual paper receipt + signed attachment + beneficiary satisfaction survey
 * - Batch 7: electronic signature (direct / QR) + beneficiary satisfaction survey
 *
 * Guarantees:
 * - Row-locks the operation (`FOR UPDATE OF o`) and verifies `op_type = 'dispense'` and `status = 'awaiting_receipt'`.
 * - Rejects closed fiscal years (`409`).
 * - For `internal` dispense only: row-locks affected `app.inv_items` in deterministic UUID order (`FOR UPDATE`),
 *   verifies sufficient balance (`opening_balance + supplied_qty - dispensed_qty + adjustment_qty >= qty`),
 *   and atomically increments `dispensed_qty`.
 * - For `external` dispense: ZERO modification to `app.inv_items`.
 * - Archives previous `notes` inside `app.inv_audit_logs.details` and clears `notes = NULL` on the operation.
 * - Sets `status = 'completed'`, `received_confirmed_by`, `received_confirmed_at = NOW()`, and `receipt_method`.
 */
export async function completeDispenseReceiptTx(
  params: CompleteDispenseReceiptTxParams,
): Promise<InvOperationDto> {
  const { client, operationId, receiptMethod, actor, auditDetails } = params

  if (!VALID_RECEIPT_METHODS.has(receiptMethod)) {
    throw new InvHttpError(400, 'طريقة تأكيد الاستلام غير صالحة.')
  }

  const op = await lockOperationRow(client, operationId)

  const transition = evaluateCompleteReceiptTransition(
    {
      status: op.status,
      opType: op.op_type,
      dispenseScope: op.dispense_scope,
    },
    Boolean(op.is_closed),
  )

  if (!transition.ok) {
    throw new InvHttpError(transition.status, transition.message)
  }

  const lines = await fetchActiveOperationLines(client, op.id)
  if (lines.length === 0) {
    throw new InvHttpError(409, 'لا يمكن تأكيد استلام عملية لا تحتوي على بنود نشطة.')
  }

  let deductedItemsCount = 0
  if (transition.stockEffect === 'add_dispensed') {
    const qtyByItemId = aggregateRegisteredLineQuantities(
      lines.map((l) => ({ itemId: l.item_id, quantity: toNum(l.quantity) })),
    )
    const lockedItems = await lockStockItemsSorted(
      client,
      Array.from(qtyByItemId.keys()),
      true,
    )

    const stockCheck = validateSufficientStockForDispense(lockedItems, qtyByItemId)
    if (!stockCheck.ok) {
      throw new InvHttpError(stockCheck.status, stockCheck.message)
    }

    for (const [itemId, qty] of qtyByItemId.entries()) {
      await client.query(
        `
        UPDATE app.inv_items
        SET dispensed_qty = dispensed_qty + $2
        WHERE id = $1 AND deleted_at IS NULL
        `,
        [itemId, qty],
      )
      deductedItemsCount += 1
    }
  }

  const previousNotes = op.notes

  await client.query(
    `
    UPDATE app.inv_operations
    SET
      status = 'completed',
      received_confirmed_by = $2,
      received_confirmed_at = NOW(),
      receipt_method = $3,
      notes = NULL
    WHERE id = $1 AND deleted_at IS NULL
    `,
    [op.id, actor.id, receiptMethod],
  )

  await writeOperationAuditLog(client, actor, op.id, 'operation_receipt_confirmed', {
    operationCode: op.operation_code,
    opType: op.op_type,
    dispenseScope: op.dispense_scope,
    previousStatus: op.status,
    nextStatus: 'completed',
    receiptMethod,
    previousNotes,
    notesCleared: previousNotes !== null,
    stockDeducted: transition.stockEffect === 'add_dispensed',
    deductedItemsCount,
    ...(auditDetails ?? {}),
  })

  const updated = await fetchOperationByIdTx(client, op.id)
  if (!updated) {
    throw new InvHttpError(500, 'تعذّر استرجاع العملية بعد تأكيد الاستلام.')
  }
  return updated
}

export class InvApprovalsService {
  private readonly pool: Pool

  constructor(pool: Pool) {
    this.pool = pool
  }

  /**
   * 1. Manager Approval (`POST /api/inventory/operations/:id/approve`)
   */
  async approveOperation(
    session: TrustedSession,
    operationId: string,
    fallbackDisplayName?: string,
  ): Promise<InvOperationDto> {
    return withActor(this.pool, session, async (client) => {
      const actor = await resolveInventoryUser(client, session.userId, fallbackDisplayName)
      const op = await lockOperationRow(client, operationId)

      const transition = evaluateApproveTransition(
        {
          status: op.status,
          opType: op.op_type,
          dispenseScope: op.dispense_scope,
        },
        { canApprove: actor.permissions.canApprove },
        Boolean(op.is_closed),
      )

      if (!transition.ok) {
        throw new InvHttpError(transition.status, transition.message)
      }

      const lines = await fetchActiveOperationLines(client, op.id)
      if (lines.length === 0) {
        throw new InvHttpError(409, 'لا يمكن اعتماد عملية لا تحتوي على بنود نشطة.')
      }

      let suppliedItemsCount = 0
      if (transition.stockEffect === 'add_supplied') {
        const qtyByItemId = aggregateRegisteredLineQuantities(
          lines.map((l) => ({ itemId: l.item_id, quantity: toNum(l.quantity) })),
        )
        const lockedItems = await lockStockItemsSorted(
          client,
          Array.from(qtyByItemId.keys()),
          true,
        )

        for (const itemId of qtyByItemId.keys()) {
          if (!lockedItems.has(itemId)) {
            throw new InvHttpError(404, 'أحد الأصناف المرتبطة بعملية التوريد غير موجود أو تم أرشفته.')
          }
        }

        for (const [itemId, qty] of qtyByItemId.entries()) {
          await client.query(
            `
            UPDATE app.inv_items
            SET supplied_qty = supplied_qty + $2
            WHERE id = $1 AND deleted_at IS NULL
            `,
            [itemId, qty],
          )
          suppliedItemsCount += 1
        }
      }

      if (transition.setReceiptConfirmed) {
        await client.query(
          `
          UPDATE app.inv_operations
          SET
            status = $2,
            approved_by = $3,
            approved_at = NOW(),
            received_confirmed_by = $3,
            received_confirmed_at = NOW(),
            rejection_reason = NULL
          WHERE id = $1 AND deleted_at IS NULL
          `,
          [op.id, transition.nextStatus, actor.id],
        )
      } else {
        await client.query(
          `
          UPDATE app.inv_operations
          SET
            status = $2,
            approved_by = $3,
            approved_at = NOW(),
            rejection_reason = NULL
          WHERE id = $1 AND deleted_at IS NULL
          `,
          [op.id, transition.nextStatus, actor.id],
        )
      }

      await writeOperationAuditLog(client, actor, op.id, 'operation_approved', {
        operationCode: op.operation_code,
        opType: op.op_type,
        dispenseScope: op.dispense_scope,
        previousStatus: op.status,
        nextStatus: transition.nextStatus,
        stockEffect: transition.stockEffect,
        suppliedItemsCount,
      })

      const updated = await fetchOperationByIdTx(client, op.id)
      if (!updated) {
        throw new InvHttpError(500, 'تعذّر استرجاع العملية بعد اعتمادها.')
      }
      return updated
    })
  }

  /**
   * 2. Manager Rejection (`POST /api/inventory/operations/:id/reject`)
   */
  async rejectOperation(
    session: TrustedSession,
    operationId: string,
    rejectionReason: string,
    fallbackDisplayName?: string,
  ): Promise<InvOperationDto> {
    return withActor(this.pool, session, async (client) => {
      const actor = await resolveInventoryUser(client, session.userId, fallbackDisplayName)
      const op = await lockOperationRow(client, operationId)

      const transition = evaluateRejectTransition(
        { status: op.status },
        { canApprove: actor.permissions.canApprove },
        Boolean(op.is_closed),
        rejectionReason,
      )

      if (!transition.ok) {
        throw new InvHttpError(transition.status, transition.message)
      }

      const revokedTokens =
        op.status === 'awaiting_receipt' ? await revokeUnusedEsignTokensTx(client, op.id) : 0

      await client.query(
        `
        UPDATE app.inv_operations
        SET
          status = 'rejected',
          rejection_reason = $2
        WHERE id = $1 AND deleted_at IS NULL
        `,
        [op.id, transition.cleanedReason],
      )

      await writeOperationAuditLog(client, actor, op.id, 'operation_rejected', {
        operationCode: op.operation_code,
        opType: op.op_type,
        dispenseScope: op.dispense_scope,
        previousStatus: op.status,
        nextStatus: 'rejected',
        rejectionReason: transition.cleanedReason,
        revokedTokens,
      })

      const updated = await fetchOperationByIdTx(client, op.id)
      if (!updated) {
        throw new InvHttpError(500, 'تعذّر استرجاع العملية بعد رفضها.')
      }
      return updated
    })
  }

  /**
   * 3. Edit Operation + Mandatory «موافقة تعديل» Rule (`PATCH /api/inventory/operations/:id`)
   *    Uses strictly logical soft-archiving (`deleted_at`, `deleted_by`) on removed lines — never hard SQL row deletion.
   */
  async updateOperation(
    session: TrustedSession,
    operationId: string,
    input: InvUpdateOperationInput,
    fallbackDisplayName?: string,
  ): Promise<InvOperationDto> {
    return withActor(this.pool, session, async (client) => {
      const actor = await resolveInventoryUser(client, session.userId, fallbackDisplayName)
      const op = await lockOperationRow(client, operationId)

      const transition = evaluateEditTransition(
        { status: op.status, createdBy: op.created_by },
        { id: actor.id, canApprove: actor.permissions.canApprove },
        Boolean(op.is_closed),
      )

      if (!transition.ok) {
        throw new InvHttpError(transition.status, transition.message)
      }

      // Resolve effective dispense scope (dispense stays internal/external; supply always null)
      let nextDispenseScope: InvDispenseScope | null = op.dispense_scope
      if (op.op_type === 'dispense') {
        if (input.dispenseScope !== undefined) {
          if (input.dispenseScope !== 'internal' && input.dispenseScope !== 'external') {
            throw new InvHttpError(400, 'نطاق الصرف يجب أن يكون داخلياً (internal) أو خارجياً (external).')
          }
          nextDispenseScope = input.dispenseScope
        }
      } else {
        nextDispenseScope = null
      }

      // Preserve auto-filled account lock rules (deliverer_name for dispense, receiver_name for supply)
      const partyNames = resolvePreservedPartyNamesOnEdit({
        opType: op.op_type,
        existingDelivererName: op.deliverer_name,
        existingReceiverName: op.receiver_name,
        creatorDisplayName: op.created_by_name,
        actorDisplayName: actor.fullName,
        inputDelivererName: input.delivererName,
        inputReceiverName: input.receiverName,
      })

      const nextMosqueName = input.mosqueName !== undefined ? input.mosqueName : op.mosque_name
      const nextDistrict = input.district !== undefined ? input.district : op.district
      const nextImamName = input.imamName !== undefined ? input.imamName : op.imam_name
      const nextImamPhone = input.imamPhone !== undefined ? input.imamPhone : op.imam_phone
      const nextReceiverIdNumber =
        input.receiverIdNumber !== undefined ? input.receiverIdNumber : op.receiver_id_number
      const nextRegistryNumber =
        input.registryNumber !== undefined ? input.registryNumber : op.registry_number
      const nextOperationDate =
        input.operationDate !== undefined ? input.operationDate : toDateOnly(op.operation_date)
      const nextNotes = input.notes !== undefined ? input.notes : op.notes
      const nextFormTemplateKey =
        input.formTemplateKey !== undefined ? input.formTemplateKey : op.form_template_key

      const existingLines = await fetchActiveOperationLines(client, op.id, true)
      let archivedLinesCount = 0
      let updatedLinesCount = 0
      let addedLinesCount = 0

      if (input.items !== undefined) {
        const preparedLines = await validateAndPrepareOperationLines(client, {
          yearId: op.year_id,
          yearNumber: Number(op.year_number),
          opType: op.op_type,
          dispenseScope: nextDispenseScope,
          items: input.items,
        })

        const existingIds = new Set(existingLines.map((l) => l.id))
        const keptIds = new Set<string>()

        for (const line of preparedLines) {
          if (line.id && existingIds.has(line.id) && !keptIds.has(line.id)) {
            keptIds.add(line.id)
            await client.query(
              `
              UPDATE app.inv_operation_items
              SET
                item_id = $2,
                category_id = $3,
                custom_item_name = $4,
                quantity = $5,
                unit = $6,
                notes = $7,
                sort_order = $8
              WHERE id = $1
                AND operation_id = $9
                AND deleted_at IS NULL
              `,
              [
                line.id,
                line.itemId,
                line.categoryId,
                line.customItemName,
                line.quantity,
                line.unit,
                line.notes,
                line.sortOrder,
                op.id,
              ],
            )
            updatedLinesCount += 1
          } else {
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
                op.id,
                line.itemId,
                line.categoryId,
                line.customItemName,
                line.quantity,
                line.unit,
                line.notes,
                line.sortOrder,
              ],
            )
            addedLinesCount += 1
          }
        }

        // Logical soft-archive for removed lines (no hard SQL deletion)
        const removedIds = existingLines
          .map((l) => l.id)
          .filter((id) => !keptIds.has(id))

        if (removedIds.length > 0) {
          const softRes = await client.query(
            `
            UPDATE app.inv_operation_items
            SET
              deleted_at = NOW(),
              deleted_by = $2
            WHERE id = ANY($1::uuid[])
              AND operation_id = $3
              AND deleted_at IS NULL
            `,
            [removedIds, actor.id, op.id],
          )
          archivedLinesCount = softRes.rowCount ?? removedIds.length
        }
      } else if (op.op_type === 'dispense' && nextDispenseScope === 'internal') {
        // Ensure no custom unlinked line remains if scope switched to internal without resending items
        const hasCustom = existingLines.some((l) => l.item_id === null)
        if (hasCustom) {
          throw new InvHttpError(
            400,
            'لا يمكن تحويل الصرف إلى داخلي مع وجود بنود خارجية غير مرتبطة بأصناف المستودع؛ يرجى تحديث البنود أولاً.',
          )
        }
      }

      const changedFields: string[] = []
      if (nextDispenseScope !== op.dispense_scope) changedFields.push('dispenseScope')
      if (nextMosqueName !== op.mosque_name) changedFields.push('mosqueName')
      if (nextDistrict !== op.district) changedFields.push('district')
      if (nextImamName !== op.imam_name) changedFields.push('imamName')
      if (nextImamPhone !== op.imam_phone) changedFields.push('imamPhone')
      if (partyNames.delivererName !== op.deliverer_name) changedFields.push('delivererName')
      if (partyNames.receiverName !== op.receiver_name) changedFields.push('receiverName')
      if (nextReceiverIdNumber !== op.receiver_id_number) changedFields.push('receiverIdNumber')
      if (nextRegistryNumber !== op.registry_number) changedFields.push('registryNumber')
      if (nextOperationDate !== toDateOnly(op.operation_date)) changedFields.push('operationDate')
      if (nextNotes !== op.notes) changedFields.push('notes')
      if (nextFormTemplateKey !== op.form_template_key) changedFields.push('formTemplateKey')
      if (input.items !== undefined) changedFields.push('items')

      if (transition.clearApprovalMetadata) {
        await client.query(
          `
          UPDATE app.inv_operations
          SET
            dispense_scope = $2,
            status = $3,
            mosque_name = $4,
            district = $5,
            imam_name = $6,
            imam_phone = $7,
            deliverer_name = $8,
            receiver_name = $9,
            receiver_id_number = $10,
            registry_number = $11,
            operation_date = $12::date,
            notes = $13,
            form_template_key = $14,
            approved_by = NULL,
            approved_at = NULL
          WHERE id = $1 AND deleted_at IS NULL
          `,
          [
            op.id,
            nextDispenseScope,
            transition.nextStatus,
            nextMosqueName,
            nextDistrict,
            nextImamName,
            nextImamPhone,
            partyNames.delivererName,
            partyNames.receiverName,
            nextReceiverIdNumber,
            nextRegistryNumber,
            nextOperationDate,
            nextNotes,
            nextFormTemplateKey,
          ],
        )
      } else {
        await client.query(
          `
          UPDATE app.inv_operations
          SET
            dispense_scope = $2,
            status = $3,
            mosque_name = $4,
            district = $5,
            imam_name = $6,
            imam_phone = $7,
            deliverer_name = $8,
            receiver_name = $9,
            receiver_id_number = $10,
            registry_number = $11,
            operation_date = $12::date,
            notes = $13,
            form_template_key = $14
          WHERE id = $1 AND deleted_at IS NULL
          `,
          [
            op.id,
            nextDispenseScope,
            transition.nextStatus,
            nextMosqueName,
            nextDistrict,
            nextImamName,
            nextImamPhone,
            partyNames.delivererName,
            partyNames.receiverName,
            nextReceiverIdNumber,
            nextRegistryNumber,
            nextOperationDate,
            nextNotes,
            nextFormTemplateKey,
          ],
        )
      }

      const revokedTokens = transition.revokeUnusedTokens
        ? await revokeUnusedEsignTokensTx(client, op.id)
        : 0

      await writeOperationAuditLog(client, actor, op.id, 'operation_edited', {
        operationCode: op.operation_code,
        previousStatus: op.status,
        nextStatus: transition.nextStatus,
        triggeredEditApproval: transition.triggeredEditApproval,
        changedFields,
        itemsUpdated: input.items !== undefined,
        updatedLinesCount,
        addedLinesCount,
        archivedLinesCount,
        revokedTokens,
      })

      const updated = await fetchOperationByIdTx(client, op.id)
      if (!updated) {
        throw new InvHttpError(500, 'تعذّر استرجاع العملية بعد تعديلها.')
      }
      return updated
    })
  }

  /**
   * 4. Restore to Pending Approval (`POST /api/inventory/operations/:id/restore`)
   */
  async restoreOperation(
    session: TrustedSession,
    operationId: string,
    reason?: string | null,
    fallbackDisplayName?: string,
  ): Promise<InvOperationDto> {
    return withActor(this.pool, session, async (client) => {
      const actor = await resolveInventoryUser(client, session.userId, fallbackDisplayName)
      const op = await lockOperationRow(client, operationId)

      const transition = evaluateRestoreTransition(
        {
          status: op.status,
          opType: op.op_type,
          dispenseScope: op.dispense_scope,
        },
        { canApprove: actor.permissions.canApprove },
        Boolean(op.is_closed),
      )

      if (!transition.ok) {
        throw new InvHttpError(transition.status, transition.message)
      }

      let reversedItemsCount = 0
      if (
        transition.stockEffect === 'reverse_supplied'
        || transition.stockEffect === 'reverse_dispensed'
      ) {
        const lines = await fetchActiveOperationLines(client, op.id)
        const qtyByItemId = aggregateRegisteredLineQuantities(
          lines.map((l) => ({ itemId: l.item_id, quantity: toNum(l.quantity) })),
        )

        // Lock referenced items in deterministic UUID order (even if archived later, balances remain consistent)
        const lockedItems = await lockStockItemsSorted(
          client,
          Array.from(qtyByItemId.keys()),
          false,
        )

        for (const [itemId, qty] of qtyByItemId.entries()) {
          if (!lockedItems.has(itemId)) continue
          if (transition.stockEffect === 'reverse_supplied') {
            await client.query(
              `
              UPDATE app.inv_items
              SET supplied_qty = GREATEST(0, supplied_qty - $2)
              WHERE id = $1
              `,
              [itemId, qty],
            )
          } else {
            await client.query(
              `
              UPDATE app.inv_items
              SET dispensed_qty = GREATEST(0, dispensed_qty - $2)
              WHERE id = $1
              `,
              [itemId, qty],
            )
          }
          reversedItemsCount += 1
        }
      }

      await client.query(
        `
        UPDATE app.inv_operations
        SET
          status = 'pending_approval',
          approved_by = NULL,
          approved_at = NULL,
          received_confirmed_by = NULL,
          received_confirmed_at = NULL,
          receipt_method = NULL,
          rejection_reason = NULL
        WHERE id = $1 AND deleted_at IS NULL
        `,
        [op.id],
      )

      const revokedTokens = transition.revokeUnusedTokens
        ? await revokeUnusedEsignTokensTx(client, op.id)
        : 0

      const cleanedReason = reason?.trim() || null

      await writeOperationAuditLog(client, actor, op.id, 'operation_restored', {
        operationCode: op.operation_code,
        opType: op.op_type,
        dispenseScope: op.dispense_scope,
        previousStatus: op.status,
        nextStatus: 'pending_approval',
        reason: cleanedReason,
        stockEffect: transition.stockEffect,
        stockReversed: transition.stockEffect !== 'none',
        reversedItemsCount,
        revokedTokens,
      })

      const updated = await fetchOperationByIdTx(client, op.id)
      if (!updated) {
        throw new InvHttpError(500, 'تعذّر استرجاع العملية بعد استردادها.')
      }
      return updated
    })
  }
}
