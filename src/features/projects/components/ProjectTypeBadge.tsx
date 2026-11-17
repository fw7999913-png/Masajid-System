import type { Project } from '../domain/project'
import { Icon } from '../../../shared/components/Icon'

export function ProjectTypeBadge({ type }: { type: Project['type'] }) {
  return (
    <span className={`type-badge type-badge--${type}`}>
      <Icon name={type === 'shared' ? 'people' : 'user'} />
      {type === 'shared' ? 'مشروع مشترك' : 'مشروع مستقل'}
    </span>
  )
}
