import type {
  InvAdjustItemPayload,
  InvBootstrapResponse,
  InvCreateItemPayload,
  InvHealthResponse,
  InvItemDto,
  InvItemsListResponse,
  InvStockAdjustmentDto,
  InvUpdateItemPayload,
  InvUserProfile,
} from '../domain/contracts'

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
