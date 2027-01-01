// Pure, zero-dependency shared domain logic for the Rafid Sorting Station & Multi-Visit Exports.
// Used identically by both the browser UI and Node.js server endpoints (ZIP & A4 PDF).
import type {
  CameraZoomLevel,
  DailyVisitV2Payload,
} from './dailyVisit.ts'
import type {
  AttachmentRecord,
  InternalResolutionStatus,
  SortStatus,
  VisitRecord,
} from './field.ts'

const DAILY_VISIT_V2_PREFIX = 'MASAJID_DAILY_V2:'
const CONTRACTOR_DEFECTS_SECTION_ID = 'contractor_defects'
const QUICK_SHOTS_SECTION_ID = 'quick_shots'

const BUILTIN_SECTION_LABELS: ReadonlyArray<{ readonly id: string; readonly label: string; readonly isInternal?: boolean }> = [
  { id: 'plastering', label: 'اللياسة' },
  { id: 'clay_boards', label: 'ألواح الطين' },
  { id: 'electrical', label: 'أعمال الكهرباء' },
  { id: 'insulation', label: 'أعمال العزل' },
  { id: 'curing', label: 'أعمال الرش' },
  { id: 'structure', label: 'الهيكل والخرسانة' },
  { id: 'plumbing', label: 'السباكة' },
  { id: 'finishing', label: 'التشطيبات' },
  { id: CONTRACTOR_DEFECTS_SECTION_ID, label: 'عيوب المقاول (داخلي)', isInternal: true },
]

export type SharedPhotoMode = 'duplicate' | 'primary_only'

export interface ResolvedPhotoItem {
  attachment: AttachmentRecord
  visit: VisitRecord
  visitDateYmd: string
  visitReason: string
  sections: string[]
  primarySection: string | null
  isInternal: boolean
  isStarred: boolean
  isExcluded: boolean
  sortStatus: SortStatus
  internalStatus: InternalResolutionStatus
  zoom?: CameraZoomLevel
  capturedAt?: string
  voiceNote?: string
}

export interface VisitSortingSummary {
  visit: VisitRecord
  visitDateYmd: string
  visitReason: string
  rafidExported: boolean
  rafidExportedAt: string | null
  internalStatus: InternalResolutionStatus
  photos: ResolvedPhotoItem[]
  pendingCount: number
  readyForRafidCount: number
  internalCount: number
  excludedCount: number
  sectionLabels: Array<{ id: string; label: string; count: number }>
  sectionNotes: Record<string, string>
  internalNote: string
  internalFollowUpNote: string
}

export interface RafidExportFolderPlan {
  sectionId: string
  sectionLabel: string
  folderName: string
  photos: Array<{
    photo: ResolvedPhotoItem
    fileName: string
  }>
  mergedNotes: string[]
}

export interface RafidBasketPlan {
  selectedVisitIds: string[]
  dateRangeLabel: string
  totalExportFiles: number
  uniqueExportPhotos: number
  pendingUnsortedCount: number
  internalExcludedCount: number
  manualExcludedCount: number
  starredAvailableCount: number
  folders: RafidExportFolderPlan[]
  mergedSummaryText: string
}

export function formatSaudiYmd(isoOrDate: string): string {
  if (!isoOrDate) return '2026-01-01'
  try {
    const d = new Date(isoOrDate)
    if (Number.isNaN(d.getTime())) {
      const m = /^(\d{4}-\d{2}-\d{2})/.exec(isoOrDate)
      return m ? m[1]! : '2026-01-01'
    }
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Riyadh',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(d)
  } catch {
    return isoOrDate.slice(0, 10) || '2026-01-01'
  }
}

