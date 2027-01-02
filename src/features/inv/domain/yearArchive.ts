export type InvArchiveOpType = 'dispense' | 'supply'
export type InvArchiveDispenseScope = 'internal' | 'external'
export type InvArchiveOperationStatus =
  | 'pending_approval'
  | 'pending_edit_approval'
  | 'awaiting_receipt'
  | 'completed'
  | 'rejected'

export const OPEN_OPERATION_STATUSES: readonly InvArchiveOperationStatus[] = [
  'pending_approval',
  'pending_edit_approval',
  'awaiting_receipt',
] as const

export interface InvRolloverItemSource {
  id: string
  categoryId: string
  categoryCode: string
  categoryNameAr: string
  itemCode: string | null
  nameAr: string
  subGroup: string | null
  unit: string
  openingBalance: number
  suppliedQty: number
  dispensedQty: number
  adjustmentQty: number
  notes: string | null
  sortOrder: number
}

export interface InvRolledOverItemDraft {
  categoryId: string
  categoryCode: string
  itemCode: string | null
  nameAr: string
  subGroup: string | null
  unit: string
  openingBalance: number
  suppliedQty: 0
  dispensedQty: 0
  adjustmentQty: 0
  notes: string | null
  sortOrder: number
  isActive: true
}

export interface InvClosePreviewOpenOpDto {
  id: string
  operationCode: string
  opType: InvArchiveOpType
  dispenseScope: InvArchiveDispenseScope | null
  status: InvArchiveOperationStatus
  mosqueName: string | null
  operationDate: string | null
  createdAt: string
}

export interface InvClosePreviewItemSampleDto {
  id: string
  itemCode: string | null
  nameAr: string
  categoryCode: string
  categoryNameAr: string
  unit: string
  openingBalance: number
  suppliedQty: number
  dispensedQty: number
  adjustmentQty: number
  closingBalance: number
}

export interface InvYearClosePreviewDto {
  year: number
  nextYear: number
  isClosed: boolean
  canClose: boolean
  blockReason: string | null
  openOpsCount: number
  openOperations: InvClosePreviewOpenOpDto[]
  activeItemsCount: number
  totalClosingBalance: number
  sampleItems: InvClosePreviewItemSampleDto[]
}

export interface InvHistorySurveySummaryDto {
  id: string
  submissionSource: string
  respondentName: string | null
  respondentPhone: string | null
  initiatives: string[]
  suggestions: string | null
  adminMessage: string | null
  newsChannel: string | null
  answersCount: number
  createdAt: string
}

export interface InvHistoryLineLike {
  itemCode: string | null
  itemNameAr: string
  categoryCode: string | null
  customItemName: string | null
  quantity: number
  notes: string | null
}

export interface InvHistoryOperationLike {
  operationCode: string
  opType: InvArchiveOpType
  dispenseScope: InvArchiveDispenseScope | null
  status: InvArchiveOperationStatus
  mosqueName: string | null
  district: string | null
  imamName: string | null
  imamPhone: string | null
  delivererName: string | null
  receiverName: string | null
  registryNumber: string | null
  operationDate: string | null
  notes: string | null
  createdByName: string | null
  approvedByName: string | null
  receiptMethod: string | null
  createdAt: string
  items: InvHistoryLineLike[]
  esign?: { signerName?: string | null } | null
  survey: InvHistorySurveySummaryDto | null
}

export interface InvHistoryFilters {
  search?: string
  opType?: 'all' | InvArchiveOpType
  dispenseScope?: 'all' | InvArchiveDispenseScope
  status?: 'all' | InvArchiveOperationStatus
  receiptMethod?: 'all' | 'manual_attachment' | 'electronic_direct' | 'electronic_qr'
  dateFrom?: string
  dateTo?: string
  category?: string
}

export interface InvHistorySummaryDto {
  totalOperations: number
  completedCount: number
  internalDispenseCount: number
  externalDispenseCount: number
  supplyCount: number
  surveysCount: number
  totalDispensedQty: number
  totalSuppliedQty: number
}

function round2(value: number): number {
  if (!Number.isFinite(value)) return 0
  return Number(value.toFixed(2))
}

