import type {
  InvAdjustItemPayload,
  InvAttachmentDto,
  InvAuditLogsResponse,
  InvBootstrapResponse,
  InvCloseRolloverResponse,
  InvConfirmReceiptPayload,
  InvConfirmReceiptResponse,
  InvCreateItemPayload,
  InvCreateOperationPayload,
  InvDirectEsignPayload,
  InvDirectEsignResponse,
  InvHealthResponse,
  InvHistoryResponse,
  InvItemDto,
  InvItemsListResponse,
  InvOperationDto,
  InvOperationsListResponse,
  InvStockAdjustmentDto,
  InvUpdateItemPayload,
  InvUpdateOperationPayload,
  InvUserProfile,
  InvYearsListResponse,
} from '../domain/contracts'
import type {
  InvEsignActiveTokenDto,
  InvOperationEsignStateDto,
  InvPublicEsignSessionResponse,
  InvPublicEsignSubmitResponse,
} from '../domain/esignSchema'
import type { InvSurveyDto, InvSurveySummaryResponse } from '../domain/surveySchema'
import type { InvAttachmentType } from '../domain/types'
import type { InvHistoryFilters, InvYearClosePreviewDto } from '../domain/yearArchive'

export class InventoryApiError extends Error {
  readonly status: number

  constructor(status: number, message: string) {
    super(message)
    this.name = 'InventoryApiError'
    this.status = status
  }
}

async function invRequest<T>(
  subPath: string,
  options: { method?: string; body?: unknown; signal?: AbortSignal } = {},
): Promise<T> {
  const { method = 'GET', body, signal } = options
  if (signal) {
    await Promise.resolve()
    signal.throwIfAborted()
  }

  const normalized = subPath.replace(/^\/+/, '')
  const response = await fetch(`/api/inventory/${normalized}`, {
    method,
    signal,
    credentials: 'same-origin',
    cache: 'no-store',
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })

  signal?.throwIfAborted()

  if (!response.ok) {
    if (response.status === 401) {
      window.dispatchEvent(new Event('masajid-session-ended'))
    }
    const parsed = (await response.json().catch(() => null)) as { message?: string } | null
    throw new InventoryApiError(
      response.status,
      parsed?.message ?? 'تعذّر تحميل بيانات قسم المخزون. تحقق من الاتصال وحاول مجدداً.',
    )
  }

  return (await response.json()) as T
}

export function getInventoryErrorMessage(error: unknown): string {
  if (error instanceof InventoryApiError) return error.message
  return 'تعذّر الاتصال بخدمة المخزون. تحقق من الاتصال وحاول مجدداً.'
}

export function fetchInventoryMe(signal?: AbortSignal): Promise<InvUserProfile> {
  return invRequest<InvUserProfile>('me', { signal })
}

export function fetchInventoryBootstrap(
  yearNumber?: number,
  signal?: AbortSignal,
): Promise<InvBootstrapResponse> {
  const query = yearNumber !== undefined ? `?year=${encodeURIComponent(String(yearNumber))}` : ''
  return invRequest<InvBootstrapResponse>(`bootstrap${query}`, { signal })
}

export function fetchInventoryHealth(signal?: AbortSignal): Promise<InvHealthResponse> {
  return invRequest<InvHealthResponse>('health', { signal })
}

export function fetchInventoryItems(
  params: { year?: number; category?: string; subGroup?: string; search?: string },
  signal?: AbortSignal,
): Promise<InvItemsListResponse> {
  const query = new URLSearchParams()
  if (params.year !== undefined) query.set('year', String(params.year))
  if (params.category && params.category !== 'all') query.set('category', params.category)
  if (params.subGroup && params.subGroup !== 'all') query.set('subGroup', params.subGroup)
  if (params.search?.trim()) query.set('search', params.search.trim())
  const suffix = query.toString() ? `?${query.toString()}` : ''
  return invRequest<InvItemsListResponse>(`items${suffix}`, { signal })
}

export function createInventoryItem(payload: InvCreateItemPayload): Promise<InvItemDto> {
  return invRequest<InvItemDto>('items', { method: 'POST', body: payload })
}

export function updateInventoryItem(
  itemId: string,
  payload: InvUpdateItemPayload,
): Promise<InvItemDto> {
  return invRequest<InvItemDto>(`items/${encodeURIComponent(itemId)}`, {
    method: 'PATCH',
    body: payload,
  })
}

export function adjustInventoryItem(
  itemId: string,
  payload: InvAdjustItemPayload,
): Promise<{ item: InvItemDto; adjustment: InvStockAdjustmentDto }> {
  return invRequest<{ item: InvItemDto; adjustment: InvStockAdjustmentDto }>(
    `items/${encodeURIComponent(itemId)}/adjust`,
    { method: 'POST', body: payload },
  )
}

export function archiveInventoryItem(itemId: string): Promise<{ id: string; archived: true }> {
  return invRequest<{ id: string; archived: true }>(
    `items/${encodeURIComponent(itemId)}/archive`,
    { method: 'POST', body: {} },
  )
}

