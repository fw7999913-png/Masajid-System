// Pure domain state helpers for V17 41 weighted engineering forms (zero React/DB dependencies).
import {
  computeV17SubmissionProgress,
  getV17FormByCode,
  mapCategoryCodeToPortalStages,
  PORTAL_STAGE_CATEGORIES,
} from '../../../../shared/engineeringFormsCatalog'
import type { AttachmentRecord } from '../../../../shared/field'
import type {
  FormSubmissionPayload,
  FormTemplateSummary,
  PortalStageNumber,
  V17DayEntry,
  V17FormItem,
  V17FormPayload,
  V17FormTemplate,
  V17ItemData,
  V17MatrixData,
} from '../../../../shared/forms'
import { normalizeArabicSearch } from './formsEngine'

export function todaySaudiIsoDate(): string {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Riyadh',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(new Date())
    const y = parts.find((p) => p.type === 'year')?.value ?? '2026'
    const m = parts.find((p) => p.type === 'month')?.value ?? '01'
    const d = parts.find((p) => p.type === 'day')?.value ?? '01'
    return `${y}-${m}-${d}`
  } catch {
    return new Date().toISOString().slice(0, 10)
  }
}

export function formatShortMonthDay(isoDate: string): string {
  if (!isoDate || !/^\d{4}-\d{2}-\d{2}/.test(isoDate)) return isoDate || ''
  return `${isoDate.slice(5, 7)}/${isoDate.slice(8, 10)}`
}

export function formatWeightPercent(weight: number): string {
  return `${weight.toFixed(1)}%`
}

export interface ResolvedTemplateSummary {
  template: FormTemplateSummary
  v17: V17FormTemplate | undefined
  code: string
  title: string
  weight: number
  portalStage: PortalStageNumber
  portalStageName: string
  itemCount: number
  sectionCount: number
  subGroup: string
  layout: 'standard' | 'zone_matrix'
}

export function resolveTemplateSummary(template: FormTemplateSummary): ResolvedTemplateSummary {
  const v17 = getV17FormByCode(template.code)
  const portalStage: PortalStageNumber =
    v17?.portalStage ??
    template.portalStage ??
    (template.categoryCode === 'prep_foundations'
      ? 1
      : template.categoryCode === 'structure_masonry'
        ? 2
        : template.categoryCode === 'mep_insulation'
          ? 3
          : 4)
  const stageDef = PORTAL_STAGE_CATEGORIES.find((s) => s.stage === portalStage) ?? PORTAL_STAGE_CATEGORIES[0]!
  return {
    template,
    v17,
    code: template.code,
    title: v17?.title ?? template.title,
    weight: v17?.weight ?? template.weight ?? 0,
    portalStage,
    portalStageName: v17?.portalStageName ?? template.portalStageName ?? stageDef.label,
    itemCount: v17?.itemCount ?? template.itemCount ?? template.fieldCount,
    sectionCount: v17
      ? v17.layout === 'zone_matrix'
        ? (v17.matrices?.length ?? 0)
        : (v17.sections?.length ?? 0)
      : template.sectionCount,
    subGroup: v17?.subGroup ?? template.subGroup ?? '',
    layout: v17?.layout ?? template.layout ?? 'standard',
  }
}

export type StageFilterValue = 'all' | PortalStageNumber

export function parseInitialStageFilter(stageParam: string | null, categoryParam: string | null): StageFilterValue {
  if (stageParam) {
    const n = Number(stageParam)
    if (n >= 1 && n <= 6 && Number.isInteger(n)) {
      return n as PortalStageNumber
    }
  }
  if (categoryParam) {
    const mapped = mapCategoryCodeToPortalStages(categoryParam)
    if (mapped.length > 0 && mapped[0]) return mapped[0]
  }
  return 'all'
}

export function filterResolvedTemplates(
  items: readonly ResolvedTemplateSummary[],
  options: {
    query: string
    stageFilter: StageFilterValue
    showHidden: boolean
  },
): ResolvedTemplateSummary[] {
  const q = normalizeArabicSearch(options.query)
  return items.filter((item) => {
    if (!options.showHidden && item.template.hiddenInProject) return false
    if (options.stageFilter !== 'all' && item.portalStage !== options.stageFilter) return false
    if (!q) return true
    const haystack = normalizeArabicSearch(
      `${item.code} ${item.template.formNumber} ${item.title} ${item.portalStageName} ${item.subGroup}`,
    )
    return haystack.includes(q)
  })
}

