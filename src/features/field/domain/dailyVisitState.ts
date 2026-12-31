// Pure domain logic for V2 Daily Field Visits & Rafid Office Station (zero React dependencies).
import {
  CONTRACTOR_DEFECTS_SECTION_ID,
  DAILY_VISIT_V2_PREFIX,
  DEFAULT_STICKY_SECTIONS,
  QUICK_SHOTS_SECTION_ID,
  type CameraZoomLevel,
  type DailyVisitContractorDefects,
  type DailyVisitPhotoMeta,
  type DailyVisitSectionRecord,
  type DailyVisitV2Payload,
} from '../../../../shared/dailyVisit'
import type { AttachmentRecord, VisitRecord } from '../../../../shared/field'

export function formatSaudiSlashDate(isoOrDate: string): string {
  if (!isoOrDate) return '—'
  try {
    const d = new Date(isoOrDate)
    if (Number.isNaN(d.getTime())) {
      const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(isoOrDate)
      return m ? `${m[1]}/${m[2]}/${m[3]}` : isoOrDate
    }
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Riyadh',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(d)
    const y = parts.find((p) => p.type === 'year')?.value ?? '2026'
    const mo = parts.find((p) => p.type === 'month')?.value ?? '01'
    const da = parts.find((p) => p.type === 'day')?.value ?? '01'
    return `${y}/${mo}/${da}`
  } catch {
    return isoOrDate.slice(0, 10).replaceAll('-', '/')
  }
}

export function formatSaudiShortTime(iso: string): string {
  if (!iso) return ''
  try {
    const d = new Date(iso)
    if (Number.isNaN(d.getTime())) return ''
    return new Intl.DateTimeFormat('ar-SA', {
      timeZone: 'Asia/Riyadh',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    }).format(d)
  } catch {
    return ''
  }
}

export function collectVisitAttachments(visit: VisitRecord): AttachmentRecord[] {
  const seen = new Set<string>()
  const out: AttachmentRecord[] = []
  for (const att of visit.attachments ?? []) {
    if (!seen.has(att.id)) {
      seen.add(att.id)
      out.push(att)
    }
  }
  for (const obs of visit.observations ?? []) {
    for (const att of obs.attachments ?? []) {
      if (!seen.has(att.id)) {
        seen.add(att.id)
        out.push(att)
      }
    }
  }
  return out
}

export function buildEmptyContractorDefects(recordedAt: string): DailyVisitContractorDefects {
  return {
    sectionId: CONTRACTOR_DEFECTS_SECTION_ID,
    internalOnly: true,
    excludeFromRafid: true,
    notes: '',
    attachmentIds: [],
    recordedAt,
  }
}

export function isInternalSectionId(sectionId: string): boolean {
  return sectionId === CONTRACTOR_DEFECTS_SECTION_ID
}

/**
 * Safely parses any VisitRecord (either new V2 JSON payload or legacy plain-text visit)
 * into a normalized DailyVisitV2Payload without losing a single note or photo.
 */
