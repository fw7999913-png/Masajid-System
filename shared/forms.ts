// Wire contracts for Phase 6 Versioned Engineering Forms Engine (41 forms) & Customization.
import type { AttachmentRecord } from './field.ts'

export type EngineeringFormCategoryCode =
  | 'prep_foundations'
  | 'structure_masonry'
  | 'mep_insulation'
  | 'finishing'

export type FormFieldType =
  | 'status'
  | 'text'
  | 'textarea'
  | 'number'
  | 'boolean'
  | 'select'
  | 'date'

export type InspectionItemStatus = 'unchecked' | 'done' | 'needs_fix' | 'not_applicable'
export type FormSubmissionStatus = 'draft' | 'completed'

export interface FormFieldDefinition {
  key: string
  label: string
  type: FormFieldType
  unit?: string
  placeholder?: string
  options?: string[]
  hidden?: boolean
  isCustom?: boolean
}

export interface FormSectionDefinition {
  key: string
  title: string
  description?: string
  repeatable: boolean
  contextLabel?: string
  defaultContexts?: Array<{ contextKey: string; label: string }>
  fields: FormFieldDefinition[]
}

export interface FormSchemaSnapshot {
  sections: FormSectionDefinition[]
}

export interface ProjectCustomFieldDefinition {
  sectionKey: string
  key: string
  label: string
  type: FormFieldType
  unit?: string
  placeholder?: string
  options?: string[]
}

export interface ProjectFormCustomization {
  projectId: string
  templateId: string
  hidden: boolean
  hiddenSectionKeys: string[]
  sectionOrder: string[]
  hiddenFieldKeys: string[]
  fieldLabelOverrides: Record<string, string>
  customFields: ProjectCustomFieldDefinition[]
  updatedByName?: string
  updatedAt?: string
}

export interface FormTemplateSummary {
  id: string
  code: string
  formNumber: number
  title: string
  categoryCode: EngineeringFormCategoryCode
  categoryLabel: string
  description: string
  projectId: string | null
  activeVersion: number
  activeVersionId: string
  sectionCount: number
  fieldCount: number
  hasRepeatableSections: boolean
  submissionCount: number
  latestSubmissionAt: string | null
  hiddenInProject: boolean
  hasCustomization: boolean
}

export interface FormTemplateDetail extends FormTemplateSummary {
  schema: FormSchemaSnapshot
  customization: ProjectFormCustomization | null
  versions: Array<{
    id: string
    version: number
    changeNote: string
    createdByName: string
    createdAt: string
  }>
}

export type FormFieldValue = string | number | boolean | null

export interface FormContextInstance {
  contextKey: string
  label: string
  values: Record<string, FormFieldValue>
}

export interface FormSubmissionPayload {
  contexts: Record<string, FormContextInstance[]>
}

export interface FormSubmissionRecord {
  id: string
  projectId: string
  templateId: string
  templateCode: string
  templateTitle: string
  categoryCode: EngineeringFormCategoryCode
  categoryLabel: string
  templateVersionId: string
  templateVersion: number
  schemaSnapshot: FormSchemaSnapshot
  visitId: string | null
  title: string
  stageName: string
  stageStartDate: string | null
  stageEndDate: string | null
  status: FormSubmissionStatus
  payload: FormSubmissionPayload
  generalNotes: string
  createdBy: string
  createdByName: string
  createdAt: string
  updatedAt: string
  canEdit: boolean
  attachments: AttachmentRecord[]
}

export interface ProjectFormsCatalogResponse {
  templates: FormTemplateSummary[]
  submissions: Array<{
    id: string
    templateId: string
    templateCode: string
    templateTitle: string
    templateVersion: number
    title: string
    stageName: string
    status: FormSubmissionStatus
    visitId: string | null
    createdByName: string
    createdAt: string
    updatedAt: string
    attachmentCount: number
    canEdit: boolean
  }>
  canManageCustomization: boolean
  isSystemAdmin: boolean
}
