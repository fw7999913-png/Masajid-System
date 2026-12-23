// Shared label definitions, defaults, and sanitization for user-customizable label strips
// across Create Project (Project Types), Daily Follow-Up (Sticky Sections), and Lessons Bank.

export interface LabelItem {
  readonly id: string
  readonly label: string
}

export type LabelScope = 'projectTypes' | 'dailySections' | 'lessonCategories'

export interface CustomLabelsPreferences {
  projectTypes?: LabelItem[]
  dailySections?: LabelItem[]
  lessonCategories?: LabelItem[]
}

export const MAX_LABEL_LENGTH = 60
export const MAX_LABELS_PER_SCOPE = 40

export const DEFAULT_PROJECT_TYPE_LABELS: readonly LabelItem[] = [
  { id: 'build', label: 'بناء مسجد' },
  { id: 'renovation', label: 'ترميم شامل' },
  { id: 'maintenance', label: 'صيانة دورية' },
  { id: 'hvac_electrical', label: 'تكييف وكهرباء' },
  { id: 'plumbing_ablution', label: 'سباكة ومرافق وضوء' },
  { id: 'carpet_audio', label: 'فرش وصوتيات' },
  { id: 'expansion', label: 'توسعة وتأهيل' },
] as const

export const DEFAULT_DAILY_SECTION_LABELS: readonly LabelItem[] = [
  { id: 'plastering', label: 'اللياسة' },
  { id: 'clay_boards', label: 'ألواح الطين' },
  { id: 'electrical', label: 'أعمال الكهرباء' },
  { id: 'insulation', label: 'أعمال العزل' },
  { id: 'curing', label: 'أعمال الرش' },
  { id: 'structure', label: 'الهيكل والخرسانة' },
  { id: 'plumbing', label: 'السباكة' },
  { id: 'finishing', label: 'التشطيبات' },
] as const

export const DEFAULT_LESSON_CATEGORY_LABELS: readonly LabelItem[] = [
  { id: 'plastering', label: 'اللياسة' },
  { id: 'insulation', label: 'العزل' },
  { id: 'plumbing', label: 'السباكة' },
  { id: 'concrete', label: 'الخرسانة' },
  { id: 'electrical', label: 'الكهرباء' },
  { id: 'finishing', label: 'التشطيبات' },
  { id: 'general', label: 'عام' },
] as const

export const DEFAULT_LABELS_BY_SCOPE: Record<LabelScope, readonly LabelItem[]> = {
  projectTypes: DEFAULT_PROJECT_TYPE_LABELS,
  dailySections: DEFAULT_DAILY_SECTION_LABELS,
  lessonCategories: DEFAULT_LESSON_CATEGORY_LABELS,
}

const RESERVED_IDS_BY_SCOPE: Record<LabelScope, ReadonlySet<string>> = {
  projectTypes: new Set<string>(),
  dailySections: new Set<string>(['contractor_defects', 'all']),
  lessonCategories: new Set<string>(['all']),
}

const VALID_ID_RE = /^[a-zA-Z0-9_-]{1,64}$/

export function normalizeLabelText(raw: string): string {
  return raw.replace(/\s+/g, ' ').trim().slice(0, MAX_LABEL_LENGTH)
}

export function normalizeLabelComparisonKey(raw: string): string {
  return normalizeLabelText(raw).toLocaleLowerCase('ar')
}

export function createCustomLabelId(prefix = 'custom'): string {
  const rand = Math.random().toString(36).slice(2, 10)
  return `${prefix}_${Date.now().toString(36)}_${rand}`
}

export function sanitizeLabelList(
  raw: unknown,
  scope: LabelScope,
): LabelItem[] | undefined {
  if (!Array.isArray(raw)) return undefined
  const reserved = RESERVED_IDS_BY_SCOPE[scope]
  const seenIds = new Set<string>()
  const seenNames = new Set<string>()
  const cleaned: LabelItem[] = []

  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue
    const rec = entry as Record<string, unknown>
    const rawId = typeof rec.id === 'string' ? rec.id.trim() : ''
    const rawLabel = typeof rec.label === 'string' ? normalizeLabelText(rec.label) : ''
    if (!rawId || !VALID_ID_RE.test(rawId) || reserved.has(rawId)) continue
    if (!rawLabel) continue
    const compKey = normalizeLabelComparisonKey(rawLabel)
    if (seenIds.has(rawId) || seenNames.has(compKey)) continue
    seenIds.add(rawId)
    seenNames.add(compKey)
    cleaned.push({ id: rawId, label: rawLabel })
    if (cleaned.length >= MAX_LABELS_PER_SCOPE) break
  }

  return cleaned.length > 0 ? cleaned : undefined
}

export function sanitizeCustomLabelsPreferences(raw: unknown): CustomLabelsPreferences {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  const input = raw as Record<string, unknown>
  const out: CustomLabelsPreferences = {}
  const projectTypes = sanitizeLabelList(input.projectTypes, 'projectTypes')
  const dailySections = sanitizeLabelList(input.dailySections, 'dailySections')
  const lessonCategories = sanitizeLabelList(input.lessonCategories, 'lessonCategories')
  if (projectTypes) out.projectTypes = projectTypes
  if (dailySections) out.dailySections = dailySections
  if (lessonCategories) out.lessonCategories = lessonCategories
  return out
}
