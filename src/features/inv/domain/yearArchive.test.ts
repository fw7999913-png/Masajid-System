import { describe, expect, it } from 'vitest'
import type { InvHistoryOperationDto } from './contracts'
import {
  buildRolledOverItem,
  computeClosingBalance,
  computeHistorySummary,
  evaluateYearCloseReadiness,
  filterHistoryOperations,
  isOpenOperationStatus,
  type InvClosePreviewOpenOpDto,
  type InvRolloverItemSource,
} from './yearArchive'

function makeSampleItem(overrides: Partial<InvRolloverItemSource> = {}): InvRolloverItemSource {
  return {
    id: 'item-1',
    categoryId: 'cat-quran',
    categoryCode: 'quran',
    categoryNameAr: 'المصاحف والدواليب',
    itemCode: 'Q-01',
    nameAr: 'مصحف المدينة المنورة (جوامعي)',
    subGroup: null,
    unit: 'مصحف',
    openingBalance: 100,
    suppliedQty: 50,
    dispensedQty: 30,
    adjustmentQty: -5,
    notes: 'المستودع الرئيسي',
    sortOrder: 1,
    ...overrides,
  }
}

function makeSampleOp(overrides: Partial<InvHistoryOperationDto> = {}): InvHistoryOperationDto {
  return {
    id: 'op-1',
    operationCode: 'INV-2026-0001',
    yearId: 'year-2026',
    yearNumber: 2026,
    opType: 'dispense',
    dispenseScope: 'internal',
    status: 'completed',
    mosqueName: 'مسجد قباء',
    district: 'قباء',
    imamName: 'الشيخ صالح العوفي',
    imamPhone: '0501234567',
    delivererName: 'أحمد عبدالعزيز الرحيلي',
    receiverName: 'سعد الحربي',
    receiverIdNumber: '1012345678',
    registryNumber: 'REG-100',
    operationDate: '2026-03-15',
    notes: 'تسليم دفعة مصاحف',
    formTemplateKey: 'quran_delivery',
    createdBy: 'u-1',
    createdByName: 'أحمد عبدالعزيز الرحيلي',
    approvedBy: 'u-2',
    approvedByName: 'عبدالرحمن سليمان الدويش',
    approvedAt: '2026-03-15T09:00:00.000Z',
    receivedConfirmedBy: 'u-1',
    receivedConfirmedByName: 'أحمد عبدالعزيز الرحيلي',
    receivedConfirmedAt: '2026-03-15T11:00:00.000Z',
    receiptMethod: 'electronic_qr',
    rejectionReason: null,
    createdAt: '2026-03-15T08:30:00.000Z',
    updatedAt: '2026-03-15T11:00:00.000Z',
    items: [
      {
        id: 'line-1',
        operationId: 'op-1',
        itemId: 'item-1',
        itemCode: 'Q-01',
        itemNameAr: 'مصحف المدينة المنورة (جوامعي)',
        categoryId: 'cat-quran',
        categoryCode: 'quran',
        categoryNameAr: 'المصاحف والدواليب',
        customItemName: null,
        isCustomItem: false,
        quantity: 20,
        unit: 'مصحف',
        notes: null,
        sortOrder: 1,
      },
    ],
    attachments: [],
    decisionTrail: [],
    esign: null,
    survey: {
      id: 'srv-1',
      submissionSource: 'imam_qr',
      respondentName: 'الشيخ صالح العوفي',
      respondentPhone: '0501234567',
      initiatives: ['توزيع المصاحف'],
      suggestions: 'جزاكم الله خيراً',
      adminMessage: null,
      newsChannel: 'واتساب',
      answersCount: 9,
      createdAt: '2026-03-15T11:00:00.000Z',
    },
    ...overrides,
  }
}

