// Wire contracts for Phase 8 Open Defects aggregation, before/after comparison, and contractor report.
import type { AttachmentRecord } from './field.ts'

export type DefectSourceType = 'observation' | 'form_field'
export type DefectStatus = 'open' | 'resolved'

export interface ProjectDefectRecord {
  key: string
  projectId: string
  sourceType: DefectSourceType
  sourceBadge: string
  status: DefectStatus
  title: string
  location: string | null
  notes: string
  observationId: string | null
  visitId: string | null
  formSubmissionId: string | null
  formTemplateCode: string | null
  formTemplateTitle: string | null
  formContextKey: string | null
  formContextLabel: string | null
  formFieldKey: string | null
  formFieldLabel: string | null
  createdByName: string
  createdAt: string
  resolutionNotes: string
  resolvedByName: string | null
  resolvedAt: string | null
  canEdit: boolean
  beforePhotos: AttachmentRecord[]
  afterPhotos: AttachmentRecord[]
}

export interface ProjectDefectsResponse {
  projectId: string
  openCount: number
  resolvedCount: number
  items: ProjectDefectRecord[]
}
