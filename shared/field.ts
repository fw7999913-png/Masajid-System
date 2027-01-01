// Wire contracts for Phase 4 field visits, daily follow-up items, observations, and attachments.
export type ObservationStatus = 'open' | 'in_progress' | 'resolved'
export type AttachmentScope = 'observation' | 'visit' | 'form_field' | 'form_submission'
export type PhotoRole = 'general' | 'before' | 'after'
export type AllowedImageMediaType = 'image/jpeg' | 'image/png' | 'image/webp'

export interface ObservationCategory {
  readonly code: string
  readonly label: string
}

export type SortStatus = 'pending' | 'sorted'
export type VisitRafidDbStatus = 'new' | 'exported'
export type InternalResolutionStatus = 'open' | 'resolved'

export interface AttachmentRecord {
  id: string
  projectId: string
  visitId: string | null
  observationId: string | null
  formSubmissionId?: string | null
  formFieldKey?: string | null
  formContextKey?: string | null
  scopeType: AttachmentScope
  photoRole?: PhotoRole
  mediaType: AllowedImageMediaType
  byteSize: number
  originalFilename: string | null
  caption: string | null
  sections?: string[]
  primarySection?: string | null
  isStarred?: boolean
  isExcluded?: boolean
  sortStatus?: SortStatus
  internalStatus?: InternalResolutionStatus
  createdBy: string
  createdByName: string
  createdAt: string
  canEdit: boolean
}

export interface ObservationRecord {
  id: string
  projectId: string
  visitId: string
  visitOccurredAt?: string
  description: string
  notes: string
  categoryCode: string | null
  categoryLabel: string | null
  location: string | null
  status: ObservationStatus
  createdBy: string
  createdByName: string
  createdAt: string
  updatedAt: string
  canEdit: boolean
  attachments: AttachmentRecord[]
}

export interface VisitRecord {
  id: string
  projectId: string
  occurredAt: string
  notes: string
  followUpActions: string
  rafidStatus?: VisitRafidDbStatus
  rafidExportedAt?: string | null
  internalStatus?: InternalResolutionStatus
  createdBy: string
  createdByName: string
  createdAt: string
  updatedAt: string
  canEdit: boolean
  attachments: AttachmentRecord[]
  observations: ObservationRecord[]
}