describe('yearArchive — closing balance & rollover formula', () => {
  it('computes closing balance as opening + supplied - dispensed + adjustment', () => {
    expect(
      computeClosingBalance({
        openingBalance: 100,
        suppliedQty: 50,
        dispensedQty: 30,
        adjustmentQty: -5,
      }),
    ).toBe(115)

    expect(
      computeClosingBalance({
        openingBalance: 10.5,
        suppliedQty: 4.25,
        dispensedQty: 2.75,
        adjustmentQty: 3,
      }),
    ).toBe(15)
  })

  it('clamps negative closing balances to 0 (Math.max(0, ...))', () => {
    expect(
      computeClosingBalance({
        openingBalance: 10,
        suppliedQty: 5,
        dispensedQty: 20,
        adjustmentQty: -4,
      }),
    ).toBe(0)
  })

  it('rolls over active item with closingBalance as openingBalance and zeroes supplied/dispensed/adjustment', () => {
    const source = makeSampleItem({
      openingBalance: 80,
      suppliedQty: 40,
      dispensedQty: 25,
      adjustmentQty: 5,
    })
    const rolled = buildRolledOverItem(source)
    expect(rolled.openingBalance).toBe(100)
    expect(rolled.suppliedQty).toBe(0)
    expect(rolled.dispensedQty).toBe(0)
    expect(rolled.adjustmentQty).toBe(0)
    expect(rolled.categoryId).toBe(source.categoryId)
    expect(rolled.nameAr).toBe(source.nameAr)
    expect(rolled.unit).toBe(source.unit)
    expect(rolled.sortOrder).toBe(source.sortOrder)
    expect(rolled.isActive).toBe(true)
  })
})

describe('yearArchive — close readiness & blocking rules', () => {
  it('identifies open operation statuses accurately', () => {
    expect(isOpenOperationStatus('pending_approval')).toBe(true)
    expect(isOpenOperationStatus('pending_edit_approval')).toBe(true)
    expect(isOpenOperationStatus('awaiting_receipt')).toBe(true)
    expect(isOpenOperationStatus('completed')).toBe(false)
    expect(isOpenOperationStatus('rejected')).toBe(false)
  })

  it('blocks closing when any open operations exist', () => {
    const openOps: InvClosePreviewOpenOpDto[] = [
      {
        id: 'op-open-1',
        operationCode: 'INV-2026-0010',
        opType: 'dispense',
        dispenseScope: 'internal',
        status: 'pending_approval',
        mosqueName: 'مسجد النور',
        operationDate: '2026-12-20',
        createdAt: '2026-12-20T08:00:00.000Z',
      },
      {
        id: 'op-open-2',
        operationCode: 'INV-2026-0011',
        opType: 'dispense',
        dispenseScope: 'external',
        status: 'awaiting_receipt',
        mosqueName: 'جامع السلام',
        operationDate: '2026-12-21',
        createdAt: '2026-12-21T09:00:00.000Z',
      },
    ]

    const report = evaluateYearCloseReadiness({
      yearNumber: 2026,
      isClosed: false,
      openOperations: openOps,
      activeItems: [makeSampleItem()],
    })

    expect(report.canClose).toBe(false)
    expect(report.openOpsCount).toBe(2)
    expect(report.blockReason).toContain('2')
    expect(report.nextYear).toBe(2027)
  })

  it('blocks closing when the fiscal year is already closed', () => {
    const report = evaluateYearCloseReadiness({
      yearNumber: 2026,
      isClosed: true,
      openOperations: [],
      activeItems: [makeSampleItem()],
    })

    expect(report.canClose).toBe(false)
    expect(report.isClosed).toBe(true)
    expect(report.blockReason).toContain('مغلقة مسبقاً')
  })

  it('allows closing when year is open and zero open operations exist, summing totalClosingBalance', () => {
    const items = [
      makeSampleItem({ id: 'i1', openingBalance: 100, suppliedQty: 20, dispensedQty: 10, adjustmentQty: 0 }), // 110
      makeSampleItem({ id: 'i2', openingBalance: 15, suppliedQty: 0, dispensedQty: 25, adjustmentQty: 0 }), // clamped to 0
      makeSampleItem({ id: 'i3', openingBalance: 40, suppliedQty: 10, dispensedQty: 5, adjustmentQty: -5 }), // 40
    ]

    const report = evaluateYearCloseReadiness({
      yearNumber: 2026,
      isClosed: false,
      openOperations: [],
      activeItems: items,
    })

    expect(report.canClose).toBe(true)
    expect(report.blockReason).toBeNull()
    expect(report.activeItemsCount).toBe(3)
    expect(report.totalClosingBalance).toBe(150)
  })
})

