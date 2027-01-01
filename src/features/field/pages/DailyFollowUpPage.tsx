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
} from '../../../../shared/dailyVisit'
import type { AttachmentRecord, ObservationCategory, VisitRecord } from '../../../../shared/field'
import type { Person, ProjectRecord } from '../../../../shared/projects'
import { ConfirmDeleteModal } from '../../../shared/components/ConfirmDeleteModal'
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
import { RafidSortingStation } from '../components/RafidSortingStation'
import {
  VisitReviewView,
  type InstantPendingPhoto,
  type ReviewTagDefinition,
} from '../components/VisitReviewView'
import {
  buildEmptyContractorDefects,
  buildReadableVisitSummary,
  formatSaudiShortTime,
  formatSaudiSlashDate,
  generateVisitRafidText,
  isInternalSectionId,
  parseVisitToDailyV2,
  serializeDailyVisitPayload,
} from '../domain/dailyVisitState'
import { createRequestId } from '../domain/observationStatus'
import { clearDraft, loadDraft, saveDraft } from '../lib/drafts'
import { clearDraftPhotos, loadDraftPhotos, saveDraftPhotos } from '../lib/visitDraftStore'

type MainTab = 'new_visit' | 'office_log'
type VisitStep = 'camera' | 'review'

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
    () =>
      parsedVisits.filter(
        (v) => v.visit.rafidStatus !== 'exported' && v.payload.rafidStatus !== 'uploaded',
      ).length,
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

  function handleConfirmAddCustomSection() {
    const clean = customSectionName.trim().slice(0, 60)
    if (!clean) return
    const slug = `custom_${createRequestId().replace(/-/g, '').slice(0, 12)}`
    updateDraft({
      customSections: [...draft.customSections, { id: slug, label: clean }],
      activeSectionId: slug,
    })
    setCustomSectionMode('none')
    setCustomSectionName('')
    showToast(`تمت إضافة قسم «${clean}»`)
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
          TAB 2: RAFID SORTING STATION (3-Tab Desktop-First + Mobile PWA)
         ===================================================================== */}
      {mainTab === 'office_log' && (
        <RafidSortingStation
          project={project}
          visits={visits}
          sectionOptions={allNewVisitTags.rafidTags.map((t) => ({ id: t.id, label: t.label }))}
          activeVisitId={selectedVisitId || activeVisitId}
          canCreateNewVisit={canCreate}
          onStartNewVisit={() => {
            setMainTab('new_visit')
            setVisitStep('camera')
          }}
          onRequestDeleteVisit={(visit) => {
            setDeleteError('')
            setDeleteVisitTarget({
              id: visit.id,
              title: `زيارة ميدانية — ${formatSaudiSlashDate(visit.occurredAt)}`,
              context: `${project.mosqueName || project.name} · المشرف: ${visit.createdByName}`,
            })
          }}
          onPreviewImage={(payload) => setLightbox(payload)}
          onToast={showToast}
        />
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