export function parseVisitToDailyV2(visit: VisitRecord): {
  payload: DailyVisitV2Payload
  isLegacy: boolean
  allAttachments: AttachmentRecord[]
} {
  const allAttachments = collectVisitAttachments(visit)
  const raw = visit.followUpActions?.trim() ?? ''

  if (raw.startsWith(DAILY_VISIT_V2_PREFIX)) {
    try {
      const parsed = JSON.parse(raw.slice(DAILY_VISIT_V2_PREFIX.length)) as Partial<DailyVisitV2Payload>
      const sections: DailyVisitSectionRecord[] = Array.isArray(parsed.sections)
        ? parsed.sections
            .filter((s): s is DailyVisitSectionRecord => Boolean(s && typeof s.id === 'string' && typeof s.label === 'string'))
            .map((s) => ({
              id: s.id,
              label: s.label,
              note: typeof s.note === 'string' ? s.note : '',
              ...(s.isInternal || s.id === CONTRACTOR_DEFECTS_SECTION_ID ? { isInternal: true } : {}),
              ...(s.isCustom ? { isCustom: true } : {}),
              ...(typeof s.prepareForRafid === 'boolean' ? { prepareForRafid: s.prepareForRafid } : {}),
            }))
        : []

      const validSectionIds = new Set(sections.map((s) => s.id))
      const photoSections: Record<string, string[]> = {}
      if (parsed.photoSections && typeof parsed.photoSections === 'object') {
        for (const [attId, secList] of Object.entries(parsed.photoSections)) {
          if (!Array.isArray(secList)) continue
          const clean = secList.filter((sid): sid is string => typeof sid === 'string' && sid.trim().length > 0)
          if (clean.length > 0) photoSections[attId] = Array.from(new Set(clean))
        }
      }

      const photoMeta: Record<string, DailyVisitPhotoMeta> = {}
      if (parsed.photoMeta && typeof parsed.photoMeta === 'object') {
        for (const [attId, meta] of Object.entries(parsed.photoMeta)) {
          if (!meta || typeof meta !== 'object') continue
          const cleanMeta: DailyVisitPhotoMeta = {}
          if (meta.zoom === '0.5x' || meta.zoom === '1x' || meta.zoom === '2x') {
            cleanMeta.zoom = meta.zoom
          }
          if (typeof meta.capturedAt === 'string' && meta.capturedAt.trim()) {
            cleanMeta.capturedAt = meta.capturedAt.trim().slice(0, 40)
          }
          if (typeof meta.voiceNote === 'string' && meta.voiceNote.trim()) {
            cleanMeta.voiceNote = meta.voiceNote.trim().slice(0, 400)
          }
          if (Object.keys(cleanMeta).length > 0) photoMeta[attId] = cleanMeta
        }
      }

      // Ensure every actual attachment on the visit belongs to at least one section
      const fallbackSecId =
        sections.find((s) => !s.isInternal)?.id ??
        sections[0]?.id ??
        'plastering'
      for (const att of allAttachments) {
        const existing = photoSections[att.id]
        if (!existing || existing.length === 0) {
          // Try matching by caption if present
          const cap = att.caption?.trim() ?? ''
          const byLabel = sections.find((s) => s.label === cap)
          const presetByLabel = DEFAULT_STICKY_SECTIONS.find((p) => p.label === cap)
          if (byLabel) {
            photoSections[att.id] = [byLabel.id]
          } else if (presetByLabel) {
            if (!validSectionIds.has(presetByLabel.id)) {
              sections.push({
                id: presetByLabel.id,
                label: presetByLabel.label,
                note: '',
                ...(presetByLabel.isInternal ? { isInternal: true } : {}),
              })
              validSectionIds.add(presetByLabel.id)
            }
            photoSections[att.id] = [presetByLabel.id]
          } else {
            if (!validSectionIds.has(fallbackSecId)) {
              sections.push({
                id: fallbackSecId,
                label: fallbackSecId === QUICK_SHOTS_SECTION_ID ? 'لقطات سريعة' : 'أعمال المتابعة اليومية',
                note: '',
              })
              validSectionIds.add(fallbackSecId)
            }
            photoSections[att.id] = [fallbackSecId]
          }
        } else {
          // Make sure referenced sections exist in sections array
          for (const sid of existing) {
            if (!validSectionIds.has(sid)) {
              const preset = DEFAULT_STICKY_SECTIONS.find((p) => p.id === sid)
              sections.push({
                id: sid,
                label: sid === QUICK_SHOTS_SECTION_ID ? 'لقطات سريعة' : (preset?.label ?? sid),
                note: '',
                ...(preset?.isInternal || sid === CONTRACTOR_DEFECTS_SECTION_ID ? { isInternal: true } : {}),
              })
              validSectionIds.add(sid)
            }
          }
        }
      }

      const defectSection = sections.find((s) => s.id === CONTRACTOR_DEFECTS_SECTION_ID)
      const defectAttIds = Object.entries(photoSections)
        .filter(([, sids]) => sids.includes(CONTRACTOR_DEFECTS_SECTION_ID))
        .map(([attId]) => attId)

      const contractorDefects: DailyVisitContractorDefects = {
        sectionId: CONTRACTOR_DEFECTS_SECTION_ID,
        internalOnly: true,
        excludeFromRafid: true,
        notes:
          (typeof parsed.contractorDefects?.notes === 'string' && parsed.contractorDefects.notes) ||
          defectSection?.note ||
          '',
        attachmentIds: defectAttIds,
        recordedAt: parsed.contractorDefects?.recordedAt || visit.occurredAt,
      }

      const visitReason =
        typeof parsed.visitReason === 'string' && parsed.visitReason.trim()
          ? parsed.visitReason.trim().slice(0, 120)
          : undefined

      return {
        payload: {
          v: 2,
          rafidStatus: parsed.rafidStatus === 'uploaded' ? 'uploaded' : 'pending',
          rafidUploadedAt: parsed.rafidUploadedAt ?? null,
          ...(visitReason ? { visitReason } : {}),
          internalFollowUpNote:
            typeof parsed.internalFollowUpNote === 'string' ? parsed.internalFollowUpNote : '',
          sections,
          photoSections,
          ...(Object.keys(photoMeta).length > 0 ? { photoMeta } : {}),
          contractorDefects,
        },
        isLegacy: false,
        allAttachments,
      }
    } catch {
      // Fall through to safe legacy handling
    }
  }

  // Legacy plain-text visit -> safe single Rafid section fallback
  const legacyNoteParts: string[] = []
  if (visit.notes?.trim()) legacyNoteParts.push(visit.notes.trim())
  if (raw) legacyNoteParts.push(raw)
  for (const obs of visit.observations ?? []) {
    const line = [obs.description, obs.notes].filter(Boolean).join(' — ').trim()
    if (line) legacyNoteParts.push(line)
  }

  const legacySectionId = 'legacy_general'
  const sections: DailyVisitSectionRecord[] = [
    {
      id: legacySectionId,
      label: 'أعمال المتابعة اليومية',
      note: legacyNoteParts.join('\n'),
    },
  ]
  const photoSections: Record<string, string[]> = {}
  for (const att of allAttachments) {
    photoSections[att.id] = [legacySectionId]
  }

  return {
    payload: {
      v: 2,
      rafidStatus: 'pending',
      rafidUploadedAt: null,
      internalFollowUpNote: '',
      sections,
      photoSections,
      contractorDefects: buildEmptyContractorDefects(visit.occurredAt),
    },
    isLegacy: true,
    allAttachments,
  }
}

