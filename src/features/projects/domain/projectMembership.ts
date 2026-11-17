import type { Project } from './project'

export function isProjectSupervisor(project: Project, supervisorId: string): boolean {
  return project.supervisors.some((supervisor) => supervisor.id === supervisorId)
}
