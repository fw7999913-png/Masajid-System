// Shared wire contracts for Phase 9 health check, admin panel, user management, and backup status.

export interface HealthStatusResponse {
  status: 'ok' | 'degraded'
  database: 'connected' | 'disconnected'
  timestamp: string
}

export interface BackupSummaryInfo {
  name: string
  createdAt: string
  createdAtSaudi: string
  totalBytes: number
  attachmentCount: number
  fileCount: number
  manifestValid: boolean
}

export interface AdminSystemStatus {
  databaseConnected: boolean
  counts: {
    projects: number
    users: number
    activeUsers: number
    visits: number
    observations: number
    attachments: number
    formSubmissions: number
    auditEvents: number
  }
  storage: {
    fileCount: number
    totalBytes: number
  }
  latestBackup: BackupSummaryInfo | null
  backupCount: number
  checkedAt: string
}

export type AssignableUserRole = 'supervisor' | 'employee' | 'system_admin'

export interface AdminUserRecord {
  id: string
  login: string | null
  displayName: string
  active: boolean
  roles: string[]
  accountType: import('./projects.ts').AccountType
  moduleAccess: import('./projects.ts').ModuleAccessMap
  defaultLandingModule: import('./projects.ts').LandingModule
  canApplyOfficialStamp: boolean
  createdAt: string
}

export interface AdminUserAccessInput {
  accountType: import('./projects.ts').AccountType
  isSystemAdmin: boolean
  moduleAccess: import('./projects.ts').ModuleAccessMap
  defaultLandingModule: import('./projects.ts').LandingModule
  canApplyOfficialStamp: boolean
}

export interface AdminAuditEventRecord {
  id: number
  tableName: string
  recordId: string
  operation: string
  actorId: string | null
  actorName: string
  projectId: string | null
  occurredAt: string
}

export interface AdminCreateUserResponse {
  id: string
  login: string
  displayName: string
  role: AssignableUserRole
  accountType?: import('./projects.ts').AccountType
  moduleAccess?: import('./projects.ts').ModuleAccessMap
  defaultLandingModule?: import('./projects.ts').LandingModule
  canApplyOfficialStamp?: boolean
}

export interface AdminProjectMember {
  userId: string
  displayName: string
  role: 'responsible' | 'member'
}

export interface AdminProjectSummary {
  id: string
  name: string
  kind: 'independent' | 'shared'
  status: string
  members: AdminProjectMember[]
}

