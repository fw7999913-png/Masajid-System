// Helper for downloading authenticated binary PDF / Excel reports with UTF-8 Arabic filename support.
import { ApiError } from '../../../shared/lib/api'

function parseFilenameFromHeader(header: string | null, fallback: string): string {
  if (!header) return fallback
  const utf8Match = header.match(/filename\*=UTF-8''([^;]+)/i)
  if (utf8Match?.[1]) {
    try {
      return decodeURIComponent(utf8Match[1])
    } catch {
      // fall through
    }
  }
  const plainMatch = header.match(/filename="([^"]+)"/i)
  return plainMatch?.[1] || fallback
}

export async function downloadReportFile(apiPath: string, fallbackFilename: string): Promise<void> {
  const response = await fetch(`/api/${apiPath}`, {
    method: 'GET',
    credentials: 'same-origin',
    cache: 'no-store',
  })
  if (!response.ok) {
    if (response.status === 401) window.dispatchEvent(new Event('masajid-session-ended'))
    const body = (await response.json().catch(() => null)) as { message?: string } | null
    throw new ApiError(response.status, body?.message ?? 'تعذّر توليد التقرير. حاول مجددًا.')
  }
  const blob = await response.blob()
  const filename = parseFilenameFromHeader(response.headers.get('content-disposition'), fallbackFilename)
  const blobUrl = URL.createObjectURL(blob)
  try {
    const link = document.createElement('a')
    link.href = blobUrl
    link.download = filename
    link.style.display = 'none'
    document.body.appendChild(link)
    link.click()
    link.remove()
  } finally {
    setTimeout(() => URL.revokeObjectURL(blobUrl), 1500)
  }
}
