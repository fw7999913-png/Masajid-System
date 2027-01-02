// Wire contracts for Phase 8 saved user signatures, high-DPI signature studio, form signatures, and user preferences.
import type { AllowedImageMediaType } from './field.ts'
import type { CustomLabelsPreferences } from './labels.ts'

export type SignerRole = 'supervisor' | 'contractor' | 'imam' | 'project_manager' | 'other'
export type SignatureSourceKind = 'saved' | 'drawn'
export type SignatureStrokeWidth = 'thin' | 'medium' | 'thick'
export type SignatureSourceMode = 'draw' | 'upload'

export const SIGNATURE_INK_COLORS = [
  { id: 'official-blue', label: 'أزرق حبر رسمي', hex: '#143d8a' },
  { id: 'black', label: 'أسود', hex: '#0f172a' },
  { id: 'navy', label: 'كحلي', hex: '#0c2340' },
  { id: 'emerald', label: 'أخضر زمردي', hex: '#134e3a' },
] as const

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
  jobTitle?: string
}

export interface SavedSignatureRecord {
  id: string
  mediaType: AllowedImageMediaType
  byteSize: number
  originalFilename: string | null
  inkColor?: string | null
  strokeWidth?: SignatureStrokeWidth | null
  sourceMode?: SignatureSourceMode | null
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
