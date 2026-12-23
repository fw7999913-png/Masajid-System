// Wire contracts & domain constants for Notebook, Project Documents Vault, Project Issues & Association Lessons Bank.

export type DocumentCategory = 'contract' | 'plans' | 'permits' | 'boq' | 'minutes' | 'other'

export const DOCUMENT_CATEGORIES: readonly { code: DocumentCategory; label: string }[] = [
  { code: 'contract', label: 'العقد' },
  { code: 'plans', label: 'المخططات' },
  { code: 'permits', label: 'الرخص والتصاريح' },
  { code: 'boq', label: 'جدول الكميات' },
  { code: 'minutes', label: 'محاضر رسمية' },
  { code: 'other', label: 'أخرى' },
]

export function getDocumentCategoryLabel(code: DocumentCategory): string {
  return DOCUMENT_CATEGORIES.find((c) => c.code === code)?.label ?? 'أخرى'
}

export type IssueDiscipline =
  | 'plastering'
  | 'insulation'
  | 'plumbing'
  | 'concrete'
  | 'electrical'
  | 'finishing'
  | 'general'

export const ISSUE_DISCIPLINES: readonly { code: IssueDiscipline; label: string }[] = [
  { code: 'plastering', label: 'اللياسة' },
  { code: 'insulation', label: 'العزل' },
  { code: 'plumbing', label: 'السباكة' },
  { code: 'concrete', label: 'الخرسانة' },
  { code: 'electrical', label: 'الكهرباء' },
  { code: 'finishing', label: 'التشطيبات' },
  { code: 'general', label: 'عام' },
]

export function getIssueDisciplineLabel(code: IssueDiscipline): string {
  return ISSUE_DISCIPLINES.find((d) => d.code === code)?.label ?? 'عام'
}

const BUILTIN_DISCIPLINE_CODES = new Set<string>(ISSUE_DISCIPLINES.map((d) => d.code))
const LESSON_CUSTOM_CATEGORY_RE = /\n?\[\[masajid-cat:([a-zA-Z0-9_-]{1,64})\|([^\]]{1,60})\]\]\s*$/

export function isBuiltinIssueDiscipline(code: string): code is IssueDiscipline {
  return BUILTIN_DISCIPLINE_CODES.has(code)
}

export function encodeLessonCustomCategory(
  preventionTip: string,
  categoryId?: string | null,
  categoryLabel?: string | null,
): string {
  const cleanTip = preventionTip.replace(LESSON_CUSTOM_CATEGORY_RE, '').trimEnd()
  const cid = (categoryId ?? '').trim()
  const clabel = (categoryLabel ?? '').replace(/[\]|[\r\n]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60)
  if (!cid || isBuiltinIssueDiscipline(cid) || !/^[a-zA-Z0-9_-]{1,64}$/.test(cid) || !clabel) {
    return cleanTip
  }
  const suffix = `\n[[masajid-cat:${cid}|${clabel}]]`
  if (cleanTip.length + suffix.length > 5000) {
    return cleanTip.slice(0, 5000 - suffix.length) + suffix
  }
  return cleanTip + suffix
}

export function decodeLessonCustomCategory(
  rawPreventionTip: string,
  fallbackDiscipline: IssueDiscipline,
): { preventionTip: string; categoryId: string; categoryLabel: string } {
  const match = rawPreventionTip.match(LESSON_CUSTOM_CATEGORY_RE)
  if (match?.[1] && match[2]) {
    return {
      preventionTip: rawPreventionTip.slice(0, match.index).trimEnd(),
      categoryId: match[1],
      categoryLabel: match[2].trim(),
    }
  }
  return {
    preventionTip: rawPreventionTip,
    categoryId: fallbackDiscipline,
    categoryLabel: getIssueDisciplineLabel(fallbackDiscipline),
  }
}

export type AllowedDocumentMediaType =
  | 'image/jpeg'
  | 'image/png'
  | 'image/webp'
  | 'application/pdf'
  | 'application/msword'
  | 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  | 'application/vnd.ms-excel'
  | 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'

export const MAX_REFERENCE_FILE_BYTES = 20 * 1024 * 1024

export const ACCEPT_REFERENCE_FILES =
  '.pdf,.doc,.docx,.xls,.xlsx,image/jpeg,image/png,image/webp,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'

export function isImageMediaType(mediaType: string): boolean {
  return mediaType === 'image/jpeg' || mediaType === 'image/png' || mediaType === 'image/webp'
}

export interface NotebookAttachmentRecord {
  id: string
  noteId: string
  projectId: string | null
  mediaType: AllowedDocumentMediaType
  byteSize: number
  originalFilename: string | null
  isImage: boolean
  createdBy: string
  createdAt: string
  canEdit: boolean
  /** Optional local preview URL used in offline/demo mode */
  previewUrl?: string
}

export interface NotebookNoteRecord {
  id: string
  projectId: string | null
  title: string
  body: string
  pinned: boolean
  createdBy: string
  createdByName: string
  createdAt: string
  updatedAt: string
  canEdit: boolean
  attachments: NotebookAttachmentRecord[]
}

export interface ProjectDocumentRecord {
  id: string
  projectId: string
  title: string
  category: DocumentCategory
  notes: string
  pinned: boolean
  mediaType: AllowedDocumentMediaType
  byteSize: number
  originalFilename: string | null
  createdBy: string
  createdByName: string
  createdAt: string
  updatedAt: string
  canEdit: boolean
  /** Optional local preview URL used in offline/demo mode */
  previewUrl?: string
}

export type IssueSourceType = 'manual' | 'daily_visit'
export type IssueStatus = 'open' | 'resolved'

export interface IssuePhotoSummary {
  id: string
  url: string
  originalFilename: string | null
  caption: string | null
}

export interface ProjectIssueRecord {
  id: string
  projectId: string
  sourceType: IssueSourceType
  sourceVisitId: string | null
  sourceVisitOccurredAt: string | null
  discipline: IssueDiscipline
  title: string
  description: string
  status: IssueStatus
  resolutionNotes: string
  resolvedAt: string | null
  resolvedByName: string | null
  photos: IssuePhotoSummary[]
  lessonId: string | null
  createdBy: string
  createdByName: string
  createdAt: string
  updatedAt: string
  canEdit: boolean
}

export interface LessonLearnedRecord {
  id: string
  sourceProjectId: string | null
  sourceProjectName: string
  sourceMosqueName: string
  sourceIssueId: string | null
  discipline: IssueDiscipline
  /** Stable category identifier (built-in discipline code or custom_... id) */
  categoryId?: string
  /** Stored fallback label for historical custom categories */
  categoryLabel?: string
  title: string
  mistakeSummary: string
  preventionTip: string
  createdBy: string
  createdByName: string
  createdAt: string
  updatedAt: string
  canEdit: boolean
}

export interface ProjectWorkspaceSummary {
  notebookCount: number
  documentsCount: number
  openIssuesCount: number
}
