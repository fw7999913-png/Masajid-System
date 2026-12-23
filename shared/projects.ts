// Wire contracts shared by the browser and the local HTTP service.
export interface Person {
  readonly id: string
  readonly name: string
  readonly roles?: readonly string[]
  readonly isAdmin?: boolean
}
export type ProjectStatus = 'planned' | 'active' | 'completed' | 'archived'
export interface ProjectMetrics {
  photosCount: number
  openObservationsCount: number
  overdueObservationsCount: number
  completedFormsCount: number
  completedTemplatesCount: number
  draftTemplatesCount: number
  visitsCount: number
  latestStageName: string | null
  highestStageIndex?: number | null
  completedWeight?: number
  draftWeight?: number
}
export interface ProjectRecord {
  id: string
  name: string
  type: 'independent' | 'shared'
  status: ProjectStatus
  mosqueName: string
  area: string
  supervisors: Person[]
  assigned: boolean
  canManage: boolean
  metrics?: ProjectMetrics
}
export interface FileChoice { id: string; name: string; ownerId: string; ownerName: string; location?: string | null }
