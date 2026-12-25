// Shared wire contracts and metadata for Unified Soft Delete & Trash Bin (/trash)
// Covers all 11 project-module positions across 13 underlying entity types.

export type TrashEntityType =
  | 'project'
  | 'mosque'
  | 'visit'
  | 'document'
  | 'form_submission'
  | 'issue'
  | 'lesson'
  | 'attachment'
  | 'observation'
  | 'measurement'
  | 'quantity_item'
  | 'notebook_note'
  | 'notebook_attachment'

export type TrashFilterGroup =
  | 'all'
  | 'project'
  | 'mosque'
  | 'visit'
  | 'document'
  | 'form_submission'
  | 'issue'
  | 'lesson'
  | 'field_media'
  | 'quantities'
  | 'notebook'

export const VALID_TRASH_ENTITY_TYPES: readonly TrashEntityType[] = [
  'project',
  'mosque',
  'visit',
  'document',
  'form_submission',
  'issue',
  'lesson',
  'attachment',
  'observation',
  'measurement',
  'quantity_item',
  'notebook_note',
  'notebook_attachment',
] as const

export const LEVEL1_CHECKBOX_ENTITY_TYPES: ReadonlySet<TrashEntityType> = new Set<TrashEntityType>([
  'project',
  'mosque',
  'visit',
  'document',
  'form_submission',
  'issue',
  'lesson',
])

export function requiresCheckboxForEntityType(type: TrashEntityType): boolean {
  return LEVEL1_CHECKBOX_ENTITY_TYPES.has(type)
}

export const TRASH_ENTITY_LABELS: Record<TrashEntityType, string> = {
  project: 'مشروع',
  mosque: 'ملف مسجد',
  visit: 'زيارة متابعة يومية',
  document: 'مستند / عقد',
  form_submission: 'استمارة معبّأة',
  issue: 'خطأ / عيب مقاول',
  lesson: 'درس مستفاد',
  attachment: 'صورة ميدانية',
  observation: 'ملاحظة ميدانية',
  measurement: 'مقاس هندسي',
  quantity_item: 'بند كميات',
  notebook_note: 'ملاحظة كشكول',
  notebook_attachment: 'مرفق كشكول',
}

export const TRASH_FILTER_GROUPS: readonly { key: TrashFilterGroup; label: string }[] = [
  { key: 'all', label: 'الكل' },
  { key: 'project', label: 'مشاريع' },
  { key: 'mosque', label: 'مساجد' },
  { key: 'visit', label: 'زيارات' },
  { key: 'document', label: 'مستندات' },
  { key: 'form_submission', label: 'استمارات' },
  { key: 'issue', label: 'أخطاء/عيوب' },
  { key: 'lesson', label: 'دروس' },
  { key: 'field_media', label: 'صور وملاحظات' },
  { key: 'quantities', label: 'كميات' },
  { key: 'notebook', label: 'كشكول' },
] as const

export function trashEntityMatchesFilter(
  entityType: TrashEntityType,
  filter: TrashFilterGroup,
): boolean {
  if (filter === 'all') return true
  if (filter === 'field_media') return entityType === 'attachment' || entityType === 'observation'
  if (filter === 'quantities') return entityType === 'measurement' || entityType === 'quantity_item'
  if (filter === 'notebook') return entityType === 'notebook_note' || entityType === 'notebook_attachment'
  return entityType === filter
}

export interface TrashItemRecord {
  entityType: TrashEntityType
  entityId: string
  title: string
  subtitle: string
  projectId: string | null
  projectName: string
  parentDeleted: boolean
  parentDeletedLabel: string
  deletedAt: string
  deletedBy: string | null
  deletedByName: string
  /** ISO time of the automatic permanent deletion (deletedAt + retention days). */
  purgeAt?: string
  /** Whole days left before automatic permanent deletion (0 = due at the next cleanup run). */
  daysRemaining?: number
}

export const DEFAULT_TRASH_RETENTION_DAYS = 30
export const TRASH_PURGE_CONFIRM_TEXT = 'إفراغ السلة بالكامل'

export function trashDaysRemaining(
  deletedAtIso: string,
  retentionDays: number,
  now: Date = new Date(),
): number {
  const purgeMs = new Date(deletedAtIso).getTime() + retentionDays * 86_400_000
  if (!Number.isFinite(purgeMs)) return retentionDays
  return Math.max(0, Math.ceil((purgeMs - now.getTime()) / 86_400_000))
}

export interface PurgeResponse {
  purged: number
  filesRemoved: number
}

export interface SoftDeleteResponse {
  deleted: true
  entityType: TrashEntityType
  entityId: string
  deletedAt: string
  deletedBy: string
  deletedByName: string
}

export interface RestoreResponse {
  restored: true
  entityType: TrashEntityType
  entityId: string
  restoredParent: boolean
}
