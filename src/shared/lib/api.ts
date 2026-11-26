export class ApiError extends Error {
  readonly status: number
  constructor(status: number, message: string) { super(message); this.status = status }
}

export function api<T>(path: string, method?: string, data?: unknown, signal?: AbortSignal): Promise<T>
export async function api<T>(path: string, method = 'GET', data?: unknown, signal?: AbortSignal): Promise<T | undefined> {
  if (signal) {
    // React can mount and immediately clean up a read in the same turn.
    // Start only requests that still have a mounted consumer.
    await Promise.resolve()
    signal.throwIfAborted()
  }
  const response = await fetch('/api/' + path, {
    method, signal, credentials: 'same-origin', cache: 'no-store',
    headers: data === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: data === undefined ? undefined : JSON.stringify(data),
  })
  signal?.throwIfAborted()
  if (!response.ok) {
    if (response.status === 401 && path !== 'login') window.dispatchEvent(new Event('masajid-session-ended'))
    const error = await response.json().catch(() => null)
    throw new ApiError(response.status, error?.message ?? 'تعذّر الاتصال بالخادم.')
  }
  return response.status === 204 ? undefined : response.json()
}

export function errorMessage(error: unknown) {
  return error instanceof ApiError ? error.message : 'تعذّر الاتصال بالخادم. تحقق من الاتصال وحاول مجددًا.'
}