describe('yearArchive — history filtering & KPI summary', () => {
  const ops: InvHistoryOperationDto[] = [
    makeSampleOp({
      id: 'op-1',
      operationCode: 'INV-2026-0001',
      opType: 'dispense',
      dispenseScope: 'internal',
      status: 'completed',
      receiptMethod: 'electronic_qr',
      operationDate: '2026-02-10',
      mosqueName: 'مسجد قباء',
    }),
    makeSampleOp({
      id: 'op-2',
      operationCode: 'INV-2026-0002',
      opType: 'dispense',
      dispenseScope: 'external',
      status: 'completed',
      receiptMethod: 'manual_attachment',
      operationDate: '2026-04-20',
      mosqueName: 'جامع الملك فهد',
      imamName: 'الشيخ خالد الحربي',
      survey: null,
      items: [
        {
          id: 'line-2',
          operationId: 'op-2',
          itemId: null,
          itemCode: null,
          itemNameAr: 'سجاد صلاة خارجي فاخر',
          categoryId: 'cat-care',
          categoryCode: 'care',
          categoryNameAr: 'أدوات العناية',
          customItemName: 'سجاد صلاة خارجي فاخر',
          isCustomItem: true,
          quantity: 12,
          unit: 'لفة',
          notes: null,
          sortOrder: 1,
        },
      ],
    }),
    makeSampleOp({
      id: 'op-3',
      operationCode: 'INV-2026-0003',
      opType: 'supply',
      dispenseScope: null,
      status: 'completed',
      receiptMethod: null,
      operationDate: '2026-06-05',
      mosqueName: 'مؤسسة النور للتوريدات',
      survey: null,
      items: [
        {
          id: 'line-3',
          operationId: 'op-3',
          itemId: 'item-2',
          itemCode: 'M-05',
          itemNameAr: 'لمبة LED 18 واط',
          categoryId: 'cat-maint',
          categoryCode: 'maintenance',
          categoryNameAr: 'أدوات الصيانة',
          customItemName: null,
          isCustomItem: false,
          quantity: 50,
          unit: 'حبة',
          notes: null,
          sortOrder: 1,
        },
      ],
    }),
    makeSampleOp({
      id: 'op-4',
      operationCode: 'INV-2026-0004',
      opType: 'dispense',
      dispenseScope: 'internal',
      status: 'rejected',
      receiptMethod: null,
      operationDate: '2026-07-01',
      mosqueName: 'مسجد الهجرة',
      survey: null,
      items: [
        {
          id: 'line-4',
          operationId: 'op-4',
          itemId: 'item-1',
          itemCode: 'Q-01',
          itemNameAr: 'مصحف المدينة المنورة (جوامعي)',
          categoryId: 'cat-quran',
          categoryCode: 'quran',
          categoryNameAr: 'المصاحف والدواليب',
          customItemName: null,
          isCustomItem: false,
          quantity: 99,
          unit: 'مصحف',
          notes: null,
          sortOrder: 1,
        },
      ],
    }),
  ]

  it('filters by opType, dispenseScope, status, receiptMethod, category, date range, and Arabic search', () => {
    expect(filterHistoryOperations(ops, { opType: 'supply' }).map((o) => o.id)).toEqual(['op-3'])
    expect(filterHistoryOperations(ops, { dispenseScope: 'external' }).map((o) => o.id)).toEqual(['op-2'])
    expect(filterHistoryOperations(ops, { status: 'rejected' }).map((o) => o.id)).toEqual(['op-4'])
    expect(filterHistoryOperations(ops, { receiptMethod: 'electronic_qr' }).map((o) => o.id)).toEqual(['op-1'])
    expect(filterHistoryOperations(ops, { category: 'maintenance' }).map((o) => o.id)).toEqual(['op-3'])
    expect(
      filterHistoryOperations(ops, { dateFrom: '2026-03-01', dateTo: '2026-06-30' }).map((o) => o.id),
    ).toEqual(['op-2', 'op-3'])
    expect(filterHistoryOperations(ops, { search: 'سجاد صلاة' }).map((o) => o.id)).toEqual(['op-2'])
    expect(filterHistoryOperations(ops, { search: 'INV-2026-0003' }).map((o) => o.id)).toEqual(['op-3'])
  })

  it('computes accurate summary KPIs and excludes rejected quantities from totals', () => {
    const summary = computeHistorySummary(ops)
    expect(summary.totalOperations).toBe(4)
    expect(summary.completedCount).toBe(3)
    expect(summary.internalDispenseCount).toBe(2)
    expect(summary.externalDispenseCount).toBe(1)
    expect(summary.supplyCount).toBe(1)
    expect(summary.surveysCount).toBe(1)
    // op-1 (20) + op-2 (12) = 32; op-4 (99) is rejected so excluded
    expect(summary.totalDispensedQty).toBe(32)
    // op-3 (50)
    expect(summary.totalSuppliedQty).toBe(50)
  })
})