export function createDefaultItemData(item: V17FormItem): V17ItemData {
  const base: V17ItemData = {
    checked: false,
    note: '',
  }
  if (item.itemType === 'multi_day') {
    if (item.dayLabels && item.dayLabels.length > 0) {
      base.days = item.dayLabels.map((lbl, idx) => ({
        id: `fixed_${idx + 1}`,
        label: lbl,
        date: '',
        done: false,
      }))
    } else {
      base.days = []
    }
  }
  if (item.itemType === 'subfields') {
    base.subfields = {}
    if (item.entryRows && item.entryRows > 0 && item.columns && item.columns.length > 0) {
      for (let r = 0; r < item.entryRows; r++) {
        base.subfields[`r${r}_c0`] = String(r + 1)
      }
    }
  }
  return base
}

/**
 * Safely builds a complete V17FormPayload from an existing FormSubmissionPayload,
 * gracefully handling null, empty, partial, or legacy `contexts`-only payloads without crashing.
 */
export function initializeV17Payload(
  form: V17FormTemplate,
  existingPayload?: FormSubmissionPayload | null,
  defaults?: {
    supervisorName?: string
    visitDate?: string
    projectCode?: string
    managerName?: string
  },
): V17FormPayload {
  const rawV17 = existingPayload?.v17
  const out: V17FormPayload = {
    schemaVersion: 17,
    stageNumber: rawV17?.stageNumber ?? (form.hasStageNumberField ? '1' : ''),
    visitDate: rawV17?.visitDate ?? defaults?.visitDate ?? todaySaudiIsoDate(),
    projectCode: rawV17?.projectCode ?? defaults?.projectCode ?? '',
    supervisorName: rawV17?.supervisorName ?? defaults?.supervisorName ?? '',
    managerName: rawV17?.managerName ?? defaults?.managerName ?? '',
    photoDensity: rawV17?.photoDensity === 16 ? 16 : 12,
  }

  if (form.layout === 'zone_matrix') {
    const matrices: Record<string, V17MatrixData> = {}
    for (const m of form.matrices ?? []) {
      const savedCells = rawV17?.matrices?.[String(m.matrixIndex)]?.cells
      matrices[String(m.matrixIndex)] = {
        cells: savedCells && typeof savedCells === 'object' ? { ...savedCells } : {},
      }
    }
    out.matrices = matrices
    const fixedCount = form.fixedNotes?.length ?? 0
    out.fixedNotesChecked = Array.from({ length: fixedCount }, (_, i) =>
      Boolean(rawV17?.fixedNotesChecked?.[i]),
    )
    return out
  }

  // Standard layout: collect legacy values as soft fallback only when payload.v17 is absent
  const legacyStatuses: boolean[] = []
  if (!rawV17 && existingPayload?.contexts && typeof existingPayload.contexts === 'object') {
    for (const instances of Object.values(existingPayload.contexts)) {
      if (!Array.isArray(instances)) continue
      for (const inst of instances) {
        if (!inst || typeof inst.values !== 'object' || !inst.values) continue
        for (const val of Object.values(inst.values)) {
          if (val === 'done' || val === true) legacyStatuses.push(true)
        }
      }
    }
  }

  const items: Record<string, V17ItemData> = {}
  let legacyCursor = 0
  for (const sec of form.sections ?? []) {
    for (const item of sec.items) {
      const key = String(item.number)
      const saved = rawV17?.items?.[key]
      const def = createDefaultItemData(item)

      if (saved && typeof saved === 'object') {
        const merged: V17ItemData = {
          checked: Boolean(saved.checked),
          note: typeof saved.note === 'string' ? saved.note : '',
        }
        if (item.itemType === 'multi_day') {
          if (Array.isArray(saved.days) && saved.days.length > 0) {
            merged.days = saved.days.map((d, idx) => ({
              id: typeof d?.id === 'string' && d.id ? d.id : `d_${idx + 1}`,
              label: typeof d?.label === 'string' ? d.label : `يوم ${idx + 1}`,
              date: typeof d?.date === 'string' ? d.date : '',
              done: d?.done !== false,
            }))
          } else {
            merged.days = def.days ?? []
          }
        }
        if (item.itemType === 'subfields') {
          merged.subfields = {
            ...(def.subfields ?? {}),
            ...(saved.subfields && typeof saved.subfields === 'object' ? saved.subfields : {}),
          }
        }
        items[key] = merged
      } else {
        if (!rawV17 && legacyCursor < legacyStatuses.length) {
          def.checked = true
          legacyCursor += 1
        }
        items[key] = def
      }
    }
  }

  out.items = items
  return out
}

