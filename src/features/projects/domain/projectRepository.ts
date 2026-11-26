import type { Project } from './project'

// A future remote adapter needs explicit async/loading/error handling.
export interface ProjectRepository {
  list(): readonly Project[]
  findById(id: string): Project | undefined
}
