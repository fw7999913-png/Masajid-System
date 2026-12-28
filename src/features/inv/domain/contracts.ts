import type { InvCategory, InvRole, InvYear } from './types'

export interface InvPermissions {
  invRole: InvRole
  roleLabelAr: string
  canEditInventory: boolean
  canApprove: boolean
  canManageYears: boolean
  canCreateOperations: boolean
  canConfirmReceipt: boolean
}

export interface InvUserProfile {
  id: string
  fullName: string
  invRole: InvRole
  roleLabelAr: string
  permissions: InvPermissions
}

export interface InvBootstrapCounts {
  itemsCount: number
  pendingApprovalCount: number
  awaitingReceiptCount: number
  completedCount: number
  surveysCount: number
}

export interface InvBootstrapResponse {
  user: InvUserProfile
  years: InvYear[]
  activeYear: InvYear | null
  categories: InvCategory[]
  counts: InvBootstrapCounts
}

export interface InvHealthResponse {
  status: 'ok'
  module: 'inv'
  yearsCount: number
  categoriesCount: number
  timestamp: string
}

export interface InvItemDto {
  id: string
  yearId: string
  yearNumber: number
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
  totalQty: number
  remainingQty: number
  isLowStock: boolean
  notes: string | null
  sortOrder: number
  isActive: boolean
  createdAt: string
  updatedAt: string
}

export interface InvItemsListResponse {
  year: InvYear | null
  items: InvItemDto[]
  totalCount: number
  filteredCount: number
}

export interface InvStockAdjustmentDto {
  id: string
  yearId: string
  itemId: string
  deltaQty: number
  reason: string
  createdBy: string | null
  createdAt: string
}

export interface InvCreateItemPayload {
  yearNumber: number
  categoryCode: string
  itemCode?: string | null
  nameAr: string
  subGroup?: string | null
  unit: string
  openingBalance: number
  suppliedQty: number
  dispensedQty: number
  adjustmentQty: number
  notes?: string | null
  sortOrder?: number
}

export interface InvUpdateItemPayload {
  categoryCode?: string
  itemCode?: string | null
  nameAr?: string
  subGroup?: string | null
  unit?: string
  openingBalance?: number
  suppliedQty?: number
  dispensedQty?: number
  adjustmentQty?: number
  notes?: string | null
  sortOrder?: number
}

export interface InvAdjustItemPayload {
  deltaQty: number
  reason: string
}

export type InvTabKey = 'board' | 'operations' | 'approvals' | 'forms' | 'log' | 'excel'

export interface InvTabDefinition {
  key: InvTabKey
  labelAr: string
  shortLabelAr: string
  path: string
}

/**
 * Exact 6 Inventory navigation tabs in mandatory order:
 * 1. لوحة الجرد
 * 2. الصرف والتوريد
 * 3. الاعتماد
 * 4. الاستمارات الرسمية (PDF)
 * 5. السجل (directly below الاستمارات الرسمية)
 * 6. ملفات Excel
 */
export const INV_TABS: readonly InvTabDefinition[] = [
  {
    key: 'board',
    labelAr: 'لوحة الجرد',
    shortLabelAr: 'الجرد',
    path: '/inv',
  },
  {
    key: 'operations',
    labelAr: 'الصرف والتوريد',
    shortLabelAr: 'الصرف',
    path: '/inv/operations',
  },
  {
    key: 'approvals',
    labelAr: 'الاعتماد',
    shortLabelAr: 'الاعتماد',
    path: '/inv/approvals',
  },
  {
    key: 'forms',
    labelAr: 'الاستمارات الرسمية (PDF)',
    shortLabelAr: 'الاستمارات',
    path: '/inv/forms',
  },
  {
    key: 'log',
    labelAr: 'السجل',
    shortLabelAr: 'السجل',
    path: '/inv/log',
  },
  {
    key: 'excel',
    labelAr: 'ملفات Excel',
    shortLabelAr: 'Excel',
    path: '/inv/excel',
  },
] as const

export function resolveInvTabFromPathname(pathname: string): InvTabKey {
  const clean = pathname.replace(/\/+$/, '') || '/inv'
  if (clean === '/inv') return 'board'
  const matched = INV_TABS.find((t) => t.path !== '/inv' && (clean === t.path || clean.startsWith(`${t.path}/`)))
  return matched?.key ?? 'board'
}

const EN_NUMBER_FORMATTER = new Intl.NumberFormat('en-US', {
  maximumFractionDigits: 2,
})

/** Formats any number strictly using English digits (0-9). */
export function formatInvNumber(value: number): string {
  if (!Number.isFinite(value)) return '0'
  return EN_NUMBER_FORMATTER.format(value)
}
