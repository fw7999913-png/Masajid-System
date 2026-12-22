// Calm read-only context banner shown whenever viewing another supervisor's project without write access.
import { Icon } from './Icon'

export function ReadOnlyBanner({
  project,
}: {
  project: { assigned?: boolean; supervisors: readonly { name: string }[] }
}) {
  if (project.assigned !== false) return null
  const supervisorsText = project.supervisors.map((s) => s.name).join('، ') || 'مشرف آخر'
  return (
    <div className="readonly-banner" role="status" aria-label="وضع القراءة فقط">
      <Icon name="info" />
      <span>
        <strong>وضع القراءة فقط</strong> — بإشراف {supervisorsText} (يمكنك الاستعراض وتنزيل التقارير دون تعديل البيانات)
      </span>
    </div>
  )
}
