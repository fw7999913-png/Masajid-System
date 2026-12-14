// Unified live save-state indicator for field forms (Daily Follow-Up, 41 Forms, Observations):
// - Unsaved edits/photos -> amber "تعديلات غير محفوظة"
// - Saving -> neutral "جارٍ الحفظ…"
// - Saved -> emerald "تم الحفظ — HH:MM" (Asia/Riyadh 24-hour clock)
// - Clean unsaved local draft -> neutral gray "مسودة محلية"
import { Icon } from './Icon'

function formatSaudiHourMinute(iso: string | Date): string {
  const date = iso instanceof Date ? iso : new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Riyadh',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(date)
}

export function SaveStatusBadge({
  dirty,
  saving,
  lastSavedAt,
  isSavedRecord,
}: {
  dirty: boolean
  saving?: boolean
  lastSavedAt?: string | Date | null
  isSavedRecord?: boolean
}) {
  if (saving) {
    return (
      <span className="status-pill status-pill--neutral" role="status">
        <Icon name="clock" />
        <span>جارٍ الحفظ…</span>
      </span>
    )
  }
  if (dirty) {
    return (
      <span className="status-pill status-pill--amber" role="status">
        <Icon name="clock" />
        <span>تعديلات غير محفوظة</span>
      </span>
    )
  }
  if (lastSavedAt) {
    const hhmm = formatSaudiHourMinute(lastSavedAt)
    return (
      <span className="status-pill status-pill--done" role="status">
        <Icon name="check" />
        <span>{hhmm ? `تم الحفظ — ${hhmm}` : 'محفوظ في النظام'}</span>
      </span>
    )
  }
  if (isSavedRecord) {
    return (
      <span className="status-pill status-pill--done" role="status">
        <Icon name="check" />
        <span>محفوظ في النظام</span>
      </span>
    )
  }
  return (
    <span className="status-pill status-pill--neutral" role="status">
      <Icon name="clock" />
      <span>مسودة محلية</span>
    </span>
  )
}
