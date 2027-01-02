import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router'
import {
  applyV17Customization,
  baseSectionId,
  compactV17Customization,
  hasV17Customization,
  isCustomSectionId,
  isExtraItem,
  MAX_CUSTOM_ITEM_TEXT,
  MAX_CUSTOM_TITLE_TEXT,
  MAX_EXTRA_ITEMS,
  nextExtraItemNumber,
  nextExtraSectionId,
} from '../../../../shared/v17Customization'
import {
  getV17FormByCode,
  isDefaultMultiBatchForm,
} from '../../../../shared/engineeringFormsCatalog'
import type { AttachmentRecord, VisitRecord } from '../../../../shared/field'
import type {
  FormSubmissionPayload,
  FormSubmissionRecord,
  FormSubmissionStatus,
  FormTemplateDetail,
  V17BatchRecord,
  V17FormCustomization,
  V17FormPayload,
  V17FormTemplate,
  V17ItemData,
  V17PhotoDensity,
} from '../../../../shared/forms'
import type { Person, ProjectRecord } from '../../../../shared/projects'
import type {
  FormSignatureRecord,
  SavedSignatureRecord,
  SignerRole,
} from '../../../../shared/signatures'
import { BurstCameraModal } from '../../../shared/components/BurstCameraModal'
import { ConfirmDeleteModal } from '../../../shared/components/ConfirmDeleteModal'
import { Icon } from '../../../shared/components/Icon'
import {
  api,
  errorMessage,
  uploadAttachmentFile,
  uploadBinaryEndpoint,
} from '../../../shared/lib/api'
import { formatNumber } from '../../../shared/lib/formatNumber'
import { formatSaudiDateTime } from '../../../shared/lib/formatDateTime'
import { softDeleteEntity } from '../../../shared/lib/trashClient'
import { useUnsavedChangesGuard } from '../../../shared/lib/unsavedGuard'
import { createRequestId } from '../../field/domain/observationStatus'
import { useSpeechDictation } from '../../field/lib/useSpeechDictation'
import { FormSignaturesSection } from '../../signatures/components/FormSignaturesSection'
import { FormManageDrawer } from '../components/FormManageDrawer'
import { FormOfficialPdfView } from '../components/FormOfficialPdfView'
import { QuickBatchSignModal } from '../components/QuickBatchSignModal'
import { ReportPhotosSelectorView } from '../components/ReportPhotosSelectorView'
import { StructurePropagationModal } from '../components/StructurePropagationModal'
import { ITEM_NOTE_MAX, V17ItemEditorCard } from '../components/V17ItemEditorCard'
import { VisitPhotoPickerModal } from '../components/VisitPhotoPickerModal'
import {
  clearFormDraft,
  formDraftKey,
  loadFormDraft,
  saveFormDraft,
} from '../domain/formsEngine'
import {
  addFlexibleDay,
  addSubfieldColumn,
  addSubfieldEntryRow,
  buildConsolidatedBatch,
  buildConsolidatedPdfPhotos,
  buildIndexedPdfPhotos,
  computeBatchProgress,
  createFreshBatch,
  extractShortItemLabel,
  formatSlashDate,
  formatWeightPercent,
  generateRafidLogText,
  getActiveBatch,
  initializeV17Payload,
  itemAttachmentFieldKey,
  nextBatchId,
  normalizePhotoDensity,
  removeDayEntry,
  removeSubfieldColumn,
  removeSubfieldEntryRow,
  syncFlatMirrorsFromActiveBatch,
  todaySaudiIsoDate,
  toggleFixedDay,
  type IndexedPdfPhoto,
  type PendingPhotoEntry,
} from '../domain/v17FormState'
import { compressFormImage } from '../lib/compressImage'

type ActiveTab = 'editor' | 'photos' | 'batch_pdf' | 'final_pdf'
type PhotoPickSource = 'camera' | 'gallery'

const MATRIX_NOTE_MAX = 120

function autoResizeTextarea(el: HTMLTextAreaElement) {
  el.style.height = 'auto'
  el.style.height = `${Math.max(40, el.scrollHeight)}px`
}

const F22_MATRIX_HEADERS: Record<number, { title: string; subtitle: string }> = {
  1: { title: 'الجدول 1 — المسجد والواجهات (التأسيس والطرطشة والوزن)', subtitle: '19 منطقة × 9 بنود تحقق + ملاحظات' },
  2: { title: 'الجدول 2 — المسجد والواجهات (أعمال اللياسة والمعالجة)', subtitle: '19 منطقة × 5 بنود تحقق + ملاحظات' },
  3: { title: 'الجدول 3 — سكن الإمام والمؤذن والمرافق (التأسيس والطرطشة والوزن)', subtitle: '25 منطقة × 9 بنود تحقق + ملاحظات' },
  4: { title: 'الجدول 4 — سكن الإمام والمؤذن والمرافق (أعمال اللياسة والمعالجة)', subtitle: '25 منطقة × 5 بنود تحقق + ملاحظات' },
}

function buildFallbackV17Template(templateDetail: FormTemplateDetail): V17FormTemplate {
  return {
    code: templateDetail.code,
    fileName: `${templateDetail.code}.docx`,
    originalFolder: templateDetail.categoryLabel,
    subGroup: templateDetail.subGroup ?? '',
    portalStage: templateDetail.portalStage ?? 1,
    portalStageName: templateDetail.portalStageName ?? templateDetail.categoryLabel,
    weight: templateDetail.weight ?? 0,
    title: templateDetail.title,
    layout: 'standard',
    hasStageNumberField: false,
    headerNotice: null,
    sections: templateDetail.schema.sections.map((sec) => ({
      title: sec.title,
      items: sec.fields.map((f, idx) => ({
        number: idx + 1,
        text: f.label,
        itemType: 'check' as const,
        hasCheckbox: true,
        ...(f.placeholder ? { noteTemplate: f.placeholder } : {}),
      })),
    })),
    itemCount: templateDetail.fieldCount,
    multiDayItemCount: 0,
    subfieldsItemCount: 0,
  }
}

function useIsDesktop(): boolean {
  const [isDesktop, setIsDesktop] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1024 : true,
  )
  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return
    const mq = window.matchMedia('(min-width: 1024px)')
    const onChange = (ev: MediaQueryListEvent) => setIsDesktop(ev.matches)
    setIsDesktop(mq.matches)
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [])
  return isDesktop
}

