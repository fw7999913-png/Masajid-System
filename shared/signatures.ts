// Wire contracts for Phase 8 saved user signatures, form signatures, and watermark preferences.
import type { AllowedImageMediaType } from './field.ts'
import type { CustomLabelsPreferences } from './labels.ts'

export type SignerRole = 'supervisor' | 'contractor' | 'imam' | 'project_manager' | 'other'
export type SignatureSourceKind = 'saved' | 'drawn'

export const signerRoleLabels: Record<SignerRole, string> = {
  supervisor: 'المشرف الميداني',
  contractor: 'المقاول',
  imam: 'إمام المسجد',
  project_manager: 'مدير المشاريع',
  other: 'جهة أخرى',
}

export interface UserPreferencesRecord {
  watermarkEnabled: boolean
  updatedAt: string | null
  customLabels?: CustomLabelsPreferences
}

export interface SavedSignatureRecord {
  id: string
  mediaType: AllowedImageMediaType
  byteSize: number
  originalFilename: string | null
  createdAt: string
}

export interface FormSignatureRecord {
  id: string
  projectId: string
  formSubmissionId: string
  signerRole: SignerRole
  signerName: string
  signerTitle: string
  sourceKind: SignatureSourceKind
  mediaType: AllowedImageMediaType
  byteSize: number
  createdBy: string
  createdByName: string
  createdAt: string
  canEdit: boolean
}
