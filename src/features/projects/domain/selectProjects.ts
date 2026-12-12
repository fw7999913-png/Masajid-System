import type { Project, ProjectView } from './project'
import { isProjectSupervisor } from './projectMembership'

// Normalize search input only. Preserve the original display names and project IDs.
function normalizeSearch(value: string): string {
  return value.normalize('NFKC').replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي')
    .trim().toLocaleLowerCase('ar')
}

export function selectProjects(
  projects: readonly Project[],
  view: ProjectView,
  supervisorId: string,
  query = '',
): readonly Project[] {
  const normalizedQuery = normalizeSearch(query)
  return projects.filter((project) => {
    const participates = project.assigned ?? isProjectSupervisor(project, supervisorId)
    const matchesView = view === 'all' || (participates && (view === 'mine' || project.type === 'shared'))
    const searchableText = [project.name, project.mosqueName, project.area,
      ...project.supervisors.map((supervisor) => supervisor.name)].join(' ')
    return matchesView && normalizeSearch(searchableText).includes(normalizedQuery)
  })
}