/**
 * Synchronizes the structured `contractorDefects` block with the `contractor_defects` section
 * and photoSections, then serializes cleanly under the 10,000-character limit (IDs only, no base64).
 */
function stripBase64DataUri(text: string): string {
  return text.replace(/data:image\/[a-zA-Z0-9.+-]+;base64,[A-Za-z0-9+/=\s]+/g, '[image-removed]')
}

function sanitizePhotoMeta(
  photoMeta?: Record<string, DailyVisitPhotoMeta>,
): Record<string, DailyVisitPhotoMeta> | undefined {
  if (!photoMeta) return undefined
  const out: Record<string, DailyVisitPhotoMeta> = {}
  for (const [attId, meta] of Object.entries(photoMeta)) {
    if (!meta || typeof meta !== 'object') continue
    const clean: DailyVisitPhotoMeta = {}
    if (meta.zoom === '0.5x' || meta.zoom === '1x' || meta.zoom === '2x') {
      clean.zoom = meta.zoom as CameraZoomLevel
    }
    if (typeof meta.capturedAt === 'string' && meta.capturedAt.trim()) {
      clean.capturedAt = meta.capturedAt.trim().slice(0, 40)
    }
    if (typeof meta.voiceNote === 'string' && meta.voiceNote.trim()) {
      clean.voiceNote = stripBase64DataUri(meta.voiceNote).trim().slice(0, 300)
    }
    if (Object.keys(clean).length > 0) out[attId] = clean
  }
  return Object.keys(out).length > 0 ? out : undefined
}

