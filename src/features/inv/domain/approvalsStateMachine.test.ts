import { describe, expect, it } from 'vitest'
import {
  aggregateRegisteredLineQuantities,
  applyInvStockEffect,
  calculateInvAvailableBalance,
  evaluateApproveTransition,
  evaluateCompleteReceiptTransition,
  evaluateEditTransition,
  evaluateRejectTransition,
  evaluateRestoreTransition,
  resolvePreservedPartyNamesOnEdit,
  validateSufficientStockForDispense,
  type InvSmOperationStatus,
  type InvSmStockItem,
} from '../../../../server/services/inv/approvalsStateMachine'

const MANAGER = { id: 'user-manager', canApprove: true }
const CREATOR = { id: 'user-keeper-1', canApprove: false }
const OTHER_KEEPER = { id: 'user-keeper-2', canApprove: false }

describe('Inventory Approvals State Machine & Stock Balance Rules', () => {
  describe('Rule 1: approve transition', () => {
    it('rejects non-approvers with 403', () => {
      const res = evaluateApproveTransition(
        { status: 'pending_approval', opType: 'dispense', dispenseScope: 'internal' },
        CREATOR,
        false,
      )
      expect(res.ok).toBe(false)
      if (!res.ok) expect(res.status).toBe(403)
    })

    it('rejects closed fiscal year with 409', () => {
      const res = evaluateApproveTransition(
        { status: 'pending_approval', opType: 'supply', dispenseScope: null },
        MANAGER,
        true,
      )
      expect(res.ok).toBe(false)
      if (!res.ok) expect(res.status).toBe(409)
    })

    it('moves internal and external dispense from pending_approval/pending_edit_approval to awaiting_receipt with ZERO stock deduction', () => {
      for (const status of ['pending_approval', 'pending_edit_approval'] as const) {
        for (const scope of ['internal', 'external'] as const) {
          const res = evaluateApproveTransition(
            { status, opType: 'dispense', dispenseScope: scope },
            MANAGER,
            false,
          )
          expect(res).toEqual({
            ok: true,
            nextStatus: 'awaiting_receipt',
            stockEffect: 'none',
            setReceiptConfirmed: false,
          })
        }
      }
    })

    it('completes supply immediately on approval and adds to supplied_qty', () => {
      for (const status of ['pending_approval', 'pending_edit_approval'] as const) {
        const res = evaluateApproveTransition(
          { status, opType: 'supply', dispenseScope: null },
          MANAGER,
          false,
        )
        expect(res).toEqual({
          ok: true,
          nextStatus: 'completed',
          stockEffect: 'add_supplied',
          setReceiptConfirmed: true,
        })
      }
    })

    it('rejects approving already awaiting_receipt, completed, or rejected operations with 409', () => {
      for (const status of ['awaiting_receipt', 'completed', 'rejected'] as const) {
        const res = evaluateApproveTransition(
          { status, opType: 'dispense', dispenseScope: 'internal' },
          MANAGER,
          false,
        )
        expect(res.ok).toBe(false)
        if (!res.ok) expect(res.status).toBe(409)
      }
    })
  })

  describe('Rule 2: reject transition', () => {
    it('forbids non-approvers with 403', () => {
      const res = evaluateRejectTransition(
        { status: 'pending_approval' },
        CREATOR,
        false,
        'سبب وجيه',
      )
      expect(res.ok).toBe(false)
      if (!res.ok) expect(res.status).toBe(403)
    })

    it('requires a non-empty rejection reason (400)', () => {
      const res = evaluateRejectTransition(
        { status: 'pending_approval' },
        MANAGER,
        false,
        '   ',
      )
      expect(res.ok).toBe(false)
      if (!res.ok) expect(res.status).toBe(400)
    })

    it('allows rejecting from pending_approval, pending_edit_approval, and awaiting_receipt with zero stock effect', () => {
      for (const status of ['pending_approval', 'pending_edit_approval', 'awaiting_receipt'] as const) {
        const res = evaluateRejectTransition({ status }, MANAGER, false, '  نقص بيانات  ')
        expect(res).toEqual({
          ok: true,
          nextStatus: 'rejected',
          stockEffect: 'none',
          cleanedReason: 'نقص بيانات',
        })
      }
    })

    it('rejects rejecting completed or already rejected operations (409)', () => {
      for (const status of ['completed', 'rejected'] as const) {
        const res = evaluateRejectTransition({ status }, MANAGER, false, 'سبب')
        expect(res.ok).toBe(false)
        if (!res.ok) expect(res.status).toBe(409)
      }
    })

    it('rejects on closed fiscal year (409)', () => {
      const res = evaluateRejectTransition({ status: 'pending_approval' }, MANAGER, true, 'سبب')
      expect(res.ok).toBe(false)
      if (!res.ok) expect(res.status).toBe(409)
    })
  })

  describe('Rule 3: edit transition and mandatory موافقة تعديل rule', () => {
    it('allows creator or approver, and forbids unrelated keepers with 403', () => {
      const byCreator = evaluateEditTransition(
        { status: 'pending_approval', createdBy: CREATOR.id },
        CREATOR,
        false,
      )
      expect(byCreator.ok).toBe(true)

      const byManager = evaluateEditTransition(
        { status: 'pending_approval', createdBy: CREATOR.id },
        MANAGER,
        false,
      )
      expect(byManager.ok).toBe(true)

      const byOther = evaluateEditTransition(
        { status: 'pending_approval', createdBy: CREATOR.id },
        OTHER_KEEPER,
        false,
      )
      expect(byOther.ok).toBe(false)
      if (!byOther.ok) expect(byOther.status).toBe(403)
    })

    it('automatically returns awaiting_receipt operations to pending_edit_approval and clears approval metadata', () => {
      const res = evaluateEditTransition(
        { status: 'awaiting_receipt', createdBy: CREATOR.id },
        CREATOR,
        false,
      )
      expect(res).toEqual({
        ok: true,
        nextStatus: 'pending_edit_approval',
        clearApprovalMetadata: true,
        triggeredEditApproval: true,
        revokeUnusedTokens: true,
      })
    })

    it('preserves pending_approval and pending_edit_approval statuses on edit', () => {
      for (const status of ['pending_approval', 'pending_edit_approval'] as const) {
        const res = evaluateEditTransition({ status, createdBy: CREATOR.id }, MANAGER, false)
        expect(res).toEqual({
          ok: true,
          nextStatus: status,
          clearApprovalMetadata: false,
          triggeredEditApproval: false,
          revokeUnusedTokens: false,
        })
      }
    })

    it('blocks editing completed or rejected operations with 409', () => {
      for (const status of ['completed', 'rejected'] as const) {
        const res = evaluateEditTransition({ status, createdBy: CREATOR.id }, MANAGER, false)
        expect(res.ok).toBe(false)
        if (!res.ok) expect(res.status).toBe(409)
      }
    })

    it('blocks editing in a closed fiscal year with 409', () => {
      const res = evaluateEditTransition(
        { status: 'pending_approval', createdBy: CREATOR.id },
        CREATOR,
        true,
      )
      expect(res.ok).toBe(false)
      if (!res.ok) expect(res.status).toBe(409)
    })

    it('locks auto-filled party name (deliverer for dispense, receiver for supply) during edit', () => {
      const dispenseParties = resolvePreservedPartyNamesOnEdit({
        opType: 'dispense',
        existingDelivererName: 'أحمد المغذوي',
        existingReceiverName: 'الشيخ سعيد',
        creatorDisplayName: 'أحمد المغذوي',
        actorDisplayName: 'عبدالرحمن سليمان الدويش',
        inputDelivererName: 'اسم مزيف',
        inputReceiverName: 'الشيخ خالد',
      })
      expect(dispenseParties).toEqual({
        delivererName: 'أحمد المغذوي',
        receiverName: 'الشيخ خالد',
      })

      const supplyParties = resolvePreservedPartyNamesOnEdit({
        opType: 'supply',
        existingDelivererName: 'مندوب المورّد 1',
        existingReceiverName: 'فيصل عبدالله الحازمي',
        creatorDisplayName: 'فيصل عبدالله الحازمي',
        actorDisplayName: 'محمد الترجمي',
        inputDelivererName: 'مندوب المورّد 2',
        inputReceiverName: 'اسم مزيف',
      })
      expect(supplyParties).toEqual({
        delivererName: 'مندوب المورّد 2',
        receiverName: 'فيصل عبدالله الحازمي',
      })
    })
  })

  describe('Rule 4: restore to approval and atomic stock reversal', () => {
    it('forbids non-approvers with 403 and rejects closed years with 409', () => {
      const nonApprover = evaluateRestoreTransition(
        { status: 'completed', opType: 'supply', dispenseScope: null },
        CREATOR,
        false,
      )
      expect(nonApprover.ok).toBe(false)
      if (!nonApprover.ok) expect(nonApprover.status).toBe(403)

      const closed = evaluateRestoreTransition(
        { status: 'completed', opType: 'supply', dispenseScope: null },
        MANAGER,
        true,
      )
      expect(closed.ok).toBe(false)
      if (!closed.ok) expect(closed.status).toBe(409)
    })

    it('rejects restoring already pending operations with 409', () => {
      for (const status of ['pending_approval', 'pending_edit_approval'] as const) {
        const res = evaluateRestoreTransition(
          { status, opType: 'dispense', dispenseScope: 'internal' },
          MANAGER,
          false,
        )
        expect(res.ok).toBe(false)
        if (!res.ok) expect(res.status).toBe(409)
      }
    })

    it('reverses supplied_qty when restoring a completed supply operation', () => {
      const res = evaluateRestoreTransition(
        { status: 'completed', opType: 'supply', dispenseScope: null },
        MANAGER,
        false,
      )
      expect(res).toEqual({
        ok: true,
        nextStatus: 'pending_approval',
        stockEffect: 'reverse_supplied',
        revokeUnusedTokens: true,
      })
    })

    it('reverses dispensed_qty when restoring a completed internal dispense operation', () => {
      const res = evaluateRestoreTransition(
        { status: 'completed', opType: 'dispense', dispenseScope: 'internal' },
        MANAGER,
        false,
      )
      expect(res).toEqual({
        ok: true,
        nextStatus: 'pending_approval',
        stockEffect: 'reverse_dispensed',
        revokeUnusedTokens: true,
      })
    })

    it('applies ZERO stock reversal for completed external dispense, awaiting_receipt, or rejected operations', () => {
      const cases: Array<{
        status: InvSmOperationStatus
        opType: 'dispense' | 'supply'
        dispenseScope: 'internal' | 'external' | null
      }> = [
        { status: 'completed', opType: 'dispense', dispenseScope: 'external' },
        { status: 'awaiting_receipt', opType: 'dispense', dispenseScope: 'internal' },
        { status: 'awaiting_receipt', opType: 'dispense', dispenseScope: 'external' },
        { status: 'rejected', opType: 'supply', dispenseScope: null },
        { status: 'rejected', opType: 'dispense', dispenseScope: 'internal' },
      ]

      for (const item of cases) {
        const res = evaluateRestoreTransition(item, MANAGER, false)
        expect(res).toEqual({
          ok: true,
          nextStatus: 'pending_approval',
          stockEffect: 'none',
          revokeUnusedTokens: true,
        })
      }
    })
  })

  describe('Rule 5: completeDispenseReceiptTx transition & external non-deduction', () => {
    it('deducts stock and clears notes ONLY for internal dispense in awaiting_receipt', () => {
      const res = evaluateCompleteReceiptTransition(
        { status: 'awaiting_receipt', opType: 'dispense', dispenseScope: 'internal' },
        false,
      )
      expect(res).toEqual({
        ok: true,
        nextStatus: 'completed',
        stockEffect: 'add_dispensed',
        clearNotes: true,
      })
    })

    it('NEVER deducts stock for external dispense while still completing and clearing notes', () => {
      const res = evaluateCompleteReceiptTransition(
        { status: 'awaiting_receipt', opType: 'dispense', dispenseScope: 'external' },
        false,
      )
      expect(res).toEqual({
        ok: true,
        nextStatus: 'completed',
        stockEffect: 'none',
        clearNotes: true,
      })
    })

    it('rejects supply operations, non-awaiting_receipt statuses, and closed fiscal years with 409', () => {
      const supplyRes = evaluateCompleteReceiptTransition(
        { status: 'awaiting_receipt', opType: 'supply', dispenseScope: null },
        false,
      )
      expect(supplyRes.ok).toBe(false)
      if (!supplyRes.ok) expect(supplyRes.status).toBe(409)

      for (const status of ['pending_approval', 'pending_edit_approval', 'completed', 'rejected'] as const) {
        const res = evaluateCompleteReceiptTransition(
          { status, opType: 'dispense', dispenseScope: 'internal' },
          false,
        )
        expect(res.ok).toBe(false)
        if (!res.ok) expect(res.status).toBe(409)
      }

      const closedRes = evaluateCompleteReceiptTransition(
        { status: 'awaiting_receipt', opType: 'dispense', dispenseScope: 'internal' },
        true,
      )
      expect(closedRes.ok).toBe(false)
      if (!closedRes.ok) expect(closedRes.status).toBe(409)
    })
  })

  describe('Stock balance calculation, deadlock-safe aggregation, and clamping', () => {
    const sampleItem: InvSmStockItem = {
      id: 'item-a',
      nameAr: 'مصحف المدينة المنورة كبير',
      openingBalance: 20,
      suppliedQty: 15,
      dispensedQty: 10,
      adjustmentQty: -3,
    }

    it('calculates available balance accurately: opening + supplied - dispensed + adjustment', () => {
      expect(calculateInvAvailableBalance(sampleItem)).toBe(22)
      expect(
        calculateInvAvailableBalance({
          openingBalance: 10.5,
          suppliedQty: 2.25,
          dispensedQty: 5.75,
          adjustmentQty: 0.5,
        }),
      ).toBe(7.5)
    })

    it('aggregates duplicate item lines, ignores custom null items, and sorts IDs deterministically', () => {
      const map = aggregateRegisteredLineQuantities([
        { itemId: 'uuid-c', quantity: 4 },
        { itemId: null, quantity: 99 },
        { itemId: 'uuid-a', quantity: 2.5 },
        { itemId: 'uuid-c', quantity: 3.5 },
        { itemId: 'uuid-b', quantity: 1 },
      ])

      expect(Array.from(map.keys())).toEqual(['uuid-a', 'uuid-b', 'uuid-c'])
      expect(map.get('uuid-a')).toBe(2.5)
      expect(map.get('uuid-b')).toBe(1)
      expect(map.get('uuid-c')).toBe(7.5)
    })

    it('validates sufficient stock and returns clear Arabic error on shortage or missing item', () => {
      const locked = new Map<string, InvSmStockItem>([[sampleItem.id, sampleItem]])

      // Exact balance (22) passes
      expect(validateSufficientStockForDispense(locked, new Map([['item-a', 22]]))).toEqual({
        ok: true,
      })

      // Exceeds available balance (22.5 > 22) fails with 409
      const shortRes = validateSufficientStockForDispense(locked, new Map([['item-a', 22.5]]))
      expect(shortRes.ok).toBe(false)
      if (!shortRes.ok) {
        expect(shortRes.status).toBe(409)
        expect(shortRes.message).toContain(sampleItem.nameAr)
        expect(shortRes.message).toContain('22')
        expect(shortRes.message).toContain('22.5')
      }

      // Missing item fails with 404
      const missingRes = validateSufficientStockForDispense(locked, new Map([['item-missing', 1]]))
      expect(missingRes.ok).toBe(false)
      if (!missingRes.ok) expect(missingRes.status).toBe(404)
    })

    it('applies stock effects accurately and clamps reversals at 0 (GREATEST(0, ...))', () => {
      expect(applyInvStockEffect({ suppliedQty: 10, dispensedQty: 4 }, 'add_supplied', 6)).toEqual({
        suppliedQty: 16,
        dispensedQty: 4,
      })
      expect(applyInvStockEffect({ suppliedQty: 5, dispensedQty: 4 }, 'reverse_supplied', 12)).toEqual({
        suppliedQty: 0,
        dispensedQty: 4,
      })
      expect(applyInvStockEffect({ suppliedQty: 10, dispensedQty: 4 }, 'add_dispensed', 3)).toEqual({
        suppliedQty: 10,
        dispensedQty: 7,
      })
      expect(applyInvStockEffect({ suppliedQty: 10, dispensedQty: 2 }, 'reverse_dispensed', 9)).toEqual({
        suppliedQty: 10,
        dispensedQty: 0,
      })
      expect(applyInvStockEffect({ suppliedQty: 10, dispensedQty: 4 }, 'none', 100)).toEqual({
        suppliedQty: 10,
        dispensedQty: 4,
      })
    })
  })
})
