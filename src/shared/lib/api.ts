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

import type { PhotoRole } from '../../../shared/field'

export interface UploadAttachmentOptions {
  projectId: string
  visitId?: string
  observationId?: string
  formSubmissionId?: string
  formFieldKey?: string
  formContextKey?: string
  photoRole?: PhotoRole
  watermark?: boolean
  replaceAttachmentId?: string
  clientRequestId: string
  caption?: string
  file: File | Blob
  filename?: string
  onProgress?: (percent: number) => void
}

export function uploadAttachmentFile<T>(options: UploadAttachmentOptions): Promise<T> {
  const params = new URLSearchParams()
  if (options.visitId) params.set('visitId', options.visitId)
  if (options.observationId) params.set('observationId', options.observationId)
  if (options.formSubmissionId) params.set('formSubmissionId', options.formSubmissionId)
  if (options.formFieldKey) params.set('formFieldKey', options.formFieldKey)
  if (options.formContextKey) params.set('formContextKey', options.formContextKey)
  if (options.photoRole) params.set('photoRole', options.photoRole)
  if (options.watermark === false) params.set('watermark', 'false')
  if (options.replaceAttachmentId) params.set('replaceAttachmentId', options.replaceAttachmentId)
  params.set('clientRequestId', options.clientRequestId)

  const url = `/api/projects/${encodeURIComponent(options.projectId)}/attachments?${params.toString()}`
  const resolvedName = options.filename ?? (options.file instanceof File ? options.file.name : 'photo.png')

  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('POST', url, true)
    xhr.setRequestHeader('X-Masajid-Upload', '1')
    xhr.setRequestHeader('Content-Type', options.file.type || 'image/png')
    if (resolvedName) xhr.setRequestHeader('X-Filename', encodeURIComponent(resolvedName))
    if (options.caption?.trim()) xhr.setRequestHeader('X-Caption', encodeURIComponent(options.caption.trim()))

    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0) {
        options.onProgress?.(Math.min(100, Math.round((event.loaded / event.total) * 100)))
      }
    }

    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        options.onProgress?.(100)
        try { resolve(JSON.parse(xhr.responseText) as T) }
        catch { reject(new ApiError(xhr.status, 'تعذّر قراءة استجابة الخادم.')) }
        return
      }
      if (xhr.status === 401) window.dispatchEvent(new Event('masajid-session-ended'))
      let message = 'تعذّر رفع الصورة. تحقق من الاتصال وحاول مجددًا.'
      try {
        const parsed = JSON.parse(xhr.responseText) as { message?: string }
        if (parsed?.message) message = parsed.message
      } catch { /* ignore non-JSON error body */ }
      reject(new ApiError(xhr.status, message))
    }

    xhr.onerror = () => reject(new Error('Network error during upload'))
    xhr.onabort = () => reject(new Error('Upload aborted'))
    xhr.send(options.file)
  })
}

export async function uploadBinaryEndpoint<T>(
  path: string,
  file: Blob,
  headers: Record<string, string> = {},
): Promise<T> {
  const response = await fetch('/api/' + path, {
    method: 'POST',
    credentials: 'same-origin',
    cache: 'no-store',
    headers: {
      'X-Masajid-Upload': '1',
      'Content-Type': file.type || 'image/png',
      ...headers,
    },
    body: file,
  })
  if (!response.ok) {
    if (response.status === 401) window.dispatchEvent(new Event('masajid-session-ended'))
    const err = await response.json().catch(() => null)
    throw new ApiError(response.status, err?.message ?? 'تعذّر رفع الملف.')
  }
  return response.json() as Promise<T>
}