export function getMultiDaySummary(item: V17FormItem, data: V17ItemData | undefined): {
  recordedCount: number
  totalFixed: number
  isCompleted: boolean
  datesSummary: string
  statusText: string
  tone: 'neutral' | 'amber' | 'done'
} {
  const days = data?.days ?? []
  const isFixed = Boolean(item.dayLabels && item.dayLabels.length > 0)
  const doneDays = days.filter((d) => d.done)
  const recordedCount = doneDays.length
  const totalFixed = isFixed ? (item.dayLabels?.length ?? 0) : 0
  const isCompleted = Boolean(data?.checked)

  const shortDates = doneDays
    .map((d) => (d.date ? formatShortMonthDay(d.date) : d.label))
    .filter(Boolean)
  const datesSummary = shortDates.join('، ')

  if (isCompleted) {
    return {
      recordedCount,
      totalFixed,
      isCompleted: true,
      datesSummary,
      statusText:
        recordedCount > 0
          ? `مكتمل • ${recordedCount} ${recordedCount === 1 ? 'يوم' : 'أيام'}`
          : 'مكتمل ومعتمد',
      tone: 'done',
    }
  }
  if (recordedCount > 0) {
    return {
      recordedCount,
      totalFixed,
      isCompleted: false,
      datesSummary,
      statusText: isFixed
        ? `جاري المتابعة • ${recordedCount} / ${totalFixed}`
        : `جاري المتابعة • ${recordedCount} ${recordedCount === 1 ? 'يوم' : 'أيام'}`,
      tone: 'amber',
    }
  }
  return {
    recordedCount: 0,
    totalFixed,
    isCompleted: false,
    datesSummary: '',
    statusText: 'لم يبدأ بعد',
    tone: 'neutral',
  }
}

export function addFlexibleDay(existingDays: readonly V17DayEntry[] | undefined, date?: string): V17DayEntry[] {
  const list = existingDays ? [...existingDays] : []
  const nextNum = list.length + 1
  return [
    ...list,
    {
      id: `day_${Date.now()}_${nextNum}`,
      label: `يوم ${nextNum}`,
      date: date ?? todaySaudiIsoDate(),
      done: true,
    },
  ]
}

export function toggleFixedDay(
  existingDays: readonly V17DayEntry[] | undefined,
  dayId: string,
): V17DayEntry[] {
  const list = existingDays ? [...existingDays] : []
  const today = todaySaudiIsoDate()
  return list.map((d) => {
    if (d.id !== dayId) return d
    const nextDone = !d.done
    return {
      ...d,
      done: nextDone,
      date: nextDone ? (d.date || today) : '',
    }
  })
}

export function removeDayEntry(
  existingDays: readonly V17DayEntry[] | undefined,
  dayId: string,
): V17DayEntry[] {
  return (existingDays ?? []).filter((d) => d.id !== dayId)
}

export interface IndexedPdfPhoto {
  /** 1-based sequential index for ص1, ص2... */
  photoIndex: number
  codeLabel: string
  itemNumber: number | null
  itemBadge: string
  caption: string
  dateLabel: string
  imageUrl: string
  attachmentId?: string
  isPending: boolean
}

export function itemAttachmentFieldKey(itemNumber: number): string {
  return `item_${itemNumber}`
}

export function parseItemNumberFromFieldKey(fieldKey: string | null | undefined): number | null {
  if (!fieldKey) return null
  const match = /^item_(\d+)$/.exec(fieldKey)
  if (!match || !match[1]) return null
  const num = Number(match[1])
  return Number.isFinite(num) && num > 0 ? num : null
}

