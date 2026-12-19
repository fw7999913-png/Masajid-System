import type { Project } from './project'

export type PortalProjectStatus = 'active' | 'delayed' | 'completed' | 'planned'
export type PortalStatusFilter = 'all' | PortalProjectStatus

export interface ProjectPortalSummary {
  displayStatus: PortalProjectStatus
  statusLabel: string
  completionPercent: number
  stageBars: 1 | 2 | 3 | 4
  stageLabel: string
  photosCount: number
  openObservationsCount: number
  overdueObservationsCount: number
  completedFormsCount: number
}

export interface PortalKpis {
  total: number
  inProgressCount: number
  avgCompletionPercent: number
  overdueNotesCount: number
  counts: Record<PortalProjectStatus, number>
  hasPlanned: boolean
}

const TOTAL_ENGINEERING_FORMS = 41

export const PORTAL_STATUS_LABELS: Record<PortalProjectStatus, string> = {
  active: 'نشط',
  delayed: 'متأخر',
  completed: 'مكتمل',
  planned: 'مخطط',
}

export function deriveProjectPortalSummary(project: Project): ProjectPortalSummary {
  const m = project.metrics
  const photosCount = m?.photosCount ?? 0
  const openObservationsCount = m?.openObservationsCount ?? 0
  const overdueObservationsCount = m?.overdueObservationsCount ?? 0
  const completedFormsCount = m?.completedFormsCount ?? 0
  const completedTemplatesCount = m?.completedTemplatesCount ?? 0
  const draftTemplatesCount = m?.draftTemplatesCount ?? 0

  let displayStatus: PortalProjectStatus
  if (project.status === 'completed' || project.status === 'archived') {
    displayStatus = 'completed'
  } else if (project.status === 'planned') {
    displayStatus = 'planned'
  } else if (overdueObservationsCount > 0) {
    displayStatus = 'delayed'
  } else {
    displayStatus = 'active'
  }

  let completionPercent = 0
  if (displayStatus === 'completed') {
    completionPercent = 100
  } else if (displayStatus === 'planned') {
    completionPercent = completedTemplatesCount > 0
      ? Math.min(25, Math.round((completedTemplatesCount / TOTAL_ENGINEERING_FORMS) * 100))
      : 0
  } else if (completedTemplatesCount > 0) {
    completionPercent = Math.min(99, Math.round((completedTemplatesCount / TOTAL_ENGINEERING_FORMS) * 100))
  } else if (draftTemplatesCount > 0) {
    completionPercent = Math.min(15, Math.round((draftTemplatesCount / TOTAL_ENGINEERING_FORMS) * 50))
  }

  let stageBars: 1 | 2 | 3 | 4
  let defaultStageLabel: string
  if (displayStatus === 'completed') {
    stageBars = 4
    defaultStageLabel = 'استلام'
  } else if (completionPercent >= 60) {
    stageBars = 3
    defaultStageLabel = 'تشطيب'
  } else if (completionPercent >= 25) {
    stageBars = 2
    defaultStageLabel = 'عظم'
  } else {
    stageBars = 1
    defaultStageLabel = displayStatus === 'planned' ? 'تخطيط' : 'تأسيس'
  }

  const stageLabel = m?.latestStageName?.trim() || defaultStageLabel

  return {
    displayStatus,
    statusLabel: PORTAL_STATUS_LABELS[displayStatus],
    completionPercent,
    stageBars,
    stageLabel,
    photosCount,
    openObservationsCount,
    overdueObservationsCount,
    completedFormsCount,
  }
}

export function computePortalKpis(projects: readonly Project[]): PortalKpis {
  const counts: Record<PortalProjectStatus, number> = {
    active: 0,
    delayed: 0,
    completed: 0,
    planned: 0,
  }

  let inProgressCount = 0
  let inProgressCompletionSum = 0
  let overdueNotesCount = 0

  for (const project of projects) {
    const summary = deriveProjectPortalSummary(project)
    counts[summary.displayStatus] += 1
    overdueNotesCount += summary.overdueObservationsCount

    if (summary.displayStatus === 'active' || summary.displayStatus === 'delayed') {
      inProgressCount += 1
      inProgressCompletionSum += summary.completionPercent
    }
  }

  const avgCompletionPercent = inProgressCount > 0
    ? Math.round(inProgressCompletionSum / inProgressCount)
    : (counts.completed > 0 && projects.length > 0 ? 100 : 0)

  return {
    total: projects.length,
    inProgressCount,
    avgCompletionPercent,
    overdueNotesCount,
    counts,
    hasPlanned: counts.planned > 0,
  }
}

export function filterPortalProjects(
  projects: readonly Project[],
  statusFilter: PortalStatusFilter,
  query: string,
): Project[] {
  const normalized = query.trim().toLowerCase()
  return projects.filter((project) => {
    if (statusFilter !== 'all') {
      const { displayStatus } = deriveProjectPortalSummary(project)
      if (displayStatus !== statusFilter) return false
    }
    if (!normalized) return true
    const haystack = [
      project.mosqueName,
      project.name,
      project.area,
      ...project.supervisors.map((s) => s.name),
    ]
      .join(' ')
      .toLowerCase()
    return haystack.includes(normalized)
  })
}
