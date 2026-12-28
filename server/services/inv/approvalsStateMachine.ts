/**
 * Inventory Module (inv_) — Pure Operations Approval State Machine & Stock Impact Rules.
 *
 * Intentionally has ZERO external/relative imports so it can be:
 * 1. Consumed directly by `server/services/inv/approvalsService.ts` at runtime, AND
 * 2. Unit-tested directly by Vitest under `src/features/inv/domain/*.test.ts`.
 */

export type InvSmOpType = 'dispense' | 'supply'
export type InvSmDispenseScope = 'internal' | 'external'
export type InvSmOperationStatus =
  | 'pending_approval'
  | 'pending_edit_approval'
  | 'awaiting_receipt'
  | 'completed'
  | 'rejected'

export type InvSmReceiptMethod =
  | 'manual_attachment'
  | 'electronic_direct'
  | 'electronic_qr'

export type InvSmStockEffect =
  | 'none'
  | 'add_supplied'
  | 'reverse_supplied'
  | 'add_dispensed'
  | 'reverse_dispensed'

export interface InvSmOperationSnapshot {
  status: InvSmOperationStatus
  opType: InvSmOpType
  dispenseScope: InvSmDispenseScope | null
  createdBy: string | null
}

export interface InvSmActor {
  id: string
  canApprove: boolean
}

export interface InvSmLineQty {
  itemId: string | null
  quantity: number
}

export interface InvSmStockItem {
  id: string
  nameAr: string
  openingBalance: number
  suppliedQty: number
  dispensedQty: number
  adjustmentQty: number
}

export interface InvSmErrorResult {
  ok: false
  status: 400 | 403 | 404 | 409
  message: string
}

export interface InvSmApproveResult {
  ok: true
  nextStatus: 'awaiting_receipt' | 'completed'
  stockEffect: 'none' | 'add_supplied'
  setReceiptConfirmed: boolean
}

export interface InvSmRejectResult {
  ok: true
  nextStatus: 'rejected'
  stockEffect: 'none'
  cleanedReason: string
}

export interface InvSmEditResult {
  ok: true
  nextStatus: 'pending_approval' | 'pending_edit_approval'
  clearApprovalMetadata: boolean
  triggeredEditApproval: boolean
  revokeUnusedTokens: boolean
}

export interface InvSmRestoreResult {
  ok: true
  nextStatus: 'pending_approval'
  stockEffect: 'none' | 'reverse_supplied' | 'reverse_dispensed'
  revokeUnusedTokens: boolean
}

export interface InvSmCompleteReceiptResult {
  ok: true
  nextStatus: 'completed'
  stockEffect: 'none' | 'add_dispensed'
  clearNotes: boolean
}

export type InvSmStockValidationResult =
  | { ok: true }
  | InvSmErrorResult

export function roundInvQty(value: number): number {
  if (!Number.isFinite(value)) return 0
  return Number(value.toFixed(2))
}

function toCents(value: number): number {
  return Math.round(roundInvQty(value) * 100)
}

/**
 * Available balance formula:
 * `opening_balance + supplied_qty - dispensed_qty + adjustment_qty`
 */
export function calculateInvAvailableBalance(
  item: Pick<InvSmStockItem, 'openingBalance' | 'suppliedQty' | 'dispensedQty' | 'adjustmentQty'>,
): number {
  return roundInvQty(
    item.openingBalance + item.suppliedQty - item.dispensedQty + item.adjustmentQty,
  )
}

/**
 * Aggregates line item quantities by registered `itemId` (skips custom external lines where `itemId === null`).
 * Keys are inserted in deterministic ascending order so callers locking rows `FOR UPDATE` never deadlock.
 */
export function aggregateRegisteredLineQuantities(
  lines: ReadonlyArray<InvSmLineQty>,
): Map<string, number> {
  const totals = new Map<string, number>()
  for (const line of lines) {
    if (!line.itemId) continue
    const prev = totals.get(line.itemId) ?? 0
    totals.set(line.itemId, roundInvQty(prev + line.quantity))
  }

  const sortedIds = Array.from(totals.keys()).sort((a, b) => a.localeCompare(b))
  const ordered = new Map<string, number>()
  for (const id of sortedIds) {
    ordered.set(id, totals.get(id)!)
  }
  return ordered
}

/**
 * Computes resulting `(suppliedQty, dispensedQty)` for a stock item after applying a transition effect.
 * Reversal effects clamp at `0` (`GREATEST(0, ...)`).
 */