export function normalizeDailyVisitPayload(
  payload: DailyVisitV2Payload,
  occurredAtIso: string,
): DailyVisitV2Payload {
  const defectSec = payload.sections.find((s) => s.id === CONTRACTOR_DEFECTS_SECTION_ID)
  const defectAttIds = Object.entries(payload.photoSections)
    .filter(([, list]) => list.includes(CONTRACTOR_DEFECTS_SECTION_ID))
    .map(([id]) => id)
  const visitReason =
    typeof payload.visitReason === 'string' && payload.visitReason.trim()
      ? stripBase64DataUri(payload.visitReason).trim().slice(0, 120)
      : undefined
  const photoMeta = sanitizePhotoMeta(payload.photoMeta)

  return {
    v: 2,
    rafidStatus: payload.rafidStatus === 'uploaded' ? 'uploaded' : 'pending',
    rafidUploadedAt: payload.rafidUploadedAt ?? null,
    ...(visitReason ? { visitReason } : {}),
    internalFollowUpNote: stripBase64DataUri(payload.internalFollowUpNote).trim().slice(0, 600),
    sections: payload.sections.map((s) => ({
      id: s.id,
      label: stripBase64DataUri(s.label).trim().slice(0, 80),
      note: stripBase64DataUri(s.note).trim().slice(0, 1200),
      ...(s.isInternal || s.id === CONTRACTOR_DEFECTS_SECTION_ID ? { isInternal: true } : {}),
      ...(s.isCustom ? { isCustom: true } : {}),
      ...(typeof s.prepareForRafid === 'boolean' ? { prepareForRafid: s.prepareForRafid } : {}),
    })),
    photoSections: payload.photoSections,
    ...(photoMeta ? { photoMeta } : {}),
    contractorDefects: {
      sectionId: CONTRACTOR_DEFECTS_SECTION_ID,
      internalOnly: true,
      excludeFromRafid: true,
      notes: stripBase64DataUri(defectSec?.note ?? payload.contractorDefects.notes ?? '').trim().slice(0, 1200),
      attachmentIds: defectAttIds,
      recordedAt: payload.contractorDefects.recordedAt || occurredAtIso,
    },
  }
}

export function serializeDailyVisitPayload(
  payload: DailyVisitV2Payload,
  occurredAtIso: string,
): string {
  const MAX_LEN = 10000
  const clean = normalizeDailyVisitPayload(payload, occurredAtIso)
  let serialized = `${DAILY_VISIT_V2_PREFIX}${JSON.stringify(clean)}`
  if (serialized.length <= MAX_LEN) return serialized

  // Iteratively trim notes while keeping JSON 100% valid and parseable under 10,000 chars
  for (const limit of [400, 200, 100, 40, 0]) {
    const trimmed: DailyVisitV2Payload = {
      ...clean,
      sections: clean.sections.map((s) => ({ ...s, note: s.note.slice(0, limit) })),
      internalFollowUpNote: clean.internalFollowUpNote.slice(0, Math.min(limit, 300)),
      contractorDefects: { ...clean.contractorDefects, notes: clean.contractorDefects.notes.slice(0, limit) },
    }
    if (limit === 0) delete trimmed.photoMeta
    serialized = `${DAILY_VISIT_V2_PREFIX}${JSON.stringify(trimmed)}`
    if (serialized.length <= MAX_LEN) return serialized
  }

  // Final safety fallback if there are an extraordinary number of sections/photos: keep valid minimal JSON
  const minimal: DailyVisitV2Payload = {
    v: 2,
    rafidStatus: clean.rafidStatus,
    rafidUploadedAt: clean.rafidUploadedAt,
    ...(clean.visitReason ? { visitReason: clean.visitReason.slice(0, 80) } : {}),
    internalFollowUpNote: '',
    sections: clean.sections.slice(0, 25).map((s) => ({
      id: s.id,
      label: s.label.slice(0, 40),
      note: '',
      ...(s.isInternal ? { isInternal: true } : {}),
      ...(s.isCustom ? { isCustom: true } : {}),
      ...(typeof s.prepareForRafid === 'boolean' ? { prepareForRafid: s.prepareForRafid } : {}),
    })),
    photoSections: clean.photoSections,
    contractorDefects: {
      ...clean.contractorDefects,
      notes: '',
    },
  }
  const minimalSerialized = `${DAILY_VISIT_V2_PREFIX}${JSON.stringify(minimal)}`
  return minimalSerialized.length <= MAX_LEN
    ? minimalSerialized
    : `${DAILY_VISIT_V2_PREFIX}${JSON.stringify({ ...minimal, photoSections: {} })}`
}

