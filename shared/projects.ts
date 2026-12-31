// Wire contracts shared by the browser and the local HTTP service.
export type AccountType = 'internal' | 'contractor' | 'consultant'
export type ModuleKey = 'projects' | 'inventory' | 'management'
export type ModuleAccessLevel = 'hidden' | 'viewer' | 'supervisor' | 'dept_manager'
export type LandingModule = 'portal' | ModuleKey
export type ModuleAccessMap = Record<ModuleKey, ModuleAccessLevel>

export const DEFAULT_HIDDEN_MODULE_ACCESS: Readonly<ModuleAccessMap> = {
  projects: 'hidden',
  inventory: 'hidden',
  management: 'hidden',
}

export interface Person {
  readonly id: string
  readonly name: string
  readonly roles?: readonly string[]
  readonly isAdmin?: boolean
  readonly accountType?: AccountType
  readonly moduleAccess?: ModuleAccessMap
  readonly defaultLandingModule?: LandingModule
  readonly canApplyOfficialStamp?: boolean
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