export function applyInvStockEffect(
  item: Pick<InvSmStockItem, 'suppliedQty' | 'dispensedQty'>,
  effect: InvSmStockEffect,
  quantity: number,
): { suppliedQty: number; dispensedQty: number } {
  const qty = roundInvQty(Math.max(0, quantity))
  switch (effect) {
    case 'add_supplied':
      return {
        suppliedQty: roundInvQty(item.suppliedQty + qty),
        dispensedQty: roundInvQty(item.dispensedQty),
      }
    case 'reverse_supplied':
      return {
        suppliedQty: roundInvQty(Math.max(0, item.suppliedQty - qty)),
        dispensedQty: roundInvQty(item.dispensedQty),
      }
    case 'add_dispensed':
      return {
        suppliedQty: roundInvQty(item.suppliedQty),
        dispensedQty: roundInvQty(item.dispensedQty + qty),
      }
    case 'reverse_dispensed':
      return {
        suppliedQty: roundInvQty(item.suppliedQty),
        dispensedQty: roundInvQty(Math.max(0, item.dispensedQty - qty)),
      }
    case 'none':
      return {
        suppliedQty: roundInvQty(item.suppliedQty),
        dispensedQty: roundInvQty(item.dispensedQty),
      }
  }
}

/**
 * Validates that every required registered item exists and has enough remaining stock
 * (`opening_balance + supplied_qty - dispensed_qty + adjustment_qty >= requiredQty`).
 */
export function validateSufficientStockForDispense(
  lockedItemsById: ReadonlyMap<string, InvSmStockItem>,
  requiredByItemId: ReadonlyMap<string, number>,
): InvSmStockValidationResult {
  for (const [itemId, requiredQty] of requiredByItemId.entries()) {
    const item = lockedItemsById.get(itemId)
    if (!item) {
      return {
        ok: false,
        status: 404,
        message: 'أحد الأصناف المرتبطة بالعملية غير موجود أو تم أرشفته.',
      }
    }
    const available = calculateInvAvailableBalance(item)
    if (toCents(available) < toCents(requiredQty)) {
      return {
        ok: false,
        status: 409,
        message: `الرصيد المتاح غير كافٍ للصنف «${item.nameAr}» (المتاح: ${available}، المطلوب: ${requiredQty}).`,
      }
    }
  }
  return { ok: true }
}

/**
 * Rule 1: Manager approval (`POST /api/inventory/operations/:id/approve`)
 * - Only `canApprove` users (`403` otherwise).
 * - Rejected on closed fiscal year (`409`).
 * - Allowed only from `pending_approval` or `pending_edit_approval` (`409` otherwise).
 * - Dispense (internal OR external): -> `awaiting_receipt`, ZERO stock deduction.
 * - Supply: -> `completed`, adds quantities to `supplied_qty`, sets both approval & receipt confirmation timestamps.
 */
export function evaluateApproveTransition(
  op: Pick<InvSmOperationSnapshot, 'status' | 'opType' | 'dispenseScope'>,
  actor: Pick<InvSmActor, 'canApprove'>,
  yearClosed: boolean,
): InvSmApproveResult | InvSmErrorResult {
  if (!actor.canApprove) {
    return {
      ok: false,
      status: 403,
      message: 'صلاحية اعتماد الطلبات مخصصة للمدير أو صاحب الصلاحية الكاملة فقط.',
    }
  }
  if (yearClosed) {
    return {
      ok: false,
      status: 409,
      message: 'السنة المالية مغلقة للقراءة فقط ولا يمكن اعتماد عمليات فيها.',
    }
  }
  if (op.status !== 'pending_approval' && op.status !== 'pending_edit_approval') {
    return {
      ok: false,
      status: 409,
      message: 'لا يمكن اعتماد هذه العملية لأنها ليست في حالة انتظار الاعتماد أو موافقة التعديل.',
    }
  }

  if (op.opType === 'supply') {
    return {
      ok: true,
      nextStatus: 'completed',
      stockEffect: 'add_supplied',
      setReceiptConfirmed: true,
    }
  }

  return {
    ok: true,
    nextStatus: 'awaiting_receipt',
    stockEffect: 'none',
    setReceiptConfirmed: false,
  }
}