/**
 * Generates a clean Arabic plain-text summary saved into `app.visits.notes`
 * so legacy visit lists, reports, and summaries stay human-readable.
 */
export function buildReadableVisitSummary(
  payload: DailyVisitV2Payload,
  occurredAtIso: string,
): string {
  const dateStr = formatSaudiSlashDate(occurredAtIso)
  const rafidSecs = payload.sections.filter(
    (s) => !s.isInternal && s.id !== CONTRACTOR_DEFECTS_SECTION_ID && s.prepareForRafid !== false,
  )
  const lines: string[] = [
    payload.visitReason?.trim()
      ? `زيارة ميدانية (${payload.visitReason.trim()}) بتاريخ ${dateStr}`
      : `زيارة ميدانية بتاريخ ${dateStr}`,
  ]
  for (const s of rafidSecs) {
    const trimmed = s.note.trim()
    if (trimmed) lines.push(`• ${s.label}: ${trimmed}`)
    else lines.push(`• ${s.label}`)
  }
  if (payload.internalFollowUpNote.trim()) {
    lines.push(`متابعة قادمة: ${payload.internalFollowUpNote.trim()}`)
  }
  return lines.join('\n').slice(0, 2000)
}

export function getRafidSections(payload: DailyVisitV2Payload): DailyVisitSectionRecord[] {
  return payload.sections.filter(
    (s) => !s.isInternal && s.id !== CONTRACTOR_DEFECTS_SECTION_ID && s.prepareForRafid !== false,
  )
}

export function getAttachmentsForSection(
  sectionId: string,
  allAttachments: readonly AttachmentRecord[],
  photoSections: Readonly<Record<string, string[]>>,
): Array<{
  attachment: AttachmentRecord
  isShared: boolean
  isOriginHere: boolean
  linkedSectionIds: string[]
}> {
  const out: Array<{
    attachment: AttachmentRecord
    isShared: boolean
    isOriginHere: boolean
    linkedSectionIds: string[]
  }> = []

  for (const att of allAttachments) {
    const linked = photoSections[att.id] ?? []
    if (!linked.includes(sectionId)) continue
    out.push({
      attachment: att,
      isShared: linked.length > 1,
      isOriginHere: linked[0] === sectionId,
      linkedSectionIds: linked,
    })
  }
  return out
}

export function countRafidPhotos(
  allAttachments: readonly AttachmentRecord[],
  photoSections: Readonly<Record<string, string[]>>,
): number {
  let count = 0
  for (const att of allAttachments) {
    const linked = photoSections[att.id] ?? []
    if (linked.some((sid) => !isInternalSectionId(sid))) {
      count += 1
    }
  }
  return count
}

export function countDefectPhotos(
  allAttachments: readonly AttachmentRecord[],
  photoSections: Readonly<Record<string, string[]>>,
): number {
  let count = 0
  for (const att of allAttachments) {
    const linked = photoSections[att.id] ?? []
    if (linked.includes(CONTRACTOR_DEFECTS_SECTION_ID)) {
      count += 1
    }
  }
  return count
}

