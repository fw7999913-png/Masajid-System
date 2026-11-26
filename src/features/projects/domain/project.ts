import type { Person, ProjectStatus } from '../../../../shared/projects'
export type Supervisor = Person

export interface Project {
  readonly id: string
  readonly name: string
  readonly mosqueName: string
  readonly area: string
  readonly type: 'independent' | 'shared'
  readonly supervisors: readonly Supervisor[]
  readonly description?: string
  readonly status?: ProjectStatus
  readonly assigned?: boolean
  readonly canManage?: boolean
}

export type ProjectView = 'mine' | 'shared' | 'all'
