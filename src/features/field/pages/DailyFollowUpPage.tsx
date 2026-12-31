import { useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router'
import {
  CONTRACTOR_DEFECTS_SECTION_ID,
  DEFAULT_STICKY_SECTIONS,
  DEFAULT_VISIT_REASON,
  GENERIC_QUICK_PHRASES,
  QUICK_SHOTS_SECTION_ID,
  type CameraZoomLevel,
  type DailyVisitPhotoMeta,
  type DailyVisitSectionRecord,
  type DailyVisitV2Payload,
  type RafidUploadStatus,
} from '../../../../shared/dailyVisit'
import type { AttachmentRecord, ObservationCategory, VisitRecord } from '../../../../shared/field'
import type { Person, ProjectRecord } from '../../../../shared/projects'
import { ConfirmDeleteModal } from '../../../shared/components/ConfirmDeleteModal'
import { EmptyState } from '../../../shared/components/EmptyState'
import { LabelManagerModal } from '../../../shared/components/LabelManagerModal'
import { api, errorMessage, uploadAttachmentFile } from '../../../shared/lib/api'
import { useCustomLabels } from '../../../shared/lib/customLabels'
import { fromRiyadhInputValue, toRiyadhInputValue } from '../../../shared/lib/formatDateTime'
import { formatNumber } from '../../../shared/lib/formatNumber'
import { softDeleteEntity } from '../../../shared/lib/trashClient'
import { useUnsavedChangesGuard } from '../../../shared/lib/unsavedGuard'
import { copyTextToClipboard } from '../../../shared/lib/whatsappSummary'
import { compressFormImage } from '../../forms/lib/compressImage'
import { AddTagBottomSheet } from '../components/AddTagBottomSheet'
import { InstantCameraView } from '../components/InstantCameraView'
import { QuickCloseBottomSheet } from '../components/QuickCloseBottomSheet'
import {
  VisitReviewView,
  type InstantPendingPhoto,
  type ReviewTagDefinition,
} from '../components/VisitReviewView'
import {
  buildEmptyContractorDefects,
  buildReadableVisitSummary,
  countDefectPhotos,
  countRafidPhotos,
  formatDatedSectionText,
  formatSaudiShortTime,
  formatSaudiSlashDate,
  generateVisitRafidText,
  getAttachmentsForSection,
  getRafidSections,
  isInternalSectionId,
  parseVisitToDailyV2,
  serializeDailyVisitPayload,
  sharePhotosWithSections,
  unsharePhotoFromSection,
} from '../domain/dailyVisitState'
import { createRequestId } from '../domain/observationStatus'
import { clearDraft, loadDraft, saveDraft } from '../lib/drafts'
import { downloadRafidZipBundle } from '../lib/rafidZip'
import { clearDraftPhotos, loadDraftPhotos, saveDraftPhotos } from '../lib/visitDraftStore'

type MainTab = 'new_visit' | 'office_log'
type VisitStep = 'camera' | 'review'
type OfficeFilter = 'all' | 'pending' | 'uploaded'

interface LocalNewVisitDraft {
  occurredAtLocal: string
  activeSectionId: string
  notesBySection: Record<string, string>
  customSections: Array<{ id: string; label: string }>
  prepareForRafidBySection?: Record<string, boolean>
  visitReason?: string
  internalFollowUpNote: string
  clientRequestId: string
}

function formatSaudiFullDateTime(iso: string): string {
  try {
    const d = new Date(iso)
    if (Number.isNaN(d.getTime())) return formatSaudiSlashDate(iso)
    const datePart = new Intl.DateTimeFormat('ar-SA', {
      timeZone: 'Asia/Riyadh',
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    }).format(d)
    const timePart = formatSaudiShortTime(iso)
    return `${datePart} • ${timePart}`
  } catch {
    return `${formatSaudiSlashDate(iso)} • ${formatSaudiShortTime(iso)}`
  }
}

export function DailyFollowUpPage({
  project,
  user,
  visits,
  activeVisitId,
  onRefresh,
}: {
  project: ProjectRecord
  user: Person
  visits: readonly VisitRecord[]
  categories: readonly ObservationCategory[]
  activeVisitId?: string
  onRefresh: (focusVisitId?: string) => void
}) {
  const base = `/projects/${encodeURIComponent(project.id)}`
  const canCreate = project.assigned
  const draftStorageKey = `daily-v2:${user.id}:${project.id}`

  useEffect(() => {
    document.title = `المتابعة اليومية — ${project.name} | مساجد`
  }, [project.name])

  // Parse all server visits cleanly (with full backward compatibility for legacy visits)
  const parsedVisits = useMemo(
    () =>
      visits.map((visit) => ({
        visit,
        ...parseVisitToDailyV2(visit),
      })),
    [visits],
  )

  const pendingVisitsCount = useMemo(
    () => parsedVisits.filter((v) => v.payload.rafidStatus !== 'uploaded').length,
    [parsedVisits],
  )

  const [tabState, setTabState] = useState<{ activeProp: string | undefined; tab: MainTab }>(() => ({
    activeProp: activeVisitId,
    tab: activeVisitId ? 'office_log' : 'new_visit',
  }))
  const mainTab: MainTab =
    tabState.activeProp === activeVisitId
      ? tabState.tab
      : activeVisitId
        ? 'office_log'
        : tabState.tab
  const setMainTab = (next: MainTab) => setTabState({ activeProp: activeVisitId, tab: next })

  const [selectedVisitState, setSelectedVisitState] = useState<{ activeProp: string | undefined; id: string }>(() => ({
    activeProp: activeVisitId,
    id: activeVisitId || visits[0]?.id || '',
  }))
  const rawSelectedVisitId =
    selectedVisitState.activeProp === activeVisitId
      ? selectedVisitState.id
      : activeVisitId || selectedVisitState.id
  const selectedVisitId =
    rawSelectedVisitId && visits.some((v) => v.id === rawSelectedVisitId)
      ? rawSelectedVisitId
      : (visits[0]?.id ?? '')
  const setSelectedVisitId = (id: string) => setSelectedVisitState({ activeProp: activeVisitId, id })

  const [officeFilter, setOfficeFilter] = useState<OfficeFilter>('all')

  // Customizable Sticky-Tag section labels (persisted via user preferences + localStorage;
  // CONTRACTOR_DEFECTS_SECTION_ID remains strictly protected).
  const {
    labels: stickySectionLabels,
    saving: savingSectionLabels,
    addLabel: addStickySectionLabel,
    renameLabel: renameStickySectionLabel,
    deleteLabel: deleteStickySectionLabel,
    resetLabels: resetStickySectionLabels,
  } = useCustomLabels('dailySections', true)
  const [labelManagerOpen, setLabelManagerOpen] = useState(false)

  // ============================================================================
  // TAB 1 STATE: Instant Field Visit (Camera-First + Review/Sort + Quick Close)
  // ============================================================================
  const lastTagStorageKey = `masajid:last-tag:v1:${user.id}:${project.id}`
  const readLastTag = (): string => {
    try {
      return window.localStorage.getItem(lastTagStorageKey) || QUICK_SHOTS_SECTION_ID
    } catch {
      return QUICK_SHOTS_SECTION_ID
    }
  }
  const writeLastTag = (tagId: string) => {
    try {
      window.localStorage.setItem(lastTagStorageKey, tagId)
    } catch {
      // Ignore storage errors
    }
  }

  const initialNewDraft = (): LocalNewVisitDraft => {
    const stored = loadDraft<LocalNewVisitDraft>(draftStorageKey)
    if (stored) {
      return {
        ...stored,
        activeSectionId: stored.activeSectionId || readLastTag(),
        prepareForRafidBySection: stored.prepareForRafidBySection ?? {},
        visitReason: stored.visitReason ?? DEFAULT_VISIT_REASON,
      }
    }
    return {
      occurredAtLocal: toRiyadhInputValue(undefined),
      activeSectionId: readLastTag(),
      notesBySection: {},
      customSections: [],
      prepareForRafidBySection: {},
      visitReason: DEFAULT_VISIT_REASON,
      internalFollowUpNote: '',
      clientRequestId: createRequestId(),
    }
  }

  const [draft, setDraft] = useState<LocalNewVisitDraft>(initialNewDraft)
  const [hasEditedDraft, setHasEditedDraft] = useState<boolean>(() =>
    Boolean(loadDraft<LocalNewVisitDraft>(draftStorageKey)),
  )
  const [visitStep, setVisitStep] = useState<VisitStep>('camera')
  const [zoomLevel, setZoomLevel] = useState<CameraZoomLevel>('1x')
  const [quickCloseOpen, setQuickCloseOpen] = useState(false)
  const [pendingPhotos, setPendingPhotos] = useState<InstantPendingPhoto[]>([])
  const [draftHydrated, setDraftHydrated] = useState(false)
  const [savingNewVisit, setSavingNewVisit] = useState(false)
  const [saveProgress, setSaveProgress] = useState('')
  const [newVisitError, setNewVisitError] = useState('')
  const [cameraBanner, setCameraBanner] = useState('بدأت زيارة ميدانية جديدة')
  const [autoSavedLabel, setAutoSavedLabel] = useState('تم الحفظ تلقائيًا')

  // Custom section modal (AddTagBottomSheet for new_visit, modal for office_visit)
  const [customSectionMode, setCustomSectionMode] = useState<'none' | 'new_visit' | 'office_visit'>('none')
  const [customSectionName, setCustomSectionName] = useState('')

  // Lightbox preview (shared)
  const [lightbox, setLightbox] = useState<{ url: string; title: string; badge: string } | null>(null)
  const [toastMsg, setToastMsg] = useState('')

  const camInputRef = useRef<HTMLInputElement>(null)
  const galInputRef = useRef<HTMLInputElement>(null)
  const pendingPhotosRef = useRef<InstantPendingPhoto[]>([])

  useEffect(() => {
    pendingPhotosRef.current = pendingPhotos
  }, [pendingPhotos])

  const [deleteVisitTarget, setDeleteVisitTarget] = useState<{
    id: string
    title: string
    context: string
  } | null>(null)
  const [deletePhotoTarget, setDeletePhotoTarget] = useState<{
    id: string
    title: string
    context: string
    thumbnailUrl: string
  } | null>(null)
  const [deleteBusy, setDeleteBusy] = useState(false)
  const [deleteError, setDeleteError] = useState('')

  // Dismiss entry camera banner cleanly after 2.8s
  useEffect(() => {
    if (!cameraBanner) return
    const t = window.setTimeout(() => setCameraBanner(''), 2800)
    return () => window.clearTimeout(t)
  }, [cameraBanner])

  // Restore saved photo blobs from IndexedDB once on mount
  useEffect(() => {
    let active = true
    void loadDraftPhotos(draftStorageKey).then((stored) => {
      if (!active) return
      if (stored.length > 0) {
        const restored: InstantPendingPhoto[] = stored.map((s) => ({
          id: s.id,
          sectionId: s.sectionId,
          zoom: s.zoom,
          capturedAt: s.capturedAt,
          ...(s.voiceNote ? { voiceNote: s.voiceNote } : {}),
          file: new File([s.blob], s.name, { type: s.type || 'image/jpeg' }),
          previewUrl: URL.createObjectURL(s.blob),
        }))
        setPendingPhotos(restored)
        setHasEditedDraft(true)
        setCameraBanner(`تمت استعادة ${formatNumber(restored.length)} لقطات محفوظة تلقائيًا`)
      }
      setDraftHydrated(true)
    })
    return () => {
      active = false
    }
  }, [draftStorageKey])

  // Persist photo blobs silently into IndexedDB whenever pendingPhotos change
  useEffect(() => {
    if (!draftHydrated) return
    if (pendingPhotos.length === 0) {
      void clearDraftPhotos(draftStorageKey)
      return
    }
    void saveDraftPhotos(
      draftStorageKey,
      pendingPhotos.map((p) => ({
        id: p.id,
        sectionId: p.sectionId,
        zoom: p.zoom,
        capturedAt: p.capturedAt,
        ...(p.voiceNote ? { voiceNote: p.voiceNote } : {}),
        name: p.file.name,
        type: p.file.type || 'image/jpeg',
        blob: p.file,
      })),
    ).then(() => {
      setAutoSavedLabel('تم الحفظ تلقائيًا')
    })
  }, [pendingPhotos, draftStorageKey, draftHydrated])

  // Clean up object URLs on unmount
  useEffect(() => {
    return () => {
      for (const p of pendingPhotosRef.current) URL.revokeObjectURL(p.previewUrl)
    }
  }, [])

  const isDirty = canCreate && (hasEditedDraft || pendingPhotos.length > 0)
  useUnsavedChangesGuard(
    isDirty,
    'لديك صور أو ملاحظات غير محفوظة في الزيارة الميدانية. هل تريد المغادرة وتجاهلها؟',
  )

  function showToast(msg: string) {
    setToastMsg(msg)
    window.setTimeout(() => setToastMsg((curr) => (curr === msg ? '' : curr)), 3000)
  }

  function updateDraft(patch: Partial<LocalNewVisitDraft>) {
    setDraft((prev) => {
      const next = { ...prev, ...patch }
      saveDraft(draftStorageKey, next)
      return next
    })
    if (patch.activeSectionId && patch.activeSectionId !== CONTRACTOR_DEFECTS_SECTION_ID) {
      writeLastTag(patch.activeSectionId)
    }
    setHasEditedDraft(true)
    setAutoSavedLabel('تم الحفظ تلقائيًا')
    setNewVisitError('')
  }

  const allNewVisitTags = useMemo(() => {
    const presetMap = new Map(DEFAULT_STICKY_SECTIONS.map((s) => [s.id, s]))
    const configuredRafid: ReviewTagDefinition[] = stickySectionLabels.map((item) => {
      const builtIn = presetMap.get(item.id)
      return {
        id: item.id,
        label: item.label,
        isInternal: false,
        isCustom: !builtIn,
        quickPhrases: builtIn?.quickPhrases ?? GENERIC_QUICK_PHRASES,
      }
    })
    const configuredIds = new Set(configuredRafid.map((t) => t.id))
    const draftOnlyCustom: ReviewTagDefinition[] = draft.customSections
      .filter((c) => !configuredIds.has(c.id))
      .map((c) => ({
        id: c.id,
        label: c.label,
        isInternal: false,
        isCustom: true,
        quickPhrases: GENERIC_QUICK_PHRASES,
      }))
    const quickTag: ReviewTagDefinition = {
      id: QUICK_SHOTS_SECTION_ID,
      label: 'لقطات سريعة',
      isInternal: false,
      isCustom: false,
      quickPhrases: GENERIC_QUICK_PHRASES,
    }
    const defectsPreset = DEFAULT_STICKY_SECTIONS.find((s) => s.isInternal)!
    const defectsTag: ReviewTagDefinition = {
      id: defectsPreset.id,
      label: defectsPreset.label,
      isInternal: true,
      isCustom: false,
      quickPhrases: defectsPreset.quickPhrases,
    }
    return {
      quickTag,
      rafidTags: [...configuredRafid, ...draftOnlyCustom],
      defectsTag,
      orderedTags: [quickTag, ...configuredRafid, ...draftOnlyCustom, defectsTag],
    }
  }, [stickySectionLabels, draft.customSections])

  const activeNewTag = useMemo(() => {
    return (
      allNewVisitTags.orderedTags.find((t) => t.id === draft.activeSectionId) ??
      allNewVisitTags.quickTag
    )
  }, [draft.activeSectionId, allNewVisitTags])

  const newVisitCounts = useMemo(() => {
    const prepareMap = draft.prepareForRafidBySection ?? {}
    let rafidPhotos = 0
    let defectPhotos = 0
    let sectionNotes = 0
    const touchedSections = new Set<string>()
    for (const p of pendingPhotos) {
      touchedSections.add(p.sectionId)
      if (isInternalSectionId(p.sectionId)) {
        defectPhotos += 1
      } else if (prepareMap[p.sectionId] !== false) {
        rafidPhotos += 1
      }
    }
    for (const [sid, txt] of Object.entries(draft.notesBySection)) {
      if (txt.trim()) {
        touchedSections.add(sid)
        sectionNotes += 1
      }
    }
    return {
      rafidPhotos,
      defectPhotos,
      sectionNotes,
      totalPhotos: pendingPhotos.length,
      sectionsCount: touchedSections.size,
    }
  }, [pendingPhotos, draft.notesBySection, draft.prepareForRafidBySection])

  async function handleAddCapturedFile(file: File, capturedZoom: CameraZoomLevel) {
    if (!canCreate) return
    const targetSectionId = activeNewTag.id
    const compressed = await compressFormImage(file)
    const entry: InstantPendingPhoto = {
      id: createRequestId(),
      sectionId: targetSectionId,
      file: compressed,
      previewUrl: URL.createObjectURL(compressed),
      zoom: capturedZoom,
      capturedAt: new Date().toISOString(),
    }
    setPendingPhotos((prev) => [...prev, entry])
    setHasEditedDraft(true)
    setAutoSavedLabel('تم الحفظ تلقائيًا')
    setCameraBanner(`تمت إضافة لقطة في «${activeNewTag.isInternal ? 'داخلي' : activeNewTag.label}»`)
  }

  async function handlePickNewVisitPhotos(files: FileList | readonly File[] | null) {
    if (!files || files.length === 0 || !canCreate) return
    const rawList = Array.from(files)
    if (camInputRef.current) camInputRef.current.value = ''
    if (galInputRef.current) galInputRef.current.value = ''

    const targetSectionId = activeNewTag.id
    setSaveProgress(`جارٍ ضغط ${rawList.length === 1 ? 'الصورة' : `${rawList.length} صور`}…`)
    const added: InstantPendingPhoto[] = []
    for (const f of rawList) {
      const compressed = await compressFormImage(f)
      added.push({
        id: createRequestId(),
        sectionId: targetSectionId,
        file: compressed,
        previewUrl: URL.createObjectURL(compressed),
        zoom: zoomLevel,
        capturedAt: new Date().toISOString(),
      })
    }
    setPendingPhotos((prev) => [...prev, ...added])
    setHasEditedDraft(true)
    setSaveProgress('')
    setAutoSavedLabel('تم الحفظ تلقائيًا')
    setCameraBanner(
      `تمت إضافة ${added.length === 1 ? 'صورة واحدة' : `${formatNumber(added.length)} صور`} في «${activeNewTag.isInternal ? 'داخلي' : activeNewTag.label}»`,
    )
  }

  function handleCameraVoiceNote(text: string) {
    const clean = text.trim()
    if (!clean) return
    if (pendingPhotos.length > 0) {
      const lastPhoto = pendingPhotos[pendingPhotos.length - 1]!
      setPendingPhotos((prev) =>
        prev.map((p) =>
          p.id === lastPhoto.id
            ? { ...p, voiceNote: p.voiceNote ? `${p.voiceNote} ${clean}` : clean }
            : p,
        ),
      )
      const targetSecId = lastPhoto.sectionId
      const prevNote = draft.notesBySection[targetSecId] ?? ''
      updateDraft({
        notesBySection: {
          ...draft.notesBySection,
          [targetSecId]: prevNote.trim() ? `${prevNote.trim()}\n${clean}` : clean,
        },
      })
      setCameraBanner('تم إرفاق الملاحظة الصوتية بآخر لقطة')
      return
    }
    const prevNote = draft.notesBySection[activeNewTag.id] ?? ''
    updateDraft({
      notesBySection: {
        ...draft.notesBySection,
        [activeNewTag.id]: prevNote.trim() ? `${prevNote.trim()}\n${clean}` : clean,
      },
    })
    setCameraBanner(`تمت إضافة ملاحظة صوتية في «${activeNewTag.isInternal ? 'داخلي' : activeNewTag.label}»`)
  }

  function handleMovePendingPhotos(photoIds: readonly string[], targetSectionId: string) {
    const idSet = new Set(photoIds)
    setPendingPhotos((prev) =>
      prev.map((p) => (idSet.has(p.id) ? { ...p, sectionId: targetSectionId } : p)),
    )
    setHasEditedDraft(true)
    setAutoSavedLabel('تم الحفظ تلقائيًا')
  }

  function removePendingPhoto(photoId: string) {
    setPendingPhotos((prev) => {
      const target = prev.find((p) => p.id === photoId)
      if (target) URL.revokeObjectURL(target.previewUrl)
      return prev.filter((p) => p.id !== photoId)
    })
  }

  async function handleCopyDraftSummary(onlySectionId?: string) {
    const prepareMap = draft.prepareForRafidBySection ?? {}
    const draftSections: DailyVisitSectionRecord[] = allNewVisitTags.orderedTags
      .filter((t) => !t.isInternal)
      .filter((t) => {
        const hasPhoto = pendingPhotos.some((p) => p.sectionId === t.id)
        const hasNote = Boolean((draft.notesBySection[t.id] ?? '').trim())
        return hasPhoto || hasNote
      })
      .map((t) => ({
        id: t.id,
        label: t.label,
        note: (draft.notesBySection[t.id] ?? '').trim(),
        prepareForRafid: prepareMap[t.id] ?? true,
      }))

    const occurredAt = fromRiyadhInputValue(draft.occurredAtLocal) ?? new Date().toISOString()
    const tempPayload: DailyVisitV2Payload = {
      v: 2,
      rafidStatus: 'pending',
      rafidUploadedAt: null,
      visitReason: (draft.visitReason ?? DEFAULT_VISIT_REASON).trim() || DEFAULT_VISIT_REASON,
      internalFollowUpNote: draft.internalFollowUpNote.trim(),
      sections: draftSections,
      photoSections: {},
      contractorDefects: buildEmptyContractorDefects(occurredAt),
    }

    const text = generateVisitRafidText({
      mosqueName: project.mosqueName || project.name,
      occurredAtIso: occurredAt,
      supervisorName: user.name,
      payload: tempPayload,
      onlySectionId,
    })
    await copyTextToClipboard(text)
    showToast(onlySectionId ? 'تم نسخ ملخص القسم (دون الداخلي)' : 'تم نسخ ملخص الزيارة (دون الداخلي)')
  }

  async function handleSaveAndCloseVisit() {
    if (!canCreate || savingNewVisit) return
    const occurredAt = fromRiyadhInputValue(draft.occurredAtLocal)
    if (!occurredAt) {
      setNewVisitError('اختر تاريخ ووقت الزيارة بصيغة صحيحة قبل الحفظ.')
      return
    }
    if (
      newVisitCounts.sectionsCount === 0 &&
      !draft.internalFollowUpNote.trim()
    ) {
      setNewVisitError('أضف صورة واحدة أو ملاحظة في أي قسم على الأقل قبل حفظ الزيارة.')
      return
    }

    const finalVisitReason = (draft.visitReason ?? DEFAULT_VISIT_REASON).trim() || DEFAULT_VISIT_REASON

    setSavingNewVisit(true)
    setNewVisitError('')
    setSaveProgress('جارٍ إنشاء سجل الزيارة الميدانية…')

    try {
      const prepareMap = draft.prepareForRafidBySection ?? {}
      const allTags = allNewVisitTags.orderedTags
      const activeSections: DailyVisitSectionRecord[] = []
      for (const tag of allTags) {
        const note = (draft.notesBySection[tag.id] ?? '').trim()
        const hasPhotos = pendingPhotos.some((p) => p.sectionId === tag.id)
        if (!note && !hasPhotos) continue
        const rafidFlag = tag.isInternal ? false : (prepareMap[tag.id] ?? true)
        activeSections.push({
          id: tag.id,
          label: tag.label,
          note,
          ...(tag.isInternal ? { isInternal: true } : {}),
          ...(tag.isCustom ? { isCustom: true } : {}),
          ...(rafidFlag === false && !tag.isInternal ? { prepareForRafid: false } : {}),
        })
      }

      const initialPayload: DailyVisitV2Payload = {
        v: 2,
        rafidStatus: 'pending',
        rafidUploadedAt: null,
        visitReason: finalVisitReason,
        internalFollowUpNote: draft.internalFollowUpNote.trim(),
        sections: activeSections,
        photoSections: {},
        contractorDefects: buildEmptyContractorDefects(occurredAt),
      }

      const created = await api<VisitRecord>(
        `projects/${encodeURIComponent(project.id)}/visits`,
        'POST',
        {
          occurredAt,
          notes: buildReadableVisitSummary(initialPayload, occurredAt),
          followUpActions: serializeDailyVisitPayload(initialPayload, occurredAt),
          clientRequestId: draft.clientRequestId,
        },
      )

      const existingPhotoSections = parseVisitToDailyV2(created).payload.photoSections
      const uploadedPhotoSections: Record<string, string[]> = { ...existingPhotoSections }
      const uploadedPhotoMeta: Record<string, DailyVisitPhotoMeta> = {}
      const labelBySectionId = new Map(allTags.map((t) => [t.id, t.label]))
      const succeededPhotos: InstantPendingPhoto[] = []
      const failedPhotos: InstantPendingPhoto[] = []
      let lastUploadError: unknown = null

      for (let i = 0; i < pendingPhotos.length; i++) {
        const item = pendingPhotos[i]!
        setSaveProgress(`جارٍ رفع الصورة ${i + 1} من ${pendingPhotos.length}…`)
        try {
          const uploaded = await uploadAttachmentFile<AttachmentRecord>({
            projectId: project.id,
            visitId: created.id,
            caption: labelBySectionId.get(item.sectionId) ?? '',
            clientRequestId: createRequestId(),
            file: item.file,
          })
          uploadedPhotoSections[uploaded.id] = [item.sectionId]
          uploadedPhotoMeta[uploaded.id] = {
            zoom: item.zoom,
            capturedAt: item.capturedAt,
            ...(item.voiceNote ? { voiceNote: item.voiceNote } : {}),
          }
          succeededPhotos.push(item)
        } catch (uploadErr) {
          failedPhotos.push(item)
          lastUploadError = uploadErr
        }
      }

      if (succeededPhotos.length > 0) {
        setSaveProgress('جارٍ ربط الصور بالأقسام وحفظ الزيارة…')
        const finalPayload: DailyVisitV2Payload = {
          ...initialPayload,
          photoSections: uploadedPhotoSections,
          photoMeta: uploadedPhotoMeta,
        }
        await api<VisitRecord>(
          `projects/${encodeURIComponent(project.id)}/visits/${encodeURIComponent(created.id)}`,
          'PATCH',
          {
            notes: buildReadableVisitSummary(finalPayload, occurredAt),
            followUpActions: serializeDailyVisitPayload(finalPayload, occurredAt),
          },
        )
      }

      if (failedPhotos.length > 0) {
        for (const p of succeededPhotos) URL.revokeObjectURL(p.previewUrl)
        setPendingPhotos(failedPhotos)
        onRefresh(created.id)
        const reason = errorMessage(lastUploadError)
        const alertMsg =
          succeededPhotos.length > 0
            ? `تم حفظ الزيارة ورفع ${formatNumber(succeededPhotos.length)} صور، لكن تعذّر رفع ${formatNumber(failedPhotos.length)} صور (${reason}). أُبقيت الصور التي تعذّر رفعها لإعادة المحاولة.`
            : `تم حفظ بيانات الزيارة، لكن فشل رفع ${formatNumber(failedPhotos.length)} صور (${reason}). أُبقيت الصور لإعادة المحاولة.`
        setNewVisitError(alertMsg)
        showToast(`تعذّر رفع ${formatNumber(failedPhotos.length)} صور — أعد المحاولة.`)
        return
      }

      // Clean local & IndexedDB draft, close sheet, open Office Station with this visit selected
      for (const p of pendingPhotos) URL.revokeObjectURL(p.previewUrl)
      setPendingPhotos([])
      clearDraft(draftStorageKey)
      void clearDraftPhotos(draftStorageKey)
      setQuickCloseOpen(false)
      setVisitStep('camera')
      setHasEditedDraft(false)
      setDraft({
        occurredAtLocal: toRiyadhInputValue(undefined),
        activeSectionId: readLastTag(),
        notesBySection: {},
        customSections: [],
        prepareForRafidBySection: {},
        visitReason: DEFAULT_VISIT_REASON,
        internalFollowUpNote: '',
        clientRequestId: createRequestId(),
      })
      setSelectedVisitId(created.id)
      setOfficeFilter('all')
      setOfficeSectionFilter('all')
      setMainTab('office_log')
      onRefresh(created.id)
      showToast('تم حفظ وإغلاق الزيارة وإرسالها لسجل الزيارات وتجهيز رافد.')
    } catch (err) {
      setNewVisitError(errorMessage(err))
    } finally {
      setSavingNewVisit(false)
      setSaveProgress('')
    }
  }

  // ============================================================================
  // TAB 2 STATE: Office Station (Saved Visits + Batch Sharing + Rafid ZIP)
  // ============================================================================
  const [officeBusy, setOfficeBusy] = useState(false)
  const [zipProgress, setZipProgress] = useState('')
  const [showShareModal, setShowShareModal] = useState(false)
  const [shareTargetIds, setShareTargetIds] = useState<string[]>([])

  const activeOfficeEntry = useMemo(
    () => parsedVisits.find((v) => v.visit.id === selectedVisitId) ?? parsedVisits[0] ?? null,
    [parsedVisits, selectedVisitId],
  )

  const activeOfficeKey = activeOfficeEntry
    ? `${activeOfficeEntry.visit.id}:${activeOfficeEntry.visit.updatedAt}:${activeOfficeEntry.visit.followUpActions ?? ''}`
    : ''

  const [officeSectionState, setOfficeSectionState] = useState<{ key: string; value: string }>({
    key: '',
    value: 'all',
  })
  const officeSectionFilter = officeSectionState.key === activeOfficeKey ? officeSectionState.value : 'all'
  const setOfficeSectionFilter = (value: string) => setOfficeSectionState({ key: activeOfficeKey, value })

  const [officeErrorState, setOfficeErrorState] = useState<{ key: string; value: string }>({
    key: '',
    value: '',
  })
  const officeError = officeErrorState.key === activeOfficeKey ? officeErrorState.value : ''
  const setOfficeError = (value: string) => setOfficeErrorState({ key: activeOfficeKey, value })

  const [selectedPhotosState, setSelectedPhotosState] = useState<{ key: string; ids: string[] }>({
    key: '',
    ids: [],
  })
  const selectedPhotoIds = selectedPhotosState.key === activeOfficeKey ? selectedPhotosState.ids : []
  const setSelectedPhotoIds = (next: string[] | ((prev: string[]) => string[])) => {
    setSelectedPhotosState((prev) => {
      const current = prev.key === activeOfficeKey ? prev.ids : []
      const resolved = typeof next === 'function' ? next(current) : next
      return { key: activeOfficeKey, ids: resolved }
    })
  }

  const defaultEditingNotesMap = useMemo(() => {
    if (!activeOfficeEntry) return {} as Record<string, string>
    const notesMap: Record<string, string> = {}
    for (const sec of activeOfficeEntry.payload.sections) {
      notesMap[sec.id] = formatDatedSectionText(sec, activeOfficeEntry.visit.occurredAt)
    }
    return notesMap
  }, [activeOfficeEntry])

  const [editingNotesState, setEditingNotesState] = useState<{ key: string; map: Record<string, string> }>({
    key: '',
    map: {},
  })
  const editingNotesMap = editingNotesState.key === activeOfficeKey ? editingNotesState.map : defaultEditingNotesMap
  const setEditingNotesMap = (
    next: Record<string, string> | ((prev: Record<string, string>) => Record<string, string>),
  ) => {
    setEditingNotesState((prev) => {
      const current = prev.key === activeOfficeKey ? prev.map : defaultEditingNotesMap
      const resolved = typeof next === 'function' ? next(current) : next
      return { key: activeOfficeKey, map: resolved }
    })
  }

  const officeKpis = useMemo(() => {
    let pending = 0
    let uploaded = 0
    let readyPhotos = 0
    for (const item of parsedVisits) {
      if (item.payload.rafidStatus === 'uploaded') uploaded += 1
      else pending += 1
      readyPhotos += countRafidPhotos(item.allAttachments, item.payload.photoSections)
    }
    return {
      total: parsedVisits.length,
      pending,
      uploaded,
      readyPhotos,
    }
  }, [parsedVisits])

  const filteredVisits = useMemo(() => {
    if (officeFilter === 'all') return parsedVisits
    return parsedVisits.filter((v) => v.payload.rafidStatus === officeFilter)
  }, [parsedVisits, officeFilter])

  async function persistOfficePayload(
    visit: VisitRecord,
    nextPayload: DailyVisitV2Payload,
    successToast: string,
  ) {
    if (!visit.canEdit) return
    setOfficeBusy(true)
    setOfficeError('')
    try {
      await api<VisitRecord>(
        `projects/${encodeURIComponent(project.id)}/visits/${encodeURIComponent(visit.id)}`,
        'PATCH',
        {
          notes: buildReadableVisitSummary(nextPayload, visit.occurredAt),
          followUpActions: serializeDailyVisitPayload(nextPayload, visit.occurredAt),
        },
      )
      onRefresh(visit.id)
      showToast(successToast)
    } catch (err) {
      setOfficeError(errorMessage(err))
    } finally {
      setOfficeBusy(false)
    }
  }

  function handleSaveSectionNote(sectionId: string) {
    if (!activeOfficeEntry || !activeOfficeEntry.visit.canEdit) return
    const nextText = (editingNotesMap[sectionId] ?? '').trim()
    const currentSec = activeOfficeEntry.payload.sections.find((s) => s.id === sectionId)
    if (!currentSec) return
    const prevFormatted = formatDatedSectionText(currentSec, activeOfficeEntry.visit.occurredAt)
    if (nextText === prevFormatted) return

    const nextPayload: DailyVisitV2Payload = {
      ...activeOfficeEntry.payload,
      sections: activeOfficeEntry.payload.sections.map((s) =>
        s.id === sectionId ? { ...s, note: nextText } : s,
      ),
    }
    void persistOfficePayload(
      activeOfficeEntry.visit,
      nextPayload,
      `تم حفظ نص قسم «${currentSec.label}».`,
    )
  }

  async function handleToggleRafidStatus() {
    if (!activeOfficeEntry) return
    const nextStatus: RafidUploadStatus =
      activeOfficeEntry.payload.rafidStatus === 'uploaded' ? 'pending' : 'uploaded'
    setOfficeBusy(true)
    setOfficeError('')
    try {
      await api(
        `projects/${encodeURIComponent(project.id)}/visits/${encodeURIComponent(activeOfficeEntry.visit.id)}/rafid`,
        'POST',
        { rafidStatus: nextStatus },
      )
      onRefresh(activeOfficeEntry.visit.id)
      showToast(
        nextStatus === 'uploaded'
          ? '✓ تم اعتماد الزيارة: تم الرفع في رافد.'
          : 'تمت إعادة حالة الزيارة إلى «بانتظار الرفع لرافد».',
      )
    } catch (err) {
      setOfficeError(errorMessage(err))
    } finally {
      setOfficeBusy(false)
    }
  }

  function toggleSelectPhoto(attachmentId: string) {
    setSelectedPhotoIds((prev) =>
      prev.includes(attachmentId)
        ? prev.filter((id) => id !== attachmentId)
        : [...prev, attachmentId],
    )
  }

  function handleConfirmSharePhotos() {
    if (!activeOfficeEntry || selectedPhotoIds.length === 0 || shareTargetIds.length === 0) return
    const nextPayload = sharePhotosWithSections(
      activeOfficeEntry.payload,
      selectedPhotoIds,
      shareTargetIds,
    )
    setShowShareModal(false)
    setSelectedPhotoIds([])
    setShareTargetIds([])
    void persistOfficePayload(
      activeOfficeEntry.visit,
      nextPayload,
      `🔗 تمت مشاركة ${selectedPhotoIds.length === 1 ? 'صورة واحدة' : `${selectedPhotoIds.length} صور`} مع الأقسام المختارة دون إعادة رفع.`,
    )
  }

  function handleUnsharePhoto(attachmentId: string, sectionId: string, sectionLabel: string) {
    if (!activeOfficeEntry || !activeOfficeEntry.visit.canEdit) return
    const nextPayload = unsharePhotoFromSection(activeOfficeEntry.payload, attachmentId, sectionId)
    void persistOfficePayload(
      activeOfficeEntry.visit,
      nextPayload,
      `تمت إزالة النسخة المشتركة من «${sectionLabel}» مع الإبقاء عليها في قسمها الأصلي.`,
    )
  }

  function handleConfirmAddCustomSection() {
    const clean = customSectionName.trim().slice(0, 60)
    if (!clean) return
    const slug = `custom_${createRequestId().replace(/-/g, '').slice(0, 12)}`

    if (customSectionMode === 'new_visit') {
      updateDraft({
        customSections: [...draft.customSections, { id: slug, label: clean }],
        activeSectionId: slug,
      })
      setCustomSectionMode('none')
      setCustomSectionName('')
      showToast(`تمت إضافة قسم «${clean}»`)
      return
    }

    if (customSectionMode === 'office_visit' && activeOfficeEntry) {
      // Allow activating an existing preset OR creating a new custom sorting section
      const existingByName = activeOfficeEntry.payload.sections.find(
        (s) => s.label.trim() === clean,
      )
      if (existingByName) {
        setOfficeSectionFilter(existingByName.id)
        setCustomSectionMode('none')
        setCustomSectionName('')
        return
      }
      const preset = DEFAULT_STICKY_SECTIONS.find((p) => !p.isInternal && p.label === clean)
      const nextSec: DailyVisitSectionRecord = {
        id: preset?.id ?? slug,
        label: preset?.label ?? clean,
        note: '',
        ...(preset ? {} : { isCustom: true }),
      }
      const nextPayload: DailyVisitV2Payload = {
        ...activeOfficeEntry.payload,
        sections: [...activeOfficeEntry.payload.sections, nextSec],
      }
      setCustomSectionMode('none')
      setCustomSectionName('')
      void persistOfficePayload(
        activeOfficeEntry.visit,
        nextPayload,
        `تمت إضافة قسم «${nextSec.label}» للفرز.`,
      )
    }
  }

  function handleAddPresetSortingSection(presetId: string, presetLabel: string) {
    if (!activeOfficeEntry || !activeOfficeEntry.visit.canEdit) return
    if (activeOfficeEntry.payload.sections.some((s) => s.id === presetId)) {
      setOfficeSectionFilter(presetId)
      setCustomSectionMode('none')
      return
    }
    const nextPayload: DailyVisitV2Payload = {
      ...activeOfficeEntry.payload,
      sections: [
        ...activeOfficeEntry.payload.sections,
        { id: presetId, label: presetLabel, note: '' },
      ],
    }
    setCustomSectionMode('none')
    void persistOfficePayload(
      activeOfficeEntry.visit,
      nextPayload,
      `تمت إضافة قسم «${presetLabel}» للفرز.`,
    )
  }

  async function handleCopyText(onlySectionId?: string) {
    if (!activeOfficeEntry) return
    // Use latest edited textarea text when copying
    const mergedPayload: DailyVisitV2Payload = {
      ...activeOfficeEntry.payload,
      sections: activeOfficeEntry.payload.sections.map((s) => ({
        ...s,
        note: editingNotesMap[s.id] !== undefined ? editingNotesMap[s.id]! : s.note,
      })),
    }
    const text = generateVisitRafidText({
      mosqueName: project.mosqueName || project.name,
      occurredAtIso: activeOfficeEntry.visit.occurredAt,
      supervisorName: activeOfficeEntry.visit.createdByName,
      payload: mergedPayload,
      onlySectionId,
    })
    await copyTextToClipboard(text)
    showToast(onlySectionId ? '✓ تم نسخ نص القسم الجاهز لرافد!' : '✓ تم نسخ نص رافد الجاهز للزيارة كاملة!')
  }

  async function handleDownloadZip(onlySectionId?: string) {
    if (!activeOfficeEntry || officeBusy) return
    setOfficeBusy(true)
    setOfficeError('')
    setZipProgress('جارٍ تجميع حزمة رافد (ZIP)…')
    try {
      const mergedPayload: DailyVisitV2Payload = {
        ...activeOfficeEntry.payload,
        sections: activeOfficeEntry.payload.sections.map((s) => ({
          ...s,
          note: editingNotesMap[s.id] !== undefined ? editingNotesMap[s.id]! : s.note,
        })),
      }
      const res = await downloadRafidZipBundle({
        mosqueName: project.mosqueName || project.name,
        occurredAtIso: activeOfficeEntry.visit.occurredAt,
        supervisorName: activeOfficeEntry.visit.createdByName,
        payload: mergedPayload,
        allAttachments: activeOfficeEntry.allAttachments,
        onlySectionId,
        onProgress: setZipProgress,
      })
      showToast(
        `📦 تم تنزيل حزمة رافد (${formatNumber(res.exportedSections)} أقسام • ${formatNumber(res.exportedPhotos)} صورة + ملف النصوص).`,
      )
    } catch (err) {
      setOfficeError(errorMessage(err))
    } finally {
      setOfficeBusy(false)
      setZipProgress('')
    }
  }

  async function handleConfirmDeleteVisit() {
    if (!deleteVisitTarget) return
    setDeleteBusy(true)
    setDeleteError('')
    try {
      await softDeleteEntity('visit', deleteVisitTarget.id)
      setDeleteVisitTarget(null)
      setSelectedVisitId('')
      showToast('تم نقل الزيارة إلى سلة المحذوفات.')
      onRefresh()
    } catch (err) {
      setDeleteError(errorMessage(err))
    } finally {
      setDeleteBusy(false)
    }
  }

  async function handleConfirmDeletePhoto() {
    if (!deletePhotoTarget) return
    setDeleteBusy(true)
    setDeleteError('')
    try {
      await softDeleteEntity('attachment', deletePhotoTarget.id)
      setDeletePhotoTarget(null)
      showToast('تم نقل الصورة إلى سلة المحذوفات.')
      onRefresh()
    } catch (err) {
      setDeleteError(errorMessage(err))
    } finally {
      setDeleteBusy(false)
    }
  }

  const activeVisitIsoPreview = fromRiyadhInputValue(draft.occurredAtLocal) ?? new Date().toISOString()

  return (
    <div className="dv-page">
      {/* Hidden Camera & Gallery inputs for Tab 1 */}
      <input
        ref={camInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="hidden"
        style={{ display: 'none' }}
        aria-hidden="true"
        tabIndex={-1}
        onChange={(e) => void handlePickNewVisitPhotos(e.target.files)}
      />
      <input
        ref={galInputRef}
        type="file"
        accept="image/*"
        multiple
        className="hidden"
        style={{ display: 'none' }}
        aria-hidden="true"
        tabIndex={-1}
        onChange={(e) => void handlePickNewVisitPhotos(e.target.files)}
      />

      {/* Unified Quiet Header Row: shown in Office Log and Review (Camera-First owns its own floating top bar) */}
      {(mainTab === 'office_log' || visitStep === 'review') && (
        <div className="dv-top-nav">
          <Link className="dv-back-pill" to={base}>
            العودة لرئيسية المشروع
          </Link>

          <div className="dv-main-tabs" role="tablist" aria-label="أوضاع المتابعة اليومية">
            <button
              type="button"
              role="tab"
              className={`dv-main-tab${mainTab === 'new_visit' ? ' is-active' : ''}`}
              aria-selected={mainTab === 'new_visit'}
              onClick={() => {
                setMainTab('new_visit')
                setVisitStep('camera')
              }}
            >
              زيارة ميدانية جديدة
            </button>
            <button
              type="button"
              role="tab"
              className={`dv-main-tab${mainTab === 'office_log' ? ' is-active' : ''}`}
              aria-selected={mainTab === 'office_log'}
              onClick={() => setMainTab('office_log')}
            >
              <span>سجل الزيارات وتجهيز رافد</span>
              {pendingVisitsCount > 0 && (
                <span className="dv-tab-badge" aria-label={`${pendingVisitsCount} زيارات بانتظار الرفع`}>
                  {formatNumber(pendingVisitsCount)}
                </span>
              )}
            </button>
          </div>
        </div>
      )}

      {/* =====================================================================
          TAB 1: INSTANT FIELD VISIT (CAMERA-FIRST & REVIEW/QUICK SORT)
         ===================================================================== */}
      {mainTab === 'new_visit' && visitStep === 'camera' && (
        <InstantCameraView
          projectName={project.mosqueName || project.name}
          projectBackUrl={base}
          tags={allNewVisitTags.orderedTags}
          activeTagId={activeNewTag.id}
          zoomLevel={zoomLevel}
          photos={pendingPhotos}
          totalCount={newVisitCounts.totalPhotos}
          autoSavedLabel={autoSavedLabel}
          bannerMessage={cameraBanner || saveProgress}
          canCapture={canCreate}
          saving={savingNewVisit}
          onSelectTag={(tagId) => updateDraft({ activeSectionId: tagId })}
          onChangeZoom={(nextZoom) => setZoomLevel(nextZoom)}
          onCaptureFile={(file, capturedZoom) => handleAddCapturedFile(file, capturedZoom)}
          onOpenGallery={() => galInputRef.current?.click()}
          onOpenNativeCamera={() => camInputRef.current?.click()}
          onOpenAddTag={() => {
            setCustomSectionName('')
            setCustomSectionMode('new_visit')
          }}
          onOpenReview={() => setVisitStep('review')}
          onOpenHistory={() => setMainTab('office_log')}
          onVoiceNote={handleCameraVoiceNote}
          onNotice={(msg) => setCameraBanner(msg)}
        />
      )}

      {mainTab === 'new_visit' && visitStep === 'review' && (
        <VisitReviewView
          projectName={project.mosqueName || project.name}
          photos={pendingPhotos}
          tags={allNewVisitTags.orderedTags}
          notesBySection={draft.notesBySection}
          prepareForRafidBySection={draft.prepareForRafidBySection ?? {}}
          canEdit={canCreate}
          saving={savingNewVisit}
          onBackToCamera={() => setVisitStep('camera')}
          onOpenSaveSheet={() => {
            setNewVisitError('')
            setQuickCloseOpen(true)
          }}
          onOpenLabelManager={() => setLabelManagerOpen(true)}
          onMovePhotos={handleMovePendingPhotos}
          onRemovePhoto={removePendingPhoto}
          onChangeNote={(sectionId, note) =>
            updateDraft({
              notesBySection: {
                ...draft.notesBySection,
                [sectionId]: note,
              },
            })
          }
          onTogglePrepareForRafid={(sectionId, nextValue) =>
            updateDraft({
              prepareForRafidBySection: {
                ...(draft.prepareForRafidBySection ?? {}),
                [sectionId]: nextValue,
              },
            })
          }
          onCopySummary={(onlySectionId) => void handleCopyDraftSummary(onlySectionId)}
          onPreviewPhoto={(photo, sectionLabel) =>
            setLightbox({
              url: photo.previewUrl,
              title: `${sectionLabel} — ${formatSaudiShortTime(photo.capturedAt)}`,
              badge: photo.zoom,
            })
          }
          onNotice={showToast}
        />
      )}

      {/* =====================================================================
          TAB 2: OFFICE STATION (SAVED VISITS + BATCH SHARING + RAFID ZIP)
         ===================================================================== */}
      {mainTab === 'office_log' && (
        <div className="dv-stack">
          {/* 4 KPI Summary Cards */}
          <section className="dv-kpi-grid" aria-label="إحصاءات الزيارات وتجهيز رافد">
            <div className="dv-kpi-card">
              <span>إجمالي الزيارات</span>
              <strong>{formatNumber(officeKpis.total)}</strong>
            </div>
            <div className="dv-kpi-card dv-kpi-card--amber">
              <span>بانتظار الرفع لرافد</span>
              <strong>{formatNumber(officeKpis.pending)}</strong>
            </div>
            <div className="dv-kpi-card dv-kpi-card--mint">
              <span>تم الرفع في رافد ✓</span>
              <strong>{formatNumber(officeKpis.uploaded)}</strong>
            </div>
            <div className="dv-kpi-card">
              <span>إجمالي صور رافد الجاهزة</span>
              <strong className="dv-kpi-accent">{formatNumber(officeKpis.readyPhotos)}</strong>
            </div>
          </section>

          {/* Saved Visits Selector Strip */}
          <section className="dv-card dv-visits-list-card" aria-label="سجل الزيارات الميدانية">
            <div className="dv-visits-list-head">
              <h2>سجل الزيارات الميدانية</h2>
              <div className="dv-filter-pills" role="group" aria-label="تصفية الزيارات حسب حالة رافد">
                {(
                  [
                    ['all', `الكل (${formatNumber(officeKpis.total)})`],
                    ['pending', `بانتظار الرفع لرافد (${formatNumber(officeKpis.pending)})`],
                    ['uploaded', `تم الرفع في رافد ✓ (${formatNumber(officeKpis.uploaded)})`],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    className={`dv-filter-pill${officeFilter === key ? ' is-active' : ''}`}
                    aria-pressed={officeFilter === key}
                    onClick={() => setOfficeFilter(key)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            {filteredVisits.length === 0 ? (
              <EmptyState title="لا توجد زيارات ميدانية مطابقة للتصفية الحالية">
                <p>سجّل زيارة ميدانية جديدة أو غيّر حالة التصفية أعلاه.</p>
                {canCreate && (
                  <button
                    type="button"
                    className="dv-btn dv-btn--primary"
                    onClick={() => setMainTab('new_visit')}
                  >
                    + تسجيل زيارة ميدانية جديدة
                  </button>
                )}
              </EmptyState>
            ) : (
              <div className="dv-visits-strip">
                {filteredVisits.map((entry) => {
                  const isSel = activeOfficeEntry?.visit.id === entry.visit.id
                  const rafidSecs = getRafidSections(entry.payload)
                  const rafidCount = countRafidPhotos(entry.allAttachments, entry.payload.photoSections)
                  const defectCount = countDefectPhotos(entry.allAttachments, entry.payload.photoSections)
                  const isUploaded = entry.payload.rafidStatus === 'uploaded'

                  return (
                    <button
                      key={entry.visit.id}
                      type="button"
                      className={`dv-visit-chip${isSel ? ' is-selected' : ''}`}
                      onClick={() => setSelectedVisitId(entry.visit.id)}
                    >
                      <div className="dv-visit-chip-top">
                        <strong>زيارة ميدانية — {formatSaudiSlashDate(entry.visit.occurredAt)}</strong>
                        <span className={`dv-pill ${isUploaded ? 'dv-pill--mint' : 'dv-pill--amber'}`}>
                          {isUploaded ? 'تم الرفع ✓' : 'بانتظار رافد'}
                        </span>
                      </div>
                      <div className="dv-visit-chip-meta">
                        {entry.payload.visitReason && (
                          <span className="dv-reason-pill">{entry.payload.visitReason}</span>
                        )}
                        <span>{entry.visit.createdByName}</span>
                        <span>·</span>
                        <span>
                          {formatNumber(rafidSecs.length)} أقسام ({formatNumber(rafidCount)} صورة)
                        </span>
                        {defectCount > 0 && (
                          <>
                            <span>·</span>
                            <span className="dv-meta-defect">
                              {formatNumber(defectCount)} عيوب داخلية
                            </span>
                          </>
                        )}
                      </div>
                    </button>
                  )
                })}
              </div>
            )}
          </section>

          {/* Active Visit Rafid Sorting & Export Workstation */}
          {activeOfficeEntry && (
            <>
              <section className="dv-card dv-station-header" aria-label="محطة الفرز وتجهيز رافد">
                <div className="dv-station-top">
                  <div className="dv-station-title-wrap">
                    <div className="dv-station-title-line">
                      <h2>
                        محطة الفرز وتجهيز رافد — زيارة ميدانية —{' '}
                        {formatSaudiSlashDate(activeOfficeEntry.visit.occurredAt)}
                      </h2>
                      {activeOfficeEntry.payload.visitReason && (
                        <span className="dv-reason-pill">
                          {activeOfficeEntry.payload.visitReason}
                        </span>
                      )}
                      <span
                        className={`dv-pill ${activeOfficeEntry.payload.rafidStatus === 'uploaded' ? 'dv-pill--mint' : 'dv-pill--amber'}`}
                      >
                        {activeOfficeEntry.payload.rafidStatus === 'uploaded'
                          ? 'تم الرفع في رافد ✓'
                          : 'بانتظار الرفع لرافد'}
                      </span>
                    </div>
                    <p className="dv-station-sub">
                      المشرف: <strong>{activeOfficeEntry.visit.createdByName}</strong> · الوقت:{' '}
                      <span dir="ltr">{formatSaudiShortTime(activeOfficeEntry.visit.occurredAt)}</span>
                      {activeOfficeEntry.isLegacy ? ' · (زيارة محفوظة سابقًا — توافق عكسي)' : ''}
                    </p>
                  </div>

                  <div className="dv-station-actions">
                    <button
                      type="button"
                      className="dv-btn dv-btn--primary"
                      disabled={officeBusy}
                      onClick={() => void handleDownloadZip()}
                    >
                      📦 تنزيل حزمة رافد (ZIP)
                    </button>
                    <button
                      type="button"
                      className="dv-btn dv-btn--amber"
                      onClick={() => void handleCopyText()}
                    >
                      📋 نسخ نص رافد الجاهز
                    </button>
                    <button
                      type="button"
                      className={`dv-btn ${activeOfficeEntry.payload.rafidStatus === 'uploaded' ? 'dv-btn--outline' : 'dv-btn--mint-outline'}`}
                      disabled={officeBusy}
                      onClick={() => void handleToggleRafidStatus()}
                    >
                      {activeOfficeEntry.payload.rafidStatus === 'uploaded'
                        ? 'إعادة لـ بانتظار الرفع'
                        : 'اعتماد: تم الرفع في رافد ✓'}
                    </button>
                    {activeOfficeEntry.visit.canEdit && (
                      <button
                        type="button"
                        className="dv-btn dv-btn--outline"
                        disabled={officeBusy || deleteBusy}
                        onClick={() => {
                          setDeleteError('')
                          setDeleteVisitTarget({
                            id: activeOfficeEntry.visit.id,
                            title: `زيارة ميدانية — ${formatSaudiSlashDate(activeOfficeEntry.visit.occurredAt)}`,
                            context: `${project.mosqueName || project.name} · المشرف: ${activeOfficeEntry.visit.createdByName}`,
                          })
                        }}
                      >
                        🗑️ حذف الزيارة
                      </button>
                    )}
                  </div>
                </div>

                <div className="dv-tip-bar">
                  💡 <strong>لفرز الصور المشتركة (مثل اللياسة وألواح الطين):</strong> حدّد الصور المطلوبة ثم اضغط «🔗 مشاركة نسخة مع قسم آخر» — ستُدرج تلقائيًا داخل المجلدين عند تنزيل ملف الـ ZIP دون إعادة رفع.
                </div>

                {/* Section Filter Pills + Add Sorting Section */}
                <div className="dv-station-sections-bar">
                  <button
                    type="button"
                    className={`dv-sec-filter-pill${officeSectionFilter === 'all' ? ' is-active' : ''}`}
                    onClick={() => setOfficeSectionFilter('all')}
                  >
                    كل أقسام رافد ({formatNumber(getRafidSections(activeOfficeEntry.payload).length)})
                  </button>
                  {getRafidSections(activeOfficeEntry.payload).map((sec) => {
                    const cnt = getAttachmentsForSection(
                      sec.id,
                      activeOfficeEntry.allAttachments,
                      activeOfficeEntry.payload.photoSections,
                    ).length
                    return (
                      <button
                        key={sec.id}
                        type="button"
                        className={`dv-sec-filter-pill${officeSectionFilter === sec.id ? ' is-active' : ''}`}
                        onClick={() => setOfficeSectionFilter(sec.id)}
                      >
                        {sec.label} ({formatNumber(cnt)})
                      </button>
                    )
                  })}
                  {activeOfficeEntry.visit.canEdit && (
                    <button
                      type="button"
                      className="dv-sec-filter-pill dv-sec-filter-pill--add"
                      onClick={() => {
                        setCustomSectionName('')
                        setCustomSectionMode('office_visit')
                      }}
                    >
                      + إظهار/إضافة قسم للفرز
                    </button>
                  )}
                </div>

                {/* Batch Selection Action Bar */}
                {selectedPhotoIds.length > 0 && activeOfficeEntry.visit.canEdit && (
                  <div className="dv-batch-share-bar">
                    <span>
                      تم تحديد <strong>{formatNumber(selectedPhotoIds.length)}</strong>{' '}
                      {selectedPhotoIds.length === 1 ? 'صورة' : 'صور'}
                    </span>
                    <div className="dv-batch-share-btns">
                      <button
                        type="button"
                        className="dv-btn dv-btn--primary dv-btn--sm"
                        onClick={() => {
                          setShareTargetIds([])
                          setShowShareModal(true)
                        }}
                      >
                        🔗 مشاركة نسخة مع قسم آخر
                      </button>
                      <button
                        type="button"
                        className="dv-btn dv-btn--outline dv-btn--sm"
                        onClick={() => setSelectedPhotoIds([])}
                      >
                        إلغاء التحديد
                      </button>
                    </div>
                  </div>
                )}

                {zipProgress && <p className="dv-status-info" role="status">{zipProgress}</p>}
                {officeError && <p className="field-error" role="alert">{officeError}</p>}
              </section>

              {/* Rafid Sections Cards */}
              {getRafidSections(activeOfficeEntry.payload)
                .filter((s) => officeSectionFilter === 'all' || s.id === officeSectionFilter)
                .map((sec) => {
                  const secPhotos = getAttachmentsForSection(
                    sec.id,
                    activeOfficeEntry.allAttachments,
                    activeOfficeEntry.payload.photoSections,
                  )
                  const currentText =
                    editingNotesMap[sec.id] ??
                    formatDatedSectionText(sec, activeOfficeEntry.visit.occurredAt)

                  return (
                    <section key={sec.id} className="dv-card dv-office-sec-card">
                      <div className="dv-office-sec-head">
                        <div className="dv-office-sec-title">
                          <span aria-hidden="true">📁</span>
                          <h3>{sec.label}</h3>
                          <span className="dv-pill dv-pill--neutral">
                            {formatNumber(secPhotos.length)} صور
                          </span>
                        </div>
                        <div className="dv-office-sec-actions">
                          <button
                            type="button"
                            className="dv-btn dv-btn--subtle dv-btn--sm"
                            disabled={officeBusy}
                            onClick={() => void handleDownloadZip(sec.id)}
                          >
                            📦 ZIP القسم
                          </button>
                          <button
                            type="button"
                            className="dv-btn dv-btn--amber dv-btn--sm"
                            onClick={() => void handleCopyText(sec.id)}
                          >
                            📋 نسخ نص هذا القسم
                          </button>
                        </div>
                      </div>

                      <div className="dv-office-note-wrap">
                        <div className="dv-office-note-head">
                          <label htmlFor={`office-note-${sec.id}`}>
                            نص التقرير لهذا القسم (قابل للتنقيح قبل النسخ):
                          </label>
                          {activeOfficeEntry.visit.canEdit && (
                            <button
                              type="button"
                              className="dv-link-save-btn"
                              disabled={officeBusy}
                              onClick={() => handleSaveSectionNote(sec.id)}
                            >
                              حفظ التنقيح
                            </button>
                          )}
                        </div>
                        <textarea
                          id={`office-note-${sec.id}`}
                          rows={2}
                          className="dv-note-textarea"
                          disabled={!activeOfficeEntry.visit.canEdit}
                          value={currentText}
                          onChange={(e) =>
                            setEditingNotesMap((prev) => ({ ...prev, [sec.id]: e.target.value }))
                          }
                          onBlur={() => handleSaveSectionNote(sec.id)}
                        />
                      </div>

                      {secPhotos.length > 0 ? (
                        <div className="dv-office-photo-grid">
                          {secPhotos.map((item, idx) => {
                            const att = item.attachment
                            const isChecked = selectedPhotoIds.includes(att.id)
                            const numLabel = `#${String(idx + 1).padStart(2, '0')}`
                            const fileLabel = `${sec.label}_${String(idx + 1).padStart(2, '0')}.jpg`
                            const imgUrl = `/api/attachments/${encodeURIComponent(att.id)}/content`

                            return (
                              <div
                                key={`${sec.id}:${att.id}`}
                                className={`dv-office-photo-card${isChecked ? ' is-checked' : ''}`}
                              >
                                <div className="dv-office-photo-frame">
                                  {activeOfficeEntry.visit.canEdit && (
                                    <label className="dv-photo-check-wrap" title="تحديد للمشاركة">
                                      <input
                                        type="checkbox"
                                        checked={isChecked}
                                        onChange={() => toggleSelectPhoto(att.id)}
                                      />
                                    </label>
                                  )}
                                  {item.isShared && (
                                    <span className="dv-shared-badge">🔗 مشتركة</span>
                                  )}
                                  <button
                                    type="button"
                                    className="dv-office-photo-imgbtn"
                                    onClick={() =>
                                      setLightbox({ url: imgUrl, title: fileLabel, badge: numLabel })
                                    }
                                  >
                                    <img src={imgUrl} alt={fileLabel} loading="lazy" />
                                  </button>
                                  <span className="dv-thumb-num">{numLabel}</span>
                                </div>
                                <div className="dv-office-photo-foot">
                                  <span className="dv-photo-filename" title={fileLabel}>
                                    {fileLabel}
                                  </span>
                                  {item.isShared && !item.isOriginHere && activeOfficeEntry.visit.canEdit && (
                                    <button
                                      type="button"
                                      className="dv-unshare-btn"
                                      disabled={officeBusy}
                                      onClick={() => handleUnsharePhoto(att.id, sec.id, sec.label)}
                                      title="إزالة الصورة المشتركة من هذا القسم فقط دون حذفها من قسمها الأصلي"
                                    >
                                      × إزالة من القسم
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    className="dv-unshare-btn"
                                    disabled={officeBusy || deleteBusy}
                                    aria-label={`حذف ${fileLabel}`}
                                    title="حذف الصورة"
                                    onClick={() => {
                                      setDeleteError('')
                                      setDeletePhotoTarget({
                                        id: att.id,
                                        title: fileLabel,
                                        context: `${sec.label} · ${formatSaudiSlashDate(activeOfficeEntry.visit.occurredAt)}`,
                                        thumbnailUrl: imgUrl,
                                      })
                                    }}
                                  >
                                    🗑️ حذف
                                  </button>
                                </div>
                              </div>
                            )
                          })}
                        </div>
                      ) : (
                        <p className="dv-empty-sec-hint">
                          لا توجد صور في هذا القسم بعد — حدّد صورًا من قسم آخر واضغط «🔗 مشاركة نسخة مع قسم آخر».
                        </p>
                      )}
                    </section>
                  )
                })}

              {/* Dedicated Internal Contractor Defects & Follow-Up Card (Excluded from Rafid) */}
              {(() => {
                const defects = activeOfficeEntry.payload.contractorDefects
                const defectPhotos = getAttachmentsForSection(
                  CONTRACTOR_DEFECTS_SECTION_ID,
                  activeOfficeEntry.allAttachments,
                  activeOfficeEntry.payload.photoSections,
                )
                const hasInternalContent =
                  Boolean(activeOfficeEntry.payload.internalFollowUpNote.trim()) ||
                  Boolean(defects.notes.trim()) ||
                  defectPhotos.length > 0

                if (!hasInternalContent) return null

                return (
                  <section
                    className="dv-card dv-internal-card"
                    aria-label="عيوب المقاول وملاحظات داخلية مستبعدة من رافد"
                  >
                    <div className="dv-internal-head">
                      <h3>⚠️ عيوب المقاول وملاحظات داخلية (مستبعدة تلقائيًا من رافد)</h3>
                      <span className="dv-pill dv-pill--danger">داخلي للفريق الهندسي فقط</span>
                    </div>

                    {activeOfficeEntry.payload.internalFollowUpNote.trim() && (
                      <div className="dv-internal-box">
                        <strong>متابعة الزيارة القادمة:</strong>{' '}
                        <span>{activeOfficeEntry.payload.internalFollowUpNote}</span>
                      </div>
                    )}

                    {(defects.notes.trim() || defectPhotos.length > 0) && (
                      <div className="dv-internal-box">
                        <strong className="dv-internal-defect-label">ملاحظات عيوب المقاول:</strong>
                        {defects.notes.trim() && (
                          <p className="dv-internal-note-text">
                            {defects.notes} (بتاريخ {formatSaudiSlashDate(activeOfficeEntry.visit.occurredAt)})
                          </p>
                        )}
                        {defectPhotos.length > 0 && (
                          <div className="dv-thumb-grid" style={{ marginTop: 10 }}>
                            {defectPhotos.map((item, idx) => {
                              const imgUrl = `/api/attachments/${encodeURIComponent(item.attachment.id)}/content`
                              return (
                                <div key={item.attachment.id} className="dv-thumb-item">
                                  <button
                                    type="button"
                                    className="dv-thumb-preview-btn"
                                    onClick={() =>
                                      setLightbox({
                                        url: imgUrl,
                                        title: `عيب مقاول داخلي #${idx + 1}`,
                                        badge: `داخلي #${idx + 1}`,
                                      })
                                    }
                                  >
                                    <img src={imgUrl} alt={`عيب داخلي ${idx + 1}`} loading="lazy" />
                                    <span className="dv-thumb-num">#{String(idx + 1).padStart(2, '0')}</span>
                                  </button>
                                  <button
                                    type="button"
                                    className="dv-thumb-remove"
                                    aria-label={`حذف صورة عيب داخلي ${idx + 1}`}
                                    onClick={() => {
                                      setDeleteError('')
                                      setDeletePhotoTarget({
                                        id: item.attachment.id,
                                        title: `عيب مقاول داخلي #${idx + 1}`,
                                        context: `عيوب المقاول · ${formatSaudiSlashDate(activeOfficeEntry.visit.occurredAt)}`,
                                        thumbnailUrl: imgUrl,
                                      })
                                    }}
                                  >
                                    ×
                                  </button>
                                </div>
                              )
                            })}
                          </div>
                        )}
                      </div>
                    )}
                  </section>
                )
              })()}
            </>
          )}
        </div>
      )}

      {/* Modal 1: Add Sorting Section (Office Log) */}
      {customSectionMode === 'office_visit' && (
        <div
          className="fe-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="dv-custom-sec-title"
          onClick={() => setCustomSectionMode('none')}
        >
          <div className="fe-modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="fe-modal-head">
              <h2 id="dv-custom-sec-title">إظهار أو إضافة قسم للفرز</h2>
              <button
                type="button"
                className="fe-modal-close"
                aria-label="إغلاق"
                onClick={() => setCustomSectionMode('none')}
              >
                ×
              </button>
            </div>

            {customSectionMode === 'office_visit' && activeOfficeEntry && (
              <div className="dv-preset-pick-wrap">
                <p className="fe-modal-desc">أقسام جاهزة غير ظاهرة في هذه الزيارة:</p>
                <div className="dv-quick-phrases">
                  {stickySectionLabels
                    .filter((p) => !activeOfficeEntry.payload.sections.some((s) => s.id === p.id))
                    .map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        className="dv-phrase-btn"
                        onClick={() => handleAddPresetSortingSection(p.id, p.label)}
                      >
                        + {p.label}
                      </button>
                    ))}
                </div>
              </div>
            )}

            <label className="fe-field">
              <span>أو اكتب اسم قسم جديد</span>
              <input
                type="text"
                maxLength={60}
                placeholder="مثال: أعمال القبة أو التكييف المركزي"
                value={customSectionName}
                onChange={(e) => setCustomSectionName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    handleConfirmAddCustomSection()
                  }
                }}
              />
            </label>

            <div className="fe-modal-actions">
              <button
                type="button"
                className="dv-btn dv-btn--primary"
                disabled={!customSectionName.trim()}
                onClick={handleConfirmAddCustomSection}
              >
                إضافة القسم
              </button>
              <button
                type="button"
                className="dv-btn dv-btn--outline"
                onClick={() => setCustomSectionMode('none')}
              >
                إلغاء
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal 2: Share Selected Photos with Additional Sections */}
      {showShareModal && activeOfficeEntry && (
        <div
          className="fe-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="dv-share-title"
          onClick={() => setShowShareModal(false)}
        >
          <div className="fe-modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="fe-modal-head">
              <h2 id="dv-share-title">
                🔗 مشاركة {formatNumber(selectedPhotoIds.length)}{' '}
                {selectedPhotoIds.length === 1 ? 'صورة' : 'صور'} مع قسم آخر
              </h2>
              <button
                type="button"
                className="fe-modal-close"
                aria-label="إغلاق"
                onClick={() => setShowShareModal(false)}
              >
                ×
              </button>
            </div>
            <p className="fe-modal-desc">
              اختر القسم أو الأقسام الإضافية (مثل «ألواح الطين» أو «اللياسة»). ستظهر الصور تلقائيًا بشارة «مشتركة» وتُنسخ في مجلد كل قسم داخل ملف الـ ZIP دون إعادة رفع.
            </p>
            <div className="dv-share-targets-list">
              {[
                ...getRafidSections(activeOfficeEntry.payload),
                ...stickySectionLabels
                  .filter((p) => !activeOfficeEntry.payload.sections.some((s) => s.id === p.id))
                  .map((p) => ({ id: p.id, label: p.label })),
              ].map((sec) => {
                const checked = shareTargetIds.includes(sec.id)
                return (
                  <label key={sec.id} className={`dv-share-target-row${checked ? ' is-checked' : ''}`}>
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() =>
                        setShareTargetIds((prev) =>
                          prev.includes(sec.id)
                            ? prev.filter((id) => id !== sec.id)
                            : [...prev, sec.id],
                        )
                      }
                    />
                    <span>📁 {sec.label}</span>
                  </label>
                )
              })}
            </div>
            <div className="fe-modal-actions">
              <button
                type="button"
                className="dv-btn dv-btn--primary"
                disabled={shareTargetIds.length === 0 || officeBusy}
                onClick={handleConfirmSharePhotos}
              >
                حفظ المشاركة الآن
              </button>
              <button
                type="button"
                className="dv-btn dv-btn--outline"
                onClick={() => setShowShareModal(false)}
              >
                إلغاء
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal 3: Manage Sticky-Tag Section Labels */}
      <LabelManagerModal
        open={labelManagerOpen}
        title="إدارة تسميات أقسام المتابعة اليومية"
        protectedNote='يبقى وسم "⚠️ عيوب المقاول (داخلي)" محميًا تلقائيًا بمساره الخاص ولا يتأثر بالتعديل أو الحذف.'
        items={stickySectionLabels}
        saving={savingSectionLabels}
        onClose={() => setLabelManagerOpen(false)}
        onAdd={addStickySectionLabel}
        onRename={renameStickySectionLabel}
        onDelete={deleteStickySectionLabel}
        onReset={resetStickySectionLabels}
      />

      {/* Bottom Sheet: Add New Tag (Reference Image 2) */}
      <AddTagBottomSheet
        open={customSectionMode === 'new_visit'}
        value={customSectionName}
        onChange={setCustomSectionName}
        onSubmit={handleConfirmAddCustomSection}
        onClose={() => setCustomSectionMode('none')}
      />

      {/* Bottom Sheet: Quick Close Visit (Reference Image 4) */}
      <QuickCloseBottomSheet
        open={quickCloseOpen}
        projectName={project.mosqueName || project.name}
        supervisorName={user.name}
        formattedDateTime={formatSaudiFullDateTime(activeVisitIsoPreview)}
        occurredAtLocal={draft.occurredAtLocal}
        onChangeOccurredAt={(nextLocal) => updateDraft({ occurredAtLocal: nextLocal })}
        rafidPhotosCount={newVisitCounts.rafidPhotos}
        sectionNotesCount={newVisitCounts.sectionNotes}
        internalCount={newVisitCounts.defectPhotos}
        visitReason={draft.visitReason ?? DEFAULT_VISIT_REASON}
        onChangeVisitReason={(nextReason) => updateDraft({ visitReason: nextReason })}
        generalNote={draft.internalFollowUpNote}
        onChangeGeneralNote={(nextNote) => updateDraft({ internalFollowUpNote: nextNote })}
        saving={savingNewVisit}
        saveProgress={saveProgress}
        errorMessageText={newVisitError}
        onConfirmSave={() => void handleSaveAndCloseVisit()}
        onClose={() => {
          if (!savingNewVisit) setQuickCloseOpen(false)
        }}
        onDictationNotice={showToast}
      />

      {/* Lightbox Modal */}
      {lightbox && (
        <div
          className="fe-lightbox"
          role="dialog"
          aria-modal="true"
          aria-label={lightbox.title}
          onClick={() => setLightbox(null)}
        >
          <div className="fe-lightbox-inner" onClick={(e) => e.stopPropagation()}>
            <div className="fe-lightbox-head">
              <div className="fe-lightbox-badges">
                <span className="pdf-photo-badge-num">{lightbox.badge}</span>
                <strong>{lightbox.title}</strong>
              </div>
              <button
                type="button"
                className="dv-btn dv-btn--subtle dv-btn--sm"
                onClick={() => setLightbox(null)}
              >
                إغلاق ×
              </button>
            </div>
            <img src={lightbox.url} alt={lightbox.title} />
          </div>
        </div>
      )}

      {/* Toast Notification */}
      {toastMsg && (
        <div className="dv-toast" role="status" aria-live="polite">
          {toastMsg}
        </div>
      )}

      <ConfirmDeleteModal
        open={Boolean(deleteVisitTarget)}
        itemName={deleteVisitTarget?.title ?? ''}
        itemContext={deleteVisitTarget?.context}
        requireCheckbox={true}
        busy={deleteBusy}
        error={deleteError}
        onConfirm={() => handleConfirmDeleteVisit()}
        onCancel={() => {
          if (!deleteBusy) setDeleteVisitTarget(null)
        }}
      />

      <ConfirmDeleteModal
        open={Boolean(deletePhotoTarget)}
        itemName={deletePhotoTarget?.title ?? ''}
        itemContext={deletePhotoTarget?.context}
        thumbnailUrl={deletePhotoTarget?.thumbnailUrl}
        requireCheckbox={false}
        busy={deleteBusy}
        error={deleteError}
        onConfirm={() => handleConfirmDeletePhoto()}
        onCancel={() => {
          if (!deleteBusy) setDeletePhotoTarget(null)
        }}
      />
    </div>
  )
}
