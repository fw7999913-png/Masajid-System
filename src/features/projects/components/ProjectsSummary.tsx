import type { ProjectView } from '../domain/project'
import { Icon } from '../../../shared/components/Icon'
import { formatNumber } from '../../../shared/lib/formatNumber'

export function ProjectsSummary({ counts, connected }: { counts: Record<ProjectView, number>; connected?: boolean }) {
  return (
    <dl className="project-stats" aria-label={connected ? 'ملخص المشاريع' : 'ملخص المشاريع التجريبية'}>
      <div className="stat stat--primary">
        <dt><span className="stat-icon"><Icon name="grid" /></span><span className="stat-label">إجمالي المشاريع</span></dt>
        <dd className="stat-value">{formatNumber(counts.all)}</dd>
      </div>
      <div className="stat">
        <dt><span className="stat-icon"><Icon name="folder" /></span><span className="stat-label">مشاريع أشارك فيها</span></dt>
        <dd className="stat-value">{formatNumber(counts.mine)}</dd>
      </div>
      <div className="stat">
        <dt><span className="stat-icon"><Icon name="people" /></span><span className="stat-label">المشتركة التي أشارك فيها</span></dt>
        <dd className="stat-value">{formatNumber(counts.shared)}</dd>
      </div>
    </dl>
  )
}