export function sharePhotosWithSections(
  payload: DailyVisitV2Payload,
  attachmentIds: readonly string[],
  targetSectionIds: readonly string[],
): DailyVisitV2Payload {
  const nextMap: Record<string, string[]> = { ...payload.photoSections }
  const nextSections = [...payload.sections]
  const existingSecIds = new Set(nextSections.map((s) => s.id))

  for (const sid of targetSectionIds) {
    if (!existingSecIds.has(sid)) {
      const preset = DEFAULT_STICKY_SECTIONS.find((p) => p.id === sid)
      if (preset) {
        nextSections.push({
          id: preset.id,
          label: preset.label,
          note: '',
          ...(preset.isInternal ? { isInternal: true } : {}),
        })
        existingSecIds.add(sid)
      }
    }
  }

  for (const attId of attachmentIds) {
    const prev = nextMap[attId] ? [...nextMap[attId]!] : []
    for (const sid of targetSectionIds) {
      if (!prev.includes(sid)) prev.push(sid)
    }
    nextMap[attId] = prev
  }

  return {
    ...payload,
    sections: nextSections,
    photoSections: nextMap,
  }
}

/**
 * Unshares a photo ONLY from an additional section (never removes it from its origin section [0]).
 */
export function unsharePhotoFromSection(
  payload: DailyVisitV2Payload,
  attachmentId: string,
  sectionId: string,
): DailyVisitV2Payload {
  const prev = payload.photoSections[attachmentId]
  if (!prev || prev.length <= 1) return payload
  if (prev[0] === sectionId) return payload // Keep origin section intact
  return {
    ...payload,
    photoSections: {
      ...payload.photoSections,
      [attachmentId]: prev.filter((id) => id !== sectionId),
    },
  }
}

export function formatDatedSectionText(
  section: DailyVisitSectionRecord,
  occurredAtIso: string,
): string {
  const dateStr = formatSaudiSlashDate(occurredAtIso)
  const raw = section.note.trim()
  if (!raw) {
    return `تمت متابعة ${section.label} بتاريخ ${dateStr}`
  }
  const hasDateAlready = /\d{4}\/\d{2}\/\d{2}/.test(raw)
  return hasDateAlready ? raw : `${raw} بتاريخ ${dateStr}`
}

/**
 * Generates clean, dated Arabic Rafid report text (strictly excluding internal contractor defects & internal follow-up notes).
 */
export function generateVisitRafidText(options: {
  mosqueName: string
  occurredAtIso: string
  supervisorName: string
  payload: DailyVisitV2Payload
  onlySectionId?: string
}): string {
  const dateStr = formatSaudiSlashDate(options.occurredAtIso)
  const rafidSections = getRafidSections(options.payload).filter((s) =>
    options.onlySectionId ? s.id === options.onlySectionId : true,
  )

  if (options.onlySectionId && rafidSections[0]) {
    const sec = rafidSections[0]
    return `${sec.label}:\n${formatDatedSectionText(sec, options.occurredAtIso)}`
  }

  const lines: string[] = [
    `تقرير المتابعة الميدانية — ${options.mosqueName}`,
    `تاريخ الزيارة: ${dateStr} | المشرف: ${options.supervisorName}`,
    ...(options.payload.visitReason?.trim()
      ? [`سبب الزيارة: ${options.payload.visitReason.trim()}`]
      : []),
    '',
  ]

  if (rafidSections.length === 0) {
    lines.push(`تمت زيارة الموقع ومتابعة سير الأعمال بتاريخ ${dateStr}`)
  } else {
    for (const sec of rafidSections) {
      lines.push(`■ ${sec.label}:`)
      lines.push(formatDatedSectionText(sec, options.occurredAtIso))
      lines.push('')
    }
  }

  return lines.join('\n').trim()
}
