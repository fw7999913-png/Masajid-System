// Wire contracts for Engineering Forms Engine (41 V17 weighted forms) & Customization.
import type { AttachmentRecord } from './field.ts'

export type EngineeringFormCategoryCode =
  | 'prep_foundations'
  | 'structure_masonry'
  | 'mep_insulation'
  | 'finishing'

export type PortalStageNumber = 1 | 2 | 3 | 4 | 5 | 6

export type V17FormLayout = 'standard' | 'zone_matrix'
export type V17ItemType = 'check' | 'multi_day' | 'subfields'

export interface V17FormItem {
  readonly number: number
  readonly text: string
  readonly itemType: V17ItemType
  readonly hasCheckbox: boolean
  readonly noteTemplate?: string
  readonly columns?: readonly string[]
  readonly subRows?: readonly string[]
  readonly entryRows?: number
  readonly dayLabels?: readonly string[]
  readonly flexibleDays?: boolean
  readonly suggestedDays?: number
}

export interface V17FormSection {
  readonly title: string
  readonly items: readonly V17FormItem[]
}

export interface V17ZoneMatrix {
  readonly matrixIndex: number
  readonly columns: readonly string[]
  readonly zones: readonly string[]
}

export interface V17FormTemplate {
  readonly code: string
  readonly fileName: string
  readonly originalFolder: string
  readonly subGroup: string
  readonly portalStage: PortalStageNumber
  readonly portalStageName: string
  readonly weight: number
  readonly title: string
  readonly layout: V17FormLayout
  readonly hasStageNumberField: boolean
  readonly headerNotice: string | null
  readonly sections?: readonly V17FormSection[]
  readonly matrices?: readonly V17ZoneMatrix[]
  readonly fixedNotes?: readonly string[]
  readonly itemCount: number
  readonly multiDayItemCount: number
  readonly subfieldsItemCount: number
}

export interface V17DayEntry {
  id: string
  label: string
  date: string
  done: boolean
}

export type V17PhotoDensity = 4 | 8 | 12

export interface V17ItemData {
  checked: boolean
  note: string
  days?: V17DayEntry[]
  /** Grid values keyed by `r{rowIdx}_c{colIdx}` */
  subfields?: Record<string, string>
  /** تسميات الخانات الإضافية للأعمدة المتكررة (مثل: الطبقة الخامسة، خلاط 5...) */
  extraColumns?: string[]
  /** عدد الصفوف الإضافية لجداول الإدخال المتكررة (entryRows) */
  extraEntryRows?: number
}

export interface V17MatrixData {
  /** Keyed by `${zoneIdx}_${colIdx}` -> boolean for check columns or string for notes column */
  cells: Record<string, boolean | string>
}

export type V17BatchStatus = 'in_progress' | 'completed'

export interface V17BatchRecord {
  id: string
  name: string
  date: string
  description?: string
  supervisorName?: string
  status: V17BatchStatus
  items?: Record<string, V17ItemData>
  matrices?: Record<string, V17MatrixData>
  fixedNotesChecked?: boolean[]
  generalNotes?: string
  photoCaptions?: Record<string, string>
}

/** بند مخصص مضاف داخل استمارة واحدة فقط (لا يمس القالب الأصلي). */
export interface V17ExtraItem {
  number: number
  sectionIndex: number
  text: string
}

/** تخصيص مستقل لكل استمارة مرتبطة بمشروع/مسجد؛ يُخزَّن داخل payload JSONB. */
export interface V17FormCustomization {
  /** نص بديل لبند أصلي مفتاحه رقم البند. */
  textOverrides?: Record<string, string>
  extraItems?: V17ExtraItem[]
}

export type V17PdfReportMode = 'active_batch' | 'final_consolidated'

export interface V17FormPayload {
  schemaVersion: 17
  customization?: V17FormCustomization
  stageNumber?: string
  visitDate?: string
  projectCode?: string
  supervisorName?: string
  managerName?: string
  items?: Record<string, V17ItemData>
  matrices?: Record<string, V17MatrixData>
  fixedNotesChecked?: boolean[]
  /** Supported densities: 4 (2×2), 8 (2×4), 12 (3×4); legacy 16 is normalized gracefully to 12. */
  photoDensity?: V17PhotoDensity | 16
  /** قائمة معرفات الصور المختارة للظهور في ملحق التقرير النهائي الموحّد (اختياري). */
  finalReportPhotoKeys?: string[]
  batches?: V17BatchRecord[]
  activeBatchId?: string
  itemClosed?: boolean
}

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
  /** V17 weighted catalog metadata */
  weight?: number
  portalStage?: PortalStageNumber
  portalStageName?: string
  layout?: V17FormLayout
  itemCount?: number
  subGroup?: string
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
  v17?: V17FormPayload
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
  ownerUserId?: string | null
  ownerName?: string
  claimedAt?: string | null
  isLocked?: boolean
  approvedBy?: string | null
  approvedByName?: string
  approvedAt?: string | null
  rafidTransferredAt?: string | null
  rafidTransferredBy?: string | null
  rafidTransferredByName?: string
  canEdit: boolean
  canManageOwnership?: boolean
  canReleaseOwnership?: boolean
  canDelete?: boolean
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
    ownerUserId?: string | null
    ownerName?: string
    claimedAt?: string | null
    isLocked?: boolean
    approvedByName?: string
    approvedAt?: string | null
    rafidTransferredAt?: string | null
    rafidTransferredByName?: string
    attachmentCount: number
    canEdit: boolean
    completedItemsCount?: number
    totalItemsCount?: number
    totalBatches?: number
    completedBatches?: number
    itemClosed?: boolean
    activeBatchName?: string
  }>
  canManageCustomization: boolean
  isSystemAdmin: boolean
}