export function FormSubmissionPage({
  project,
  user,
  templateDetail,
  submission: initialSubmission,
  visits,
  onRefresh,
}: {
  project: ProjectRecord
  user: Person
  templateDetail: FormTemplateDetail
  submission: FormSubmissionRecord | null
  visits: readonly VisitRecord[]
  onRefresh: () => void
}) {
  const navigate = useNavigate()
  const isDesktop = useIsDesktop()
  const base = `/projects/${encodeURIComponent(project.id)}`

  // Local liveSubmission avoids remounting & losing scroll/focus during auto-save
  const [liveSubmission, setLiveSubmission] = useState<FormSubmissionRecord | null>(initialSubmission)
  useEffect(() => {
    setLiveSubmission(initialSubmission)
  }, [initialSubmission])

  const canEdit = liveSubmission ? liveSubmission.canEdit : project.assigned
  const draftKey = formDraftKey(project.id, templateDetail.id, liveSubmission?.id)

  const baseForm: V17FormTemplate = useMemo(
    () => getV17FormByCode(templateDetail.code) ?? buildFallbackV17Template(templateDetail),
    [templateDetail],
  )

  const initialDraft = canEdit ? loadFormDraft(draftKey) : null
  const preservedContexts = useMemo(
    () => initialDraft?.payload?.contexts ?? liveSubmission?.payload?.contexts ?? {},
    [initialDraft, liveSubmission?.payload?.contexts],
  )

  // Tabs: Desktop shows all 4 tabs; Mobile starts in 'editor' and switches cleanly from Manage Drawer
  const [activeTab, setActiveTab] = useState<ActiveTab>('editor')
  const [blankPrintMode, setBlankPrintMode] = useState(false)
  const [manageDrawerOpen, setManageDrawerOpen] = useState(false)
  const [quickSignOpen, setQuickSignOpen] = useState(false)
  const [quickSignBusy, setQuickSignBusy] = useState(false)
  const [quickSignError, setQuickSignError] = useState('')
  const [structureEditMode, setStructureEditMode] = useState(false)
  const [propagationOpen, setPropagationOpen] = useState(false)
  const [testsOpen, setTestsOpen] = useState(true)

  // Ensure structure edit mode is ALWAYS OFF on mobile viewports
  useEffect(() => {
    if (!isDesktop && structureEditMode) {
      setStructureEditMode(false)
    }
  }, [isDesktop, structureEditMode])

  // Drag & Drop state (desktop structure edit mode only)
  const draggedSectionIdRef = useRef<string | null>(null)
  const draggedItemRef = useRef<{ sectionId: string; itemNumber: number } | null>(null)
  const [newSectionTitle, setNewSectionTitle] = useState('')
  const [addingSectionOpen, setAddingSectionOpen] = useState(false)

  // Lightbox state
  const [lightboxPhoto, setLightboxPhoto] = useState<IndexedPdfPhoto | null>(null)
  const [lightboxCaption, setLightboxCaption] = useState('')

  // Item attach menu (3 options: Camera, Gallery, Daily Visit Photos)
  const [attachMenuTarget, setAttachMenuTarget] = useState<number | null | undefined>(undefined)
  const [visitPickerTarget, setVisitPickerTarget] = useState<number | null | undefined>(undefined)
  const [visitPickerBusy, setVisitPickerBusy] = useState(false)
  const [visitPickerError, setVisitPickerError] = useState('')

  // Add Batch Modal state
  const [showAddBatchModal, setShowAddBatchModal] = useState(false)
  const [newBatchName, setNewBatchName] = useState('')
  const [newBatchDate, setNewBatchDate] = useState(() => todaySaudiIsoDate())
  const [newBatchDesc, setNewBatchDesc] = useState('')

  // Rafid Copy Modal state
  const [showRafidModal, setShowRafidModal] = useState(false)
  const [rafidScope, setRafidScope] = useState<'active' | 'all'>('active')
  const [rafidCopied, setRafidCopied] = useState(false)
  const [quickRafidCopied, setQuickRafidCopied] = useState(false)

  // Ownership, lock, and Rafid transfer state
  const [ownershipBusy, setOwnershipBusy] = useState(false)
  const [transferTargetId, setTransferTargetId] = useState<string>(() => project.supervisors[0]?.id ?? '')
  const [ownershipError, setOwnershipError] = useState('')
  const [ownershipNotice, setOwnershipNotice] = useState('')

  // Signatures state (for Quick Batch Sign Modal & Official A4 PDF View)
  const [savedSignature, setSavedSignature] = useState<SavedSignatureRecord | null>(null)
  const [signatures, setSignatures] = useState<FormSignatureRecord[]>([])
  const [sigRevision, setSigRevision] = useState(0)

  const [title, setTitle] = useState(() => initialDraft?.title ?? liveSubmission?.title ?? '')
  const [stageName, setStageName] = useState(
    () => initialDraft?.stageName ?? liveSubmission?.stageName ?? baseForm.portalStageName,
  )
  const [stageStartDate, setStageStartDate] = useState(
    () => initialDraft?.stageStartDate ?? liveSubmission?.stageStartDate ?? '',
  )
  const [stageEndDate, setStageEndDate] = useState(
    () => initialDraft?.stageEndDate ?? liveSubmission?.stageEndDate ?? '',
  )
  const [visitId, setVisitId] = useState(() => initialDraft?.visitId ?? liveSubmission?.visitId ?? '')
  const [generalNotes, setGeneralNotes] = useState(
    () => initialDraft?.generalNotes ?? liveSubmission?.generalNotes ?? '',
  )
  const [v17, setV17] = useState<V17FormPayload>(() =>
    initializeV17Payload(baseForm, initialDraft?.payload ?? liveSubmission?.payload, {
      supervisorName: liveSubmission?.createdByName || user.name,
      projectCode: `MSJ-${project.id.slice(0, 6).toUpperCase()}`,
      submissionStatus: liveSubmission?.status,
      projectV17Customization: templateDetail.customization?.v17Customization ?? null,
    }),
  )

  const form: V17FormTemplate = useMemo(
    () => applyV17Customization(baseForm, v17.customization),
    [baseForm, v17.customization],
  )

  const [photoDensity, setPhotoDensity] = useState<V17PhotoDensity>(() =>
    normalizePhotoDensity(v17.photoDensity),
  )
  const [hasUnsavedLocal, setHasUnsavedLocal] = useState<boolean>(() => Boolean(initialDraft))
  const [hasEdited, setHasEdited] = useState<boolean>(() => Boolean(initialDraft))
  const [structureDirty, setStructureDirty] = useState(false)
  const [lastSavedAt, setLastSavedAt] = useState<string | null>(() => liveSubmission?.updatedAt ?? null)
  const [clientRequestId, setClientRequestId] = useState<string>(() => createRequestId())
  const [saving, setSaving] = useState(false)
  const [autoSavePaused, setAutoSavePaused] = useState(false)
  const [uploadingItemNum, setUploadingItemNum] = useState<number | null>(null)
  const [uploadProgress, setUploadProgress] = useState('')
  const [archiving, setArchiving] = useState(false)
  const [deleteSubmissionOpen, setDeleteSubmissionOpen] = useState(false)
  const [deleteSubmissionError, setDeleteSubmissionError] = useState('')
  const [error, setError] = useState('')
  const [savedMsg, setSavedMsg] = useState('')
  const [dictationMsg, setDictationMsg] = useState('')

  // Pending photos queued before first save
  const [pendingPhotos, setPendingPhotos] = useState<PendingPhotoEntry[]>([])
  const cameraInputRef = useRef<HTMLInputElement>(null)
  const galleryInputRef = useRef<HTMLInputElement>(null)
  const activeUploadTargetRef = useRef<number | null>(null)

  const batches = useMemo(() => v17.batches ?? [], [v17.batches])
  const activeBatch = getActiveBatch(v17) ?? batches[0]!
  const activeBatchIndex = Math.max(
    0,
    batches.findIndex((b) => b.id === activeBatch.id),
  )
  const firstBatchId = batches[0]?.id ?? 'batch_1'
  const isMultiBatchMode = isDefaultMultiBatchForm(form.code) || batches.length > 1
  const completedBatchesCount = batches.filter((b) => b.status === 'completed').length
  const inProgressBatchesCount = Math.max(0, batches.length - completedBatchesCount)
  const isItemClosed = Boolean(v17.itemClosed)
  const shortItemName = extractShortItemLabel(form.title)

  const isDirty = canEdit && (hasEdited || pendingPhotos.length > 0)

  useUnsavedChangesGuard(
    isDirty && saving,
    'جارٍ حفظ التعديلات حاليًا في هذه الاستمارة الهندسية. انتظر لحظة قبل المغادرة.',
  )

  useEffect(() => {
    document.title = `${form.code} — ${form.title} | مساجد`
  }, [form.code, form.title])

  useEffect(() => {
    return () => {
      for (const item of pendingPhotos) URL.revokeObjectURL(item.previewUrl)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Load saved personal signature & form signatures
  useEffect(() => {
    let active = true
    if (canEdit) {
      api<{ signature: SavedSignatureRecord | null }>('me/signature')
        .then((res) => {
          if (active) setSavedSignature(res.signature)
        })
        .catch(() => {})
    }
    if (liveSubmission?.id) {
      api<FormSignatureRecord[]>(
        `projects/${encodeURIComponent(project.id)}/forms/submissions/${encodeURIComponent(liveSubmission.id)}/signatures`,
      )
        .then((list) => {
          if (active) setSignatures(list)
        })
        .catch(() => {})
    } else {
      setSignatures([])
    }
    return () => {
      active = false
    }
  }, [project.id, liveSubmission?.id, canEdit, sigRevision])

  // Persist local draft immediately as a safety net
  useEffect(() => {
    if (!canEdit || !hasUnsavedLocal) return
    const synced = syncFlatMirrorsFromActiveBatch(form, { ...v17, photoDensity })
    const mergedPayload: FormSubmissionPayload = {
      contexts: preservedContexts,
      v17: synced,
    }
    saveFormDraft(draftKey, {
      title,
      stageName,
      stageStartDate,
      stageEndDate,
      visitId,
      generalNotes,
      payload: mergedPayload,
      updatedAt: new Date().toISOString(),
    })
  }, [
    canEdit,
    hasUnsavedLocal,
    draftKey,
    title,
    stageName,
    stageStartDate,
    stageEndDate,
    visitId,
    generalNotes,
    v17,
    photoDensity,
    preservedContexts,
    form,
  ])

  const activeProgress = useMemo(
    () => computeBatchProgress(form, activeBatch),
    [form, activeBatch],
  )
  const remainingItemsCount = Math.max(0, activeProgress.totalItems - activeProgress.completedItems)

  // All photos in active batch (shown on items in editor & in photo selector archive)
  const { allPhotos: allBatchPhotos, byItemNumber: allBatchByItem } = useMemo(
    () =>
      buildIndexedPdfPhotos({
        form,
        attachments: liveSubmission?.attachments ?? [],
        pendingPhotos,
        activeBatchId: activeBatch.id,
        firstBatchId,
        captionOverrides: activeBatch.photoCaptions,
        batchNumber: activeBatchIndex + 1,
        batchLabel: `الدفعة ${activeBatchIndex + 1}`,
      }),
    [
      form,
      liveSubmission?.attachments,
      pendingPhotos,
      activeBatch.id,
      activeBatch.photoCaptions,
      activeBatchIndex,
      firstBatchId,
    ],
  )

  // Selected & ordered photos for the official Active Batch A4 report
  const { allPhotos: batchReportPhotos, byItemNumber: batchReportByItem } = useMemo(
    () =>
      buildIndexedPdfPhotos({
        form,
        attachments: liveSubmission?.attachments ?? [],
        pendingPhotos,
        activeBatchId: activeBatch.id,
        firstBatchId,
        captionOverrides: activeBatch.photoCaptions,
        batchNumber: activeBatchIndex + 1,
        batchLabel: `الدفعة ${activeBatchIndex + 1}`,
        selectedOrderedPhotoKeys: activeBatch.reportPhotoKeys ?? null,
      }),
    [
      form,
      liveSubmission?.attachments,
      pendingPhotos,
      activeBatch.id,
      activeBatch.photoCaptions,
      activeBatch.reportPhotoKeys,
      activeBatchIndex,
      firstBatchId,
    ],
  )

  // Consolidated photos across all batches for Final Report (preserving selected order)
  const consolidatedPhotos = useMemo(
    () =>
      buildConsolidatedPdfPhotos({
        form,
        batches,
        attachments: liveSubmission?.attachments ?? [],
        pendingPhotos,
        selectedOrderedPhotoKeys: v17.finalReportPhotoKeys ?? null,
      }),
    [form, batches, liveSubmission?.attachments, pendingPhotos, v17.finalReportPhotoKeys],
  )

  const consolidatedBatch = useMemo(
    () => buildConsolidatedBatch(form, batches, generalNotes),
    [form, batches, generalNotes],
  )

  // Split tests (subfields) & curing (multi_day) items cleanly for normal working view
  const { standardSections, testsAndCuringItems } = useMemo(() => {
    const sections = form.sections ?? []
    const std: Array<{ sectionId: string; title: string; items: typeof sections[number]['items'] }> = []
    const special: Array<{
      sectionId: string
      sectionTitle: string
      item: typeof sections[number]['items'][number]
    }> = []

    sections.forEach((sec, idx) => {
      const secId = sec.id ?? baseSectionId(idx)
      const regularItems = sec.items.filter((it) => it.itemType === 'check')
      const specialItems = sec.items.filter((it) => it.itemType !== 'check')
      if (regularItems.length > 0 || structureEditMode) {
        std.push({ sectionId: secId, title: sec.title, items: regularItems })
      }
      for (const sp of specialItems) {
        special.push({ sectionId: secId, sectionTitle: sec.title, item: sp })
      }
    })
    return { standardSections: std, testsAndCuringItems: special }
  }, [form.sections, structureEditMode])

  const markDirty = useCallback(() => {
    setHasUnsavedLocal(true)
    setHasEdited(true)
    setAutoSavePaused(false)
    setSavedMsg('')
    setError('')
  }, [])

  function mutateActiveBatch(updater: (batch: V17BatchRecord) => V17BatchRecord) {
    if (!canEdit) return
    setV17((prev) => {
      const list = prev.batches ?? []
      const targetId = prev.activeBatchId ?? list[0]?.id ?? 'batch_1'
      const nextBatches = list.map((b) => (b.id === targetId ? updater(b) : b))
      return syncFlatMirrorsFromActiveBatch(form, {
        ...prev,
        batches: nextBatches,
      })
    })
    markDirty()
  }

  function mutateCustomization(updater: (c: V17FormCustomization) => V17FormCustomization) {
    if (!canEdit) return
    setV17((prev) => {
      const rawNext = updater(prev.customization ?? {})
      const compact = compactV17Customization(rawNext)
      const { customization: _drop, ...rest } = prev
      void _drop
      return compact && hasV17Customization(compact) ? { ...rest, customization: compact } : rest
    })
    setStructureDirty(true)
    markDirty()
  }

  // ---- Structure Editing Operations (Desktop Only, Project-Scoped) ----
  function editFormTitle(nextTitle: string) {
    const trimmed = nextTitle.slice(0, MAX_CUSTOM_TITLE_TEXT)
    mutateCustomization((c) => {
      const next = { ...c }
      if (!trimmed.trim() || trimmed.trim() === baseForm.title) delete next.titleOverride
      else next.titleOverride = trimmed
      return next
    })
  }

  function editSectionTitle(sectionId: string, nextTitle: string) {
    const trimmed = nextTitle.slice(0, MAX_CUSTOM_TITLE_TEXT)
    mutateCustomization((c) => {
      if (isCustomSectionId(sectionId)) {
        return {
          ...c,
          extraSections: (c.extraSections ?? []).map((s) =>
            s.id === sectionId ? { ...s, title: trimmed || s.title } : s,
          ),
        }
      }
      const baseIdx = Number(sectionId.replace('base_', ''))
      const original = baseForm.sections?.[baseIdx]?.title
      const nextOverrides = { ...(c.sectionTitleOverrides ?? {}) }
      if (!trimmed.trim() || trimmed.trim() === original) delete nextOverrides[sectionId]
      else nextOverrides[sectionId] = trimmed
      return { ...c, sectionTitleOverrides: nextOverrides }
    })
  }

  function addNewSection() {
    const trimmed = newSectionTitle.trim().slice(0, MAX_CUSTOM_TITLE_TEXT)
    if (!trimmed) return
    const nextId = nextExtraSectionId(v17.customization)
    if (!nextId) {
      setError('بلغت الحد الأقصى للأقسام المخصصة في هذه الاستمارة.')
      return
    }
    const currentOrder = (form.sections ?? []).map((s, idx) => s.id ?? baseSectionId(idx))
    mutateCustomization((c) => ({
      ...c,
      extraSections: [...(c.extraSections ?? []), { id: nextId, title: trimmed }],
      sectionOrder: [...currentOrder, nextId],
    }))
    setNewSectionTitle('')
    setAddingSectionOpen(false)
  }

  function deleteSection(sectionId: string) {
    if ((form.sections?.length ?? 0) <= 1) {
      setError('يجب الإبقاء على قسم واحد على الأقل داخل الاستمارة.')
      return
    }
    mutateCustomization((c) => {
      if (isCustomSectionId(sectionId)) {
        return {
          ...c,
          extraSections: (c.extraSections ?? []).filter((s) => s.id !== sectionId),
          extraItems: (c.extraItems ?? []).filter((it) => it.sectionId !== sectionId),
          sectionOrder: (c.sectionOrder ?? []).filter((id) => id !== sectionId),
        }
      }
      const hidden = new Set(c.hiddenSectionIds ?? [])
      hidden.add(sectionId)
      return {
        ...c,
        hiddenSectionIds: Array.from(hidden),
      }
    })
  }

  function reorderSections(fromId: string, toId: string) {
    if (fromId === toId) return
    const currentIds = (form.sections ?? []).map((s, idx) => s.id ?? baseSectionId(idx))
    const fromIdx = currentIds.indexOf(fromId)
    const toIdx = currentIds.indexOf(toId)
    if (fromIdx < 0 || toIdx < 0) return
    const next = [...currentIds]
    const [moved] = next.splice(fromIdx, 1)
    next.splice(toIdx, 0, moved!)
    mutateCustomization((c) => ({
      ...c,
      sectionOrder: next,
    }))
  }

  function moveSectionByDelta(sectionId: string, delta: -1 | 1) {
    const currentIds = (form.sections ?? []).map((s, idx) => s.id ?? baseSectionId(idx))
    const idx = currentIds.indexOf(sectionId)
    const target = idx + delta
    if (idx < 0 || target < 0 || target >= currentIds.length) return
    reorderSections(sectionId, currentIds[target]!)
  }

  function editItemText(itemNumber: number, nextText: string) {
    const clean = nextText.slice(0, MAX_CUSTOM_ITEM_TEXT)
    mutateCustomization((c) => {
      const extra = c.extraItems?.find((e) => e.number === itemNumber)
      if (extra) {
        return {
          ...c,
          extraItems: (c.extraItems ?? []).map((e) =>
            e.number === itemNumber ? { ...e, text: clean || e.text } : e,
          ),
        }
      }
      const original = baseForm.sections
        ?.flatMap((sec) => sec.items)
        .find((it) => it.number === itemNumber)?.text
      const overrides = { ...(c.textOverrides ?? {}) }
      if (!clean.trim() || clean.trim() === original) delete overrides[String(itemNumber)]
      else overrides[String(itemNumber)] = clean
      return { ...c, textOverrides: overrides }
    })
  }

  function addCustomItem(sectionId: string, text: string) {
    const trimmed = text.trim().slice(0, MAX_CUSTOM_ITEM_TEXT)
    if (!trimmed) return
    const extras = v17.customization?.extraItems ?? []
    if (extras.length >= MAX_EXTRA_ITEMS) {
      setError('بلغت الحد الأقصى للبنود المخصصة في هذه الاستمارة.')
      return
    }
    const number = nextExtraItemNumber(baseForm, v17.customization)
    if (number === null) {
      setError('تعذّرت إضافة بند جديد: استُنفدت أرقام البنود المخصصة.')
      return
    }
    const parsedBaseIdx = sectionId.startsWith('base_') ? Number(sectionId.slice(5)) : 0
    const secIdx = Number.isInteger(parsedBaseIdx) && parsedBaseIdx >= 0 ? parsedBaseIdx : 0
    const targetSec = (form.sections ?? []).find((s, i) => (s.id ?? baseSectionId(i)) === sectionId)
    const currentItemNums = (targetSec?.items ?? []).map((it) => it.number)
    mutateCustomization((c) => ({
      ...c,
      extraItems: [...(c.extraItems ?? []), { number, sectionIndex: secIdx, sectionId, text: trimmed }],
      itemOrderBySection: {
        ...(c.itemOrderBySection ?? {}),
        [sectionId]: [...currentItemNums, number],
      },
    }))
  }

  function deleteItem(sectionId: string, itemNumber: number) {
    mutateCustomization((c) => {
      if (isExtraItem(c, itemNumber)) {
        const nextOrder = (c.itemOrderBySection?.[sectionId] ?? []).filter((n) => n !== itemNumber)
        const nextOrderMap = { ...(c.itemOrderBySection ?? {}) }
        if (nextOrder.length > 0) nextOrderMap[sectionId] = nextOrder
        else delete nextOrderMap[sectionId]
        return {
          ...c,
          extraItems: (c.extraItems ?? []).filter((e) => e.number !== itemNumber),
          itemOrderBySection: nextOrderMap,
        }
      }
      const hidden = new Set(c.hiddenItemNumbers ?? [])
      hidden.add(itemNumber)
      return {
        ...c,
        hiddenItemNumbers: Array.from(hidden),
      }
    })
  }

  function reorderItemsInSection(sectionId: string, fromNum: number, toNum: number) {
    if (fromNum === toNum) return
    const targetSec = (form.sections ?? []).find((s, i) => (s.id ?? baseSectionId(i)) === sectionId)
    if (!targetSec) return
    const nums = targetSec.items.map((it) => it.number)
    const fromIdx = nums.indexOf(fromNum)
    const toIdx = nums.indexOf(toNum)
    if (fromIdx < 0 || toIdx < 0) return
    const next = [...nums]
    const [moved] = next.splice(fromIdx, 1)
    next.splice(toIdx, 0, moved!)
    mutateCustomization((c) => ({
      ...c,
      itemOrderBySection: {
        ...(c.itemOrderBySection ?? {}),
        [sectionId]: next,
      },
    }))
  }

  function moveItemByDelta(sectionId: string, itemNumber: number, delta: -1 | 1) {
    const targetSec = (form.sections ?? []).find((s, i) => (s.id ?? baseSectionId(i)) === sectionId)
    if (!targetSec) return
    const nums = targetSec.items.map((it) => it.number)
    const idx = nums.indexOf(itemNumber)
    const target = idx + delta
    if (idx < 0 || target < 0 || target >= nums.length) return
    reorderItemsInSection(sectionId, itemNumber, nums[target]!)
  }

  // ---- Item & Section Data Mutations ----
  function updateItem(itemNumber: number, updater: (prev: V17ItemData) => V17ItemData) {
    const key = String(itemNumber)
    mutateActiveBatch((batch) => {
      const current: V17ItemData = batch.items?.[key] ?? { checked: false, note: '' }
      return {
        ...batch,
        items: {
          ...(batch.items ?? {}),
          [key]: updater(current),
        },
      }
    })
  }

  function toggleWholeSection(itemNumbers: readonly number[], markAllDone: boolean) {
    if (!canEdit || itemNumbers.length === 0) return
    mutateActiveBatch((batch) => {
      const nextItems = { ...(batch.items ?? {}) }
      for (const num of itemNumbers) {
        const key = String(num)
        const current = nextItems[key] ?? { checked: false, note: '' }
        nextItems[key] = { ...current, checked: markAllDone }
      }
      return { ...batch, items: nextItems }
    })
  }

  function updateSubfield(itemNumber: number, cellKey: string, value: string) {
    updateItem(itemNumber, (prev) => ({
      ...prev,
      subfields: {
        ...(prev.subfields ?? {}),
        [cellKey]: value,
      },
    }))
  }

  function updateMatrixCell(matrixIndex: number, zoneIdx: number, colIdx: number, value: boolean | string) {
    const mKey = String(matrixIndex)
    const cKey = `${zoneIdx}_${colIdx}`
    mutateActiveBatch((batch) => {
      const prevMatrix = batch.matrices?.[mKey] ?? { cells: {} }
      return {
        ...batch,
        matrices: {
          ...(batch.matrices ?? {}),
          [mKey]: {
            cells: {
              ...prevMatrix.cells,
              [cKey]: value,
            },
          },
        },
      }
    })
  }

  function toggleFixedNote(idx: number) {
    mutateActiveBatch((batch) => {
      const next = [...(batch.fixedNotesChecked ?? [])]
      next[idx] = !next[idx]
      return { ...batch, fixedNotesChecked: next }
    })
  }

  // ---- Arabic Speech-to-Text Dictation (Reuses Daily Followup Hook) ----
  const [dictationTarget, setDictationTarget] = useState<number | 'general' | null>(null)
  const dictationTargetRef = useRef<number | 'general' | null>(null)
  useEffect(() => {
    dictationTargetRef.current = dictationTarget
  }, [dictationTarget])

  const speech = useSpeechDictation({
    onTranscript: (spokenText) => {
      const target = dictationTargetRef.current
      if (target === null) return
      setDictationMsg('')
      if (target === 'general') {
        if (isMultiBatchMode) {
          mutateActiveBatch((b) => {
            const cur = b.generalNotes?.trim() ?? ''
            return { ...b, generalNotes: cur ? `${cur} ${spokenText}` : spokenText }
          })
        } else {
          setGeneralNotes((prev) => {
            const cur = prev.trim()
            return cur ? `${cur} ${spokenText}` : spokenText
          })
          markDirty()
        }
        return
      }
      updateItem(target, (prev) => {
        const cur = prev.note.trim()
        const combined = cur ? `${cur} ${spokenText}` : spokenText
        return { ...prev, note: combined.slice(0, ITEM_NOTE_MAX) }
      })
    },
    onUnsupported: () => {
      setDictationMsg('المتصفح الحالي لا يدعم الإملاء الصوتي — يمكنك كتابة الملاحظة مباشرة.')
    },
    onError: (msg) => {
      setDictationMsg(msg)
    },
  })

  useEffect(() => {
    if (!speech.listening) {
      setDictationTarget(null)
    }
  }, [speech.listening])

  function toggleDictationFor(target: number | 'general') {
    setDictationMsg('')
    if (speech.listening && dictationTarget === target) {
      speech.stop()
      setDictationTarget(null)
      return
    }
    setDictationTarget(target)
    dictationTargetRef.current = target
    void speech.start()
  }

  // ---- Auto-Save & Server Persistence (Zero-Remount!) ----
  const saveInFlightRef = useRef<Promise<FormSubmissionRecord | null> | null>(null)

  const persistToServer = useCallback(
    async (options: {
      nextV17: V17FormPayload
      targetStatus: FormSubmissionStatus
      silent?: boolean
      successMessage?: string
      saveStructureToo?: boolean
    }): Promise<FormSubmissionRecord | null> => {
      if (!canEdit) return liveSubmission

      // Serialize concurrent saves cleanly
      if (saveInFlightRef.current) {
        await saveInFlightRef.current.catch(() => null)
      }

      const run = async (): Promise<FormSubmissionRecord | null> => {
        setSaving(true)
        if (!options.silent) {
          setError('')
          setSavedMsg('')
        }

        const syncedV17 = syncFlatMirrorsFromActiveBatch(form, {
          ...options.nextV17,
          photoDensity,
        })
        const payloadToSend: FormSubmissionPayload = {
          contexts: preservedContexts,
          v17: syncedV17,
        }

        try {
          // Persist project-scoped V17 structure whenever customization changed
          if (options.saveStructureToo) {
            await api(
              `projects/${encodeURIComponent(project.id)}/forms/templates/${encodeURIComponent(templateDetail.id)}/v17-structure`,
              'PUT',
              { customization: syncedV17.customization ?? null },
            )
            setStructureDirty(false)
          }

          let savedRecord: FormSubmissionRecord
          if (!liveSubmission) {
            const created = await api<FormSubmissionRecord>(
              `projects/${encodeURIComponent(project.id)}/forms/submissions`,
              'POST',
              {
                templateId: templateDetail.id,
                visitId: visitId || null,
                title: title.trim(),
                stageName: stageName.trim() || form.portalStageName,
                stageStartDate: stageStartDate || null,
                stageEndDate: stageEndDate || null,
                status: options.targetStatus,
                payload: payloadToSend,
                generalNotes: generalNotes.trim(),
                clientRequestId,
              },
            )

            const uploadedNow: AttachmentRecord[] = []
            for (let i = 0; i < pendingPhotos.length; i++) {
              const item = pendingPhotos[i]!
              setUploadProgress(`جارٍ رفع الصورة ${i + 1} من ${pendingPhotos.length}…`)
              try {
                const att = await uploadAttachmentFile<AttachmentRecord>({
                  projectId: project.id,
                  visitId: visitId || undefined,
                  formSubmissionId: created.id,
                  formFieldKey: item.itemNumber !== null ? itemAttachmentFieldKey(item.itemNumber) : 'general',
                  formContextKey: item.batchId,
                  caption: item.caption || undefined,
                  clientRequestId: createRequestId(),
                  file: item.file,
                })
                uploadedNow.push(att)
              } catch {
                // Keep saved submission intact
              }
            }

            savedRecord =
              uploadedNow.length > 0
                ? { ...created, attachments: [...created.attachments, ...uploadedNow] }
                : created

            setPendingPhotos([])
            setLiveSubmission(savedRecord)
            setClientRequestId(createRequestId())
            // Update browser URL cleanly WITHOUT unmounting React state or losing focus
            if (typeof window !== 'undefined' && window.history?.replaceState) {
              const targetUrl = `${base}/forms/submissions/${encodeURIComponent(savedRecord.id)}`
              window.history.replaceState(null, '', targetUrl)
            }
          } else {
            const updated = await api<FormSubmissionRecord>(
              `projects/${encodeURIComponent(project.id)}/forms/submissions/${encodeURIComponent(liveSubmission.id)}`,
              'PATCH',
              {
                visitId: visitId || null,
                title: title.trim(),
                stageName: stageName.trim() || form.portalStageName,
                stageStartDate: stageStartDate || null,
                stageEndDate: stageEndDate || null,
                status: options.targetStatus,
                payload: payloadToSend,
                generalNotes: generalNotes.trim(),
              },
            )
            savedRecord = updated
            setLiveSubmission(updated)
          }

          clearFormDraft(draftKey)
          setV17(syncedV17)
          setHasUnsavedLocal(false)
          setHasEdited(false)
          setLastSavedAt(savedRecord.updatedAt)
          if (options.successMessage) setSavedMsg(options.successMessage)
          return savedRecord
        } catch (err) {
          const msg = errorMessage(err)
          setError(msg)
          setAutoSavePaused(true)
          return null
        } finally {
          setSaving(false)
          setUploadProgress('')
          saveInFlightRef.current = null
        }
      }

      const promise = run()
      saveInFlightRef.current = promise
      return promise
    },
    [
      canEdit,
      liveSubmission,
      form,
      photoDensity,
      preservedContexts,
      project.id,
      templateDetail.id,
      visitId,
      title,
      stageName,
      stageStartDate,
      stageEndDate,
      generalNotes,
      clientRequestId,
      pendingPhotos,
      base,
      draftKey,
    ],
  )

  // Real Debounced Auto-Save Effect (fires 1.1s after any field/item/structure edit)
  useEffect(() => {
    if (!canEdit || !hasEdited || autoSavePaused || saving) return
    const timer = window.setTimeout(() => {
      const targetStatus: FormSubmissionStatus =
        !isMultiBatchMode && activeBatch.status === 'completed'
          ? 'completed'
          : isItemClosed
            ? 'completed'
            : 'draft'
      void persistToServer({
        nextV17: v17,
        targetStatus,
        silent: true,
        saveStructureToo: structureDirty,
      })
    }, 1100)
    return () => window.clearTimeout(timer)
  }, [
    canEdit,
    hasEdited,
    autoSavePaused,
    saving,
    isMultiBatchMode,
    activeBatch.status,
    isItemClosed,
    v17,
    structureDirty,
    persistToServer,
  ])

  // ---- Batch Actions ----
  function switchBatch(batchId: string) {
    setV17((prev) =>
      syncFlatMirrorsFromActiveBatch(form, {
        ...prev,
        activeBatchId: batchId,
      }),
    )
    setLightboxPhoto(null)
  }

  function openAddBatchModal() {
    if (!canEdit) return
    const nextNum = batches.length + 1
    setNewBatchName(`الدفعة ${nextNum}`)
    setNewBatchDate(todaySaudiIsoDate())
    setNewBatchDesc('')
    setShowAddBatchModal(true)
  }

  function confirmAddBatch() {
    if (!canEdit) return
    const id = nextBatchId(batches)
    const created = createFreshBatch(form, {
      id,
      name: newBatchName.trim() || `الدفعة ${batches.length + 1}`,
      date: newBatchDate || todaySaudiIsoDate(),
      description: newBatchDesc.trim(),
      supervisorName: v17.supervisorName || user.name,
      status: 'in_progress',
    })
    setV17((prev) =>
      syncFlatMirrorsFromActiveBatch(form, {
        ...prev,
        batches: [...(prev.batches ?? []), created],
        activeBatchId: created.id,
        itemClosed: false,
      }),
    )
    setShowAddBatchModal(false)
    setActiveTab('editor')
    markDirty()
  }

  // ---- Photo Upload, Pull from Daily Visits & Captions ----
  const [burstCameraOpen, setBurstCameraOpen] = useState(false)
  const [burstCameraBadge, setBurstCameraBadge] = useState('')

  function triggerPhotoPicker(itemNumber: number | null, source: PhotoPickSource) {
    if (!canEdit) return
    activeUploadTargetRef.current = itemNumber
    setAttachMenuTarget(undefined)
    if (source === 'camera') {
      const badge =
        itemNumber !== null
          ? `${templateDetail.code} — بند #${itemNumber}`
          : `${templateDetail.code} — ${activeBatch.name}`
      setBurstCameraBadge(badge)
      setBurstCameraOpen(true)
    } else {
      galleryInputRef.current?.click()
    }
  }

  async function handleFilesPicked(files: FileList | readonly File[] | null) {
    if (!files || files.length === 0 || !canEdit) return
    const targetItem = activeUploadTargetRef.current
    const pickedRaw = Array.from(files)
    if (cameraInputRef.current) cameraInputRef.current.value = ''
    if (galleryInputRef.current) galleryInputRef.current.value = ''

    setUploadingItemNum(targetItem ?? 0)
    setError('')
    setUploadProgress(`جارٍ ضغط ${pickedRaw.length === 1 ? 'الصورة' : `${pickedRaw.length} صور`}…`)

    const compressed: File[] = []
    for (const file of pickedRaw) {
      compressed.push(await compressFormImage(file))
    }

    const fieldKey = targetItem !== null ? itemAttachmentFieldKey(targetItem) : 'general'
    const contextKey = activeBatch.id

    // Ensure submission exists on server before uploading so photos attach immediately
    let targetSub = liveSubmission
    if (!targetSub) {
      targetSub = await persistToServer({
        nextV17: v17,
        targetStatus: 'draft',
        silent: true,
        saveStructureToo: structureDirty,
      })
    }

    if (targetSub) {
      try {
        const added: AttachmentRecord[] = []
        for (let i = 0; i < compressed.length; i++) {
          const file = compressed[i]!
          setUploadProgress(`جارٍ رفع الصورة ${i + 1} من ${compressed.length}…`)
          const att = await uploadAttachmentFile<AttachmentRecord>({
            projectId: project.id,
            visitId: visitId || undefined,
            formSubmissionId: targetSub.id,
            formFieldKey: fieldKey,
            formContextKey: contextKey,
            clientRequestId: createRequestId(),
            file,
          })
          added.push(att)
        }
        setLiveSubmission((prev) =>
          prev ? { ...prev, attachments: [...prev.attachments, ...added] } : prev,
        )
        // If user already curated batch reportPhotoKeys, auto-include newly uploaded photos
        if (activeBatch.reportPhotoKeys !== undefined) {
          mutateActiveBatch((b) => ({
            ...b,
            reportPhotoKeys: [...(b.reportPhotoKeys ?? []), ...added.map((a) => `att:${a.id}`)],
          }))
        }
        setSavedMsg(`تم إرفاق ${added.length === 1 ? 'صورة واحدة' : `${added.length} صور`} بنجاح.`)
      } catch (err) {
        setError(errorMessage(err))
      } finally {
        setUploadingItemNum(null)
        setUploadProgress('')
      }
      return
    }

    // Fallback: queue locally if initial save failed
    const wrapped: PendingPhotoEntry[] = compressed.map((file) => ({
      id: createRequestId(),
      file,
      previewUrl: URL.createObjectURL(file),
      batchId: activeBatch.id,
      itemNumber: targetItem,
      caption: '',
    }))
    setPendingPhotos((prev) => [...prev, ...wrapped])
    setUploadingItemNum(null)
    setUploadProgress('')
    markDirty()
  }

  async function handleAttachFromDailyVisits(attachmentIds: string[]) {
    if (!canEdit || attachmentIds.length === 0) return
    const targetItem = visitPickerTarget ?? null
    setVisitPickerBusy(true)
    setVisitPickerError('')
    try {
      let targetSub = liveSubmission
      if (!targetSub) {
        targetSub = await persistToServer({
          nextV17: v17,
          targetStatus: 'draft',
          silent: true,
          saveStructureToo: structureDirty,
        })
      }
      if (!targetSub) {
        setVisitPickerError('تعذّر حفظ الاستمارة قبل سحب الصور. حاول مرة أخرى.')
        return
      }
      const fieldKey = targetItem !== null ? itemAttachmentFieldKey(targetItem) : 'general'
      const res = await api<{ attachments: AttachmentRecord[] }>(
        `projects/${encodeURIComponent(project.id)}/forms/submissions/${encodeURIComponent(targetSub.id)}/attachments/from-visit`,
        'POST',
        {
          attachmentIds,
          formFieldKey: fieldKey,
          formContextKey: activeBatch.id,
        },
      )
      setLiveSubmission((prev) =>
        prev ? { ...prev, attachments: [...prev.attachments, ...res.attachments] } : prev,
      )
      if (activeBatch.reportPhotoKeys !== undefined) {
        mutateActiveBatch((b) => ({
          ...b,
          reportPhotoKeys: [...(b.reportPhotoKeys ?? []), ...res.attachments.map((a) => `att:${a.id}`)],
        }))
      }
      setSavedMsg(`تم سحب وإرفاق ${formatNumber(res.attachments.length)} صور من الزيارات اليومية.`)
      setVisitPickerTarget(undefined)
    } catch (err) {
      setVisitPickerError(errorMessage(err))
    } finally {
      setVisitPickerBusy(false)
    }
  }

  function updatePhotoCaption(photo: IndexedPdfPhoto, rawCaption: string) {
    if (!canEdit) return
    const trimmed = rawCaption.slice(0, 180)
    if (photo.isPending && photo.pendingId) {
      setPendingPhotos((prev) =>
        prev.map((p) => (p.id === photo.pendingId ? { ...p, caption: trimmed } : p)),
      )
      markDirty()
      return
    }
    if (photo.attachmentId) {
      const attId = photo.attachmentId
      setV17((prev) => {
        const nextBatches = (prev.batches ?? []).map((b) =>
          b.id === photo.batchId
            ? { ...b, photoCaptions: { ...(b.photoCaptions ?? {}), [attId]: trimmed } }
            : b,
        )
        return syncFlatMirrorsFromActiveBatch(form, { ...prev, batches: nextBatches })
      })
      markDirty()
    }
  }

  function openPhotoLightbox(photo: IndexedPdfPhoto) {
    setLightboxPhoto(photo)
    setLightboxCaption(photo.customCaption)
  }

  function saveLightboxCaption() {
    if (!lightboxPhoto || !canEdit) return
    const trimmed = lightboxCaption.trim().slice(0, 180)
    updatePhotoCaption(lightboxPhoto, trimmed)
    setLightboxPhoto((prev) =>
      prev ? { ...prev, customCaption: trimmed, caption: trimmed || prev.caption } : null,
    )
  }

  async function handleDeleteAttachment(photo: IndexedPdfPhoto) {
    if (!canEdit) return
    if (photo.isPending && photo.pendingId) {
      setPendingPhotos((prev) => prev.filter((f) => f.id !== photo.pendingId))
      URL.revokeObjectURL(photo.imageUrl)
      if (lightboxPhoto?.pendingId === photo.pendingId) setLightboxPhoto(null)
      return
    }
    if (!photo.attachmentId) return
    if (!window.confirm('هل تريد حذف هذه الصورة من الدفعة؟ سيتم إعادة الترقيم تلقائيًا.')) return
    setError('')
    try {
      await api(
        `projects/${encodeURIComponent(project.id)}/attachments/${encodeURIComponent(photo.attachmentId)}/archive`,
        'POST',
        {},
      )
      setLiveSubmission((prev) =>
        prev
          ? { ...prev, attachments: prev.attachments.filter((a) => a.id !== photo.attachmentId) }
          : prev,
      )
      if (lightboxPhoto?.attachmentId === photo.attachmentId) setLightboxPhoto(null)
    } catch (err) {
      setError(errorMessage(err))
    }
  }

  // ---- Batch Approval & Signing (Sign BEFORE Lock!) ----
  async function finalizeBatchApproval(): Promise<void> {
    const nextBatches: V17BatchRecord[] = batches.map((b) =>
      b.id === activeBatch.id ? { ...b, status: 'completed' } : b,
    )
    const autoClose = !isMultiBatchMode
    const nextItemClosed = autoClose ? true : Boolean(v17.itemClosed)
    const nextV17: V17FormPayload = {
      ...v17,
      batches: nextBatches,
      itemClosed: nextItemClosed,
    }
    const targetStatus: FormSubmissionStatus = nextItemClosed ? 'completed' : 'draft'
    const msg = autoClose
      ? `تم اعتماد ${activeBatch.name} وتوقيعها واحتساب كامل الوزن (${formatWeightPercent(form.weight)}) بنجاح ✓`
      : `تم اعتماد وتوقيع ${activeBatch.name} ✓. لاحتساب كامل الوزن (${formatWeightPercent(form.weight)}) أغلق البند بعد آخر دفعة.`
    await persistToServer({
      nextV17,
      targetStatus,
      successMessage: msg,
      saveStructureToo: structureDirty,
    })
  }

  async function handleQuickConfirmSavedSign() {
    setQuickSignBusy(true)
    setQuickSignError('')
    try {
      let targetSub = liveSubmission
      if (!targetSub) {
        targetSub = await persistToServer({
          nextV17: v17,
          targetStatus: 'draft',
          silent: true,
          saveStructureToo: structureDirty,
        })
      }
      if (!targetSub) {
        setQuickSignError('تعذّر حفظ الاستمارة قبل إدراج التوقيع.')
        return
      }
      await api<FormSignatureRecord>(
        `projects/${encodeURIComponent(project.id)}/forms/submissions/${encodeURIComponent(targetSub.id)}/signatures/apply-saved`,
        'POST',
        { signerRole: 'supervisor' },
      )
      setSigRevision((r) => r + 1)
      await finalizeBatchApproval()
      setQuickSignOpen(false)
    } catch (err) {
      setQuickSignError(errorMessage(err))
    } finally {
      setQuickSignBusy(false)
    }
  }

  async function handleQuickConfirmDrawnSign(payload: {
    blob: Blob
    signerRole: SignerRole
    signerName: string
    signerTitle: string
  }) {
    setQuickSignBusy(true)
    setQuickSignError('')
    try {
      let targetSub = liveSubmission
      if (!targetSub) {
        targetSub = await persistToServer({
          nextV17: v17,
          targetStatus: 'draft',
          silent: true,
          saveStructureToo: structureDirty,
        })
      }
      if (!targetSub) {
        setQuickSignError('تعذّر حفظ الاستمارة قبل إدراج التوقيع.')
        return
      }
      await uploadBinaryEndpoint<FormSignatureRecord>(
        `projects/${encodeURIComponent(project.id)}/forms/submissions/${encodeURIComponent(targetSub.id)}/signatures/draw`,
        payload.blob,
        {
          'X-Signer-Role': encodeURIComponent(payload.signerRole),
          'X-Signer-Name': encodeURIComponent(payload.signerName),
          ...(payload.signerTitle ? { 'X-Signer-Title': encodeURIComponent(payload.signerTitle) } : {}),
        },
      )
      setSigRevision((r) => r + 1)
      await finalizeBatchApproval()
      setQuickSignOpen(false)
    } catch (err) {
      setQuickSignError(errorMessage(err))
    } finally {
      setQuickSignBusy(false)
    }
  }

  async function handleApproveWithoutNewSignature() {
    setQuickSignBusy(true)
    setQuickSignError('')
    try {
      await finalizeBatchApproval()
      setQuickSignOpen(false)
    } catch (err) {
      setQuickSignError(errorMessage(err))
    } finally {
      setQuickSignBusy(false)
    }
  }

  function handleToggleCloseFullItem() {
    if (!canEdit) return
    const nextClosed = !isItemClosed
    const nextBatches: V17BatchRecord[] = nextClosed
      ? batches.map((b) => ({ ...b, status: 'completed' }))
      : batches
    const nextV17: V17FormPayload = {
      ...v17,
      batches: nextBatches,
      itemClosed: nextClosed,
    }
    const targetStatus: FormSubmissionStatus = nextClosed ? 'completed' : 'draft'
    const msg = nextClosed
      ? `تم إغلاق بند «${shortItemName}» بالكامل واعتماد الوزن (${formatWeightPercent(form.weight)}) في إنجاز المشروع.`
      : `تمت إعادة فتح بند «${shortItemName}» لمتابعة الدفعات.`
    void persistToServer({
      nextV17,
      targetStatus,
      successMessage: msg,
      saveStructureToo: structureDirty,
    })
  }

  // ---- Ownership & Delete Actions ----
  async function runSubmissionAction(
    pathSuffix: string,
    payload: Record<string, unknown>,
    successMsg: string,
  ) {
    if (!liveSubmission) return
    setOwnershipBusy(true)
    setOwnershipError('')
    setOwnershipNotice('')
    try {
      const updated = await api<FormSubmissionRecord>(
        `projects/${encodeURIComponent(project.id)}/forms/submissions/${encodeURIComponent(liveSubmission.id)}/${pathSuffix}`,
        'POST',
        payload,
      )
      setLiveSubmission(updated)
      setOwnershipNotice(successMsg)
    } catch (err) {
      setOwnershipError(errorMessage(err))
    } finally {
      setOwnershipBusy(false)
    }
  }

  async function handleConfirmDeleteSubmission() {
    if (!liveSubmission) return
    setArchiving(true)
    setDeleteSubmissionError('')
    setError('')
    try {
      await softDeleteEntity('form_submission', liveSubmission.id)
      clearFormDraft(draftKey)
      setDeleteSubmissionOpen(false)
      onRefresh()
      void navigate(`${base}/forms`, { replace: true })
    } catch (err) {
      setDeleteSubmissionError(errorMessage(err))
    } finally {
      setArchiving(false)
    }
  }

  // ---- Rafid Copy & Print ----
  const rafidPreviewText = useMemo(
    () =>
      showRafidModal
        ? generateRafidLogText({
            mosqueName: project.mosqueName || project.name,
            form,
            v17,
            scope: rafidScope,
          })
        : '',
    [showRafidModal, project.mosqueName, project.name, form, v17, rafidScope],
  )

  async function copyTextToClipboard(txt: string) {
    try {
      await navigator.clipboard.writeText(txt)
    } catch {
      const ta = document.createElement('textarea')
      ta.value = txt
      ta.style.position = 'fixed'
      ta.style.opacity = '0'
      document.body.appendChild(ta)
      ta.select()
      document.execCommand('copy')
      document.body.removeChild(ta)
    }
  }

  async function handleCopyRafid() {
    await copyTextToClipboard(rafidPreviewText)
    setRafidCopied(true)
    window.setTimeout(() => setRafidCopied(false), 2600)
  }

  async function handleQuickCopyFinalRafid() {
    const text = generateRafidLogText({
      mosqueName: project.mosqueName || project.name,
      form,
      v17,
      scope: 'all',
    })
    await copyTextToClipboard(text)
    setQuickRafidCopied(true)
    window.setTimeout(() => setQuickRafidCopied(false), 2600)
  }

  function handlePrintPdf(targetTab: 'batch_pdf' | 'final_pdf' = activeTab === 'final_pdf' ? 'final_pdf' : 'batch_pdf') {
    if (activeTab !== targetTab) {
      setActiveTab(targetTab)
      window.setTimeout(() => window.print(), 200)
    } else {
      window.print()
    }
  }

  const activeBatchSupervisor = activeBatch.supervisorName?.trim() || v17.supervisorName || user.name

  const autoSaveStatusLabel = !canEdit
    ? liveSubmission?.isLocked
      ? 'معتمدة ومقفولة 🔒'
      : 'للقراءة فقط'
    : saving
      ? 'جارٍ الحفظ…'
      : autoSavePaused
        ? 'تعذّر الحفظ — اضغط لإعادة المحاولة'
        : hasEdited
          ? 'حفظ تلقائي…'
          : lastSavedAt
            ? 'حفظ تلقائي ✓'
            : 'جاهز للحفظ التلقائي'

  // Count how many visit photos exist in this project
  const totalDailyVisitPhotos = useMemo(
    () =>
      visits.reduce(
        (sum, v) =>
          sum +
          (v.attachments?.length ?? 0) +
          (v.observations ?? []).reduce((s2, o) => s2 + (o.attachments?.length ?? 0), 0),
        0,
      ),
    [visits],
  )

  return (
    <div className={`fe-page${activeTab === 'editor' ? ' fe-page--editor' : ''}`}>
      {/* Hidden native inputs for fallback camera & multi-select gallery */}
      <input
        ref={cameraInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        style={{ display: 'none' }}
        aria-hidden="true"
        tabIndex={-1}
        onChange={(e) => void handleFilesPicked(e.target.files)}
      />
      <input
        ref={galleryInputRef}
        type="file"
        accept="image/*"
        multiple
        style={{ display: 'none' }}
        aria-hidden="true"
        tabIndex={-1}
        onChange={(e) => void handleFilesPicked(e.target.files)}
      />

      {/* =====================================================================
          1. COMPACT MOBILE TOP HEADER (Matches Mockup #2 — Zero Admin Clutter)
          ===================================================================== */}
      <header className="fe-mobile-topbar no-print">
        <div className="fe-mobile-top-row">
          <Link className="fe-mobile-back-btn" to={`${base}/forms`} aria-label="العودة لفهرس الاستمارات">
            <Icon name="chevronRight" />
          </Link>

          <div className="fe-mobile-title-block">
            <div className="fe-mobile-badges-row">
              <span className="fe-code-pill fe-code-pill--sm" dir="ltr">{form.code}</span>
              <button
                type="button"
                className={`fe-autosave-pill${saving ? ' is-saving' : autoSavePaused ? ' is-error' : ''}`}
                disabled={!autoSavePaused}
                onClick={() => {
                  if (autoSavePaused) {
                    setAutoSavePaused(false)
                    setHasEdited(true)
                  }
                }}
              >
                {autoSaveStatusLabel}
              </button>
            </div>
            <h1 className="fe-mobile-form-title">{form.title}</h1>
          </div>

          <button
            type="button"
            className="fe-mobile-manage-btn"
            aria-label="إدارة وتصدير الاستمارة"
            onClick={() => setManageDrawerOpen(true)}
          >
            <span>إدارة</span>
            <Icon name="moreVertical" />
          </button>
        </div>

        {/* Mobile Slim Single-Row Batch Strip + One Scope/Date Line */}
        {(isMultiBatchMode || batches.length > 1 || canEdit) && activeTab === 'editor' && (
          <div className="fe-mobile-batch-wrap">
            <div className="fe-mobile-batch-pills" role="tablist" aria-label="دفعات الاستمارة">
              {batches.map((b) => {
                const isActive = b.id === activeBatch.id
                const isDone = b.status === 'completed'
                return (
                  <button
                    key={b.id}
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    className={`fe-batch-pill-btn${isActive ? ' is-active' : ''}${isDone ? ' is-done' : ''}`}
                    onClick={() => switchBatch(b.id)}
                  >
                    <span>
                      {b.name} {isDone ? '✓' : isActive ? '(جارية)' : ''}
                    </span>
                  </button>
                )
              })}
              {canEdit && (
                <button
                  type="button"
                  className="fe-batch-pill-add"
                  onClick={openAddBatchModal}
                >
                  + دفعة
                </button>
              )}
            </div>

            <div className="fe-mobile-scope-line">
              <input
                type="text"
                className="fe-mobile-scope-input"
                maxLength={160}
                disabled={!canEdit}
                placeholder="أضف نطاق الدفعة (مثال: قواعد الصالة الجنوبية)…"
                value={activeBatch.description ?? ''}
                aria-label="نطاق الدفعة الحالية"
                onChange={(e) => {
                  const val = e.target.value
                  mutateActiveBatch((b) => ({ ...b, description: val || undefined }))
                }}
              />
              <span className="fe-mobile-scope-date" dir="ltr">
                {formatSlashDate(activeBatch.date || v17.visitDate || '')}
              </span>
            </div>
          </div>
        )}

        {/* Mobile Return Bar when viewing Photos or A4 Reports */}
        {activeTab !== 'editor' && (
          <div className="fe-mobile-subview-bar">
            <button
              type="button"
              className="fe-btn fe-btn--subtle"
              onClick={() => setActiveTab('editor')}
            >
              ← العودة لتعبئة البنود
            </button>
            {(activeTab === 'batch_pdf' || activeTab === 'final_pdf') && (
              <button
                type="button"
                className="fe-btn fe-btn--emerald-dark"
                onClick={() => handlePrintPdf(activeTab)}
              >
                طباعة PDF
              </button>
            )}
          </div>
        )}
      </header>

      {/* =====================================================================
          2. DESKTOP ORGANIZED HEADER + 4 TABS + FREE STRUCTURE EDIT MODE
          ===================================================================== */}
      <header className="fe-desktop-header no-print">
        <div className="fe-desktop-top-row">
          <div className="fe-desktop-identity">
            <div className="fe-desktop-crumb-row">
              <Link className="fe-back-pill" to={`${base}/forms`}>
                ← فهرس الاستمارات (41)
              </Link>
              <span className="fe-code-pill" dir="ltr">{form.code}</span>
              <span className="fe-pill fe-pill--stage">
                المرحلة {formatNumber(form.portalStage)}: {form.portalStageName}
              </span>
              <span className="fe-pill fe-pill--weight">
                وزن {formatWeightPercent(form.weight)}
              </span>
              <span
                className={`fe-autosave-pill${saving ? ' is-saving' : autoSavePaused ? ' is-error' : ''}`}
                role="status"
              >
                {autoSaveStatusLabel}
              </span>
            </div>

            {structureEditMode && canEdit ? (
              <div className="fe-struct-title-editor">
                <label className="fe-struct-title-label" htmlFor="fe-custom-form-title">
                  عنوان الاستمارة لهذا المشروع:
                </label>
                <input
                  id="fe-custom-form-title"
                  type="text"
                  className="fe-struct-title-input"
                  maxLength={MAX_CUSTOM_TITLE_TEXT}
                  value={form.title}
                  onChange={(e) => editFormTitle(e.target.value)}
                />
              </div>
            ) : (
              <h1 className="fe-desktop-title">{form.title}</h1>
            )}
          </div>

          <div className="fe-desktop-actions">
            {canEdit && form.layout !== 'zone_matrix' && (
              <label className={`fe-struct-toggle${structureEditMode ? ' is-on' : ''}`}>
                <input
                  type="checkbox"
                  checked={structureEditMode}
                  onChange={(e) => {
                    const next = e.target.checked
                    setStructureEditMode(next)
                    if (next) setActiveTab('editor')
                  }}
                />
                <span className="fe-struct-toggle-track" aria-hidden="true">
                  <span className="fe-struct-toggle-thumb" />
                </span>
                <span className="fe-struct-toggle-label">تعديل هيكلة الاستمارة</span>
              </label>
            )}

            {canEdit && (structureEditMode || hasV17Customization(v17.customization)) && (
              <button
                type="button"
                className="fe-btn fe-btn--outline"
                onClick={() => setPropagationOpen(true)}
              >
                <Icon name="share" />
                <span>تعميم التعديلات على مساجد أخرى</span>
              </button>
            )}

            <button
              type="button"
              className="fe-btn fe-btn--subtle"
              onClick={() => setManageDrawerOpen(true)}
            >
              <Icon name="sliders" />
              <span>إدارة وتصدير</span>
            </button>

            {canEdit && (
              <button
                type="button"
                className="fe-btn fe-btn--primary"
                disabled={saving}
                onClick={() => {
                  setQuickSignError('')
                  setQuickSignOpen(true)
                }}
              >
                <Icon name="check" />
                <span>
                  {activeBatch.status === 'completed'
                    ? 'الدفعة معتمدة ✓ (تحديث/توقيع)'
                    : isMultiBatchMode
                      ? 'اعتماد وتوقيع الدفعة ✓'
                      : 'اعتماد وتوقيع الاستمارة ✓'}
                </span>
              </button>
            )}
          </div>
        </div>

        {/* Desktop Structure Edit Mode Banner */}
        {structureEditMode && canEdit && (
          <div className="fe-struct-banner" role="note">
            <div>
              <strong>وضع تعديل هيكلة الاستمارة مفعّل (لهذا المشروع فقط — {project.mosqueName || project.name})</strong>
              <p>
                عدّل العنوان أو أسماء الأقسام ونصوص البنود، أضف أو احذف أقسامًا وبنودًا، ورتّبها بالسحب والإفلات أو الأسهم. تُحفظ التعديلات تلقائيًا وتنعكس فورًا على الجوال دون التأثير على القالب الأساسي أو بقية المساجد.
              </p>
            </div>
            <div className="fe-struct-banner-actions">
              <button
                type="button"
                className="fe-btn fe-btn--outline"
                onClick={() => setPropagationOpen(true)}
              >
                تعميم التعديلات على مساجد أخرى
              </button>
              <button
                type="button"
                className="fe-btn fe-btn--primary"
                onClick={() => setStructureEditMode(false)}
              >
                إنهاء التعديل والعودة للعمل ✓
              </button>
            </div>
          </div>
        )}

        {/* Desktop 4 Clear Navigation Tabs */}
        <div className="fe-desktop-tabs-row">
          <div className="fe-desktop-tabs" role="tablist" aria-label="تبويبات الاستمارة الهندسية">
            <button
              type="button"
              role="tab"
              className={`fe-desktop-tab${activeTab === 'editor' ? ' is-active' : ''}`}
              aria-selected={activeTab === 'editor'}
              onClick={() => setActiveTab('editor')}
            >
              <span>1. بنود الفحص والاختبارات والرش</span>
              <span className="fe-tab-count">
                {formatNumber(activeProgress.completedItems)}/{formatNumber(activeProgress.totalItems)}
              </span>
            </button>

            <button
              type="button"
              role="tab"
              className={`fe-desktop-tab${activeTab === 'photos' ? ' is-active' : ''}`}
              aria-selected={activeTab === 'photos'}
              onClick={() => {
                setStructureEditMode(false)
                setActiveTab('photos')
              }}
            >
              <span>2. تحديد صور التقرير</span>
              <span className="fe-tab-count">
                {formatNumber(batchReportPhotos.length)}/{formatNumber(allBatchPhotos.length)}
              </span>
            </button>

            <button
              type="button"
              role="tab"
              className={`fe-desktop-tab${activeTab === 'batch_pdf' ? ' is-active' : ''}`}
              aria-selected={activeTab === 'batch_pdf'}
              onClick={() => {
                setStructureEditMode(false)
                setActiveTab('batch_pdf')
              }}
            >
              <span>3. تقرير الدفعة المستقل A4</span>
            </button>

            <button
              type="button"
              role="tab"
              className={`fe-desktop-tab${activeTab === 'final_pdf' ? ' is-active' : ''}`}
              aria-selected={activeTab === 'final_pdf'}
              onClick={() => {
                setStructureEditMode(false)
                setActiveTab('final_pdf')
              }}
            >
              <span>4. التقرير النهائي الشامل</span>
            </button>
          </div>
        </div>

        {/* Desktop Compact Batch Bar */}
        {(isMultiBatchMode || batches.length > 1 || (canEdit && activeTab === 'editor')) && (
          <div className="fe-desktop-batch-bar">
            <div className="fe-mobile-batch-pills" role="tablist" aria-label="قائمة الدفعات">
              {batches.map((b) => {
                const isActive = b.id === activeBatch.id
                const isDone = b.status === 'completed'
                const bp = computeBatchProgress(form, b)
                return (
                  <button
                    key={b.id}
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    className={`fe-batch-pill-btn${isActive ? ' is-active' : ''}${isDone ? ' is-done' : ''}`}
                    onClick={() => switchBatch(b.id)}
                  >
                    <span>
                      {b.name} {isDone ? '✓' : '(جارية)'} · {formatNumber(bp.completedItems)}/{formatNumber(bp.totalItems)}
                    </span>
                  </button>
                )
              })}
              {canEdit && (
                <button type="button" className="fe-batch-pill-add" onClick={openAddBatchModal}>
                  + دفعة جديدة
                </button>
              )}
            </div>

            <div className="fe-desktop-scope-inline">
              <input
                type="text"
                className="fe-desktop-scope-input"
                maxLength={160}
                disabled={!canEdit}
                placeholder="نطاق / تفاصيل الدفعة الحالية…"
                value={activeBatch.description ?? ''}
                onChange={(e) => {
                  const val = e.target.value
                  mutateActiveBatch((b) => ({ ...b, description: val || undefined }))
                }}
              />
              <input
                type="date"
                className="fe-desktop-date-input"
                aria-label="تاريخ الدفعة"
                disabled={!canEdit}
                value={activeBatch.date || v17.visitDate || ''}
                onChange={(e) => {
                  const val = e.target.value
                  mutateActiveBatch((b) => ({ ...b, date: val }))
                  setV17((p) => ({ ...p, visitDate: val }))
                }}
              />
              {isMultiBatchMode && canEdit && (
                <button
                  type="button"
                  className={isItemClosed ? 'fe-btn fe-btn--subtle' : 'fe-btn fe-btn--outline'}
                  disabled={saving}
                  onClick={handleToggleCloseFullItem}
                  title="لا يُحتسب كامل وزن الاستمارة إلا بعد إغلاق البند بالكامل بعد آخر دفعة"
                >
                  {isItemClosed
                    ? '✓ البند مغلق (إعادة فتح)'
                    : `إغلاق البند بالكامل (${formatWeightPercent(form.weight)})`}
                </button>
              )}
            </div>
          </div>
        )}
      </header>

      {/* Status, Upload, Dictation, & Error Banners */}
      <div className="fe-alerts-stack no-print">
        {uploadProgress && <p className="fe-banner-info" role="status">{uploadProgress}</p>}
        {dictationMsg && <p className="fe-banner-info" role="status">{dictationMsg}</p>}
        {savedMsg && <p className="fe-banner-success" role="status">{savedMsg}</p>}
        {error && (
          <div className="fe-error-row" role="alert">
            <span>{error}</span>
            {autoSavePaused && canEdit && (
              <button
                type="button"
                className="fe-btn fe-btn--outline"
                onClick={() => {
                  setAutoSavePaused(false)
                  setHasEdited(true)
                }}
              >
                إعادة محاولة الحفظ
              </button>
            )}
          </div>
        )}
      </div>

      {/* =====================================================================
          3. TAB CONTENT AREA
          ===================================================================== */}
      {activeTab === 'photos' && (
        <ReportPhotosSelectorView
          canEdit={canEdit}
          isMultiBatchMode={isMultiBatchMode}
          activeBatchName={activeBatch.name}
          allBatchPhotos={allBatchPhotos}
          batchSelectedKeys={activeBatch.reportPhotoKeys}
          allGroups={consolidatedPhotos.allGroups}
          finalSelectedKeys={v17.finalReportPhotoKeys}
          photoDensity={photoDensity}
          onChangeDensity={(d) => {
            setPhotoDensity(d)
            if (canEdit) markDirty()
          }}
          onChangeBatchSelection={(keys) => {
            mutateActiveBatch((b) => ({ ...b, reportPhotoKeys: keys }))
          }}
          onChangeFinalSelection={(keys) => {
            setV17((prev) => ({ ...prev, finalReportPhotoKeys: keys }))
            markDirty()
          }}
          onUpdatePhotoCaption={updatePhotoCaption}
          onPreviewPhoto={openPhotoLightbox}
          onOpenReport={(target) => setActiveTab(target)}
        />
      )}

      {(activeTab === 'batch_pdf' || activeTab === 'final_pdf') && (
        <div className="fe-pdf-tab-wrap">
          <div className="fe-pdf-controls-bar no-print">
            <div className="fe-pdf-controls-left">
              <strong className="fe-pdf-mode-heading">
                {activeTab === 'final_pdf'
                  ? `التقرير النهائي الشامل (${formatNumber(batches.length)} ${batches.length === 1 ? 'دفعة' : 'دفعات'})`
                  : `تقرير ${activeBatch.name} المستقل (A4)`}
              </strong>

              <div className="fe-density-pills" aria-label="كثافة ملحق الصور">
                {([4, 8, 12] as const).map((d) => (
                  <button
                    key={d}
                    type="button"
                    className={`fe-density-btn${photoDensity === d ? ' is-active' : ''}`}
                    aria-pressed={photoDensity === d}
                    onClick={() => {
                      setPhotoDensity(d)
                      if (canEdit) markDirty()
                    }}
                  >
                    {formatNumber(d)} صور/صفحة
                  </button>
                ))}
              </div>
            </div>

            <div className="fe-pdf-controls-right">
              <button
                type="button"
                className="fe-btn fe-btn--subtle"
                onClick={() => setActiveTab('photos')}
              >
                <Icon name="photo" />
                <span>تحديد صور التقرير</span>
              </button>

              {activeTab === 'final_pdf' && (
                <button
                  type="button"
                  className="fe-btn fe-btn--rafid"
                  onClick={() => void handleQuickCopyFinalRafid()}
                >
                  <Icon name="copy" />
                  <span>{quickRafidCopied ? '✓ تم نسخ سجل رافد الشامل' : 'نسخ نص سجل رافد الشامل'}</span>
                </button>
              )}

              <label className="fe-blank-toggle">
                <input
                  type="checkbox"
                  checked={blankPrintMode}
                  onChange={(e) => setBlankPrintMode(e.target.checked)}
                />
                <span>نسخة فارغة</span>
              </label>

              <button
                type="button"
                className="fe-btn fe-btn--emerald-dark"
                onClick={() => handlePrintPdf(activeTab)}
              >
                طباعة / حفظ PDF
              </button>
            </div>
          </div>

          <FormOfficialPdfView
            project={project}
            submissionId={liveSubmission?.id}
            signatures={signatures}
            form={form}
            v17={v17}
            activeBatch={activeTab === 'final_pdf' ? consolidatedBatch : activeBatch}
            batches={batches}
            reportMode={activeTab === 'final_pdf' ? 'final_consolidated' : 'active_batch'}
            isMultiBatchMode={isMultiBatchMode}
            stageStartDate={stageStartDate}
            stageEndDate={stageEndDate}
            generalNotes={
              activeTab === 'final_pdf'
                ? consolidatedBatch.generalNotes || generalNotes
                : activeBatch.generalNotes || generalNotes
            }
            allPhotos={
              activeTab === 'final_pdf'
                ? consolidatedPhotos.selectedPhotos
                : batchReportPhotos
            }
            byItemNumber={
              activeTab === 'final_pdf'
                ? consolidatedPhotos.byItemNumber
                : batchReportByItem
            }
            photoDensity={photoDensity}
            blankMode={blankPrintMode}
          />
        </div>
      )}

      {activeTab === 'editor' && (
        <div className="fe-editor-body no-print">
          {form.headerNotice && (
            <div className="fe-notice-banner" role="note">
              <Icon name="alert" />
              <span>{form.headerNotice}</span>
            </div>
          )}

          {form.layout === 'zone_matrix' ? (
            <div className="fe-matrices-stack">
              {(form.matrices ?? []).map((matrix) => {
                const cells = activeBatch.matrices?.[String(matrix.matrixIndex)]?.cells ?? {}
                const headerInfo = F22_MATRIX_HEADERS[matrix.matrixIndex] ?? {
                  title: `جدول المناطق (${matrix.matrixIndex})`,
                  subtitle: `${matrix.zones.length} منطقة`,
                }
                const checkCols = matrix.columns
                  .map((col, idx) => ({ col, idx }))
                  .filter((c) => c.col.trim() !== 'الملاحظات')
                let checkedCellsCount = 0
                for (let zi = 0; zi < matrix.zones.length; zi++) {
                  for (const c of checkCols) {
                    if (cells[`${zi}_${c.idx}`] === true) checkedCellsCount += 1
                  }
                }
                const totalCheckCells = matrix.zones.length * checkCols.length

                return (
                  <section key={matrix.matrixIndex} className="fe-section-card">
                    <div className="fe-section-head">
                      <div>
                        <h2 className="fe-section-title">{headerInfo.title}</h2>
                        <span className="fe-section-sub">{headerInfo.subtitle}</span>
                      </div>
                      <span className="fe-section-count">
                        {formatNumber(checkedCellsCount)} / {formatNumber(totalCheckCells)} تحقق
                      </span>
                    </div>

                    <div className="fe-matrix-scroll" role="region" aria-label={headerInfo.title} tabIndex={0}>
                      <table className="fe-matrix-table">
                        <thead>
                          <tr>
                            <th className="fe-matrix-zone-th">المنطقة / الفراغ</th>
                            {matrix.columns.map((col, ci) => (
                              <th
                                key={ci}
                                className={col.trim() === 'الملاحظات' ? 'fe-matrix-note-th' : 'fe-matrix-check-th'}
                              >
                                {col}
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {matrix.zones.map((zone, zi) => (
                            <tr key={zi}>
                              <th scope="row" className="fe-matrix-zone-td">{zone}</th>
                              {matrix.columns.map((col, ci) => {
                                const isNote = col.trim() === 'الملاحظات'
                                const rawVal = cells[`${zi}_${ci}`]
                                if (isNote) {
                                  const noteStr = typeof rawVal === 'string' ? rawVal : ''
                                  return (
                                    <td key={ci} className="fe-matrix-note-td">
                                      <textarea
                                        rows={1}
                                        maxLength={MATRIX_NOTE_MAX}
                                        className="fe-matrix-note-input"
                                        aria-label={`ملاحظات ${zone}`}
                                        placeholder="ملاحظة…"
                                        disabled={!canEdit}
                                        value={noteStr}
                                        onChange={(e) => {
                                          autoResizeTextarea(e.currentTarget)
                                          updateMatrixCell(
                                            matrix.matrixIndex,
                                            zi,
                                            ci,
                                            e.target.value.slice(0, MATRIX_NOTE_MAX),
                                          )
                                        }}
                                      />
                                    </td>
                                  )
                                }
                                const isChecked = rawVal === true
                                return (
                                  <td key={ci} className="fe-matrix-check-td">
                                    <button
                                      type="button"
                                      className={`fe-check-circle fe-check-circle--sm${isChecked ? ' is-checked' : ''}`}
                                      aria-label={`${zone} — ${col}`}
                                      aria-pressed={isChecked}
                                      disabled={!canEdit}
                                      onClick={() => updateMatrixCell(matrix.matrixIndex, zi, ci, !isChecked)}
                                    >
                                      {isChecked ? <Icon name="check" /> : null}
                                    </button>
                                  </td>
                                )
                              })}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </section>
                )
              })}

              {form.fixedNotes && form.fixedNotes.length > 0 && (
                <section className="fe-section-card">
                  <div className="fe-section-head">
                    <h2 className="fe-section-title">الملاحظات الثابتة المعتمدة للاستمارة</h2>
                    <span className="fe-section-count">{formatNumber(form.fixedNotes.length)} ملاحظات</span>
                  </div>
                  <div className="fe-fixed-notes-list">
                    {form.fixedNotes.map((note, idx) => {
                      const isChecked = Boolean(activeBatch.fixedNotesChecked?.[idx])
                      return (
                        <div key={idx} className="fe-fixed-note-row">
                          <button
                            type="button"
                            className={`fe-check-circle fe-check-circle--sm${isChecked ? ' is-checked' : ''}`}
                            aria-pressed={isChecked}
                            disabled={!canEdit}
                            onClick={() => toggleFixedNote(idx)}
                          >
                            {isChecked ? <Icon name="check" /> : null}
                          </button>
                          <span>{note}</span>
                        </div>
                      )
                    })}
                  </div>
                </section>
              )}
            </div>
          ) : (
            <div className="fe-sections-stack">
              {/* Inspection Checklist Sections (All items in Structure Edit Mode, check items in Normal Mode) */}
              {(structureEditMode
                ? (form.sections ?? []).map((sec, idx) => ({
                    sectionId: sec.id ?? baseSectionId(idx),
                    title: sec.title,
                    items: sec.items,
                  }))
                : standardSections
              ).map((section, secIdx, list) => {
                const sectionItemNums = section.items.map((it) => it.number)
                const allSectionChecked =
                  sectionItemNums.length > 0 &&
                  sectionItemNums.every((n) => Boolean(activeBatch.items?.[String(n)]?.checked))

                return (
                  <section
                    key={section.sectionId}
                    className={`fe-section-card${structureEditMode ? ' is-struct-edit' : ''}`}
                    aria-label={section.title}
                    draggable={structureEditMode && canEdit}
                    onDragStart={(e) => {
                      if (!structureEditMode || !canEdit) return
                      if (draggedItemRef.current) return
                      draggedSectionIdRef.current = section.sectionId
                      e.dataTransfer.effectAllowed = 'move'
                    }}
                    onDragOver={(e) => {
                      if (!structureEditMode || !canEdit) return
                      if (draggedSectionIdRef.current) e.preventDefault()
                    }}
                    onDrop={(e) => {
                      if (!structureEditMode || !canEdit) return
                      if (draggedSectionIdRef.current) {
                        e.preventDefault()
                        reorderSections(draggedSectionIdRef.current, section.sectionId)
                        draggedSectionIdRef.current = null
                      }
                    }}
                  >
                    <div className="fe-section-head">
                      {structureEditMode && canEdit ? (
                        <div className="fe-struct-sec-head">
                          <span className="fe-drag-handle" aria-hidden="true">
                            <Icon name="grip" />
                          </span>
                          <input
                            type="text"
                            className="fe-struct-sec-input"
                            aria-label={`تعديل اسم القسم ${secIdx + 1}`}
                            maxLength={MAX_CUSTOM_TITLE_TEXT}
                            value={section.title}
                            onChange={(e) => editSectionTitle(section.sectionId, e.target.value)}
                          />
                          <div className="fe-struct-item-controls">
                            <button
                              type="button"
                              className="fe-icon-square-btn"
                              disabled={secIdx === 0}
                              aria-label={`نقل القسم ${section.title} للأعلى`}
                              onClick={() => moveSectionByDelta(section.sectionId, -1)}
                            >
                              <Icon name="arrowUp" />
                            </button>
                            <button
                              type="button"
                              className="fe-icon-square-btn"
                              disabled={secIdx === list.length - 1}
                              aria-label={`نقل القسم ${section.title} للأسفل`}
                              onClick={() => moveSectionByDelta(section.sectionId, 1)}
                            >
                              <Icon name="arrowDown" />
                            </button>
                            <button
                              type="button"
                              className="fe-icon-square-btn fe-icon-square-btn--danger"
                              aria-label={`حذف القسم ${section.title}`}
                              onClick={() => deleteSection(section.sectionId)}
                            >
                              <Icon name="trash" />
                            </button>
                          </div>
                        </div>
                      ) : (
                        <>
                          <h2 className="fe-section-title">
                            القسم {formatNumber(secIdx + 1)} — {section.title}
                          </h2>
                          {canEdit && sectionItemNums.length > 0 && (
                            <button
                              type="button"
                              className={`fe-select-section-btn${allSectionChecked ? ' is-all-done' : ''}`}
                              onClick={() => toggleWholeSection(sectionItemNums, !allSectionChecked)}
                            >
                              {allSectionChecked ? 'إلغاء' : 'تحديد القسم ✓'}
                            </button>
                          )}
                        </>
                      )}
                    </div>

                    <div className="fe-items-list">
                      {section.items.map((item, itemIdx) => {
                        const itemData = activeBatch.items?.[String(item.number)] ?? { checked: false, note: '' }
                        const itemPhotos = allBatchByItem.get(item.number) ?? []
                        const isUploadingThis = uploadingItemNum === item.number

                        return (
                          <V17ItemEditorCard
                            key={item.number}
                            item={item}
                            data={itemData}
                            photos={itemPhotos}
                            canEdit={canEdit}
                            isUploading={isUploadingThis}
                            structureEditMode={structureEditMode && isDesktop}
                            isFirstInSection={itemIdx === 0}
                            isLastInSection={itemIdx === section.items.length - 1}
                            isDictatingThis={speech.listening && dictationTarget === item.number}
                            onToggleDictation={() => toggleDictationFor(item.number)}
                            onToggleChecked={() =>
                              updateItem(item.number, (prev) => ({ ...prev, checked: !prev.checked }))
                            }
                            onChangeNote={(note) =>
                              updateItem(item.number, (prev) => ({ ...prev, note }))
                            }
                            onChangeSubfield={(cellKey, val) =>
                              updateSubfield(item.number, cellKey, val)
                            }
                            onAddSubfieldColumn={() =>
                              updateItem(item.number, (prev) => addSubfieldColumn(item, prev))
                            }
                            onRemoveSubfieldColumn={(colIdx) =>
                              updateItem(item.number, (prev) => removeSubfieldColumn(item, prev, colIdx))
                            }
                            onAddSubfieldEntryRow={() =>
                              updateItem(item.number, (prev) => addSubfieldEntryRow(item, prev))
                            }
                            onRemoveSubfieldEntryRow={(rowIdx) =>
                              updateItem(item.number, (prev) => removeSubfieldEntryRow(item, prev, rowIdx))
                            }
                            onAddDay={() =>
                              updateItem(item.number, (prev) => ({
                                ...prev,
                                days: addFlexibleDay(prev.days),
                              }))
                            }
                            onToggleFixedDay={(dayId) =>
                              updateItem(item.number, (prev) => ({
                                ...prev,
                                days: toggleFixedDay(prev.days, dayId),
                              }))
                            }
                            onRemoveDay={(dayId) =>
                              updateItem(item.number, (prev) => ({
                                ...prev,
                                days: removeDayEntry(prev.days, dayId),
                              }))
                            }
                            onEditText={(text) => editItemText(item.number, text)}
                            onDeleteItem={() => deleteItem(section.sectionId, item.number)}
                            onMoveItem={(delta) => moveItemByDelta(section.sectionId, item.number, delta)}
                            onDragStartItem={() => {
                              draggedItemRef.current = { sectionId: section.sectionId, itemNumber: item.number }
                            }}
                            onDropOnItem={() => {
                              const dragged = draggedItemRef.current
                              if (dragged && dragged.sectionId === section.sectionId) {
                                reorderItemsInSection(section.sectionId, dragged.itemNumber, item.number)
                              }
                              draggedItemRef.current = null
                            }}
                            onOpenAttachMenu={() => setAttachMenuTarget(item.number)}
                            onPreviewPhoto={openPhotoLightbox}
                            onDeletePhoto={(p) => void handleDeleteAttachment(p)}
                          />
                        )
                      })}
                    </div>

                    {/* Add New Item inside Section — Desktop Structure Edit Mode ONLY */}
                    {structureEditMode && isDesktop && canEdit && (
                      <AddCustomItemRow
                        sectionNumber={secIdx + 1}
                        onAdd={(text) => addCustomItem(section.sectionId, text)}
                      />
                    )}
                  </section>
                )
              })}

              {/* Add New Section — Desktop Structure Edit Mode ONLY */}
              {structureEditMode && isDesktop && canEdit && (
                <div className="fe-add-section-box">
                  {addingSectionOpen ? (
                    <div className="fe-add-section-form">
                      <input
                        type="text"
                        className="fe-struct-sec-input"
                        maxLength={MAX_CUSTOM_TITLE_TEXT}
                        placeholder="اكتب اسم القسم الجديد (مثال: أعمال العزل الإضافي)…"
                        value={newSectionTitle}
                        onChange={(e) => setNewSectionTitle(e.target.value)}
                      />
                      <div className="fe-modal-actions">
                        <button
                          type="button"
                          className="fe-btn fe-btn--primary"
                          disabled={!newSectionTitle.trim()}
                          onClick={addNewSection}
                        >
                          إضافة القسم
                        </button>
                        <button
                          type="button"
                          className="fe-btn fe-btn--outline"
                          onClick={() => {
                            setAddingSectionOpen(false)
                            setNewSectionTitle('')
                          }}
                        >
                          إلغاء
                        </button>
                      </div>
                    </div>
                  ) : (
                    <button
                      type="button"
                      className="fe-add-section-btn"
                      onClick={() => setAddingSectionOpen(true)}
                    >
                      + إضافة قسم جديد إلى الاستمارة
                    </button>
                  )}
                </div>
              )}

              {/* Collapsible Tests & Curing Schedule Section right below Checklist Items (Per-Batch Independent) */}
              {!structureEditMode && testsAndCuringItems.length > 0 && (
                <section className="fe-section-card fe-tests-card" aria-label="الاختبارات وجدول الرش">
                  <button
                    type="button"
                    className="fe-tests-collapse-head"
                    aria-expanded={testsOpen}
                    onClick={() => setTestsOpen((v) => !v)}
                  >
                    <div className="fe-tests-head-info">
                      <h2 className="fe-section-title">
                        الاختبارات وجدول الرش {isMultiBatchMode ? `— ${activeBatch.name}` : ''}
                      </h2>
                      <span className="fe-tests-sub">
                        {formatNumber(testsAndCuringItems.length)}{' '}
                        {testsAndCuringItems.length === 1 ? 'بند فني' : 'بنود فنية'} (مستقلة لكل دفعة)
                      </span>
                    </div>
                    <Icon
                      name="chevronDown"
                      className={`fe-collapse-chevron${testsOpen ? ' is-open' : ''}`}
                    />
                  </button>

                  {testsOpen && (
                    <div className="fe-items-list">
                      {testsAndCuringItems.map(({ item }) => {
                        const itemData = activeBatch.items?.[String(item.number)] ?? { checked: false, note: '' }
                        const itemPhotos = allBatchByItem.get(item.number) ?? []
                        const isUploadingThis = uploadingItemNum === item.number

                        return (
                          <V17ItemEditorCard
                            key={item.number}
                            item={item}
                            data={itemData}
                            photos={itemPhotos}
                            canEdit={canEdit}
                            isUploading={isUploadingThis}
                            structureEditMode={false}
                            isFirstInSection={true}
                            isLastInSection={true}
                            isDictatingThis={speech.listening && dictationTarget === item.number}
                            onToggleDictation={() => toggleDictationFor(item.number)}
                            onToggleChecked={() =>
                              updateItem(item.number, (prev) => ({ ...prev, checked: !prev.checked }))
                            }
                            onChangeNote={(note) =>
                              updateItem(item.number, (prev) => ({ ...prev, note }))
                            }
                            onChangeSubfield={(cellKey, val) =>
                              updateSubfield(item.number, cellKey, val)
                            }
                            onAddSubfieldColumn={() =>
                              updateItem(item.number, (prev) => addSubfieldColumn(item, prev))
                            }
                            onRemoveSubfieldColumn={(colIdx) =>
                              updateItem(item.number, (prev) => removeSubfieldColumn(item, prev, colIdx))
                            }
                            onAddSubfieldEntryRow={() =>
                              updateItem(item.number, (prev) => addSubfieldEntryRow(item, prev))
                            }
                            onRemoveSubfieldEntryRow={(rowIdx) =>
                              updateItem(item.number, (prev) => removeSubfieldEntryRow(item, prev, rowIdx))
                            }
                            onAddDay={() =>
                              updateItem(item.number, (prev) => ({
                                ...prev,
                                days: addFlexibleDay(prev.days),
                              }))
                            }
                            onToggleFixedDay={(dayId) =>
                              updateItem(item.number, (prev) => ({
                                ...prev,
                                days: toggleFixedDay(prev.days, dayId),
                              }))
                            }
                            onRemoveDay={(dayId) =>
                              updateItem(item.number, (prev) => ({
                                ...prev,
                                days: removeDayEntry(prev.days, dayId),
                              }))
                            }
                            onEditText={() => {}}
                            onDeleteItem={() => {}}
                            onMoveItem={() => {}}
                            onDragStartItem={() => {}}
                            onDropOnItem={() => {}}
                            onOpenAttachMenu={() => setAttachMenuTarget(item.number)}
                            onPreviewPhoto={openPhotoLightbox}
                            onDeletePhoto={(p) => void handleDeleteAttachment(p)}
                          />
                        )
                      })}
                    </div>
                  )}
                </section>
              )}
            </div>
          )}

          {/* Compact General Notes & General Photos */}
          {!structureEditMode && (
            <section className="fe-section-card">
              <div className="fe-section-head">
                <h2 className="fe-section-title">
                  ملاحظات عامة وتوثيق إضافي {isMultiBatchMode ? `(${activeBatch.name})` : ''}
                </h2>
                {canEdit && (
                  <div className="fe-item-quick-icons">
                    <button
                      type="button"
                      className={`fe-quick-icon-btn${speech.listening && dictationTarget === 'general' ? ' is-listening' : ''}`}
                      aria-label="إملاء صوتي للملاحظات العامة"
                      onClick={() => toggleDictationFor('general')}
                    >
                      <Icon name="mic" />
                    </button>
                    <button
                      type="button"
                      className="fe-quick-icon-btn"
                      aria-label="إرفاق صور عامة للدفعة"
                      onClick={() => setAttachMenuTarget(null)}
                    >
                      <Icon name="camera" />
                    </button>
                  </div>
                )}
              </div>
              <div className="fe-general-body">
                <textarea
                  className="fe-general-textarea"
                  rows={2}
                  placeholder="ملاحظات عامة أو توصيات هندسية على مستوى الدفعة…"
                  disabled={!canEdit}
                  value={isMultiBatchMode ? (activeBatch.generalNotes ?? '') : generalNotes}
                  onChange={(e) => {
                    const val = e.target.value
                    if (isMultiBatchMode) {
                      mutateActiveBatch((b) => ({ ...b, generalNotes: val }))
                    } else {
                      setGeneralNotes(val)
                      markDirty()
                    }
                  }}
                />
                {allBatchPhotos.length > 0 && (
                  <div className="fe-all-photos-bar">
                    <span>
                      إجمالي صور {isMultiBatchMode ? activeBatch.name : 'الاستمارة'}:{' '}
                      <strong>{formatNumber(allBatchPhotos.length)}</strong> (محدد للتقرير:{' '}
                      <strong>{formatNumber(batchReportPhotos.length)}</strong>)
                    </span>
                    <button
                      type="button"
                      className="fe-btn fe-btn--subtle"
                      onClick={() => setActiveTab('photos')}
                    >
                      تحديد صور التقرير
                    </button>
                  </div>
                )}
              </div>
            </section>
          )}

          {/* Electronic Signatures Section (visible on desktop or when viewing saved form) */}
          {!structureEditMode && liveSubmission && (
            <div className="fe-desktop-signatures-wrap no-print">
              <FormSignaturesSection
                projectId={project.id}
                submissionId={liveSubmission.id}
                userName={user.name}
                canEdit={canEdit}
              />
            </div>
          )}
        </div>
      )}

      {/* =====================================================================
          4. MOBILE FIXED BOTTOM APPROVAL BAR (Matches Mockup #2)
          ===================================================================== */}
      {activeTab === 'editor' && (
        <div className="fe-mobile-fixed-bar no-print" role="region" aria-label="اعتماد الدفعة السريع">
          <div className="fe-mobile-fixed-meta">
            <strong>
              {remainingItemsCount === 0
                ? 'اكتملت جميع البنود ✓'
                : `متبقي ${formatNumber(remainingItemsCount)} ${remainingItemsCount === 1 ? 'بند' : 'بنود'}`}
            </strong>
            <span>
              {formatNumber(batchReportPhotos.length)}{' '}
              {batchReportPhotos.length === 1 ? 'صورة للتقرير' : 'صور للتقرير'}
            </span>
          </div>

          {canEdit ? (
            <button
              type="button"
              className="fe-mobile-approve-btn"
              disabled={saving}
              onClick={() => {
                setQuickSignError('')
                setQuickSignOpen(true)
              }}
            >
              {activeBatch.status === 'completed'
                ? '✓ الدفعة معتمدة (توقيع)'
                : isMultiBatchMode
                  ? 'اعتماد الدفعة بتوقيعي'
                  : 'اعتماد الاستمارة بتوقيعي'}
            </button>
          ) : (
            <button
              type="button"
              className="fe-mobile-approve-btn fe-mobile-approve-btn--secondary"
              onClick={() => setActiveTab('batch_pdf')}
            >
              معاينة التقرير A4
            </button>
          )}
        </div>
      )}

      {/* =====================================================================
          5. MODALS & BOTTOM SHEETS
          ===================================================================== */}

      {/* Attach Photo 3-Option Sheet (Direct Camera / Multi Gallery / Pull from Daily Visits) */}
      {attachMenuTarget !== undefined && (
        <div
          className="fe-modal-backdrop no-print"
          role="dialog"
          aria-modal="true"
          aria-label="خيارات إرفاق الصور"
          onClick={() => setAttachMenuTarget(undefined)}
        >
          <div className="fe-modal-card fe-sheet-mobile fe-attach-sheet" onClick={(e) => e.stopPropagation()}>
            <div className="fe-modal-head">
              <div>
                <h2>
                  {attachMenuTarget !== null
                    ? `إرفاق صور للبند #${formatNumber(attachMenuTarget)}`
                    : `إرفاق صور عامة — ${activeBatch.name}`}
                </h2>
              </div>
              <button
                type="button"
                className="fe-modal-close"
                aria-label="إغلاق"
                onClick={() => setAttachMenuTarget(undefined)}
              >
                <Icon name="close" />
              </button>
            </div>
            <div className="fe-drawer-action-cards">
              <button
                type="button"
                className="fe-drawer-card fe-drawer-card--mint"
                onClick={() => triggerPhotoPicker(attachMenuTarget, 'camera')}
              >
                <span className="fe-drawer-card-icon">
                  <Icon name="camera" />
                </span>
                <span className="fe-drawer-card-text">
                  <strong>تصوير مباشر بالكاميرا</strong>
                  <span>التقاط متتابع سريع وضغط تلقائي</span>
                </span>
                <Icon name="chevronLeft" className="fe-drawer-card-arrow" />
              </button>

              <button
                type="button"
                className="fe-drawer-card"
                onClick={() => triggerPhotoPicker(attachMenuTarget, 'gallery')}
              >
                <span className="fe-drawer-card-icon fe-drawer-card-icon--teal">
                  <Icon name="photo" />
                </span>
                <span className="fe-drawer-card-text">
                  <strong>رفع صور من الاستوديو</strong>
                  <span>يدعم تحديد عدة صور دفعة واحدة</span>
                </span>
                <Icon name="chevronLeft" className="fe-drawer-card-arrow" />
              </button>

              <button
                type="button"
                className="fe-drawer-card fe-drawer-card--amber"
                onClick={() => {
                  const target = attachMenuTarget
                  setAttachMenuTarget(undefined)
                  setVisitPickerError('')
                  setVisitPickerTarget(target)
                }}
              >
                <span className="fe-drawer-card-icon fe-drawer-card-icon--amber">
                  <Icon name="folder" />
                </span>
                <span className="fe-drawer-card-text">
                  <strong>سحب من صور الزيارات اليومية</strong>
                  <span>
                    {totalDailyVisitPhotos > 0
                      ? `${formatNumber(totalDailyVisitPhotos)} صورة متاحة من زيارات هذا المشروع`
                      : 'استعراض صور زيارات المشروع الملتقطة مسبقًا'}
                  </span>
                </span>
                <Icon name="chevronLeft" className="fe-drawer-card-arrow" />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Pull from Daily Visits Photos Modal */}
      <VisitPhotoPickerModal
        open={visitPickerTarget !== undefined}
        visits={visits}
        targetLabel={
          visitPickerTarget !== null && visitPickerTarget !== undefined
            ? `سيتم إرفاق الصور في البند #${formatNumber(visitPickerTarget)} (${activeBatch.name})`
            : `سيتم إرفاق الصور كصور عامة في ${activeBatch.name}`
        }
        busy={visitPickerBusy}
        error={visitPickerError}
        onClose={() => setVisitPickerTarget(undefined)}
        onConfirm={handleAttachFromDailyVisits}
      />

      {/* Quick Batch Sign & Approve Bottom Sheet */}
      <QuickBatchSignModal
        open={quickSignOpen}
        batchName={activeBatch.name}
        batchScope={activeBatch.description || form.title}
        userName={user.name}
        userRoleLabel={
          user.isAdmin
            ? 'مدير النظام'
            : user.moduleAccess?.projects === 'dept_manager'
              ? 'مدير المشاريع'
              : 'مشرف المشروع'
        }
        savedSignature={savedSignature}
        existingSignatures={signatures}
        busy={quickSignBusy || saving}
        error={quickSignError}
        onClose={() => setQuickSignOpen(false)}
        onConfirmSaved={handleQuickConfirmSavedSign}
        onConfirmDrawn={handleQuickConfirmDrawnSign}
        onApproveWithoutNewSignature={handleApproveWithoutNewSignature}
      />

      {/* Manage & Export Drawer (Mobile + Desktop) */}
      <FormManageDrawer
        open={manageDrawerOpen}
        project={project}
        form={form}
        submission={liveSubmission}
        v17={v17}
        activeBatch={activeBatch}
        batches={batches}
        isMultiBatchMode={isMultiBatchMode}
        isItemClosed={isItemClosed}
        shortItemName={shortItemName}
        completedBatchesCount={completedBatchesCount}
        inProgressBatchesCount={inProgressBatchesCount}
        canEdit={canEdit}
        saving={saving}
        archiving={archiving}
        ownershipBusy={ownershipBusy}
        ownershipNotice={ownershipNotice}
        ownershipError={ownershipError}
        transferTargetId={transferTargetId}
        onChangeTransferTarget={setTransferTargetId}
        stageStartDate={stageStartDate}
        stageEndDate={stageEndDate}
        stageName={stageName}
        title={title}
        visitId={visitId}
        visits={visits}
        activeBatchSupervisor={activeBatchSupervisor}
        onClose={() => setManageDrawerOpen(false)}
        onOpenBatchReport={() => setActiveTab('batch_pdf')}
        onOpenFinalReport={() => setActiveTab('final_pdf')}
        onOpenPhotosSelector={() => setActiveTab('photos')}
        onOpenRafidModal={() => {
          setRafidScope(batches.length > 1 ? 'all' : 'active')
          setRafidCopied(false)
          setShowRafidModal(true)
        }}
        onPrintPdf={() => handlePrintPdf('batch_pdf')}
        onToggleCloseFullItem={handleToggleCloseFullItem}
        onRunOwnershipAction={runSubmissionAction}
        onRequestDelete={() => {
          setDeleteSubmissionError('')
          setDeleteSubmissionOpen(true)
        }}
        onUpdateBatchDate={(nextDate) => {
          mutateActiveBatch((b) => ({ ...b, date: nextDate }))
          setV17((p) => ({ ...p, visitDate: nextDate }))
        }}
        onUpdateBatchDescription={(nextDesc) =>
          mutateActiveBatch((b) => ({ ...b, description: nextDesc || undefined }))
        }
        onUpdateStageStartDate={(val) => {
          setStageStartDate(val)
          markDirty()
        }}
        onUpdateStageEndDate={(val) => {
          setStageEndDate(val)
          markDirty()
        }}
        onUpdateStageNumber={(val) => {
          setV17((p) => ({ ...p, stageNumber: val }))
          markDirty()
        }}
        onUpdateProjectCode={(val) => {
          setV17((p) => ({ ...p, projectCode: val }))
          markDirty()
        }}
        onUpdateSupervisorName={(val) => {
          mutateActiveBatch((b) => ({ ...b, supervisorName: val }))
          setV17((p) => ({ ...p, supervisorName: val }))
        }}
        onUpdateManagerName={(val) => {
          setV17((p) => ({ ...p, managerName: val }))
          markDirty()
        }}
        onUpdateStageName={(val) => {
          setStageName(val)
          markDirty()
        }}
        onUpdateTitle={(val) => {
          setTitle(val)
          markDirty()
        }}
        onUpdateVisitId={(val) => {
          setVisitId(val)
          markDirty()
        }}
      />

      {/* Selective Propagation Modal (Desktop Structure Editing) */}
      <StructurePropagationModal
        open={propagationOpen}
        projectId={project.id}
        templateId={templateDetail.id}
        formCode={form.code}
        formTitle={form.title}
        customization={v17.customization}
        onClose={() => setPropagationOpen(false)}
      />

      {/* Add New Batch Modal */}
      {showAddBatchModal && (
        <div
          className="fe-modal-backdrop no-print"
          role="dialog"
          aria-modal="true"
          aria-labelledby="add-batch-title"
          onClick={() => setShowAddBatchModal(false)}
        >
          <div className="fe-modal-card fe-sheet-mobile" onClick={(e) => e.stopPropagation()}>
            <div className="fe-modal-head">
              <h2 id="add-batch-title">إضافة دفعة / صبّة جديدة</h2>
              <button
                type="button"
                className="fe-modal-close"
                aria-label="إغلاق"
                onClick={() => setShowAddBatchModal(false)}
              >
                <Icon name="close" />
              </button>
            </div>
            <p className="fe-modal-desc">
              ستُنشأ دفعة مستقلة تمامًا ببنودها واختباراتها وجدول رشّها وصورها وتقريرها المستقل دون التأثير على الدفعات السابقة.
            </p>
            <div className="fe-modal-form">
              <label className="fe-field">
                <span>اسم الدفعة *</span>
                <input
                  type="text"
                  maxLength={100}
                  placeholder={`مثال: الدفعة ${batches.length + 1}`}
                  value={newBatchName}
                  onChange={(e) => setNewBatchName(e.target.value)}
                />
              </label>
              <label className="fe-field">
                <span>تاريخ الصب / التنفيذ *</span>
                <input
                  type="date"
                  value={newBatchDate}
                  onChange={(e) => setNewBatchDate(e.target.value)}
                />
              </label>
              <label className="fe-field">
                <span>نطاق الدفعة أو الكمية (اختياري)</span>
                <input
                  type="text"
                  maxLength={160}
                  placeholder="مثال: قواعد الصالة الجنوبية والرقاب"
                  value={newBatchDesc}
                  onChange={(e) => setNewBatchDesc(e.target.value)}
                />
              </label>
            </div>
            <div className="fe-modal-actions">
              <button type="button" className="fe-btn fe-btn--primary" onClick={confirmAddBatch}>
                إنشاء الدفعة والبدء بتعبئتها
              </button>
              <button
                type="button"
                className="fe-btn fe-btn--outline"
                onClick={() => setShowAddBatchModal(false)}
              >
                إلغاء
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Copy Ready Rafid Log Modal */}
      {showRafidModal && (
        <div
          className="fe-modal-backdrop no-print"
          role="dialog"
          aria-modal="true"
          aria-labelledby="rafid-modal-title"
          onClick={() => setShowRafidModal(false)}
        >
          <div className="fe-modal-card fe-modal-card--wide fe-sheet-mobile" onClick={(e) => e.stopPropagation()}>
            <div className="fe-modal-head">
              <h2 id="rafid-modal-title">نسخ سجل رافد الجاهز</h2>
              <button
                type="button"
                className="fe-modal-close"
                aria-label="إغلاق"
                onClick={() => setShowRafidModal(false)}
              >
                <Icon name="close" />
              </button>
            </div>

            {batches.length > 1 && (
              <div className="fe-rafid-scope" role="tablist" aria-label="نطاق سجل رافد">
                <button
                  type="button"
                  role="tab"
                  className={`fe-segmented-btn${rafidScope === 'active' ? ' is-active' : ''}`}
                  aria-selected={rafidScope === 'active'}
                  onClick={() => {
                    setRafidScope('active')
                    setRafidCopied(false)
                  }}
                >
                  الدفعة الحالية فقط ({activeBatch.name})
                </button>
                <button
                  type="button"
                  role="tab"
                  className={`fe-segmented-btn${rafidScope === 'all' ? ' is-active' : ''}`}
                  aria-selected={rafidScope === 'all'}
                  onClick={() => {
                    setRafidScope('all')
                    setRafidCopied(false)
                  }}
                >
                  سجل رافد الشامل ({formatNumber(batches.length)} دفعات)
                </button>
              </div>
            )}

            <textarea
              className="fe-rafid-preview"
              rows={11}
              readOnly
              value={rafidPreviewText}
              aria-label="نص سجل رافد الجاهز للنسخ"
            />

            <div className="fe-modal-actions">
              <button
                type="button"
                className="fe-btn fe-btn--rafid"
                onClick={() => void handleCopyRafid()}
              >
                {rafidCopied ? '✓ تم النسخ! جاهز للصق في رافد' : 'نسخ النص الآن'}
              </button>
              <button
                type="button"
                className="fe-btn fe-btn--outline"
                onClick={() => setShowRafidModal(false)}
              >
                إغلاق
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Photo Lightbox with Short Caption & Delete */}
      {lightboxPhoto && (
        <div
          className="fe-lightbox no-print"
          role="dialog"
          aria-modal="true"
          aria-label={`معاينة الصورة ${lightboxPhoto.codeLabel}`}
          onClick={() => setLightboxPhoto(null)}
        >
          <div className="fe-lightbox-inner" onClick={(e) => e.stopPropagation()}>
            <div className="fe-lightbox-head">
              <div className="fe-lightbox-badges">
                <span className="pdf-photo-badge-num">{lightboxPhoto.codeLabel}</span>
                <span className="pdf-photo-badge-item">{lightboxPhoto.itemBadge}</span>
                <strong>{lightboxPhoto.caption}</strong>
              </div>
              <button
                type="button"
                className="fe-btn fe-btn--subtle"
                onClick={() => setLightboxPhoto(null)}
              >
                إغلاق ×
              </button>
            </div>
            <img src={lightboxPhoto.imageUrl} alt={lightboxPhoto.caption} />
            {canEdit && (
              <div className="fe-lightbox-footer">
                <div className="fe-lightbox-caption-row">
                  <input
                    type="text"
                    maxLength={140}
                    className="fe-lightbox-caption-input"
                    placeholder="تعليق قصير اختياري يظهر أسفل الصورة في ملحق الـ PDF…"
                    value={lightboxCaption}
                    onChange={(e) => setLightboxCaption(e.target.value)}
                  />
                  <button
                    type="button"
                    className="fe-btn fe-btn--primary"
                    onClick={saveLightboxCaption}
                  >
                    حفظ التعليق
                  </button>
                </div>
                <button
                  type="button"
                  className="fe-btn fe-btn--danger-ghost"
                  onClick={() => void handleDeleteAttachment(lightboxPhoto)}
                >
                  حذف الصورة
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      <BurstCameraModal
        open={burstCameraOpen}
        sectionBadge={burstCameraBadge || templateDetail.code}
        onConfirm={(files) => handleFilesPicked(files)}
        onClose={() => setBurstCameraOpen(false)}
        onFallbackCapture={() => cameraInputRef.current?.click()}
      />

      <ConfirmDeleteModal
        open={deleteSubmissionOpen && Boolean(liveSubmission)}
        itemName={liveSubmission ? `${form.code} — ${liveSubmission.title || form.title}` : ''}
        itemContext={
          liveSubmission
            ? `${project.mosqueName || project.name} · تاريخ التعبئة: ${formatSaudiDateTime(liveSubmission.createdAt)}`
            : ''
        }
        requireCheckbox={true}
        busy={archiving}
        error={deleteSubmissionError}
        onConfirm={() => handleConfirmDeleteSubmission()}
        onCancel={() => {
          if (!archiving) setDeleteSubmissionOpen(false)
        }}
      />
    </div>
  )
}

function AddCustomItemRow({
  sectionNumber,
  onAdd,
}: {
  sectionNumber: number
  onAdd: (text: string) => void
}) {
  const [open, setOpen] = useState(false)
  const [text, setText] = useState('')
  if (!open) {
    return (
      <button type="button" className="fe-add-item-btn" onClick={() => setOpen(true)}>
        + إضافة بند جديد داخل القسم
      </button>
    )
  }
  return (
    <div className="fe-add-item-form">
      <textarea
        className="fe-struct-text-input"
        aria-label={`نص البند الجديد في القسم ${sectionNumber}`}
        value={text}
        maxLength={MAX_CUSTOM_ITEM_TEXT}
        rows={2}
        placeholder="اكتب نص البند الجديد (يُحفظ لهذا المشروع فقط)…"
        onChange={(e) => setText(e.target.value)}
      />
      <div className="fe-modal-actions">
        <button
          type="button"
          className="fe-btn fe-btn--primary"
          disabled={!text.trim()}
          onClick={() => {
            onAdd(text)
            setText('')
            setOpen(false)
          }}
        >
          إضافة البند
        </button>
        <button
          type="button"
          className="fe-btn fe-btn--outline"
          onClick={() => {
            setText('')
            setOpen(false)
          }}
        >
          إلغاء
        </button>
      </div>
    </div>
  )
}
