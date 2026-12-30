import { useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router'
import {
  CONTRACTOR_DEFECTS_SECTION_ID,
  DEFAULT_STICKY_SECTIONS,
  GENERIC_QUICK_PHRASES,
  type DailyVisitSectionRecord,
  type DailyVisitV2Payload,
  type RafidUploadStatus,
} from '../../../../shared/dailyVisit'
import type { AttachmentRecord, ObservationCategory, VisitRecord } from '../../../../shared/field'
import type { Person, ProjectRecord } from '../../../../shared/projects'
import { BurstCameraModal } from '../../../shared/components/BurstCameraModal'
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

type MainTab = 'new_visit' | 'office_log'
type OfficeFilter = 'all' | 'pending' | 'uploaded'

interface PendingSectionPhoto {
  id: string
  sectionId: string
  file: File
  previewUrl: string
}

interface LocalNewVisitDraft {
  occurredAtLocal: string
  activeSectionId: string
  notesBySection: Record<string, string>
  customSections: Array<{ id: string; label: string }>
  internalFollowUpNote: string
  clientRequestId: string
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
  // TAB 1 STATE: New Field Visit (Supervisor Sticky-Tag Flow)
  // ============================================================================
  const initialNewDraft = (): LocalNewVisitDraft => {
    const stored = loadDraft<LocalNewVisitDraft>(draftStorageKey)
    if (stored) return stored
    return {
      occurredAtLocal: toRiyadhInputValue(undefined),
      activeSectionId: 'plastering',
      notesBySection: {},
      customSections: [],
      internalFollowUpNote: '',
      clientRequestId: createRequestId(),
    }
  }

  const [draft, setDraft] = useState<LocalNewVisitDraft>(initialNewDraft)
  const [hasEditedDraft, setHasEditedDraft] = useState<boolean>(() =>
    Boolean(loadDraft<LocalNewVisitDraft>(draftStorageKey)),
  )
  const [editingDateTime, setEditingDateTime] = useState(false)
  const [pendingPhotos, setPendingPhotos] = useState<PendingSectionPhoto[]>([])
  const [savingNewVisit, setSavingNewVisit] = useState(false)
  const [saveProgress, setSaveProgress] = useState('')
  const [newVisitError, setNewVisitError] = useState('')

  // Custom section modal (shared between Tab 1 & Tab 2)
  const [customSectionMode, setCustomSectionMode] = useState<'none' | 'new_visit' | 'office_visit'>('none')
  const [customSectionName, setCustomSectionName] = useState('')

  // Lightbox preview (shared)
  const [lightbox, setLightbox] = useState<{ url: string; title: string; badge: string } | null>(null)
  const [burstCameraOpen, setBurstCameraOpen] = useState(false)
  const [toastMsg, setToastMsg] = useState('')

  const camInputRef = useRef<HTMLInputElement>(null)
  const galInputRef = useRef<HTMLInputElement>(null)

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

  // Clean up object URLs on unmount
  useEffect(() => {
    return () => {
      for (const p of pendingPhotos) URL.revokeObjectURL(p.previewUrl)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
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
    setHasEditedDraft(true)
    setNewVisitError('')
  }

  const allNewVisitTags = useMemo(() => {
    const presetMap = new Map(DEFAULT_STICKY_SECTIONS.map((s) => [s.id, s]))
    const configuredRafid = stickySectionLabels.map((item) => {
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
    const draftOnlyCustom = draft.customSections
      .filter((c) => !configuredIds.has(c.id))
      .map((c) => ({
        id: c.id,
        label: c.label,
        isInternal: false,
        isCustom: true,
        quickPhrases: GENERIC_QUICK_PHRASES,
      }))
    const defectsPreset = DEFAULT_STICKY_SECTIONS.find((s) => s.isInternal)!
    return {
      rafidTags: [...configuredRafid, ...draftOnlyCustom],
      defectsTag: { ...defectsPreset, isCustom: false },
    }
  }, [stickySectionLabels, draft.customSections])

  const activeNewTag = useMemo(() => {
    if (draft.activeSectionId === CONTRACTOR_DEFECTS_SECTION_ID) {
      return allNewVisitTags.defectsTag
    }
    return (
      allNewVisitTags.rafidTags.find((t) => t.id === draft.activeSectionId) ??
      allNewVisitTags.rafidTags[0] ??
      allNewVisitTags.defectsTag
    )
  }, [draft.activeSectionId, allNewVisitTags])

  const activeSectionPendingPhotos = useMemo(
    () => pendingPhotos.filter((p) => p.sectionId === activeNewTag.id),
    [pendingPhotos, activeNewTag.id],
  )

  const newVisitCounts = useMemo(() => {
    let rafidPhotos = 0
    let defectPhotos = 0
    const touchedSections = new Set<string>()
    for (const p of pendingPhotos) {
      touchedSections.add(p.sectionId)
      if (isInternalSectionId(p.sectionId)) defectPhotos += 1
      else rafidPhotos += 1
    }
    for (const [sid, txt] of Object.entries(draft.notesBySection)) {
      if (txt.trim()) touchedSections.add(sid)
    }
    return {
      rafidPhotos,
      defectPhotos,
      sectionsCount: touchedSections.size,
    }
  }, [pendingPhotos, draft.notesBySection])

  async function handlePickNewVisitPhotos(files: FileList | readonly File[] | null) {
    if (!files || files.length === 0 || !canCreate) return
    const rawList = Array.from(files)
    if (camInputRef.current) camInputRef.current.value = ''
    if (galInputRef.current) galInputRef.current.value = ''

    const targetSectionId = activeNewTag.id
    setSaveProgress(`جارٍ ضغط ${rawList.length === 1 ? 'الصورة' : `${rawList.length} صور`}…`)
    const added: PendingSectionPhoto[] = []
    for (const f of rawList) {
      const compressed = await compressFormImage(f)
      added.push({
        id: createRequestId(),
        sectionId: targetSectionId,
        file: compressed,
        previewUrl: URL.createObjectURL(compressed),
      })
    }
    setPendingPhotos((prev) => [...prev, ...added])
    setHasEditedDraft(true)
    setSaveProgress('')
    showToast(`تمت إضافة ${added.length === 1 ? 'صورة واحدة' : `${added.length} صور`} في «${activeNewTag.label}»`)
  }

  function removePendingPhoto(photoId: string) {
    setPendingPhotos((prev) => {
      const target = prev.find((p) => p.id === photoId)
      if (target) URL.revokeObjectURL(target.previewUrl)
      return prev.filter((p) => p.id !== photoId)
    })
  }

  function appendQuickPhrase(phrase: string) {
    if (!canCreate) return
    const prevNote = draft.notesBySection[activeNewTag.id] ?? ''
    const nextNote = prevNote.trim() ? `${prevNote.trim()}\n${phrase}` : phrase
    updateDraft({
      notesBySection: {
        ...draft.notesBySection,
        [activeNewTag.id]: nextNote,
      },
    })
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

    setSavingNewVisit(true)
    setNewVisitError('')
    setSaveProgress('جارٍ إنشاء سجل الزيارة الميدانية…')

    try {
      // Build active sections list (only sections with photos or notes)
      const allTags = [...allNewVisitTags.rafidTags, allNewVisitTags.defectsTag]
      const activeSections: DailyVisitSectionRecord[] = []
      for (const tag of allTags) {
        const note = (draft.notesBySection[tag.id] ?? '').trim()
        const hasPhotos = pendingPhotos.some((p) => p.sectionId === tag.id)
        if (!note && !hasPhotos) continue
        activeSections.push({
          id: tag.id,
          label: tag.label,
          note,
          ...(tag.isInternal ? { isInternal: true } : {}),
          ...(tag.isCustom ? { isCustom: true } : {}),
        })
      }

      const initialPayload: DailyVisitV2Payload = {
        v: 2,
        rafidStatus: 'pending',
        rafidUploadedAt: null,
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

      // Upload all compressed photos and collect ONLY real server attachment IDs (no base64)
      const existingPhotoSections = parseVisitToDailyV2(created).payload.photoSections
      const uploadedPhotoSections: Record<string, string[]> = { ...existingPhotoSections }
      const labelBySectionId = new Map(allTags.map((t) => [t.id, t.label]))
      const succeededPhotos: PendingSectionPhoto[] = []
      const failedPhotos: PendingSectionPhoto[] = []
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
            ? `تم حفظ الزيارة ورفع ${formatNumber(succeededPhotos.length)} صور، لكن تعذّر رفع ${formatNumber(failedPhotos.length)} صور (${reason}). أُبقيت الصور التي تعذّر رفعها لتتمكن من إعادة المحاولة دون إغلاق الزيارة.`
            : `تم حفظ بيانات الزيارة، لكن فشل رفع ${formatNumber(failedPhotos.length)} صور (${reason}). لم تُغلق الزيارة وأُبقيت الصور لإعادة المحاولة.`
        setNewVisitError(alertMsg)
        showToast(`تعذّر رفع ${formatNumber(failedPhotos.length)} صور — راجع التنبيه وأعد المحاولة.`)
        return
      }

      // Clean local draft & switch straight to Office Station with this visit selected
      for (const p of pendingPhotos) URL.revokeObjectURL(p.previewUrl)
      setPendingPhotos([])
      clearDraft(draftStorageKey)
      setHasEditedDraft(false)
      setDraft({
        occurredAtLocal: toRiyadhInputValue(undefined),
        activeSectionId: 'plastering',
        notesBySection: {},
        customSections: [],
        internalFollowUpNote: '',
        clientRequestId: createRequestId(),
      })
      setSelectedVisitId(created.id)
      setOfficeFilter('all')
      setOfficeSectionFilter('all')
      setMainTab('office_log')
      onRefresh(created.id)
      showToast('✓ تم حفظ وإغلاق الزيارة وإرسالها لمحطة تجهيز رافد.')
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

      {/* Unified Quiet Header Row: Back Button + Two-Tab Mode Switcher */}
      <div className="dv-top-nav">
        <Link className="dv-back-pill" to={base}>
          ← العودة لرئيسية المشروع
        </Link>

        <div className="dv-main-tabs" role="tablist" aria-label="أوضاع المتابعة اليومية">
          <button
            type="button"
            role="tab"
            className={`dv-main-tab${mainTab === 'new_visit' ? ' is-active' : ''}`}
            aria-selected={mainTab === 'new_visit'}
            onClick={() => setMainTab('new_visit')}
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

      {/* =====================================================================
          TAB 1: NEW FIELD VISIT (SUPERVISOR STICKY-TAG MODE — image_2.png)
         ===================================================================== */}
      {mainTab === 'new_visit' && (
        <div className="dv-stack">
          {/* Header Card */}
          <header className="dv-card dv-new-header">
            <div className="dv-new-header-top">
              <div className="dv-new-title-group">
                <h1>المتابعة اليومية والزيارة الميدانية</h1>
                {hasEditedDraft && (
                  <span className="dv-pill dv-pill--mint">مسودة محلية تلقائية</span>
                )}
              </div>
              {canCreate && (
                <button
                  type="button"
                  className="dv-btn dv-btn--primary"
                  disabled={savingNewVisit}
                  onClick={() => void handleSaveAndCloseVisit()}
                >
                  {savingNewVisit ? 'جارٍ الحفظ…' : '✓ حفظ وإغلاق الزيارة'}
                </button>
              )}
            </div>

            <div className="dv-new-meta-strip">
              <div className="dv-new-meta-right">
                <span>
                  المشرف: <strong>{user.name}</strong>
                </span>
                {editingDateTime && canCreate ? (
                  <span className="dv-inline-dt-edit">
                    <input
                      type="datetime-local"
                      aria-label="تاريخ ووقت الزيارة"
                      value={draft.occurredAtLocal}
                      onChange={(e) => updateDraft({ occurredAtLocal: e.target.value })}
                    />
                    <button
                      type="button"
                      className="dv-btn dv-btn--subtle dv-btn--sm"
                      onClick={() => setEditingDateTime(false)}
                    >
                      تم
                    </button>
                  </span>
                ) : (
                  <button
                    type="button"
                    className="dv-dt-pill"
                    disabled={!canCreate}
                    onClick={() => setEditingDateTime(true)}
                    title="اضغط لتعديل تاريخ ووقت الزيارة"
                  >
                    <span dir="ltr">
                      {formatSaudiSlashDate(activeVisitIsoPreview)} · {formatSaudiShortTime(activeVisitIsoPreview)}
                    </span>
                    {canCreate && <span aria-hidden="true">✎</span>}
                  </button>
                )}
              </div>

              <div className="dv-new-meta-counters">
                <span className="dv-pill dv-pill--mint">
                  صور رافد: {formatNumber(newVisitCounts.rafidPhotos)}
                </span>
                <span className="dv-pill dv-pill--danger">
                  عيوب داخلية: {formatNumber(newVisitCounts.defectPhotos)}
                </span>
              </div>
            </div>

            {saveProgress && <p className="dv-status-info" role="status">{saveProgress}</p>}
            {newVisitError && <p className="field-error" role="alert">{newVisitError}</p>}
          </header>

          {/* Sticky-Tag Section Bar */}
          <section className="dv-card dv-tags-card" aria-label="شريط الأقسام بالوسم اللاصق">
            <div className="dv-tags-head">
              <div>
                <h2>شريط الأقسام بالوسم اللاصق</h2>
                <span className="dv-muted-hint">
                  اختر القسم ثم التقط أو ارفع صوره — تُصنّف وتُضغط تلقائيًا
                </span>
              </div>
              <button
                type="button"
                className="lm-trigger-btn"
                onClick={() => setLabelManagerOpen(true)}
              >
                ✏️ إدارة التسميات
              </button>
            </div>

            <div className="dv-tags-row" role="tablist" aria-label="أقسام المتابعة اليومية">
              {allNewVisitTags.rafidTags.map((tag) => {
                const isActive = activeNewTag.id === tag.id
                const count = pendingPhotos.filter((p) => p.sectionId === tag.id).length
                const hasNote = Boolean((draft.notesBySection[tag.id] ?? '').trim())
                return (
                  <button
                    key={tag.id}
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    className={`dv-tag-pill${isActive ? ' is-active' : ''}${count > 0 || hasNote ? ' has-content' : ''}`}
                    onClick={() => updateDraft({ activeSectionId: tag.id })}
                  >
                    <span>{tag.label}</span>
                    {count > 0 && <span className="dv-tag-count">{formatNumber(count)}</span>}
                  </button>
                )
              })}

              <span className="dv-tags-divider" aria-hidden="true" />

              <button
                type="button"
                role="tab"
                aria-selected={activeNewTag.id === CONTRACTOR_DEFECTS_SECTION_ID}
                className={`dv-tag-pill dv-tag-pill--defect${activeNewTag.id === CONTRACTOR_DEFECTS_SECTION_ID ? ' is-active' : ''}`}
                onClick={() => updateDraft({ activeSectionId: CONTRACTOR_DEFECTS_SECTION_ID })}
              >
                <span>⚠️ {allNewVisitTags.defectsTag.label}</span>
                {newVisitCounts.defectPhotos > 0 && (
                  <span className="dv-tag-count">{formatNumber(newVisitCounts.defectPhotos)}</span>
                )}
              </button>

              {canCreate && (
                <button
                  type="button"
                  className="dv-tag-pill dv-tag-pill--add"
                  onClick={() => {
                    setCustomSectionName('')
                    setCustomSectionMode('new_visit')
                  }}
                >
                  + قسم مخصص
                </button>
              )}
            </div>
          </section>

          {/* Active Sticky Section Workspace */}
          <section
            className={`dv-card dv-section-editor${activeNewTag.isInternal ? ' dv-section-editor--defect' : ''}`}
            aria-label={`قسم ${activeNewTag.label}`}
          >
            <div className="dv-section-editor-head">
              <div className="dv-section-editor-title">
                <h3>
                  {activeNewTag.isInternal ? '⚠️ ' : ''}
                  {activeNewTag.label}
                </h3>
                {activeNewTag.isInternal ? (
                  <span className="dv-pill dv-pill--danger">
                    داخلي فقط — مستبعد تلقائيًا من تصدير رافد
                  </span>
                ) : (
                  <span className="dv-pill dv-pill--mint">يُجهّز لحزمة رافد ✓</span>
                )}
              </div>
              <span className="dv-muted-hint">
                {formatNumber(activeSectionPendingPhotos.length)} صور مرفقة
              </span>
            </div>

            {canCreate && (
              <div className="dv-capture-bar">
                <button
                  type="button"
                  className="dv-btn dv-btn--primary"
                  disabled={savingNewVisit}
                  onClick={() => setBurstCameraOpen(true)}
                >
                  📷 تصوير
                </button>
                <button
                  type="button"
                  className="dv-btn dv-btn--outline"
                  disabled={savingNewVisit}
                  onClick={() => galInputRef.current?.click()}
                >
                  🖼️ الاستوديو
                </button>
              </div>
            )}

            {activeSectionPendingPhotos.length === 0 ? (
              <div className="dv-empty-photos-box">
                لا توجد صور في قسم «{activeNewTag.label}» بعد — اضغط 📷 تصوير أو 🖼️ الاستوديو لإرفاق صور مضغوطة تلقائيًا.
              </div>
            ) : (
              <div className="dv-thumb-grid">
                {activeSectionPendingPhotos.map((photo, idx) => (
                  <div key={photo.id} className="dv-thumb-item">
                    <button
                      type="button"
                      className="dv-thumb-preview-btn"
                      onClick={() =>
                        setLightbox({
                          url: photo.previewUrl,
                          title: `${activeNewTag.label} — صورة ${idx + 1}`,
                          badge: `#${String(idx + 1).padStart(2, '0')}`,
                        })
                      }
                    >
                      <img src={photo.previewUrl} alt={`${activeNewTag.label} ${idx + 1}`} />
                      <span className="dv-thumb-num">#{String(idx + 1).padStart(2, '0')}</span>
                    </button>
                    {canCreate && (
                      <button
                        type="button"
                        className="dv-thumb-remove"
                        aria-label={`حذف صورة ${idx + 1}`}
                        onClick={() => removePendingPhoto(photo.id)}
                      >
                        ×
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}

            {/* Active Section Note + One-Tap Quick Phrases */}
            <div className="dv-note-block">
              <div className="dv-note-head">
                <label htmlFor="dv-active-section-note">
                  ملاحظة قسم: <strong>{activeNewTag.label}</strong>
                </label>
              </div>
              {canCreate && (
                <div className="dv-quick-phrases" role="group" aria-label="جمل سريعة">
                  {activeNewTag.quickPhrases.map((phrase) => (
                    <button
                      key={phrase}
                      type="button"
                      className="dv-phrase-btn"
                      onClick={() => appendQuickPhrase(phrase)}
                    >
                      + {phrase}
                    </button>
                  ))}
                </div>
              )}
              <textarea
                id="dv-active-section-note"
                rows={3}
                maxLength={800}
                className="dv-note-textarea"
                disabled={!canCreate}
                placeholder={
                  activeNewTag.isInternal
                    ? 'اكتب وصف العيب أو الملاحظة الهندسية الداخلية للمقاول (لن تُرفع لرافد)…'
                    : `اكتب ملاحظة مختصرة لقسم «${activeNewTag.label}»…`
                }
                value={draft.notesBySection[activeNewTag.id] ?? ''}
                onChange={(e) =>
                  updateDraft({
                    notesBySection: {
                      ...draft.notesBySection,
                      [activeNewTag.id]: e.target.value,
                    },
                  })
                }
              />
            </div>
          </section>

          {/* Bottom Internal Follow-Up Input + Save & Close Bar */}
          <footer className="dv-card dv-bottom-submit">
            {newVisitError && <p className="field-error" role="alert">{newVisitError}</p>}
            <input
              type="text"
              maxLength={400}
              className="dv-internal-input"
              disabled={!canCreate}
              aria-label="ملاحظة داخلية أو متابعة الغد (لا تُصدّر لرافد)"
              placeholder="ملاحظة داخلية / متابعة الزيارة القادمة (اختيارية — لا تُرفع لرافد)…"
              value={draft.internalFollowUpNote}
              onChange={(e) => updateDraft({ internalFollowUpNote: e.target.value })}
            />
            <div className="dv-bottom-submit-actions">
              <span className="dv-bottom-summary">
                {formatNumber(newVisitCounts.sectionsCount)} أقسام •{' '}
                {formatNumber(newVisitCounts.rafidPhotos)} صور رافد
                {newVisitCounts.defectPhotos > 0
                  ? ` • ${formatNumber(newVisitCounts.defectPhotos)} عيوب داخلية`
                  : ''}
              </span>
              {canCreate && (
                <button
                  type="button"
                  className="dv-btn dv-btn--primary"
                  disabled={savingNewVisit}
                  onClick={() => void handleSaveAndCloseVisit()}
                >
                  {savingNewVisit
                    ? 'جارٍ الحفظ والرفع…'
                    : '✓ حفظ وإغلاق الزيارة (إرسال لتجهيز رافد)'}
                </button>
              )}
            </div>
          </footer>
        </div>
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

      {/* Modal 1: Add Custom / Sorting Section */}
      {customSectionMode !== 'none' && (
        <div
          className="fe-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="dv-custom-sec-title"
          onClick={() => setCustomSectionMode('none')}
        >
          <div className="fe-modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="fe-modal-head">
              <h2 id="dv-custom-sec-title">
                {customSectionMode === 'office_visit' ? 'إظهار أو إضافة قسم للفرز' : 'إضافة قسم مخصص'}
              </h2>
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

      {/* Modal 4: Embedded Burst Camera */}
      <BurstCameraModal
        open={burstCameraOpen}
        sectionBadge={activeNewTag.isInternal ? `⚠️ ${activeNewTag.label}` : activeNewTag.label}
        badgeVariant={activeNewTag.isInternal ? 'danger' : 'default'}
        onConfirm={(files) => handlePickNewVisitPhotos(files)}
        onClose={() => setBurstCameraOpen(false)}
        onFallbackCapture={() => camInputRef.current?.click()}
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