export function sanitizeFolderOrFileSegment(name: string): string {
  return (
    name
      .replace(/[\\/:*?"<>|]+/g, ' ')
      .replace(/\s+/g, '_')
      .replace(/^_+|_+$/g, '') || 'قسم'
  )
}

export function parseDailyPayloadRaw(followUpActions: string | null | undefined): Partial<DailyVisitV2Payload> | null {
  const raw = followUpActions?.trim() ?? ''
  if (!raw.startsWith(DAILY_VISIT_V2_PREFIX)) return null
  try {
    return JSON.parse(raw.slice(DAILY_VISIT_V2_PREFIX.length)) as Partial<DailyVisitV2Payload>
  } catch {
    return null
  }
}

export function resolveSectionLabel(
  sectionId: string,
  customLabelMap?: ReadonlyMap<string, string>,
): string {
  if (sectionId === CONTRACTOR_DEFECTS_SECTION_ID) return 'داخلي'
  if (sectionId === QUICK_SHOTS_SECTION_ID) return 'لقطات سريعة'
  const custom = customLabelMap?.get(sectionId)
  if (custom) return custom
  const preset = BUILTIN_SECTION_LABELS.find((s) => s.id === sectionId)
  if (preset) return preset.label
  return sectionId
}

export function isPhotoUnsorted(sections: readonly string[], explicitStatus?: SortStatus): boolean {
  const real = sections.filter((s) => s && s !== QUICK_SHOTS_SECTION_ID)
  if (real.length === 0) return true
  if (explicitStatus === 'pending') return true
  return false
}

/**
 * Pure cumulative section merge helper (used by both single Focus Mode and Grid Mode Bulk Update).
 * Adding new sections NEVER wipes existing real sections, automatically strips `quick_shots`
 * once a real section is assigned, and maintains a valid `primarySection` and `sortStatus`.
 */
export function computeUpdatedPhotoSorting(
  current: {
    sections: readonly string[]
    primarySection: string | null
    isStarred: boolean
    isExcluded: boolean
    sortStatus: SortStatus
    internalStatus: InternalResolutionStatus
  },
  patch: {
    sections?: readonly string[]
    addSections?: readonly string[]
    removeSections?: readonly string[]
    primarySection?: string | null
    isStarred?: boolean
    isExcluded?: boolean
    sortStatus?: SortStatus
    internalStatus?: InternalResolutionStatus
  },
): {
  sections: string[]
  primarySection: string | null
  isStarred: boolean
  isExcluded: boolean
  sortStatus: SortStatus
  internalStatus: InternalResolutionStatus
} {
  let nextSections: string[]
  if (patch.sections !== undefined) {
    nextSections = Array.from(new Set(patch.sections.map((s) => s.trim()).filter(Boolean)))
  } else {
    const merged = new Set(current.sections.map((s) => s.trim()).filter(Boolean))
    for (const s of patch.addSections ?? []) {
      const clean = s.trim()
      if (clean) merged.add(clean)
    }
    for (const s of patch.removeSections ?? []) {
      merged.delete(s.trim())
    }
    nextSections = Array.from(merged)
  }

  // If any concrete section (other than quick_shots) is assigned, drop quick_shots automatically
  const nonQuick = nextSections.filter((s) => s !== QUICK_SHOTS_SECTION_ID)
  if (nonQuick.length > 0 && nextSections.includes(QUICK_SHOTS_SECTION_ID)) {
    nextSections = nonQuick
  }

  // Keep primarySection valid (must belong to nextSections when available)
  let nextPrimary: string | null =
    patch.primarySection !== undefined ? patch.primarySection : current.primarySection
  if (nextPrimary && !nextSections.includes(nextPrimary)) {
    nextPrimary = null
  }
  if (!nextPrimary && nextSections.length > 0) {
    // Prefer first non-internal section as primary if available
    nextPrimary =
      nextSections.find((s) => s !== CONTRACTOR_DEFECTS_SECTION_ID && s !== QUICK_SHOTS_SECTION_ID) ??
      nextSections[0] ??
      null
  }

  const hasConcreteSection = nextSections.some((s) => s !== QUICK_SHOTS_SECTION_ID)
  const nextSortStatus: SortStatus =
    patch.sortStatus !== undefined
      ? patch.sortStatus
      : hasConcreteSection
        ? 'sorted'
        : 'pending'

  return {
    sections: nextSections,
    primarySection: nextPrimary,
    isStarred: patch.isStarred !== undefined ? patch.isStarred : current.isStarred,
    isExcluded: patch.isExcluded !== undefined ? patch.isExcluded : current.isExcluded,
    sortStatus: nextSortStatus,
    internalStatus: patch.internalStatus !== undefined ? patch.internalStatus : current.internalStatus,
  }
}

export function resolveVisitSortingSummary(
  visit: VisitRecord,
  customLabelMap?: ReadonlyMap<string, string>,
): VisitSortingSummary {
  const payload = parseDailyPayloadRaw(visit.followUpActions)
  const labelMap = new Map<string, string>()
  if (customLabelMap) {
    for (const [k, v] of customLabelMap) labelMap.set(k, v)
  }
  if (Array.isArray(payload?.sections)) {
    for (const sec of payload.sections) {
      if (sec && typeof sec.id === 'string' && typeof sec.label === 'string') {
        labelMap.set(sec.id, sec.label)
      }
    }
  }

  const visitDateYmd = formatSaudiYmd(visit.occurredAt)
  const visitReason =
    (typeof payload?.visitReason === 'string' && payload.visitReason.trim()) || 'متابعة دورية'

  const rafidExported =
    visit.rafidStatus === 'exported' || payload?.rafidStatus === 'uploaded'
  const rafidExportedAt =
    visit.rafidExportedAt ?? payload?.rafidUploadedAt ?? null
  const internalStatus: InternalResolutionStatus =
    visit.internalStatus === 'resolved' ? 'resolved' : 'open'

  // Collect unique attachments across visit + observations
  const seen = new Set<string>()
  const rawAttachments: AttachmentRecord[] = []
  for (const att of visit.attachments ?? []) {
    if (!seen.has(att.id)) {
      seen.add(att.id)
      rawAttachments.push(att)
    }
  }
  for (const obs of visit.observations ?? []) {
    for (const att of obs.attachments ?? []) {
      if (!seen.has(att.id)) {
        seen.add(att.id)
        rawAttachments.push(att)
      }
    }
  }

  const photoSectionsMap = payload?.photoSections ?? {}
  const photoMetaMap = payload?.photoMeta ?? {}

  const photos: ResolvedPhotoItem[] = rawAttachments.map((att) => {
    const dbSections = Array.isArray(att.sections) && att.sections.length > 0 ? att.sections : null
    const payloadSections = Array.isArray(photoSectionsMap[att.id]) ? photoSectionsMap[att.id]! : []

    let sections: string[]
    if (dbSections) {
      sections = Array.from(new Set(dbSections.filter(Boolean)))
    } else if (payloadSections.length > 0) {
      sections = Array.from(new Set(payloadSections.filter(Boolean)))
    } else if (att.caption?.trim()) {
      const cap = att.caption.trim()
      const matched = BUILTIN_SECTION_LABELS.find((p) => p.label === cap)
      sections = matched ? [matched.id] : [QUICK_SHOTS_SECTION_ID]
    } else {
      sections = [QUICK_SHOTS_SECTION_ID]
    }

    const nonQuick = sections.filter((s) => s !== QUICK_SHOTS_SECTION_ID)
    const primarySection =
      att.primarySection && sections.includes(att.primarySection)
        ? att.primarySection
        : (nonQuick.find((s) => s !== CONTRACTOR_DEFECTS_SECTION_ID) ?? sections[0] ?? null)

    const isInternal = sections.includes(CONTRACTOR_DEFECTS_SECTION_ID)
    const isStarred = Boolean(att.isStarred)
    const isExcluded = Boolean(att.isExcluded)
    const sortStatus: SortStatus =
      nonQuick.length === 0
        ? 'pending'
        : att.sortStatus === 'pending'
          ? 'pending'
          : 'sorted'

    const meta = photoMetaMap[att.id]
    return {
      attachment: att,
      visit,
      visitDateYmd,
      visitReason,
      sections,
      primarySection,
      isInternal,
      isStarred,
      isExcluded,
      sortStatus,
      internalStatus: att.internalStatus === 'resolved' ? 'resolved' : 'open',
      ...(meta?.zoom ? { zoom: meta.zoom } : {}),
      ...(meta?.capturedAt ? { capturedAt: meta.capturedAt } : {}),
      ...(meta?.voiceNote ? { voiceNote: meta.voiceNote } : {}),
    }
  })

  let pendingCount = 0
  let readyForRafidCount = 0
  let internalCount = 0
  let excludedCount = 0
  const sectionCountMap = new Map<string, number>()

  for (const p of photos) {
    if (p.isExcluded) {
      excludedCount += 1
      continue
    }
    if (p.isInternal) {
      internalCount += 1
    }
    if (p.sortStatus === 'pending') {
      pendingCount += 1
    }
    const rafidSecs = p.sections.filter(
      (s) => s !== CONTRACTOR_DEFECTS_SECTION_ID && s !== QUICK_SHOTS_SECTION_ID,
    )
    if (rafidSecs.length > 0) {
      readyForRafidCount += 1
      for (const sid of rafidSecs) {
        sectionCountMap.set(sid, (sectionCountMap.get(sid) ?? 0) + 1)
      }
    }
  }

  const sectionNotes: Record<string, string> = {}
  let internalNote = ''
  if (Array.isArray(payload?.sections)) {
    for (const sec of payload.sections) {
      if (!sec || typeof sec.id !== 'string') continue
      const note = typeof sec.note === 'string' ? sec.note.trim() : ''
      if (!note) continue
      if (sec.id === CONTRACTOR_DEFECTS_SECTION_ID || sec.isInternal) {
        internalNote = note
      } else if (sec.prepareForRafid !== false) {
        sectionNotes[sec.id] = note
      }
    }
  }
  if (!internalNote && typeof payload?.contractorDefects?.notes === 'string') {
    internalNote = payload.contractorDefects.notes.trim()
  }

  const sectionLabels = Array.from(sectionCountMap.entries()).map(([id, count]) => ({
    id,
    label: resolveSectionLabel(id, labelMap),
    count,
  }))

  return {
    visit,
    visitDateYmd,
    visitReason,
    rafidExported,
    rafidExportedAt,
    internalStatus,
    photos,
    pendingCount,
    readyForRafidCount,
    internalCount,
    excludedCount,
    sectionLabels,
    sectionNotes,
    internalNote,
    internalFollowUpNote:
      typeof payload?.internalFollowUpNote === 'string' ? payload.internalFollowUpNote.trim() : '',
  }
}

/**
 * Merges and deduplicates repeated note lines across visits, formatting repeats cleanly:
 * e.g. "تم متابعة الرش مرتين باليوم (4 زيارات)".
 */
export function mergeDeduplicatedNotes(rawNotes: readonly string[]): string[] {
  const counts = new Map<string, { display: string; count: number }>()
  for (const block of rawNotes) {
    const lines = block
      .split(/\r?\n/)
      .map((l) => l.trim().replace(/^[•\-■]+\s*/, ''))
      .filter(Boolean)
    for (const line of lines) {
      // Normalize whitespace for dedupe key
      const key = line.replace(/\s+/g, ' ')
      const prev = counts.get(key)
      if (prev) {
        prev.count += 1
      } else {
        counts.set(key, { display: line, count: 1 })
      }
    }
  }
  const out: string[] = []
  for (const { display, count } of counts.values()) {
    if (count > 1) {
      out.push(`${display} (${count} زيارات)`)
    } else {
      out.push(display)
    }
  }
  return out
}

function extFromMediaType(mediaType: string | undefined): string {
  if (mediaType === 'image/png') return 'png'
  if (mediaType === 'image/webp') return 'webp'
  return 'jpg'
}

/**
 * Computes the exact live Rafid Export Plan (folders, filenames, merged notes, counts)
 * used by the Live Rafid Basket, ZIP builder, and A4 PDF report generator.
 * Strictly excludes `contractor_defects` ("داخلي") and `isExcluded` photos 100%.
 */
export function buildRafidBasketPlan(options: {
  mosqueName: string
  visitSummaries: readonly VisitSortingSummary[]
  selectedVisitIds: readonly string[]
  sharedMode: SharedPhotoMode
  starredOnly?: boolean
  onlySectionId?: string
  customLabelMap?: ReadonlyMap<string, string>
}): RafidBasketPlan {
  const selectedSet = new Set(options.selectedVisitIds)
  const selectedVisits = options.visitSummaries.filter((v) => selectedSet.has(v.visit.id))

  // Gather label lookup from both custom labels and visit section payloads
  const labelMap = new Map<string, string>()
  if (options.customLabelMap) {
    for (const [k, v] of options.customLabelMap) labelMap.set(k, v)
  }
  for (const v of selectedVisits) {
    for (const s of v.sectionLabels) labelMap.set(s.id, s.label)
  }

  let pendingUnsortedCount = 0
  let internalExcludedCount = 0
  let manualExcludedCount = 0
  let starredAvailableCount = 0

  const photosBySection = new Map<string, ResolvedPhotoItem[]>()
  const notesBySection = new Map<string, string[]>()
  const uniqueExportIds = new Set<string>()

  // Sort visits chronologically (oldest -> newest) for clean folder/PDF sequencing
  const chronologicalVisits = [...selectedVisits].sort((a, b) =>
    a.visit.occurredAt.localeCompare(b.visit.occurredAt),
  )

  for (const vs of chronologicalVisits) {
    for (const [secId, note] of Object.entries(vs.sectionNotes)) {
      if (secId === CONTRACTOR_DEFECTS_SECTION_ID || secId === QUICK_SHOTS_SECTION_ID) continue
      if (options.onlySectionId && secId !== options.onlySectionId) continue
      const list = notesBySection.get(secId) ?? []
      list.push(note)
      notesBySection.set(secId, list)
    }

    for (const photo of vs.photos) {
      if (photo.isExcluded) {
        manualExcludedCount += 1
        continue
      }
      // Strictly exclude any photo tagged as internal ("داخلي") from Rafid 100%
      if (photo.isInternal) {
        internalExcludedCount += 1
        continue
      }
      if (photo.sortStatus === 'pending') {
        pendingUnsortedCount += 1
      }

      const rafidSections = photo.sections.filter(
        (s) => s !== CONTRACTOR_DEFECTS_SECTION_ID && s !== QUICK_SHOTS_SECTION_ID,
      )
      if (rafidSections.length === 0) continue

      if (photo.isStarred) starredAvailableCount += 1
      if (options.starredOnly && !photo.isStarred) continue

      let targetSections: string[]
      if (options.sharedMode === 'primary_only') {
        const primary =
          photo.primarySection && rafidSections.includes(photo.primarySection)
            ? photo.primarySection
            : rafidSections[0]!
        targetSections = [primary]
      } else {
        targetSections = rafidSections
      }

      for (const secId of targetSections) {
        if (options.onlySectionId && secId !== options.onlySectionId) continue
        uniqueExportIds.add(photo.attachment.id)
        const list = photosBySection.get(secId) ?? []
        list.push(photo)
        photosBySection.set(secId, list)
      }
    }
  }

  // Order sections deterministically: BUILTIN_SECTION_LABELS order first, then custom alphabetically
  const defaultOrder = new Map<string, number>(BUILTIN_SECTION_LABELS.map((s, idx) => [s.id, idx]))
  const allSecIds = Array.from(new Set([...photosBySection.keys(), ...notesBySection.keys()])).sort(
    (a, b) => {
      const ia = defaultOrder.get(a) ?? 999
      const ib = defaultOrder.get(b) ?? 999
      if (ia !== ib) return ia - ib
      return resolveSectionLabel(a, labelMap).localeCompare(resolveSectionLabel(b, labelMap), 'ar')
    },
  )

  const folders: RafidExportFolderPlan[] = []
  let totalExportFiles = 0

  allSecIds.forEach((secId, idx) => {
    const label = resolveSectionLabel(secId, labelMap)
    const secPhotos = photosBySection.get(secId) ?? []
    const mergedNotes = mergeDeduplicatedNotes(notesBySection.get(secId) ?? [])
    if (secPhotos.length === 0 && mergedNotes.length === 0) return

    const numPrefix = String(idx + 1).padStart(2, '0')
    const safeLabel = sanitizeFolderOrFileSegment(label)
    const folderName = `${numPrefix}_${safeLabel}`

    const perDateCounters = new Map<string, number>()
    const plannedPhotos = secPhotos.map((photo) => {
      const dateKey = photo.visitDateYmd
      const nextNum = (perDateCounters.get(dateKey) ?? 0) + 1
      perDateCounters.set(dateKey, nextNum)
      const ext = extFromMediaType(photo.attachment.mediaType)
      const fileName = `${dateKey}_${safeLabel}_${String(nextNum).padStart(2, '0')}.${ext}`
      return { photo, fileName }
    })

    totalExportFiles += plannedPhotos.length
    folders.push({
      sectionId: secId,
      sectionLabel: label,
      folderName,
      photos: plannedPhotos,
      mergedNotes,
    })
  })

  const dates = chronologicalVisits.map((v) => v.visitDateYmd)
  const dateRangeLabel =
    dates.length === 0
      ? '—'
      : dates[0] === dates[dates.length - 1]
        ? dates[0]!
        : `${dates[0]} إلى ${dates[dates.length - 1]}`

  const summaryLines: string[] = [
    `تقرير المتابعة الميدانية (حزمة رافد) — ${options.mosqueName}`,
    `الفترة: ${dateRangeLabel} | عدد الزيارات: ${chronologicalVisits.length}`,
    '',
  ]

  if (folders.length === 0) {
    summaryLines.push('لا توجد أقسام جاهزة للتصدير ضمن الزيارات المحددة حاليًا.')
  } else {
    for (const folder of folders) {
      summaryLines.push(`■ ${folder.sectionLabel} (${folder.photos.length} صور):`)
      if (folder.mergedNotes.length > 0) {
        for (const line of folder.mergedNotes) {
          summaryLines.push(`- ${line}`)
        }
      } else {
        summaryLines.push(`- تمت متابعة أعمال ${folder.sectionLabel} وتوثيقها بالصور`)
      }
      summaryLines.push('')
    }
  }

  return {
    selectedVisitIds: chronologicalVisits.map((v) => v.visit.id),
    dateRangeLabel,
    totalExportFiles,
    uniqueExportPhotos: uniqueExportIds.size,
    pendingUnsortedCount,
    internalExcludedCount,
    manualExcludedCount,
    starredAvailableCount,
    folders,
    mergedSummaryText: summaryLines.join('\n').trim(),
  }
}

/**
 * Generates a concise WhatsApp follow-up message for the contractor from selected internal items.
 */
export function buildContractorWhatsappMessage(options: {
  mosqueName: string
  items: readonly { dateYmd: string; note: string; photoCount: number }[]
}): string {
  const lines: string[] = [
    `السلام عليكم ورحمة الله وبركاته،`,
    `ملاحظات متابعة للمعالجة في مشروع: ${options.mosqueName}`,
    '',
  ]
  options.items.forEach((item, idx) => {
    const suffix = item.photoCount > 0 ? ` (${item.photoCount} صور مرفقة للمراجعة)` : ''
    lines.push(`${idx + 1}. [${item.dateYmd}] ${item.note}${suffix}`)
  })
  lines.push('')
  lines.push('نأمل المعالجة وإشعارنا عند الانتهاء للمعاينة والاستلام.')
  return lines.join('\n')
}

// ============================================================================
// Shared Pure UTF-8 ZIP Builder (works identically in Node.js & Browser)
// ============================================================================
export interface Utf8ZipEntry {
  path: string
  data: Uint8Array
}

const CRC_TABLE = new Uint32Array(256)
for (let i = 0; i < 256; i++) {
  let c = i
  for (let k = 0; k < 8; k++) {
    c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  }
  CRC_TABLE[i] = c >>> 0
}

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC_TABLE[(crc ^ bytes[i]!) & 0xff]! ^ (crc >>> 8)
  }
  return (crc ^ 0xffffffff) >>> 0
}

