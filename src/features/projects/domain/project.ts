export interface Supervisor {
  readonly id: string
  readonly name: string
}

export interface Project {
  readonly id: string
  readonly name: string
  readonly mosqueName: string
  readonly area: string
  readonly type: 'independent' | 'shared'
  readonly supervisors: readonly Supervisor[]
  readonly description: string
}

export type ProjectView = 'mine' | 'shared' | 'all'