/**
 * Indexes all uploaded attachments and locally queued pending photos into sequential ص1, ص2... entries
 * ordered by item number, for cross-linking inside the A4 table and compact photo appendix.
 */
export function buildIndexedPdfPhotos(options: {
  form: V17FormTemplate
  attachments: readonly AttachmentRecord[]
  pendingByItem: Readonly<Record<string, ReadonlyArray<{ file: File; previewUrl: string }>>>
  pendingGeneral: ReadonlyArray<{ file: File; previewUrl: string }>
}): {
  allPhotos: IndexedPdfPhoto[]
  byItemNumber: Map<number, IndexedPdfPhoto[]>
  generalPhotos: IndexedPdfPhoto[]
} {
  const itemTextMap = new Map<number, string>()
  for (const sec of options.form.sections ?? []) {
    for (const it of sec.items) itemTextMap.set(it.number, it.text)
  }

  interface RawPhoto {
    itemNumber: number | null
    caption: string
    dateLabel: string
    imageUrl: string
    attachmentId?: string
    isPending: boolean
    sortOrder: number
  }

  const raw: RawPhoto[] = []
  let seq = 0

  for (const att of options.attachments) {
    const itemNum = parseItemNumberFromFieldKey(att.formFieldKey)
    const fallbackTitle = itemNum ? (itemTextMap.get(itemNum) ?? `توثيق بند ${itemNum}`) : 'توثيق عام للاستمارة'
    raw.push({
      itemNumber: itemNum,
      caption: att.caption?.trim() || fallbackTitle,
      dateLabel: att.createdAt ? att.createdAt.slice(0, 10) : todaySaudiIsoDate(),
      imageUrl: `/api/attachments/${encodeURIComponent(att.id)}/content`,
      attachmentId: att.id,
      isPending: false,
      sortOrder: seq++,
    })
  }

  for (const [key, files] of Object.entries(options.pendingByItem)) {
    const itemNum = parseItemNumberFromFieldKey(key)
    const fallbackTitle = itemNum ? (itemTextMap.get(itemNum) ?? `توثيق بند ${itemNum}`) : 'توثيق عام للاستمارة'
    for (const f of files) {
      raw.push({
        itemNumber: itemNum,
        caption: fallbackTitle,
        dateLabel: todaySaudiIsoDate(),
        imageUrl: f.previewUrl,
        isPending: true,
        sortOrder: seq++,
      })
    }
  }

  for (const f of options.pendingGeneral) {
    raw.push({
      itemNumber: null,
      caption: 'توثيق عام للاستمارة',
      dateLabel: todaySaudiIsoDate(),
      imageUrl: f.previewUrl,
      isPending: true,
      sortOrder: seq++,
    })
  }

  // Order by itemNumber ascending (null / general photos last), preserving upload order within each item
  raw.sort((a, b) => {
    const an = a.itemNumber ?? Number.MAX_SAFE_INTEGER
    const bn = b.itemNumber ?? Number.MAX_SAFE_INTEGER
    if (an !== bn) return an - bn
    return a.sortOrder - b.sortOrder
  })

  const allPhotos: IndexedPdfPhoto[] = []
  const byItemNumber = new Map<number, IndexedPdfPhoto[]>()
  const generalPhotos: IndexedPdfPhoto[] = []

  raw.forEach((entry, idx) => {
    const photoIndex = idx + 1
    const indexed: IndexedPdfPhoto = {
      photoIndex,
      codeLabel: `ص${photoIndex}`,
      itemNumber: entry.itemNumber,
      itemBadge: entry.itemNumber !== null ? `بند ${entry.itemNumber}` : 'عام',
      caption: entry.caption,
      dateLabel: entry.dateLabel,
      imageUrl: entry.imageUrl,
      attachmentId: entry.attachmentId,
      isPending: entry.isPending,
    }
    allPhotos.push(indexed)
    if (entry.itemNumber !== null) {
      const list = byItemNumber.get(entry.itemNumber) ?? []
      list.push(indexed)
      byItemNumber.set(entry.itemNumber, list)
    } else {
      generalPhotos.push(indexed)
    }
  })

  return { allPhotos, byItemNumber, generalPhotos }
}

export function computeLiveProgress(form: V17FormTemplate, v17: V17FormPayload) {
  return computeV17SubmissionProgress(form, { v17 })
}
