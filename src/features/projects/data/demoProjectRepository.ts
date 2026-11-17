import type { ProjectRepository } from '../domain/projectRepository'
import { demoProjects } from './demoProjects'

export const demoProjectRepository: ProjectRepository = {
  list: () => demoProjects,
  findById: (id) => demoProjects.find((project) => project.id === id),
}