/**
 * Computes the fiscal closing balance for an inventory item:
 * closing_balance = GREATEST(0, opening_balance + supplied_qty - dispensed_qty + adjustment_qty)
 */
export function computeClosingBalance(input: {
  openingBalance: number
  suppliedQty: number
  dispensedQty: number
  adjustmentQty: number
}): number {
  const raw =
    (Number.isFinite(input.openingBalance) ? input.openingBalance : 0)
    + (Number.isFinite(input.suppliedQty) ? input.suppliedQty : 0)
    - (Number.isFinite(input.dispensedQty) ? input.dispensedQty : 0)
    + (Number.isFinite(input.adjustmentQty) ? input.adjustmentQty : 0)
  return Math.max(0, round2(raw))
}

/**
 * Builds the next fiscal year's rolled-over item record from a current-year active item.
 * Sets openingBalance = closingBalance and resets suppliedQty, dispensedQty, adjustmentQty to 0.
 */
export function buildRolledOverItem(source: InvRolloverItemSource): InvRolledOverItemDraft {
  return {
    categoryId: source.categoryId,
    categoryCode: source.categoryCode,
    itemCode: source.itemCode,
    nameAr: source.nameAr,
    subGroup: source.subGroup,
    unit: source.unit,
    openingBalance: computeClosingBalance(source),
    suppliedQty: 0,
    dispensedQty: 0,
    adjustmentQty: 0,
    notes: source.notes,
    sortOrder: source.sortOrder,
    isActive: true,
  }
}

export function isOpenOperationStatus(status: string): boolean {
  return (OPEN_OPERATION_STATUSES as readonly string[]).includes(status)
}

/**
 * Evaluates whether a fiscal year is ready to be closed and rolled over.
 * Blocks closure if the year is already closed OR if any open operations exist.
 */
export function evaluateYearCloseReadiness(params: {
  yearNumber: number
  isClosed: boolean
  openOperations: InvClosePreviewOpenOpDto[]
  activeItems: InvRolloverItemSource[]
  sampleLimit?: number
}): InvYearClosePreviewDto {
  const { yearNumber, isClosed, openOperations, activeItems, sampleLimit = 12 } = params
  const nextYear = yearNumber + 1
  const openOpsCount = openOperations.length

  let totalClosingBalance = 0
  const mappedSamples: InvClosePreviewItemSampleDto[] = activeItems.map((item) => {
    const closingBalance = computeClosingBalance(item)
    totalClosingBalance = round2(totalClosingBalance + closingBalance)
    return {
      id: item.id,
      itemCode: item.itemCode,
      nameAr: item.nameAr,
      categoryCode: item.categoryCode,
      categoryNameAr: item.categoryNameAr,
      unit: item.unit,
      openingBalance: round2(item.openingBalance),
      suppliedQty: round2(item.suppliedQty),
      dispensedQty: round2(item.dispensedQty),
      adjustmentQty: round2(item.adjustmentQty),
      closingBalance,
    }
  })

  // Prioritize items with positive closing balance in the preview sample
  const positiveItems = mappedSamples.filter((i) => i.closingBalance > 0)
  const samplePool = positiveItems.length > 0 ? positiveItems : mappedSamples
  const sampleItems = samplePool.slice(0, Math.max(1, sampleLimit))

  const canClose = !isClosed && openOpsCount === 0
  let blockReason: string | null = null
  if (isClosed) {
    blockReason = `السنة المالية ${yearNumber} مغلقة مسبقاً ولا يمكن إغلاقها مرة أخرى.`
  } else if (openOpsCount > 0) {
    blockReason = `لا يمكن إغلاق السنة المالية ${yearNumber} لوجود ${openOpsCount} عملية مفتوحة (قيد الاعتماد أو بانتظار الاستلام). يرجى إتمامها أو رفضها أولاً لحماية دقة الجرد.`
  }

  return {
    year: yearNumber,
    nextYear,
    isClosed,
    canClose,
    blockReason,
    openOpsCount,
    openOperations,
    activeItemsCount: activeItems.length,
    totalClosingBalance,
    sampleItems,
  }
}

