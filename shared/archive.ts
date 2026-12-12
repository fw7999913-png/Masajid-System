// Wire contracts for Phase 8 project ZIP archive preview and incremental PC sync manifest.

export interface ProjectArchiveSummary {
  projectId: string
  mosqueName: string
  projectName: string
  projectType: 'independent' | 'shared'
  visitCount: number
  observationCount: number
  formSubmissionCount: number
  openDefectsCount: number
  resolvedDefectsCount: number
  photoCount: number
  quantityCount: number
  costCount: number
  lastUpdatedAt: string | null
  estimatedFileCount: number
}

export interface SyncManifestFile {
  relativePath: string
  downloadPath: string
  revisionKey: string
  updatedAt: string
  kind: 'report_pdf' | 'report_xlsx' | 'photo' | 'metadata'
}

export interface SyncManifestProject {
  projectId: string
  mosqueName: string
  projectName: string
  projectType: 'independent' | 'shared'
  assigned: boolean
  folderName: string
  lastUpdatedAt: string | null
  files: SyncManifestFile[]
}

export interface SyncManifestResponse {
  generatedAt: string
  userId: string
  userName: string
  scope: 'assigned' | 'all'
  projects: SyncManifestProject[]
}
