// Clean, plain-text Arabic WhatsApp summary formatters for Daily Visits and Open Defects.
import type { ProjectDefectRecord } from '../../../shared/defects'
import type { VisitRecord } from '../../../shared/field'
import type { ProjectRecord } from '../../../shared/projects'
import { formatSaudiDateTime } from './formatDateTime'

const obsStatusArabic: Record<string, string> = {
  open: 'مفتوحة',
  in_progress: 'قيد المعالجة',
  resolved: 'منجزة',
}

export function formatVisitWhatsAppSummary(project: ProjectRecord, visit: VisitRecord): string {
  const lines: string[] = [
    `🕌 *جمعية عمارة بيوت الله — متابعة ميدانية*`,
    `*المسجد:* ${project.mosqueName}`,
    `*المشروع:* ${project.name}`,
    `*التاريخ:* ${formatSaudiDateTime(visit.occurredAt)}`,
    `*المشرف:* ${visit.createdByName}`,
  ]

  if (visit.observations.length > 0) {
    lines.push('', `*الأعمال والملاحظات (${visit.observations.length}):*`)
    visit.observations.forEach((obs, idx) => {
      const loc = obs.location ? ` (${obs.location})` : ''
      const st = obsStatusArabic[obs.status] ?? obs.status
      lines.push(`${idx + 1}. ${obs.description}${loc} — [${st}]`)
      if (obs.notes) lines.push(`   ↳ ${obs.notes}`)
    })
  } else {
    lines.push('', 'لا توجد بنود ملاحظات مسجلة في هذه الزيارة.')
  }

  if (visit.followUpActions) {
    lines.push('', `*الأعمال المطلوبة للمتابعة القادمة:*`, visit.followUpActions)
  }
  if (visit.notes) {
    lines.push('', `*ملاحظات عامة:*`, visit.notes)
  }

  return lines.join('\n')
}

export function formatDefectsWhatsAppSummary(
  project: ProjectRecord,
  defects: readonly ProjectDefectRecord[],
  onlyOpen = true,
): string {
  const list = onlyOpen ? defects.filter((d) => d.status === 'open') : defects
  const lines: string[] = [
    `🛠️ *جمعية عمارة بيوت الله — قائمة العيوب المطلوبة للمعالجة*`,
    `*المسجد:* ${project.mosqueName}`,
    `*المشروع:* ${project.name}`,
  ]

  if (list.length === 0) {
    lines.push('', '✅ لا توجد عيوب مفتوحة مطلوبة للمعالجة حاليًا.')
    return lines.join('\n')
  }

  lines.push('', `*البنود (${list.length}):*`)
  list.forEach((d, idx) => {
    const loc = d.location ? ` | الموقع: ${d.location}` : ''
    const state = d.status === 'resolved' ? ' [تمت المعالجة]' : ''
    lines.push(`${idx + 1}. ${d.title} (${d.sourceBadge}${loc})${state}`)
    if (d.notes) lines.push(`   ↳ ملاحظة: ${d.notes}`)
  })

  lines.push('', 'نأمل المعالجة وإشعار المشرف الميداني بعد الإنجاز.')
  return lines.join('\n')
}

export async function copyTextToClipboard(text: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    try {
      await navigator.clipboard.writeText(text)
      return true
    } catch {
      // Fall through to execCommand fallback below.
    }
  }
  if (typeof document !== 'undefined') {
    const area = document.createElement('textarea')
    area.value = text
    area.setAttribute('readonly', '')
    area.style.position = 'fixed'
    area.style.opacity = '0'
    document.body.appendChild(area)
    area.select()
    try {
      return document.execCommand('copy')
    } finally {
      document.body.removeChild(area)
    }
  }
  return false
}