function normalizeSearchTerm(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
}

function getEffectiveOperationDate(op: Pick<InvHistoryOperationLike, 'operationDate' | 'createdAt'>): string {
  if (op.operationDate && op.operationDate.trim().length >= 10) {
    return op.operationDate.trim().slice(0, 10)
  }
  return op.createdAt.slice(0, 10)
}

/**
 * Pure filtering logic for the Inventory History tab.
 */
export function filterHistoryOperations<T extends InvHistoryOperationLike>(
  operations: readonly T[],
  filters: InvHistoryFilters,
): T[] {
  const searchNeedle = filters.search ? normalizeSearchTerm(filters.search) : ''
  const opType = filters.opType && filters.opType !== 'all' ? filters.opType : null
  const dispenseScope =
    filters.dispenseScope && filters.dispenseScope !== 'all' ? filters.dispenseScope : null
  const status = filters.status && filters.status !== 'all' ? filters.status : null
  const receiptMethod =
    filters.receiptMethod && filters.receiptMethod !== 'all' ? filters.receiptMethod : null
  const dateFrom = filters.dateFrom?.trim() || null
  const dateTo = filters.dateTo?.trim() || null
  const category = filters.category && filters.category !== 'all' ? filters.category.trim() : null

  return operations.filter((op) => {
    if (opType && op.opType !== opType) return false
    if (dispenseScope) {
      if (op.opType !== 'dispense' || op.dispenseScope !== dispenseScope) return false
    }
    if (status && op.status !== status) return false
    if (receiptMethod && op.receiptMethod !== receiptMethod) return false

    if (dateFrom || dateTo) {
      const effDate = getEffectiveOperationDate(op)
      if (dateFrom && effDate < dateFrom) return false
      if (dateTo && effDate > dateTo) return false
    }

    if (category) {
      const hasCategory = op.items.some((line) => line.categoryCode === category)
      if (!hasCategory) return false
    }

    if (searchNeedle) {
      const haystacks: Array<string | null | undefined> = [
        op.operationCode,
        op.mosqueName,
        op.district,
        op.imamName,
        op.imamPhone,
        op.receiverName,
        op.delivererName,
        op.registryNumber,
        op.notes,
        op.createdByName,
        op.approvedByName,
        op.esign?.signerName,
        ...op.items.flatMap((line) => [line.itemNameAr, line.customItemName, line.itemCode, line.notes]),
      ]
      const matched = haystacks.some((h) => h && normalizeSearchTerm(h).includes(searchNeedle))
      if (!matched) return false
    }

    return true
  })
}

/**
 * Computes real-time KPI summary statistics for a filtered list of history operations.
 */
export function computeHistorySummary(
  operations: readonly InvHistoryOperationLike[],
): InvHistorySummaryDto {
  let completedCount = 0
  let internalDispenseCount = 0
  let externalDispenseCount = 0
  let supplyCount = 0
  let surveysCount = 0
  let totalDispensedQty = 0
  let totalSuppliedQty = 0

  for (const op of operations) {
    if (op.status === 'completed') {
      completedCount += 1
    }
    if (op.opType === 'dispense') {
      if (op.dispenseScope === 'external') {
        externalDispenseCount += 1
      } else {
        internalDispenseCount += 1
      }
    } else if (op.opType === 'supply') {
      supplyCount += 1
    }

    if (op.survey) {
      surveysCount += 1
    }

    // Sum quantities for non-rejected operations (or completed/active); specifically count dispensed/supplied line items
    if (op.status !== 'rejected') {
      const opQty = op.items.reduce((acc, line) => acc + (Number.isFinite(line.quantity) ? line.quantity : 0), 0)
      if (op.opType === 'dispense') {
        totalDispensedQty = round2(totalDispensedQty + opQty)
      } else if (op.opType === 'supply') {
        totalSuppliedQty = round2(totalSuppliedQty + opQty)
      }
    }
  }

  return {
    totalOperations: operations.length,
    completedCount,
    internalDispenseCount,
    externalDispenseCount,
    supplyCount,
    surveysCount,
    totalDispensedQty,
    totalSuppliedQty,
  }
}