function dosDateTime(date = new Date()): { dosTime: number; dosDate: number } {
  const year = Math.max(1980, date.getFullYear())
  const dosDate = ((year - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate()
  const dosTime = (date.getHours() << 11) | (date.getMinutes() << 5) | Math.floor(date.getSeconds() / 2)
  return { dosTime, dosDate }
}

const UTF8_FLAG = 0x0800

export function buildUtf8ZipBytes(entries: readonly Utf8ZipEntry[]): Uint8Array {
  const encoder = new TextEncoder()
  const { dosTime, dosDate } = dosDateTime()

  const localParts: Uint8Array[] = []
  const centralParts: Uint8Array[] = []
  let offset = 0

  for (const entry of entries) {
    const nameBytes = encoder.encode(entry.path)
    const data = entry.data
    const crc = crc32(data)
    const size = data.length

    const local = new Uint8Array(30 + nameBytes.length)
    const lv = new DataView(local.buffer)
    lv.setUint32(0, 0x04034b50, true)
    lv.setUint16(4, 20, true)
    lv.setUint16(6, UTF8_FLAG, true)
    lv.setUint16(8, 0, true)
    lv.setUint16(10, dosTime, true)
    lv.setUint16(12, dosDate, true)
    lv.setUint32(14, crc, true)
    lv.setUint32(18, size, true)
    lv.setUint32(22, size, true)
    lv.setUint16(26, nameBytes.length, true)
    lv.setUint16(28, 0, true)
    local.set(nameBytes, 30)

    localParts.push(local, data)

    const central = new Uint8Array(46 + nameBytes.length)
    const cv = new DataView(central.buffer)
    cv.setUint32(0, 0x02014b50, true)
    cv.setUint16(4, 20, true)
    cv.setUint16(6, 20, true)
    cv.setUint16(8, UTF8_FLAG, true)
    cv.setUint16(10, 0, true)
    cv.setUint16(12, dosTime, true)
    cv.setUint16(14, dosDate, true)
    cv.setUint32(16, crc, true)
    cv.setUint32(20, size, true)
    cv.setUint32(24, size, true)
    cv.setUint16(28, nameBytes.length, true)
    cv.setUint16(30, 0, true)
    cv.setUint16(32, 0, true)
    cv.setUint16(34, 0, true)
    cv.setUint16(36, 0, true)
    cv.setUint32(38, 0, true)
    cv.setUint32(42, offset, true)
    central.set(nameBytes, 46)

    centralParts.push(central)
    offset += local.length + size
  }

  const centralSize = centralParts.reduce((sum, p) => sum + p.length, 0)

  const eocd = new Uint8Array(22)
  const ev = new DataView(eocd.buffer)
  ev.setUint32(0, 0x06054b50, true)
  ev.setUint16(4, 0, true)
  ev.setUint16(6, 0, true)
  ev.setUint16(8, entries.length, true)
  ev.setUint16(10, entries.length, true)
  ev.setUint32(12, centralSize, true)
  ev.setUint32(16, offset, true)
  ev.setUint16(20, 0, true)

  const totalLen = offset + centralSize + eocd.length
  const out = new Uint8Array(totalLen)
  let ptr = 0
  for (const part of localParts) {
    out.set(part, ptr)
    ptr += part.length
  }
  for (const part of centralParts) {
    out.set(part, ptr)
    ptr += part.length
  }
  out.set(eocd, ptr)
  return out
}