export function fetchInventoryOperations(
  params: { year?: number; status?: string; opType?: string; scope?: string; limit?: number },
  signal?: AbortSignal,
): Promise<InvOperationsListResponse> {
  const query = new URLSearchParams()
  if (params.year !== undefined) query.set('year', String(params.year))
  if (params.status && params.status !== 'all') query.set('status', params.status)
  if (params.opType && params.opType !== 'all') query.set('opType', params.opType)
  if (params.scope && params.scope !== 'all') query.set('scope', params.scope)
  if (params.limit !== undefined) query.set('limit', String(params.limit))
  const suffix = query.toString() ? `?${query.toString()}` : ''
  return invRequest<InvOperationsListResponse>(`operations${suffix}`, { signal })
}

export function fetchInventoryOperation(
  operationId: string,
  signal?: AbortSignal,
): Promise<InvOperationDto> {
  return invRequest<InvOperationDto>(`operations/${encodeURIComponent(operationId)}`, { signal })
}

export function createInventoryOperation(
  payload: InvCreateOperationPayload,
): Promise<InvOperationDto> {
  return invRequest<InvOperationDto>('operations', { method: 'POST', body: payload })
}

export function approveInventoryOperation(operationId: string): Promise<InvOperationDto> {
  return invRequest<InvOperationDto>(`operations/${encodeURIComponent(operationId)}/approve`, {
    method: 'POST',
    body: {},
  })
}

export function rejectInventoryOperation(
  operationId: string,
  rejectionReason: string,
): Promise<InvOperationDto> {
  return invRequest<InvOperationDto>(`operations/${encodeURIComponent(operationId)}/reject`, {
    method: 'POST',
    body: { rejectionReason },
  })
}

export function updateInventoryOperation(
  operationId: string,
  payload: InvUpdateOperationPayload,
): Promise<InvOperationDto> {
  return invRequest<InvOperationDto>(`operations/${encodeURIComponent(operationId)}`, {
    method: 'PATCH',
    body: payload,
  })
}

export function restoreInventoryOperation(
  operationId: string,
  reason?: string | null,
): Promise<InvOperationDto> {
  return invRequest<InvOperationDto>(`operations/${encodeURIComponent(operationId)}/restore`, {
    method: 'POST',
    body: reason ? { reason } : {},
  })
}

export async function uploadInventoryAttachment(
  operationId: string,
  file: File,
  attachmentType: InvAttachmentType,
): Promise<InvAttachmentDto> {
  const formData = new FormData()
  formData.append('attachmentType', attachmentType)
  formData.append('file', file, file.name)

  const response = await fetch(
    `/api/inventory/operations/${encodeURIComponent(operationId)}/attachments`,
    {
      method: 'POST',
      credentials: 'same-origin',
      cache: 'no-store',
      body: formData,
    },
  )

  if (!response.ok) {
    if (response.status === 401) {
      window.dispatchEvent(new Event('masajid-session-ended'))
    }
    const parsed = (await response.json().catch(() => null)) as { message?: string } | null
    throw new InventoryApiError(
      response.status,
      parsed?.message ?? 'تعذّر رفع المرفق. تحقق من نوع وحجم الملف وحاول مجدداً.',
    )
  }

  return (await response.json()) as InvAttachmentDto
}

export function archiveInventoryAttachment(
  attachmentId: string,
): Promise<{ id: string; archived: true }> {
  return invRequest<{ id: string; archived: true }>(
    `attachments/${encodeURIComponent(attachmentId)}/archive`,
    { method: 'POST', body: {} },
  )
}

export function getInventoryAttachmentFileUrl(attachmentId: string, download = false): string {
  const base = `/api/inventory/attachments/${encodeURIComponent(attachmentId)}/file`
  return download ? `${base}?download=1` : base
}

export function confirmInventoryReceipt(
  operationId: string,
  payload: InvConfirmReceiptPayload,
): Promise<InvConfirmReceiptResponse> {
  return invRequest<InvConfirmReceiptResponse>(
    `operations/${encodeURIComponent(operationId)}/confirm-receipt`,
    { method: 'POST', body: payload },
  )
}

export function fetchInventoryOperationSurvey(
  operationId: string,
  signal?: AbortSignal,
): Promise<{ survey: InvSurveyDto | null }> {
  return invRequest<{ survey: InvSurveyDto | null }>(
    `operations/${encodeURIComponent(operationId)}/survey`,
    { signal },
  )
}

export function fetchInventorySurveysSummary(
  year?: number,
  signal?: AbortSignal,
): Promise<InvSurveySummaryResponse> {
  const query = year !== undefined ? `?year=${encodeURIComponent(String(year))}` : ''
  return invRequest<InvSurveySummaryResponse>(`surveys/summary${query}`, { signal })
}

