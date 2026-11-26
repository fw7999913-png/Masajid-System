import type { ProjectStatus } from '../../../../shared/projects'
export const statusLabels: Record<ProjectStatus, string> = {
  planned: 'مخطط', active: 'قيد التنفيذ', completed: 'مكتمل', archived: 'مؤرشف',
}
