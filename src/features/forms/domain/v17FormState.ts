// Pure domain state helpers for V17 41 weighted engineering forms (multi-batch, photos, Rafid log).
import {
  computeV17SubmissionProgress,
  getV17FormByCode,
  isDefaultMultiBatchForm,
  mapCategoryCodeToPortalStages,
  PORTAL_STAGE_CATEGORIES,
  summarizeV17Batches,
} from '../../../../shared/engineeringFormsCatalog'
import type { AttachmentRecord } from '../../../../shared/field'
import type {
  FormSubmissionPayload,
  FormSubmissionStatus,
  FormTemplateSummary,
  PortalStageNumber,
  V17BatchRecord,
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

export function formatSlashDate(isoDate: string): string {
  if (!isoDate || !/^\d{4}-\d{2}-\d{2}/.test(isoDate)) return isoDate || '—'
  return `${isoDate.slice(0, 4)}/${isoDate.slice(5, 7)}/${isoDate.slice(8, 10)}`
}

export function formatWeightPercent(weight: number): string {
  return `${weight.toFixed(1)}%`
}

export function extractShortItemLabel(title: string): string {
  return title
    .replace(/^متابعة\s+أعمال\s+/, '')
    .replace(/^متابعة\s+/, '')
    .trim() || title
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
  defaultMultiBatch: boolean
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
    defaultMultiBatch: isDefaultMultiBatchForm(template.code),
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

function buildDefaultItemsMap(
  form: V17FormTemplate,
  savedItems?: Record<string, V17ItemData>,
  legacyStatuses?: readonly boolean[],
): Record<string, V17ItemData> {
  const items: Record<string, V17ItemData> = {}
  let legacyCursor = 0
  for (const sec of form.sections ?? []) {
    for (const item of sec.items) {
      const key = String(item.number)
      const saved = savedItems?.[key]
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
        if (legacyStatuses && legacyCursor < legacyStatuses.length) {
          def.checked = true
          legacyCursor += 1
        }
        items[key] = def
      }
    }
  }
  return items
}

function buildDefaultMatricesMap(
  form: V17FormTemplate,
  savedMatrices?: Record<string, V17MatrixData>,
): Record<string, V17MatrixData> {
  const matrices: Record<string, V17MatrixData> = {}
  for (const m of form.matrices ?? []) {
    const savedCells = savedMatrices?.[String(m.matrixIndex)]?.cells
    matrices[String(m.matrixIndex)] = {
      cells: savedCells && typeof savedCells === 'object' ? { ...savedCells } : {},
    }
  }
  return matrices
}

export function createFreshBatch(
  form: V17FormTemplate,
  options: {
    id: string
    name: string
    date?: string
    description?: string
    supervisorName?: string
    status?: 'in_progress' | 'completed'
  },
): V17BatchRecord {
  const batch: V17BatchRecord = {
    id: options.id,
    name: options.name.trim() || 'الدفعة 1',
    date: options.date || todaySaudiIsoDate(),
    ...(options.description?.trim() ? { description: options.description.trim() } : {}),
    ...(options.supervisorName?.trim() ? { supervisorName: options.supervisorName.trim() } : {}),
    status: options.status ?? 'in_progress',
  }
  if (form.layout === 'zone_matrix') {
    batch.matrices = buildDefaultMatricesMap(form)
    batch.fixedNotesChecked = (form.fixedNotes ?? []).map(() => false)
  } else {
    batch.items = buildDefaultItemsMap(form)
  }
  return batch
}

export function nextBatchId(existingBatches: readonly V17BatchRecord[]): string {
  const used = new Set(existingBatches.map((b) => b.id))
  let seq = existingBatches.length + 1
  while (used.has(`batch_${seq}`)) seq += 1
  return `batch_${seq}`
}

/**
 * Safely builds a complete V17FormPayload with normalized `batches` array.
 * Backward compatible: any previously saved submission without `batches` automatically becomes "الدفعة 1".
 */
export function initializeV17Payload(
  form: V17FormTemplate,
  existingPayload?: FormSubmissionPayload | null,
  defaults?: {
    supervisorName?: string
    visitDate?: string
    projectCode?: string
    managerName?: string
    submissionStatus?: FormSubmissionStatus
  },
): V17FormPayload {
  const rawV17 = existingPayload?.v17
  const defaultDate = rawV17?.visitDate ?? defaults?.visitDate ?? todaySaudiIsoDate()
  const defaultSupervisor = rawV17?.supervisorName ?? defaults?.supervisorName ?? ''

  const out: V17FormPayload = {
    schemaVersion: 17,
    stageNumber: rawV17?.stageNumber ?? (form.hasStageNumberField ? '1' : ''),
    visitDate: defaultDate,
    projectCode: rawV17?.projectCode ?? defaults?.projectCode ?? '',
    supervisorName: defaultSupervisor,
    managerName: rawV17?.managerName ?? defaults?.managerName ?? '',
    photoDensity: rawV17?.photoDensity === 16 ? 16 : 12,
  }

  // Extract soft fallback from legacy `contexts` only when no V17 data exists at all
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

  let batches: V17BatchRecord[]
  if (Array.isArray(rawV17?.batches) && rawV17.batches.length > 0) {
    batches = rawV17.batches.map((b, idx) => {
      const normalized: V17BatchRecord = {
        id: b.id || `batch_${idx + 1}`,
        name: b.name?.trim() || `الدفعة ${idx + 1}`,
        date: b.date || defaultDate,
        ...(b.description?.trim() ? { description: b.description.trim() } : {}),
        ...(b.supervisorName?.trim()
          ? { supervisorName: b.supervisorName.trim() }
          : defaultSupervisor
            ? { supervisorName: defaultSupervisor }
            : {}),
        status: b.status === 'completed' ? 'completed' : 'in_progress',
        ...(b.generalNotes ? { generalNotes: b.generalNotes } : {}),
        ...(b.photoCaptions ? { photoCaptions: { ...b.photoCaptions } } : {}),
      }
      if (form.layout === 'zone_matrix') {
        normalized.matrices = buildDefaultMatricesMap(form, b.matrices)
        normalized.fixedNotesChecked = Array.from(
          { length: form.fixedNotes?.length ?? 0 },
          (_, i) => Boolean(b.fixedNotesChecked?.[i]),
        )
      } else {
        normalized.items = buildDefaultItemsMap(form, b.items)
      }
      return normalized
    })
  } else {
    // Legacy/pre-batch submission -> seamlessly becomes Batch 1
    const firstBatch: V17BatchRecord = {
      id: 'batch_1',
      name: 'الدفعة 1',
      date: defaultDate,
      ...(defaultSupervisor ? { supervisorName: defaultSupervisor } : {}),
      status: defaults?.submissionStatus === 'completed' ? 'completed' : 'in_progress',
    }
    if (form.layout === 'zone_matrix') {
      firstBatch.matrices = buildDefaultMatricesMap(form, rawV17?.matrices)
      firstBatch.fixedNotesChecked = Array.from(
        { length: form.fixedNotes?.length ?? 0 },
        (_, i) => Boolean(rawV17?.fixedNotesChecked?.[i]),
      )
    } else {
      firstBatch.items = buildDefaultItemsMap(
        form,
        rawV17?.items,
        !rawV17 ? legacyStatuses : undefined,
      )
    }
    batches = [firstBatch]
  }

  const activeBatchId =
    rawV17?.activeBatchId && batches.some((b) => b.id === rawV17.activeBatchId)
      ? rawV17.activeBatchId
      : batches[batches.length - 1]!.id

  const activeBatch = batches.find((b) => b.id === activeBatchId) ?? batches[0]!
  const isMulti = isDefaultMultiBatchForm(form.code) || batches.length > 1
  const itemClosed =
    typeof rawV17?.itemClosed === 'boolean'
      ? rawV17.itemClosed
      : isMulti
        ? !rawV17?.batches && defaults?.submissionStatus === 'completed'
        : defaults?.submissionStatus === 'completed' || activeBatch.status === 'completed'

  if (rawV17?.customization) out.customization = rawV17.customization
  out.batches = batches
  out.activeBatchId = activeBatch.id
  out.itemClosed = itemClosed

  // Mirror active batch into flat fields for safe backward compatibility
  if (form.layout === 'zone_matrix') {
    out.matrices = activeBatch.matrices
    out.fixedNotesChecked = activeBatch.fixedNotesChecked
  } else {
    out.items = activeBatch.items
  }

  return out
}

export function getActiveBatch(v17: V17FormPayload): V17BatchRecord | undefined {
  const batches = v17.batches ?? []
  if (batches.length === 0) return undefined
  return batches.find((b) => b.id === v17.activeBatchId) ?? batches[batches.length - 1]
}

export function syncFlatMirrorsFromActiveBatch(
  form: V17FormTemplate,
  v17: V17FormPayload,
): V17FormPayload {
  const active = getActiveBatch(v17)
  if (!active) return v17
  if (form.layout === 'zone_matrix') {
    return {
      ...v17,
      matrices: active.matrices,
      fixedNotesChecked: active.fixedNotesChecked,
    }
  }
  return {
    ...v17,
    items: active.items,
  }
}

export function computeBatchProgress(
  form: V17FormTemplate,
  batch: V17BatchRecord | undefined,
): { completedItems: number; totalItems: number; percent: number } {
  if (!batch) return { completedItems: 0, totalItems: form.itemCount, percent: 0 }
  return computeV17SubmissionProgress(form, {
    v17: {
      schemaVersion: 17,
      items: batch.items,
      matrices: batch.matrices,
    },
  })
}

export function getBatchOverview(
  form: V17FormTemplate,
  v17: V17FormPayload,
  submissionStatus?: FormSubmissionStatus,
) {
  return summarizeV17Batches(form.code, { v17 }, submissionStatus)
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
        ? `سجل أيام الرش (${totalFixed} أيام قياسية + إضافي): ${recordedCount} يوم مسجّل`
        : `جاري المتابعة • ${recordedCount} ${recordedCount === 1 ? 'يوم' : 'أيام'}`,
      tone: 'amber',
    }
  }
  return {
    recordedCount: 0,
    totalFixed,
    isCompleted: false,
    datesSummary: '',
    statusText: isFixed
      ? `سجل أيام الرش (${totalFixed} أيام قياسية + إضافي): 0 يوم مسجّل`
      : 'لم يبدأ بعد',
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
  /** 1-based sequential index for ص1, ص2... scoped per active batch */
  photoIndex: number
  codeLabel: string
  itemNumber: number | null
  itemBadge: string
  caption: string
  customCaption: string
  dateLabel: string
  imageUrl: string
  attachmentId?: string
  pendingId?: string
  batchId: string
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
 * Backward compatibility rule: any attachment saved without a batch formContextKey
 * (null / empty / 'default') automatically belongs to Batch 1 (`firstBatchId`).
 */
export function attachmentBelongsToBatch(
  formContextKey: string | null | undefined,
  targetBatchId: string,
  firstBatchId: string,
): boolean {
  const ctx = formContextKey?.trim() ?? ''
  if (!ctx || ctx === 'default') {
    return targetBatchId === firstBatchId
  }
  return ctx === targetBatchId
}

export interface PendingPhotoEntry {
  id: string
  file: File
  previewUrl: string
  batchId: string
  itemNumber: number | null
  caption: string
}

/**
 * Indexes all uploaded attachments and locally queued pending photos belonging to `activeBatchId`
 * into sequential ص1, ص2... entries ordered by item number.
 */
export function buildIndexedPdfPhotos(options: {
  form: V17FormTemplate
  attachments: readonly AttachmentRecord[]
  pendingPhotos: readonly PendingPhotoEntry[]
  activeBatchId: string
  firstBatchId: string
  captionOverrides?: Readonly<Record<string, string>>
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
    customCaption: string
    dateLabel: string
    imageUrl: string
    attachmentId?: string
    pendingId?: string
    batchId: string
    isPending: boolean
    sortOrder: number
  }

  const raw: RawPhoto[] = []
  let seq = 0

  for (const att of options.attachments) {
    if (!attachmentBelongsToBatch(att.formContextKey, options.activeBatchId, options.firstBatchId)) {
      continue
    }
    const itemNum = parseItemNumberFromFieldKey(att.formFieldKey)
    const fallbackTitle = itemNum ? (itemTextMap.get(itemNum) ?? `توثيق بند ${itemNum}`) : 'توثيق عام للاستمارة'
    const customCaption = options.captionOverrides?.[att.id]?.trim() || att.caption?.trim() || ''
    raw.push({
      itemNumber: itemNum,
      caption: customCaption || fallbackTitle,
      customCaption,
      dateLabel: att.createdAt ? att.createdAt.slice(0, 10) : todaySaudiIsoDate(),
      imageUrl: `/api/attachments/${encodeURIComponent(att.id)}/content`,
      attachmentId: att.id,
      batchId: options.activeBatchId,
      isPending: false,
      sortOrder: seq++,
    })
  }

  for (const p of options.pendingPhotos) {
    if (p.batchId !== options.activeBatchId) continue
    const fallbackTitle =
      p.itemNumber !== null ? (itemTextMap.get(p.itemNumber) ?? `توثيق بند ${p.itemNumber}`) : 'توثيق عام للاستمارة'
    const customCaption = p.caption.trim()
    raw.push({
      itemNumber: p.itemNumber,
      caption: customCaption || fallbackTitle,
      customCaption,
      dateLabel: todaySaudiIsoDate(),
      imageUrl: p.previewUrl,
      pendingId: p.id,
      batchId: p.batchId,
      isPending: true,
      sortOrder: seq++,
    })
  }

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
      customCaption: entry.customCaption,
      dateLabel: entry.dateLabel,
      imageUrl: entry.imageUrl,
      attachmentId: entry.attachmentId,
      pendingId: entry.pendingId,
      batchId: entry.batchId,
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

function formatSubfieldsInline(item: V17FormItem, subfields: Record<string, string> | undefined): string {
  if (!subfields || !item.columns || item.columns.length === 0) return ''
  const parts: string[] = []
  if (item.subRows && item.subRows.length > 0) {
    item.subRows.forEach((rowLabel, ri) => {
      const vals = item.columns!
        .map((col, ci) => {
          const v = subfields[`r${ri}_c${ci}`]?.trim()
          return v ? `${col}: ${v}` : ''
        })
        .filter(Boolean)
      if (vals.length > 0) parts.push(`${rowLabel} (${vals.join('، ')})`)
    })
  } else if (item.entryRows && item.entryRows > 0) {
    for (let ri = 0; ri < item.entryRows; ri++) {
      const vals = item.columns
        .map((col, ci) => {
          const v = subfields[`r${ri}_c${ci}`]?.trim()
          return v ? `${col}: ${v}` : ''
        })
        .filter(Boolean)
      if (vals.length > 1) parts.push(vals.join(' | '))
    }
  } else {
    item.columns.forEach((col, ci) => {
      const v = subfields[`r0_c${ci}`]?.trim()
      if (v) parts.push(`${col}: ${v}`)
    })
  }
  return parts.join(' — ')
}

function buildRafidSectionForBatch(
  form: V17FormTemplate,
  batch: V17BatchRecord,
  showBatchHeading: boolean,
): string {
  const lines: string[] = []
  const batchDate = batch.date ? formatSlashDate(batch.date) : ''
  const statusTxt = batch.status === 'completed' ? 'مكتملة' : 'جارية'

  if (showBatchHeading) {
    const meta = [
      batch.name,
      batch.description ? `(${batch.description})` : '',
      batchDate ? `بتاريخ ${batchDate}` : '',
      `— الحالة: ${statusTxt}`,
    ]
      .filter(Boolean)
      .join(' ')
    lines.push(`■ ${meta}`)
  } else if (batchDate || batch.description) {
    const meta = [
      batch.description ? `النطاق/الكمية: ${batch.description}` : '',
      batchDate ? `التاريخ: ${batchDate}` : '',
      `الحالة: ${statusTxt}`,
    ]
      .filter(Boolean)
      .join(' | ')
    lines.push(meta)
  }

  if (form.layout === 'zone_matrix') {
    const progress = computeBatchProgress(form, batch)
    lines.push(`• تم فحص وتوثيق ${progress.completedItems} من ${progress.totalItems} منطقة في مصفوفة اللياسة.`)
    for (const m of form.matrices ?? []) {
      const cells = batch.matrices?.[String(m.matrixIndex)]?.cells ?? {}
      const noteColIdx = m.columns.findIndex((c) => c.trim() === 'الملاحظات')
      if (noteColIdx >= 0) {
        m.zones.forEach((z, zi) => {
          const note = cells[`${zi}_${noteColIdx}`]
          if (typeof note === 'string' && note.trim()) {
            lines.push(`  - ${z}: ${note.trim()}`)
          }
        })
      }
    }
    return lines.join('\n')
  }

  const curingLines: string[] = []
  const doneLines: string[] = []
  const noteLines: string[] = []

  for (const sec of form.sections ?? []) {
    for (const item of sec.items) {
      const data = batch.items?.[String(item.number)]
      if (!data) continue

      if (item.itemType === 'multi_day') {
        const recordedDays = (data.days ?? []).filter((d) => d.done)
        for (const day of recordedDays) {
          if (day.date) {
            curingLines.push(`• تم متابعة الرش مرتين باليوم بتاريخ ${formatSlashDate(day.date)} (${item.text} — ${day.label}).`)
          } else {
            curingLines.push(`• تم متابعة الرش مرتين باليوم (${item.text} — ${day.label}).`)
          }
        }
      }

      const subSummary = item.itemType === 'subfields' ? formatSubfieldsInline(item, data.subfields) : ''
      const cleanNote = data.note?.trim() ?? ''

      if (data.checked) {
        const extra = [subSummary, cleanNote].filter(Boolean).join(' — ')
        doneLines.push(`• ${item.text}${extra ? ` (${extra})` : ''}.`)
      } else if (cleanNote || subSummary) {
        const extra = [subSummary, cleanNote].filter(Boolean).join(' — ')
        noteLines.push(`• [قيد المتابعة] ${item.text}: ${extra}.`)
      }
    }
  }

  if (doneLines.length > 0) {
    lines.push('الأعمال والبنود المنجزة:')
    lines.push(...doneLines)
  }
  if (curingLines.length > 0) {
    lines.push('متابعة الرش والمعالجة:')
    lines.push(...curingLines)
  }
  if (noteLines.length > 0) {
    lines.push('ملاحظات قيد المتابعة:')
    lines.push(...noteLines)
  }
  if (batch.generalNotes?.trim()) {
    lines.push(`ملاحظات عامة: ${batch.generalNotes.trim()}`)
  }
  if (doneLines.length === 0 && curingLines.length === 0 && noteLines.length === 0) {
    lines.push('• لم تُسجّل بنود منجزة في هذه الدفعة بعد.')
  }

  return lines.join('\n')
}

export function generateRafidLogText(options: {
  mosqueName: string
  form: V17FormTemplate
  v17: V17FormPayload
  scope: 'active' | 'all'
}): string {
  const batches = options.v17.batches ?? []
  const active = getActiveBatch(options.v17)
  const targetBatches = options.scope === 'all' ? batches : active ? [active] : []

  const headerLines = [
    `المشروع: ${options.mosqueName}`,
    `البند: ${options.form.code} — ${options.form.title} (${options.form.portalStageName})`,
  ]
  if (options.v17.supervisorName?.trim()) {
    headerLines.push(`المشرف الميداني: ${options.v17.supervisorName.trim()}`)
  }

  const showBatchHeading = options.scope === 'all' || batches.length > 1
  const sections = targetBatches.map((b) =>
    buildRafidSectionForBatch(options.form, b, showBatchHeading),
  )

  return [...headerLines, '', ...sections.join('\n\n').split('\n')].join('\n').trim()
}