/**
 * Rule 2: Manager rejection (`POST /api/inventory/operations/:id/reject`)
 * - Only `canApprove` users (`403` otherwise).
 * - Rejected on closed fiscal year (`409`).
 * - Allowed from `pending_approval`, `pending_edit_approval`, or `awaiting_receipt` (`409` otherwise).
 * - Requires non-empty `rejectionReason` (`400` if empty).
 * - Moves to `rejected` with ZERO stock changes.
 */
export function evaluateRejectTransition(
  op: Pick<InvSmOperationSnapshot, 'status'>,
  actor: Pick<InvSmActor, 'canApprove'>,
  yearClosed: boolean,
  rejectionReason: string,
): InvSmRejectResult | InvSmErrorResult {
  if (!actor.canApprove) {
    return {
      ok: false,
      status: 403,
      message: 'صلاحية رفض الطلبات مخصصة للمدير أو صاحب الصلاحية الكاملة فقط.',
    }
  }
  if (yearClosed) {
    return {
      ok: false,
      status: 409,
      message: 'السنة المالية مغلقة للقراءة فقط ولا يمكن رفض عمليات فيها.',
    }
  }
  if (
    op.status !== 'pending_approval'
    && op.status !== 'pending_edit_approval'
    && op.status !== 'awaiting_receipt'
  ) {
    return {
      ok: false,
      status: 409,
      message: 'لا يمكن رفض عملية مكتملة أو مرفوضة مسبقاً.',
    }
  }

  const cleanedReason = rejectionReason.trim()
  if (!cleanedReason) {
    return {
      ok: false,
      status: 400,
      message: 'يجب كتابة سبب الرفض قبل تأكيد رفض العملية.',
    }
  }

  return {
    ok: true,
    nextStatus: 'rejected',
    stockEffect: 'none',
    cleanedReason,
  }
}

/**
 * Rule 3: Operation edit & mandatory «موافقة تعديل» rule (`PATCH /api/inventory/operations/:id`)
 * - Allowed for creator (`createdBy === actor.id`) or `canApprove` (`403` otherwise).
 * - Rejected on closed fiscal year (`409`).
 * - Allowed only in `pending_approval`, `pending_edit_approval`, or `awaiting_receipt` (`409` for `completed`/`rejected`).
 * - If currently `awaiting_receipt`, automatically returns to `pending_edit_approval` and clears approval metadata + revokes unused tokens.
 */
export function evaluateEditTransition(
  op: Pick<InvSmOperationSnapshot, 'status' | 'createdBy'>,
  actor: InvSmActor,
  yearClosed: boolean,
): InvSmEditResult | InvSmErrorResult {
  const isCreator = op.createdBy !== null && op.createdBy === actor.id
  if (!actor.canApprove && !isCreator) {
    return {
      ok: false,
      status: 403,
      message: 'يمكن تعديل الطلب فقط من قِبل منشئ الطلب أو المدير.',
    }
  }
  if (yearClosed) {
    return {
      ok: false,
      status: 409,
      message: 'السنة المالية مغلقة للقراءة فقط ولا يمكن تعديل عمليات فيها.',
    }
  }
  if (op.status === 'completed' || op.status === 'rejected') {
    return {
      ok: false,
      status: 409,
      message: 'لا يمكن تعديل عملية مكتملة أو مرفوضة مباشرة؛ يجب استردادها إلى الاعتماد أولاً من قِبل المدير.',
    }
  }

  if (op.status === 'awaiting_receipt') {
    return {
      ok: true,
      nextStatus: 'pending_edit_approval',
      clearApprovalMetadata: true,
      triggeredEditApproval: true,
      revokeUnusedTokens: true,
    }
  }

  return {
    ok: true,
    nextStatus: op.status,
    clearApprovalMetadata: false,
    triggeredEditApproval: false,
    revokeUnusedTokens: false,
  }
}

/**
 * Rule 4: Restore to pending approval (`POST /api/inventory/operations/:id/restore`)
 * - Only `canApprove` users (`403` otherwise).
 * - Rejected on closed fiscal year (`409`).
 * - Allowed from `rejected`, `awaiting_receipt`, or `completed` (`409` if already pending).
 * - Reverses stock impact atomically ONLY when restoring from `completed`:
 *   - `supply`: reverses `supplied_qty` (`GREATEST(0, supplied_qty - qty)`)
 *   - `dispense` + `internal`: reverses `dispensed_qty` (`GREATEST(0, dispensed_qty - qty)`)
 *   - `dispense` + `external`: ZERO stock change
 */
