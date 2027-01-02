import type {
  InvAttachmentType,
  InvCategory,
  InvDispenseScope,
  InvOperationStatus,
  InvOpType,
  InvRole,
  InvYear,
} from './types'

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

export interface InvAttachmentDto {
  id: string
  operationId: string
  attachmentType: InvAttachmentType
  fileName: string
  mimeType: string | null
  fileSize: number | null
  uploadedBy: string | null
  createdAt: string
  fileUrl: string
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

export interface InvOperationAuditEntryDto {
  id: string
  action: string
  actorId: string | null
  actorName: string | null
  actorRole: string | null
  details: Record<string, unknown>
  createdAt: string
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
  esign?: import('./esignSchema').InvEsignSignatureSummaryDto | null
}

export interface InvOperationsListResponse {
  year: InvYear | null
  operations: InvOperationDto[]
  totalCount: number
}

export interface InvCreateOperationLinePayload {
  id?: string | null
  itemId?: string | null
  categoryId?: string | null
  categoryCode?: string | null
  customItemName?: string | null
  quantity: number
  unit?: string | null
  notes?: string | null
}

export interface InvCreateOperationPayload {
  yearNumber: number
  opType: InvOpType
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
  items: InvCreateOperationLinePayload[]
}

export interface InvUpdateOperationPayload {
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
  items?: InvCreateOperationLinePayload[]
}

export interface InvFormTemplateOption {
  key: string
  labelAr: string
  recommendedFor: 'dispense' | 'supply' | 'both'
}

/** The 9 official inventory form templates */
export const INV_FORM_TEMPLATES: readonly InvFormTemplateOption[] = [
  { key: 'quran_delivery', labelAr: '1. محضر تسليم مصاحف ودواليب', recommendedFor: 'dispense' },
  { key: 'maintenance_delivery', labelAr: '2. محضر تسليم أدوات صيانة', recommendedFor: 'dispense' },
  { key: 'care_delivery', labelAr: '3. محضر تسليم أدوات عناية ونظافة', recommendedFor: 'dispense' },
  { key: 'fragrance_delivery', labelAr: '4. محضر تسليم أجهزة وعطور أروماتك', recommendedFor: 'dispense' },
  { key: 'shattaf_delivery', labelAr: '5. محضر تسليم شطافات حلزونية', recommendedFor: 'dispense' },
  { key: 'assets_custody', labelAr: '6. محضر تسليم وعهدة موجودات الجمعية', recommendedFor: 'dispense' },
  { key: 'general_dispense', labelAr: '7. محضر صرف وتسليم مواد عام', recommendedFor: 'dispense' },
  { key: 'external_dispense', labelAr: '8. محضر صرف خارجي (خارج المستودع)', recommendedFor: 'dispense' },
  { key: 'supply_receipt', labelAr: '9. محضر وإقرار توريد للمستودع', recommendedFor: 'supply' },
] as const

export const INV_OPERATION_STATUS_LABELS: Record<InvOperationStatus, string> = {
  pending_approval: 'قيد اعتماد المدير',
  pending_edit_approval: 'موافقة تعديل',
  awaiting_receipt: 'بانتظار الاستلام',
  completed: 'مكتملة',
  rejected: 'مرفوضة',
}

export const INV_AUDIT_ACTION_LABELS: Record<string, string> = {
  item_created: 'إضافة صنف جديد للجرد',
  item_updated: 'تعديل بيانات صنف',
  item_adjusted: 'تسوية جردية (عجز / زيادة)',
  item_archived: 'أرشفة صنف',
  operation_created: 'إنشاء الطلب',
  operation_approved: 'اعتماد المدير',
  operation_rejected: 'رفض الطلب',
  operation_edited: 'تعديل بيانات أو بنود الطلب',
  operation_restored: 'استرداد إلى الاعتماد',
  operation_receipt_confirmed: 'تأكيد الاستلام وإتمام الصرف',
  receipt_confirmed_manual: 'تأكيد الاستلام الورقي + الاستبيان',
  receipt_confirmed_esign_direct: 'تأكيد الاستلام بتوقيع إلكتروني مباشر + استبيان',
  receipt_confirmed_esign_qr: 'تأكيد الاستلام بتوقيع إلكتروني عبر QR + استبيان',
  esign_token_created: 'توليد رابط وباركود QR للتوقيع الإلكتروني',
  esign_token_revoked: 'إبطال رابط التوقيع الإلكتروني',
  attachment_uploaded: 'رفع مرفق',
  attachment_archived: 'أرشفة مرفق',
  year_closed_and_rolled_over: 'إغلاق السنة المالية والترحيل للسنة التالية',
}

export const INV_RECEIPT_METHOD_LABELS: Record<string, string> = {
  manual_attachment: 'مرفق ورقي موقّع',
  electronic_direct: 'توقيع إلكتروني مباشر',
  electronic_qr: 'توقيع إلكتروني عبر QR',
}

export interface InvHistoryOperationDto extends InvOperationDto {
  survey: import('./yearArchive').InvHistorySurveySummaryDto | null
}

export interface InvHistoryResponse {
  year: InvYear | null
  operations: InvHistoryOperationDto[]
  totalCount: number
  filteredCount: number
  summary: import('./yearArchive').InvHistorySummaryDto
}

export interface InvAuditLogEntryDto {
  id: string
  entityType: string
  entityId: string
  action: string
  actorId: string | null
  actorName: string | null
  actorRole: string | null
  details: Record<string, unknown>
  createdAt: string
}

export interface InvAuditLogsResponse {
  year: InvYear | null
  logs: InvAuditLogEntryDto[]
  totalCount: number
}

export interface InvYearSummaryDto {
  id: string
  year: number
  isClosed: boolean
  closedAt: string | null
  closedBy: string | null
  closedByName: string | null
  createdAt: string
  itemsCount: number
  activeItemsCount: number
  completedOpsCount: number
  openOpsCount: number
  surveysCount: number
}

export interface InvYearsListResponse {
  years: InvYearSummaryDto[]
}

export interface InvCloseRolloverResponse {
  closedYear: InvYear
  nextYear: InvYear
  rolledOverItemsCount: number
  skippedExistingCount: number
  totalClosingBalance: number
  refreshBootstrap: true
}

export interface InvConfirmReceiptPayload {
  signedReceiptAttachmentId?: string | null
  survey: {
    initiatives?: string[]
    answers: Record<string, { optionKey: string; optionLabel: string; count: 1 } | string>
    suggestions?: string | null
    adminMessage?: string | null
    newsChannel?: string | null
    respondentName?: string | null
    respondentPhone?: string | null
  }
}

export interface InvConfirmReceiptResponse {
  operation: InvOperationDto
  survey: import('./surveySchema').InvSurveyDto
  refreshBootstrap: true
}

export interface InvDirectEsignPayload {
  signerName: string
  signerPhone?: string | null
  signerRole?: string | null
  signatureData: string
  survey: InvConfirmReceiptPayload['survey']
}

export interface InvDirectEsignResponse {
  operation: InvOperationDto
  survey: import('./surveySchema').InvSurveyDto
  signature: import('./esignSchema').InvEsignSignatureSummaryDto
  refreshBootstrap: true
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

/** Formats an ISO timestamp strictly using English digits (YYYY-MM-DD HH:mm). */
export function formatInvDateTime(value: string | null | undefined): string {
  if (!value) return '—'
  const dt = new Date(value)
  if (Number.isNaN(dt.getTime())) return value
  const y = dt.getFullYear()
  const m = String(dt.getMonth() + 1).padStart(2, '0')
  const d = String(dt.getDate()).padStart(2, '0')
  const hh = String(dt.getHours()).padStart(2, '0')
  const mm = String(dt.getMinutes()).padStart(2, '0')
  return `${y}-${m}-${d} ${hh}:${mm}`
}

/** Formats byte size strictly using English digits (0-9). */
export function formatInvFileSize(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes) || bytes < 0) return '0 B'
  if (bytes < 1024) return `${Math.round(bytes)} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}
