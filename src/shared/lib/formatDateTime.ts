const SAUDI_TIMEZONE = 'Asia/Riyadh'
const RIYADH_OFFSET_MS = 3 * 60 * 60 * 1000

const dateTimeFormatter = new Intl.DateTimeFormat('ar-SA', {
  timeZone: SAUDI_TIMEZONE,
  calendar: 'gregory',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hour12: true,
})

const dateOnlyFormatter = new Intl.DateTimeFormat('ar-SA', {
  timeZone: SAUDI_TIMEZONE,
  calendar: 'gregory',
  year: 'numeric',
  month: 'long',
  day: 'numeric',
})

export function formatSaudiDateTime(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  return `${dateTimeFormatter.format(date)} (بتوقيت السعودية)`
}

export function formatSaudiDate(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  return dateOnlyFormatter.format(date)
}

/**
 * Formats an ISO timestamp (or current time) as `YYYY-MM-DDTHH:mm` in Asia/Riyadh (UTC+03:00)
 * for `<input type="datetime-local">`, independent of the browser's local timezone.
 */
export function toRiyadhInputValue(iso?: string): string {
  const base = iso ? new Date(iso) : new Date()
  if (Number.isNaN(base.getTime())) return ''
  const shifted = new Date(base.getTime() + RIYADH_OFFSET_MS)
  const y = shifted.getUTCFullYear()
  const m = String(shifted.getUTCMonth() + 1).padStart(2, '0')
  const d = String(shifted.getUTCDate()).padStart(2, '0')
  const h = String(shifted.getUTCHours()).padStart(2, '0')
  const min = String(shifted.getUTCMinutes()).padStart(2, '0')
  return `${y}-${m}-${d}T${h}:${min}`
}

/**
 * Converts a `YYYY-MM-DDTHH:mm` value entered as Saudi Arabia time into an explicit
 * ISO 8601 timestamp with `+03:00` offset (stored in PostgreSQL as UTC timestamptz).
 */
export function fromRiyadhInputValue(value: string): string {
  const trimmed = value.trim()
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/.test(trimmed)) return ''
  return trimmed.length === 16 ? `${trimmed}:00+03:00` : `${trimmed}+03:00`
}