export function evaluateRestoreTransition(
  op: Pick<InvSmOperationSnapshot, 'status' | 'opType' | 'dispenseScope'>,
  actor: Pick<InvSmActor, 'canApprove'>,
  yearClosed: boolean,
): InvSmRestoreResult | InvSmErrorResult {
  if (!actor.canApprove) {
    return {
      ok: false,
      status: 403,
      message: 'صلاحية استرداد العمليات إلى الاعتماد مخصصة للمدير أو صاحب الصلاحية الكاملة فقط.',
    }
  }
  if (yearClosed) {
    return {
      ok: false,
      status: 409,
      message: 'السنة المالية مغلقة للقراءة فقط ولا يمكن استرداد عمليات فيها.',
    }
  }
  if (
    op.status !== 'rejected'
    && op.status !== 'awaiting_receipt'
    && op.status !== 'completed'
  ) {
    return {
      ok: false,
      status: 409,
      message: 'هذه العملية موجودة بالفعل في قائمة انتظار الاعتماد.',
    }
  }

  let stockEffect: InvSmRestoreResult['stockEffect'] = 'none'
  if (op.status === 'completed') {
    if (op.opType === 'supply') {
      stockEffect = 'reverse_supplied'
    } else if (op.opType === 'dispense' && op.dispenseScope === 'internal') {
      stockEffect = 'reverse_dispensed'
    }
  }

  return {
    ok: true,
    nextStatus: 'pending_approval',
    stockEffect,
    revokeUnusedTokens: true,
  }
}

/**
 * Rule 5: Shared atomic receipt completion transition (`completeDispenseReceiptTx`)
 * - Rejected on closed fiscal year (`409`).
 * - Allowed ONLY for `op_type = 'dispense'` in `status = 'awaiting_receipt'` (`409` otherwise).
 * - `internal`: adds quantities to `dispensed_qty` (after verifying sufficient balance).
 * - `external`: ZERO stock changes.
 * - Always clears `notes = NULL` after archiving previous notes in audit logs.
 */
export function evaluateCompleteReceiptTransition(
  op: Pick<InvSmOperationSnapshot, 'status' | 'opType' | 'dispenseScope'>,
  yearClosed: boolean,
): InvSmCompleteReceiptResult | InvSmErrorResult {
  if (yearClosed) {
    return {
      ok: false,
      status: 409,
      message: 'السنة المالية مغلقة للقراءة فقط ولا يمكن تأكيد الاستلام فيها.',
    }
  }
  if (op.opType !== 'dispense') {
    return {
      ok: false,
      status: 409,
      message: 'تأكيد الاستلام مخصص لعمليات الصرف فقط (التوريد يكتمل تلقائياً عند اعتماد المدير).',
    }
  }
  if (op.status !== 'awaiting_receipt') {
    return {
      ok: false,
      status: 409,
      message: 'لا يمكن تأكيد الاستلام إلا للعمليات التي في حالة «بانتظار الاستلام».',
    }
  }

  return {
    ok: true,
    nextStatus: 'completed',
    stockEffect: op.dispenseScope === 'internal' ? 'add_dispensed' : 'none',
    clearNotes: true,
  }
}

/**
 * Resolves the locked auto-filled party name when editing an operation:
 * - For `dispense`: `deliverer_name` remains locked to the original creator/deliverer account name.
 * - For `supply`: `receiver_name` remains locked to the original creator/receiver account name.
 */
export function resolvePreservedPartyNamesOnEdit(params: {
  opType: InvSmOpType
  existingDelivererName: string | null
  existingReceiverName: string | null
  creatorDisplayName: string | null
  actorDisplayName: string
  inputDelivererName: string | null | undefined
  inputReceiverName: string | null | undefined
}): { delivererName: string | null; receiverName: string | null } {
  const lockedFallback = (params.creatorDisplayName?.trim() || params.actorDisplayName.trim()) || null

  if (params.opType === 'dispense') {
    return {
      delivererName: params.existingDelivererName?.trim() || lockedFallback,
      receiverName:
        params.inputReceiverName !== undefined
          ? params.inputReceiverName
          : params.existingReceiverName,
    }
  }

  return {
    delivererName:
      params.inputDelivererName !== undefined
        ? params.inputDelivererName
        : params.existingDelivererName,
    receiverName: params.existingReceiverName?.trim() || lockedFallback,
  }
}