export function submitDirectInventoryEsign(
  operationId: string,
  payload: InvDirectEsignPayload,
): Promise<InvDirectEsignResponse> {
  return invRequest<InvDirectEsignResponse>(
    `operations/${encodeURIComponent(operationId)}/esign-direct`,
    { method: 'POST', body: payload },
  )
}

export function generateInventoryEsignToken(
  operationId: string,
  ttlHours = 48,
): Promise<InvEsignActiveTokenDto> {
  return invRequest<InvEsignActiveTokenDto>(
    `operations/${encodeURIComponent(operationId)}/esign-token`,
    { method: 'POST', body: { ttlHours } },
  )
}

export function revokeInventoryEsignToken(
  operationId: string,
): Promise<{ operationId: string; revokedCount: number }> {
  return invRequest<{ operationId: string; revokedCount: number }>(
    `operations/${encodeURIComponent(operationId)}/esign-token/revoke`,
    { method: 'POST', body: {} },
  )
}

export function fetchInventoryOperationEsign(
  operationId: string,
  signal?: AbortSignal,
): Promise<InvOperationEsignStateDto> {
  return invRequest<InvOperationEsignStateDto>(
    `operations/${encodeURIComponent(operationId)}/esign`,
    { signal },
  )
}

async function publicEsignRequest<T>(
  subPath: string,
  options: { method?: string; body?: unknown; signal?: AbortSignal } = {},
): Promise<T> {
  const { method = 'GET', body, signal } = options
  const normalized = subPath.replace(/^\/+/, '')
  const response = await fetch(`/api/inventory/public/esign/${normalized}`, {
    method,
    signal,
    cache: 'no-store',
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })

  if (!response.ok) {
    const parsed = (await response.json().catch(() => null)) as { message?: string } | null
    throw new InventoryApiError(
      response.status,
      parsed?.message ?? 'تعذّر إتمام الطلب. تحقق من الاتصال وحاول مجدداً.',
    )
  }

  return (await response.json()) as T
}

export function fetchPublicInventoryEsignSession(
  token: string,
  signal?: AbortSignal,
): Promise<InvPublicEsignSessionResponse> {
  return publicEsignRequest<InvPublicEsignSessionResponse>(encodeURIComponent(token), { signal })
}

export function submitPublicInventoryEsign(
  token: string,
  payload: InvDirectEsignPayload,
): Promise<InvPublicEsignSubmitResponse> {
  return publicEsignRequest<InvPublicEsignSubmitResponse>(
    `${encodeURIComponent(token)}/submit`,
    { method: 'POST', body: payload },
  )
}

export function fetchInventoryHistory(
  params: InvHistoryFilters & { year?: number },
  signal?: AbortSignal,
): Promise<InvHistoryResponse> {
  const query = new URLSearchParams()
  if (params.year !== undefined) query.set('year', String(params.year))
  if (params.search?.trim()) query.set('search', params.search.trim())
  if (params.opType && params.opType !== 'all') query.set('opType', params.opType)
  if (params.dispenseScope && params.dispenseScope !== 'all') query.set('dispenseScope', params.dispenseScope)
  if (params.status && params.status !== 'all') query.set('status', params.status)
  if (params.receiptMethod && params.receiptMethod !== 'all') query.set('receiptMethod', params.receiptMethod)
  if (params.dateFrom?.trim()) query.set('dateFrom', params.dateFrom.trim())
  if (params.dateTo?.trim()) query.set('dateTo', params.dateTo.trim())
  if (params.category && params.category !== 'all') query.set('category', params.category)
  const suffix = query.toString() ? `?${query.toString()}` : ''
  return invRequest<InvHistoryResponse>(`history${suffix}`, { signal })
}

export function fetchInventoryAuditLogs(
  params: { year?: number; action?: string; search?: string; limit?: number },
  signal?: AbortSignal,
): Promise<InvAuditLogsResponse> {
  const query = new URLSearchParams()
  if (params.year !== undefined) query.set('year', String(params.year))
  if (params.action && params.action !== 'all') query.set('action', params.action)
  if (params.search?.trim()) query.set('search', params.search.trim())
  if (params.limit !== undefined) query.set('limit', String(params.limit))
  const suffix = query.toString() ? `?${query.toString()}` : ''
  return invRequest<InvAuditLogsResponse>(`audit-logs${suffix}`, { signal })
}

export function fetchInventoryYears(signal?: AbortSignal): Promise<InvYearsListResponse> {
  return invRequest<InvYearsListResponse>('years', { signal })
}

export function fetchYearClosePreview(
  year: number,
  signal?: AbortSignal,
): Promise<InvYearClosePreviewDto> {
  return invRequest<InvYearClosePreviewDto>(`years/${encodeURIComponent(String(year))}/close-preview`, {
    signal,
  })
}

export function closeAndRolloverInventoryYear(year: number): Promise<InvCloseRolloverResponse> {
  return invRequest<InvCloseRolloverResponse>(
    `years/${encodeURIComponent(String(year))}/close-and-rollover`,
    { method: 'POST', body: {} },
  )
}

