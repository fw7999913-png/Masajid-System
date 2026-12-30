import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router'
import {
  applyV17Customization,
  hasV17Customization,
  isExtraItem,
  MAX_CUSTOM_ITEM_TEXT,
  MAX_EXTRA_ITEMS,
  nextExtraItemNumber,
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
  V17FormItem,
  V17FormPayload,
  V17FormTemplate,
  V17ItemData,
  V17PdfReportMode,
  V17PhotoDensity,
} from '../../../../shared/forms'
import type { Person, ProjectRecord } from '../../../../shared/projects'
import { BurstCameraModal } from '../../../shared/components/BurstCameraModal'
import { ConfirmDeleteModal } from '../../../shared/components/ConfirmDeleteModal'
import { Icon } from '../../../shared/components/Icon'
import { SaveStatusBadge } from '../../../shared/components/SaveStatusBadge'
import { api, errorMessage, uploadAttachmentFile } from '../../../shared/lib/api'
import { formatSaudiDateTime } from '../../../shared/lib/formatDateTime'
import { formatNumber } from '../../../shared/lib/formatNumber'
import { softDeleteEntity } from '../../../shared/lib/trashClient'
import { useUnsavedChangesGuard } from '../../../shared/lib/unsavedGuard'
import { createRequestId } from '../../field/domain/observationStatus'
import { FormSignaturesSection } from '../../signatures/components/FormSignaturesSection'
import { FormOfficialPdfView } from '../components/FormOfficialPdfView'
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
  detectRepeatableColumnSeries,
  extractShortItemLabel,
  formatShortMonthDay,
  formatSlashDate,
  formatWeightPercent,
  generateRafidLogText,
  getActiveBatch,
  getMultiDaySummary,
  initializeV17Payload,
  itemAttachmentFieldKey,
  nextBatchId,
  normalizePhotoDensity,
  removeDayEntry,
  removeSubfieldColumn,
  removeSubfieldEntryRow,
  resolveSubfieldColumns,
  resolveSubfieldEntryRowCount,
  syncFlatMirrorsFromActiveBatch,
  todaySaudiIsoDate,
  toggleFixedDay,
  type IndexedPdfPhoto,
  type PendingPhotoEntry,
} from '../domain/v17FormState'
import { compressFormImage } from '../lib/compressImage'

type EditorViewMode = 'edit' | 'pdf'
type PhotoPickSource = 'camera' | 'gallery'

const ITEM_NOTE_MAX = 300
const SUBFIELD_MAX = 40
const MATRIX_NOTE_MAX = 120

function autoResizeTextarea(el: HTMLTextAreaElement) {
  el.style.height = 'auto'
  el.style.height = `${Math.max(40, el.scrollHeight)}px`
}

function CharCounter({ value, max }: { value: string; max: number }) {
  const len = value.length
  const threshold = Math.floor(max * 0.8)
  if (len < threshold) return null
  const isAtMax = len >= max
  return (
    <span
      className={`fe-char-counter${isAtMax ? ' is-max' : ''}`}
      dir="ltr"
      aria-live="polite"
    >
      {len} / {max}
    </span>
  )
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

export function FormSubmissionPage({
  project,
  user,
  templateDetail,
  submission,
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
  const base = `/projects/${encodeURIComponent(project.id)}`
  const canEdit = submission ? submission.canEdit : project.assigned
  const draftKey = formDraftKey(project.id, templateDetail.id, submission?.id)

  const baseForm: V17FormTemplate = useMemo(
    () => getV17FormByCode(templateDetail.code) ?? buildFallbackV17Template(templateDetail),
    [templateDetail],
  )

  const initialDraft = canEdit ? loadFormDraft(draftKey) : null
  const preservedContexts = useMemo(
    () => initialDraft?.payload?.contexts ?? submission?.payload?.contexts ?? {},
    [initialDraft, submission],
  )

  const [viewMode, setViewMode] = useState<EditorViewMode>('edit')
  const [pdfReportMode, setPdfReportMode] = useState<V17PdfReportMode>('active_batch')
  const [showFinalPhotoPicker, setShowFinalPhotoPicker] = useState(false)
  const [draftFinalPhotoKeys, setDraftFinalPhotoKeys] = useState<Set<string>>(() => new Set())
  const [blankPrintMode, setBlankPrintMode] = useState(false)
  const [showMetaDrawer, setShowMetaDrawer] = useState(false)
  const [lightboxPhoto, setLightboxPhoto] = useState<IndexedPdfPhoto | null>(null)
  const [lightboxCaption, setLightboxCaption] = useState('')

  // Add Batch Modal state
  const [showAddBatchModal, setShowAddBatchModal] = useState(false)
  const [newBatchName, setNewBatchName] = useState('')
  const [newBatchDate, setNewBatchDate] = useState(() => todaySaudiIsoDate())
  const [newBatchDesc, setNewBatchDesc] = useState('')

  // Rafid Copy Modal state
  const [showRafidModal, setShowRafidModal] = useState(false)
  const [rafidScope, setRafidScope] = useState<'active' | 'all'>('active')
  const [rafidCopied, setRafidCopied] = useState(false)

  // Ownership, lock, and Rafid transfer state
  const [ownershipBusy, setOwnershipBusy] = useState(false)
  const [transferTargetId, setTransferTargetId] = useState<string>(() => project.supervisors[0]?.id ?? '')
  const [ownershipError, setOwnershipError] = useState('')
  const [ownershipNotice, setOwnershipNotice] = useState('')

  async function runSubmissionAction(pathSuffix: string, payload: Record<string, unknown>, successMsg: string) {
    if (!submission) return
    setOwnershipBusy(true)
    setOwnershipError('')
    setOwnershipNotice('')
    try {
      await api(
        `projects/${encodeURIComponent(project.id)}/forms/submissions/${encodeURIComponent(submission.id)}/${pathSuffix}`,
        'POST',
        payload,
      )
      setOwnershipNotice(successMsg)
      onRefresh()
    } catch (err) {
      setOwnershipError(errorMessage(err))
    } finally {
      setOwnershipBusy(false)
    }
  }

  const [title, setTitle] = useState(() => initialDraft?.title ?? submission?.title ?? '')
  const [stageName, setStageName] = useState(
    () => initialDraft?.stageName ?? submission?.stageName ?? baseForm.portalStageName,
  )
  const [stageStartDate, setStageStartDate] = useState(
    () => initialDraft?.stageStartDate ?? submission?.stageStartDate ?? '',
  )
  const [stageEndDate, setStageEndDate] = useState(
    () => initialDraft?.stageEndDate ?? submission?.stageEndDate ?? '',
  )
  const [visitId, setVisitId] = useState(() => initialDraft?.visitId ?? submission?.visitId ?? '')
  const [generalNotes, setGeneralNotes] = useState(
    () => initialDraft?.generalNotes ?? submission?.generalNotes ?? '',
  )
  const [v17, setV17] = useState<V17FormPayload>(() =>
    initializeV17Payload(baseForm, initialDraft?.payload ?? submission?.payload, {
      supervisorName: submission?.createdByName || user.name,
      projectCode: `MSJ-${project.id.slice(0, 6).toUpperCase()}`,
      submissionStatus: submission?.status,
    }),
  )

  // النسخة الفعلية للاستمارة = القالب الأصلي (دون تعديل) + تخصيص هذه الاستمارة فقط.
  const form: V17FormTemplate = useMemo(
    () => applyV17Customization(baseForm, v17.customization),
    [baseForm, v17.customization],
  )

  const [photoDensity, setPhotoDensity] = useState<V17PhotoDensity>(() =>
    normalizePhotoDensity(v17.photoDensity),
  )
  const [hasUnsavedLocal, setHasUnsavedLocal] = useState<boolean>(
    () => Boolean(initialDraft) || !submission,
  )
  const [hasEdited, setHasEdited] = useState<boolean>(() => Boolean(initialDraft))
  const [lastSavedAt, setLastSavedAt] = useState<string | null>(() => submission?.updatedAt ?? null)
  const [clientRequestId, setClientRequestId] = useState<string>(() => createRequestId())
  const [saving, setSaving] = useState(false)
  const [uploadingItemNum, setUploadingItemNum] = useState<number | null>(null)
  const [uploadProgress, setUploadProgress] = useState('')
  const [archiving, setArchiving] = useState(false)
  const [deleteSubmissionOpen, setDeleteSubmissionOpen] = useState(false)
  const [deleteSubmissionError, setDeleteSubmissionError] = useState('')
  const [error, setError] = useState('')
  const [savedMsg, setSavedMsg] = useState('')

  // Pending photos queued before first save (scoped by batchId & itemNumber)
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
    isDirty,
    'لديك تعديلات أو صور غير محفوظة في هذه الاستمارة الهندسية. هل تريد المغادرة وتجاهلها؟',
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

  // Persist local draft automatically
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

  const { allPhotos, byItemNumber } = useMemo(
    () =>
      buildIndexedPdfPhotos({
        form,
        attachments: submission?.attachments ?? [],
        pendingPhotos,
        activeBatchId: activeBatch.id,
        firstBatchId,
        captionOverrides: activeBatch.photoCaptions,
        batchNumber: activeBatchIndex + 1,
        batchLabel: `الدفعة ${activeBatchIndex + 1}`,
      }),
    [
      form,
      submission?.attachments,
      pendingPhotos,
      activeBatch.id,
      activeBatch.photoCaptions,
      activeBatchIndex,
      firstBatchId,
    ],
  )

  const effectivePdfReportMode: V17PdfReportMode =
    isMultiBatchMode || batches.length > 1 ? pdfReportMode : 'active_batch'

  const selectedFinalPhotoKeysSet = useMemo(
    () => (v17.finalReportPhotoKeys !== undefined ? new Set(v17.finalReportPhotoKeys) : null),
    [v17.finalReportPhotoKeys],
  )

  const consolidatedPhotos = useMemo(
    () =>
      buildConsolidatedPdfPhotos({
        form,
        batches,
        attachments: submission?.attachments ?? [],
        pendingPhotos,
        selectedPhotoKeys: selectedFinalPhotoKeysSet,
      }),
    [form, batches, submission?.attachments, pendingPhotos, selectedFinalPhotoKeysSet],
  )

  const consolidatedBatch = useMemo(
    () => buildConsolidatedBatch(form, batches, generalNotes),
    [form, batches, generalNotes],
  )

  function openFinalPhotoPicker() {
    const initial = new Set<string>(
      v17.finalReportPhotoKeys !== undefined
        ? v17.finalReportPhotoKeys
        : consolidatedPhotos.allGroups.flatMap((g) => g.photos.map((p) => p.photoKey)),
    )
    setDraftFinalPhotoKeys(initial)
    setShowFinalPhotoPicker(true)
  }

  function toggleDraftFinalPhotoKey(photoKey: string) {
    setDraftFinalPhotoKeys((prev) => {
      const next = new Set(prev)
      if (next.has(photoKey)) next.delete(photoKey)
      else next.add(photoKey)
      return next
    })
  }

  function toggleDraftFinalBatchPhotos(batchPhotoKeys: readonly string[]) {
    setDraftFinalPhotoKeys((prev) => {
      const next = new Set(prev)
      const allSelected = batchPhotoKeys.every((k) => next.has(k))
      if (allSelected) {
        for (const k of batchPhotoKeys) next.delete(k)
      } else {
        for (const k of batchPhotoKeys) next.add(k)
      }
      return next
    })
  }

  function applyFinalPhotoPicker() {
    const allAvailableKeys = consolidatedPhotos.allGroups.flatMap((g) =>
      g.photos.map((p) => p.photoKey),
    )
    const validSelected = allAvailableKeys.filter((k) => draftFinalPhotoKeys.has(k))
    setV17((prev) => ({
      ...prev,
      finalReportPhotoKeys: validSelected,
    }))
    if (canEdit) markDirty()
    setShowFinalPhotoPicker(false)
  }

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

  function markDirty() {
    setHasUnsavedLocal(true)
    setHasEdited(true)
    setSavedMsg('')
    setError('')
  }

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
      const next = updater(prev.customization ?? {})
      const compact: V17FormCustomization = {}
      if (next.textOverrides && Object.keys(next.textOverrides).length > 0) {
        compact.textOverrides = next.textOverrides
      }
      if (next.extraItems && next.extraItems.length > 0) compact.extraItems = next.extraItems
      const { customization: _drop, ...rest } = prev
      void _drop
      return hasV17Customization(compact) ? { ...rest, customization: compact } : rest
    })
    markDirty()
  }

  function editItemText(itemNumber: number, text: string) {
    const trimmed = text.trim().slice(0, MAX_CUSTOM_ITEM_TEXT)
    if (!trimmed) return
    mutateCustomization((c) => {
      const extra = c.extraItems?.find((e) => e.number === itemNumber)
      if (extra) {
        return {
          ...c,
          extraItems: (c.extraItems ?? []).map((e) =>
            e.number === itemNumber ? { ...e, text: trimmed } : e,
          ),
        }
      }
      const original = baseForm.sections
        ?.flatMap((sec) => sec.items)
        .find((it) => it.number === itemNumber)?.text
      const overrides = { ...(c.textOverrides ?? {}) }
      if (trimmed === original) delete overrides[String(itemNumber)]
      else overrides[String(itemNumber)] = trimmed
      return { ...c, textOverrides: overrides }
    })
  }

  function addCustomItem(sectionIndex: number, text: string) {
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
    mutateCustomization((c) => ({
      ...c,
      extraItems: [...(c.extraItems ?? []), { number, sectionIndex, text: trimmed }],
    }))
  }

  function removeCustomItem(itemNumber: number) {
    mutateCustomization((c) => ({
      ...c,
      extraItems: (c.extraItems ?? []).filter((e) => e.number !== itemNumber),
    }))
  }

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
        // Adding a new batch reopens full-item closure so the user closes after the final batch
        itemClosed: false,
      }),
    )
    setShowAddBatchModal(false)
    setViewMode('edit')
    markDirty()
  }

  const [burstCameraOpen, setBurstCameraOpen] = useState(false)
  const [burstCameraBadge, setBurstCameraBadge] = useState('')

  function triggerPhotoPicker(itemNumber: number | null, source: PhotoPickSource) {
    if (!canEdit) return
    activeUploadTargetRef.current = itemNumber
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

    const fieldKey = targetItem !== null ? itemAttachmentFieldKey(targetItem) : undefined
    const contextKey = activeBatch.id

    if (submission) {
      try {
        for (let i = 0; i < compressed.length; i++) {
          const file = compressed[i]!
          setUploadProgress(`جارٍ رفع الصورة ${i + 1} من ${compressed.length}…`)
          await uploadAttachmentFile<AttachmentRecord>({
            projectId: project.id,
            visitId: visitId || undefined,
            formSubmissionId: submission.id,
            formFieldKey: fieldKey,
            formContextKey: contextKey,
            clientRequestId: createRequestId(),
            file,
          })
        }
        setUploadProgress('')
        setSavedMsg(`تم إرفاق ${compressed.length === 1 ? 'صورة واحدة' : `${compressed.length} صور`} بنجاح في ${activeBatch.name}.`)
        onRefresh()
      } catch (err) {
        setError(errorMessage(err))
      } finally {
        setUploadingItemNum(null)
        setUploadProgress('')
      }
      return
    }

    // Queue compressed photos locally until first Save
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

  function openPhotoLightbox(photo: IndexedPdfPhoto) {
    setLightboxPhoto(photo)
    setLightboxCaption(photo.customCaption)
  }

  function saveLightboxCaption() {
    if (!lightboxPhoto || !canEdit) return
    const trimmed = lightboxCaption.trim().slice(0, 180)
    if (lightboxPhoto.isPending && lightboxPhoto.pendingId) {
      setPendingPhotos((prev) =>
        prev.map((p) => (p.id === lightboxPhoto.pendingId ? { ...p, caption: trimmed } : p)),
      )
      setLightboxPhoto((prev) => (prev ? { ...prev, customCaption: trimmed, caption: trimmed || prev.caption } : null))
      markDirty()
      return
    }
    if (lightboxPhoto.attachmentId) {
      const attId = lightboxPhoto.attachmentId
      mutateActiveBatch((batch) => ({
        ...batch,
        photoCaptions: {
          ...(batch.photoCaptions ?? {}),
          [attId]: trimmed,
        },
      }))
      setLightboxPhoto((prev) => (prev ? { ...prev, customCaption: trimmed, caption: trimmed || prev.caption } : null))
    }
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
      if (lightboxPhoto?.attachmentId === photo.attachmentId) setLightboxPhoto(null)
      onRefresh()
    } catch (err) {
      setError(errorMessage(err))
    }
  }

  async function persistPayload(nextV17: V17FormPayload, targetStatus: FormSubmissionStatus, successMessage: string) {
    if (!canEdit) return
    setSaving(true)
    setUploadProgress('')
    setError('')
    setSavedMsg('')

    const syncedV17 = syncFlatMirrorsFromActiveBatch(form, { ...nextV17, photoDensity })
    const payloadToSend: FormSubmissionPayload = {
      contexts: preservedContexts,
      v17: syncedV17,
    }

    try {
      if (!submission) {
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
            status: targetStatus,
            payload: payloadToSend,
            generalNotes: generalNotes.trim(),
            clientRequestId,
          },
        )

        for (let i = 0; i < pendingPhotos.length; i++) {
          const item = pendingPhotos[i]!
          setUploadProgress(`جارٍ رفع الصورة ${i + 1} من ${pendingPhotos.length}…`)
          try {
            await uploadAttachmentFile({
              projectId: project.id,
              visitId: visitId || undefined,
              formSubmissionId: created.id,
              formFieldKey: item.itemNumber !== null ? itemAttachmentFieldKey(item.itemNumber) : undefined,
              formContextKey: item.batchId,
              caption: item.caption || undefined,
              clientRequestId: createRequestId(),
              file: item.file,
            })
          } catch {
            // Keep saved submission intact even if an individual photo fails
          }
        }
        setPendingPhotos([])
        clearFormDraft(draftKey)
        setV17(syncedV17)
        setHasUnsavedLocal(false)
        setHasEdited(false)
        setLastSavedAt(new Date().toISOString())
        setClientRequestId(createRequestId())
        void navigate(`${base}/forms/submissions/${encodeURIComponent(created.id)}`, { replace: true })
      } else {
        const updated = await api<FormSubmissionRecord>(
          `projects/${encodeURIComponent(project.id)}/forms/submissions/${encodeURIComponent(submission.id)}`,
          'PATCH',
          {
            visitId: visitId || null,
            title: title.trim(),
            stageName: stageName.trim() || form.portalStageName,
            stageStartDate: stageStartDate || null,
            stageEndDate: stageEndDate || null,
            status: targetStatus,
            payload: payloadToSend,
            generalNotes: generalNotes.trim(),
          },
        )
        clearFormDraft(draftKey)
        setV17(syncedV17)
        setHasUnsavedLocal(false)
        setHasEdited(false)
        setLastSavedAt(updated.updatedAt)
        setSavedMsg(successMessage)
        onRefresh()
      }
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setSaving(false)
      setUploadProgress('')
    }
  }

  function handleSaveDraft() {
    const targetStatus: FormSubmissionStatus =
      !isMultiBatchMode && activeBatch.status === 'completed'
        ? 'completed'
        : isItemClosed
          ? 'completed'
          : 'draft'
    void persistPayload(v17, targetStatus, 'تم حفظ التعديلات بنجاح.')
  }

  function handleApproveCurrentBatch() {
    if (!canEdit) return
    const nextBatches: V17BatchRecord[] = batches.map((b) =>
      b.id === activeBatch.id ? { ...b, status: 'completed' } : b,
    )
    // Regular single-batch form: counts full weight immediately on batch approval!
    const autoClose = !isMultiBatchMode
    const nextItemClosed = autoClose ? true : Boolean(v17.itemClosed)
    const nextV17: V17FormPayload = {
      ...v17,
      batches: nextBatches,
      itemClosed: nextItemClosed,
    }
    const targetStatus: FormSubmissionStatus = nextItemClosed ? 'completed' : 'draft'
    const msg = autoClose
      ? `تم اعتماد ${activeBatch.name} واحتساب كامل الوزن (${formatWeightPercent(form.weight)}) بنجاح.`
      : `تم اعتماد ${activeBatch.name} ✓. لإحتساب كامل الوزن (${formatWeightPercent(form.weight)}) أغلق البند بعد آخر صبّة.`
    void persistPayload(nextV17, targetStatus, msg)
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
    void persistPayload(nextV17, targetStatus, msg)
  }

  async function handleCopyRafid() {
    const text = rafidPreviewText
    try {
      await navigator.clipboard.writeText(text)
    } catch {
      const ta = document.createElement('textarea')
      ta.value = text
      ta.style.position = 'fixed'
      ta.style.opacity = '0'
      document.body.appendChild(ta)
      ta.select()
      document.execCommand('copy')
      document.body.removeChild(ta)
    }
    setRafidCopied(true)
    window.setTimeout(() => setRafidCopied(false), 2600)
  }

  async function handleConfirmDeleteSubmission() {
    if (!submission) return
    setArchiving(true)
    setDeleteSubmissionError('')
    setError('')
    try {
      await softDeleteEntity('form_submission', submission.id)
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

  function handlePrintPdf() {
    if (viewMode !== 'pdf') {
      setViewMode('pdf')
      window.setTimeout(() => window.print(), 180)
    } else {
      window.print()
    }
  }

  const activeBatchSupervisor = activeBatch.supervisorName?.trim() || v17.supervisorName || user.name

  return (
    <div className="fe-page">
      {/* Dedicated hidden inputs for Camera (environment) & Gallery (multi-select) */}
      <input
        ref={cameraInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="hidden"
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
        className="hidden"
        style={{ display: 'none' }}
        aria-hidden="true"
        tabIndex={-1}
        onChange={(e) => void handleFilesPicked(e.target.files)}
      />

      {/* Quiet Top Breadcrumb & Back Row (matching image_3.png) */}
      <div className="fe-nav-row no-print">
        <Link className="fe-back-pill" to={`${base}/forms`}>
          ← العودة لفهرس الاستمارات (41)
        </Link>
        <nav className="fe-quiet-crumb" aria-label="مسار الاستمارة">
          <span>{project.mosqueName || project.name}</span>
          <span aria-hidden="true">/</span>
          <span>المرحلة {formatNumber(form.portalStage)}: {form.portalStageName}</span>
          <span aria-hidden="true">/</span>
          <strong dir="ltr">{form.code}</strong>
        </nav>
      </div>

      {/* Main Form Header Card (matching image_3.png) */}
      <header className="fe-toolbar-card no-print">
        <div className="fe-toolbar-top">
          <div className="fe-toolbar-identity">
            <div className="fe-toolbar-title-row">
              <span className="fe-code-pill" dir="ltr">{form.code}</span>
              <h1 className="fe-toolbar-title">{form.title}</h1>
              <span className="fe-pill fe-pill--stage">
                المرحلة {formatNumber(form.portalStage)}: {form.portalStageName}
              </span>
              <span className="fe-pill fe-pill--weight">
                الوزن الهندسي: {formatWeightPercent(form.weight)}
              </span>
              <SaveStatusBadge
                dirty={isDirty}
                saving={saving}
                lastSavedAt={lastSavedAt}
                isSavedRecord={Boolean(submission)}
              />
            </div>
          </div>

          <div className="fe-toolbar-actions">
            <button
              type="button"
              className="fe-btn fe-btn--rafid"
              onClick={() => {
                setRafidScope('active')
                setRafidCopied(false)
                setShowRafidModal(true)
              }}
            >
              📋 نسخ سجل رافد الجاهز
            </button>
            {canEdit && (
              <>
                <button
                  type="button"
                  className="fe-btn fe-btn--outline"
                  disabled={saving}
                  onClick={handleSaveDraft}
                >
                  {saving ? 'جارٍ الحفظ…' : 'حفظ المسودة'}
                </button>
                <button
                  type="button"
                  className="fe-btn fe-btn--primary"
                  disabled={saving}
                  onClick={handleApproveCurrentBatch}
                >
                  {activeBatch.status === 'completed'
                    ? '✓ الدفعة معتمدة (تحديث)'
                    : isMultiBatchMode
                      ? 'اعتماد الدفعة الحالية ✓'
                      : 'اعتماد الاستمارة ✓'}
                </button>
              </>
            )}
          </div>
        </div>

        {/* Form Ownership, Lock & Rafid Transfer Bar */}
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '10px',
            padding: '10px 14px',
            marginTop: '10px',
            borderRadius: '10px',
            background: submission?.isLocked ? '#ecfdf5' : submission?.ownerUserId ? '#fffbeb' : '#f8fafc',
            border: `1px solid ${submission?.isLocked ? '#86efac' : submission?.ownerUserId ? '#fde68a' : '#e2e8f0'}`,
          }}
          role="region"
          aria-label="ملكية وحالة الاستمارة"
        >
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px', fontSize: '0.9rem' }}>
            <strong>
              {submission?.isLocked
                ? `🔒 معتمدة ومقفولة${submission.ownerName ? ` • ${submission.ownerName}` : ''}`
                : submission?.ownerUserId
                  ? `📝 مسودة — غير معتمدة • ${submission.ownerName || submission.createdByName}`
                  : '🟢 متاحة (تُستلم تلقائيًا عند أول حفظ تعديل فعلي)'}
            </strong>
            {submission?.rafidTransferredAt && (
              <span className="status-pill status-pill--done">
                ✓ تم النقل إلى رافد{submission.rafidTransferredByName ? ` (${submission.rafidTransferredByName})` : ''}
              </span>
            )}
          </div>

          {submission && (
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px' }}>
              {submission.status === 'completed' && (
                <button
                  type="button"
                  className={submission.rafidTransferredAt ? 'fe-btn fe-btn--outline' : 'fe-btn fe-btn--primary'}
                  disabled={ownershipBusy}
                  onClick={() =>
                    void runSubmissionAction(
                      'rafid',
                      { transferred: !submission.rafidTransferredAt },
                      submission.rafidTransferredAt
                        ? 'تم إلغاء تأشير النقل إلى رافد.'
                        : '✓ تم تأشير الاستمارة كـ «تم النقل إلى رافد».',
                    )
                  }
                >
                  {submission.rafidTransferredAt ? 'إلغاء تأشير رافد' : '✓ تم النقل إلى رافد'}
                </button>
              )}

              {submission.isLocked && submission.canManageOwnership && (
                <button
                  type="button"
                  className="fe-btn fe-btn--outline"
                  disabled={ownershipBusy}
                  onClick={() =>
                    void runSubmissionAction('unlock', {}, 'تم فك قفل الاستمارة وإعادتها إلى حالة مسودة للتعديل.')
                  }
                >
                  🔓 فك القفل
                </button>
              )}

              {submission.canReleaseOwnership && (
                <button
                  type="button"
                  className="fe-btn fe-btn--outline"
                  disabled={ownershipBusy}
                  onClick={() =>
                    void runSubmissionAction('release', {}, 'تمت إتاحة الاستمارة لاستلامها من أي مشرف عند الحفظ.')
                  }
                >
                  إتاحة الاستمارة
                </button>
              )}

              {submission.canManageOwnership && project.supervisors.length > 0 && (
                <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                  <select
                    aria-label="اختيار المشرف الجديد لتحويل الملكية"
                    value={transferTargetId}
                    disabled={ownershipBusy}
                    onChange={(e) => setTransferTargetId(e.target.value)}
                    style={{ minHeight: '38px', borderRadius: '8px', padding: '4px 8px' }}
                  >
                    {project.supervisors.map((sup) => (
                      <option key={sup.id} value={sup.id}>
                        {sup.name}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    className="fe-btn fe-btn--outline"
                    disabled={ownershipBusy || !transferTargetId}
                    onClick={() =>
                      void runSubmissionAction(
                        'transfer',
                        { newOwnerId: transferTargetId },
                        'تم تحويل ملكية الاستمارة بنجاح.',
                      )
                    }
                  >
                    تحويل الملكية
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
        {ownershipNotice && <p className="success-banner" role="status" style={{ marginTop: '8px' }}>{ownershipNotice}</p>}
        {ownershipError && <p className="field-error" role="alert" style={{ marginTop: '8px' }}>{ownershipError}</p>}

        {/* Overall Item Closure Banner (for Multi-Batch Forms: F04, F07, F08, F14 or >1 batch) */}
        {isMultiBatchMode && (
          <div className={`fe-closure-banner${isItemClosed ? ' is-closed' : ''}`}>
            <div className="fe-closure-text">
              <strong>
                {isItemClosed
                  ? `البند مغلق ومعتمد بالكامل ✓ — ${formatNumber(batches.length)} ${batches.length === 1 ? 'دفعة' : 'دفعات'} (${formatNumber(completedBatchesCount)} مكتملة)`
                  : `حالة البند الكلية: ${formatNumber(batches.length)} ${batches.length === 1 ? 'دفعة' : 'دفعات'} (${formatNumber(completedBatchesCount)} مكتملة • ${formatNumber(inProgressBatchesCount)} جارية)`}
              </strong>
              <p>
                {isItemClosed
                  ? `تم احتساب كامل وزن الاستمارة (${formatWeightPercent(form.weight)}) في نسبة إنجاز المشروع، ويمكنك إعادة الفتح عند الحاجة.`
                  : `لا يُحتسب كامل وزن الاستمارة (${formatWeightPercent(form.weight)}) في نسبة إنجاز المشروع إلا بعد إغلاق البند بالكامل بعد آخر صبّة.`}
              </p>
            </div>
            {canEdit && (
              <button
                type="button"
                className={isItemClosed ? 'fe-btn fe-btn--outline' : 'fe-btn fe-btn--primary'}
                disabled={saving}
                onClick={handleToggleCloseFullItem}
              >
                {isItemClosed
                  ? 'إعادة فتح البند للمتابعة'
                  : `إغلاق بند ${shortItemName} بالكامل (اعتماد الوزن ${formatWeightPercent(form.weight)})`}
              </button>
            )}
          </div>
        )}

        {/* View Switcher & Active Batch Progress Counter */}
        <div className="fe-toolbar-bottom">
          <div className="fe-segmented" role="tablist" aria-label="وضع عرض الاستمارة">
            <button
              type="button"
              role="tab"
              className={`fe-segmented-btn${viewMode === 'edit' ? ' is-active' : ''}`}
              aria-selected={viewMode === 'edit'}
              onClick={() => setViewMode('edit')}
            >
              {isMultiBatchMode ? 'تعبئة الدفعة' : 'تعبئة الاستمارة'}
            </button>
            <button
              type="button"
              role="tab"
              className={`fe-segmented-btn${viewMode === 'pdf' ? ' is-active' : ''}`}
              aria-selected={viewMode === 'pdf'}
              onClick={() => setViewMode('pdf')}
            >
              {isMultiBatchMode ? 'معاينة PDF الدفعة (A4)' : 'معاينة وتصدير PDF (A4)'}
            </button>
          </div>

          <div className="fe-toolbar-right-meta">
            <span className="fe-active-counter">
              {isMultiBatchMode
                ? `الدفعة النشطة (${formatNumber(activeBatchIndex + 1)} من ${formatNumber(batches.length)}): `
                : 'الإنجاز الحيّ: '}
              <strong>
                {formatNumber(activeProgress.completedItems)} / {formatNumber(activeProgress.totalItems)}{' '}
                {form.layout === 'zone_matrix' ? 'منطقة منجزة' : 'بند منجز'}
              </strong>
            </span>

            {!isMultiBatchMode && canEdit && (
              <button
                type="button"
                className="fe-btn fe-btn--subtle"
                onClick={openAddBatchModal}
                title="إضافة دفعة أو صبّة إضافية لهذه الاستمارة"
              >
                + إضافة دفعة
              </button>
            )}

            <button
              type="button"
              className="fe-btn fe-btn--subtle"
              aria-expanded={showMetaDrawer}
              onClick={() => setShowMetaDrawer((v) => !v)}
            >
              بيانات الترويسة {showMetaDrawer ? '▲' : '▼'}
            </button>

            <button
              type="button"
              className="fe-btn fe-btn--emerald-dark"
              onClick={handlePrintPdf}
            >
              طباعة PDF
            </button>
          </div>
        </div>

        {/* PDF-only Options Bar */}
        {viewMode === 'pdf' && (
          <div className="fe-pdf-controls-bar">
            {(isMultiBatchMode || batches.length > 1) && (
              <div className="fe-density-group" aria-label="نوع تقرير PDF">
                <span className="fe-density-label">نوع التقرير:</span>
                <div className="fe-density-pills">
                  <button
                    type="button"
                    className={`fe-density-btn${effectivePdfReportMode === 'active_batch' ? ' is-active' : ''}`}
                    aria-pressed={effectivePdfReportMode === 'active_batch'}
                    onClick={() => setPdfReportMode('active_batch')}
                  >
                    تقرير الدفعة الحالية فقط
                  </button>
                  <button
                    type="button"
                    className={`fe-density-btn${effectivePdfReportMode === 'final_consolidated' ? ' is-active' : ''}`}
                    aria-pressed={effectivePdfReportMode === 'final_consolidated'}
                    onClick={() => setPdfReportMode('final_consolidated')}
                  >
                    التقرير النهائي الموحّد ({formatNumber(batches.length)}{' '}
                    {batches.length === 1 ? 'دفعة' : 'دفعات'})
                  </button>
                </div>
              </div>
            )}

            <div className="fe-density-group" aria-label="كثافة ملحق الصور في ملف PDF">
              <span className="fe-density-label">ملحق الصور في PDF:</span>
              <div className="fe-density-pills">
                {(
                  [
                    { value: 4, label: '4 صور/صفحة (2×2)' },
                    { value: 8, label: '8 صور/صفحة (2×4)' },
                    { value: 12, label: '12 صورة/صفحة (3×4)' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    className={`fe-density-btn${photoDensity === opt.value ? ' is-active' : ''}`}
                    aria-pressed={photoDensity === opt.value}
                    onClick={() => {
                      setPhotoDensity(opt.value)
                      if (canEdit) markDirty()
                    }}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            {effectivePdfReportMode === 'final_consolidated' &&
              consolidatedPhotos.totalAvailableCount > 0 &&
              !blankPrintMode && (
                <button
                  type="button"
                  className="fe-btn fe-btn--outline"
                  onClick={openFinalPhotoPicker}
                >
                  اختيار صور الدفعات للتقرير النهائي (
                  {formatNumber(consolidatedPhotos.selectedPhotos.length)} /{' '}
                  {formatNumber(consolidatedPhotos.totalAvailableCount)})
                </button>
              )}

            <label className="fe-blank-toggle">
              <input
                type="checkbox"
                checked={blankPrintMode}
                onChange={(e) => setBlankPrintMode(e.target.checked)}
              />
              <span>نسخة فارغة للطباعة</span>
            </label>
          </div>
        )}

        {/* Collapsible Header Metadata Fields */}
        {showMetaDrawer && (
          <div className="fe-meta-drawer">
            <div className="fe-meta-grid">
              <label className="fe-field">
                <span>تاريخ الدفعة / الزيارة</span>
                <input
                  type="date"
                  value={activeBatch.date || v17.visitDate || ''}
                  disabled={!canEdit}
                  onChange={(e) => {
                    const nextDate = e.target.value
                    mutateActiveBatch((b) => ({ ...b, date: nextDate }))
                    setV17((p) => ({ ...p, visitDate: nextDate }))
                  }}
                />
              </label>
              {isMultiBatchMode && (
                <label className="fe-field">
                  <span>ملاحظة / وصف الدفعة (اختياري)</span>
                  <input
                    type="text"
                    maxLength={120}
                    placeholder="مثال: القواعد الشرقية أو 8 أعمدة"
                    value={activeBatch.description ?? ''}
                    disabled={!canEdit}
                    onChange={(e) => {
                      const nextDesc = e.target.value
                      mutateActiveBatch((b) => ({
                        ...b,
                        description: nextDesc || undefined,
                      }))
                    }}
                  />
                </label>
              )}
              <label className="fe-field">
                <span>بداية المرحلة</span>
                <input
                  type="date"
                  value={stageStartDate}
                  disabled={!canEdit}
                  onChange={(e) => {
                    setStageStartDate(e.target.value)
                    markDirty()
                  }}
                />
              </label>
              <label className="fe-field">
                <span>نهاية المرحلة</span>
                <input
                  type="date"
                  value={stageEndDate}
                  disabled={!canEdit}
                  onChange={(e) => {
                    setStageEndDate(e.target.value)
                    markDirty()
                  }}
                />
              </label>
              {form.hasStageNumberField && (
                <label className="fe-field">
                  <span>رقم المرحلة</span>
                  <input
                    type="text"
                    value={v17.stageNumber ?? ''}
                    placeholder="مثال: 1"
                    disabled={!canEdit}
                    onChange={(e) => {
                      setV17((p) => ({ ...p, stageNumber: e.target.value }))
                      markDirty()
                    }}
                  />
                </label>
              )}
              <label className="fe-field">
                <span>رقم المشروع (للترويسة)</span>
                <input
                  type="text"
                  dir="ltr"
                  value={v17.projectCode ?? ''}
                  disabled={!canEdit}
                  onChange={(e) => {
                    setV17((p) => ({ ...p, projectCode: e.target.value }))
                    markDirty()
                  }}
                />
              </label>
              <label className="fe-field">
                <span>اسم المشرف الميداني</span>
                <input
                  type="text"
                  value={activeBatchSupervisor}
                  disabled={!canEdit}
                  onChange={(e) => {
                    const nextName = e.target.value
                    mutateActiveBatch((b) => ({ ...b, supervisorName: nextName }))
                    setV17((p) => ({ ...p, supervisorName: nextName }))
                  }}
                />
              </label>
              <label className="fe-field">
                <span>اسم مدير المشاريع (للاعتماد)</span>
                <input
                  type="text"
                  placeholder="مثال: م. فهد السبيعي"
                  value={v17.managerName ?? ''}
                  disabled={!canEdit}
                  onChange={(e) => {
                    setV17((p) => ({ ...p, managerName: e.target.value }))
                    markDirty()
                  }}
                />
              </label>
              <label className="fe-field">
                <span>وصف المرحلة / النطاق</span>
                <input
                  type="text"
                  placeholder={form.portalStageName}
                  value={stageName}
                  disabled={!canEdit}
                  onChange={(e) => {
                    setStageName(e.target.value)
                    markDirty()
                  }}
                />
              </label>
              <label className="fe-field">
                <span>وصف إضافي للنسخة (اختياري)</span>
                <input
                  type="text"
                  placeholder="مثال: الدور الأرضي أو البيارة الشرقية"
                  value={title}
                  disabled={!canEdit}
                  onChange={(e) => {
                    setTitle(e.target.value)
                    markDirty()
                  }}
                />
              </label>
              {visits.length > 0 && (
                <label className="fe-field">
                  <span>ربط بزيارة ميدانية</span>
                  <select
                    value={visitId}
                    disabled={!canEdit}
                    onChange={(e) => {
                      setVisitId(e.target.value)
                      markDirty()
                    }}
                  >
                    <option value="">بدون ربط بزيارة</option>
                    {visits.map((v) => (
                      <option key={v.id} value={v.id}>
                        {formatSaudiDateTime(v.occurredAt)} — {v.notes?.slice(0, 35) || 'زيارة ميدانية'}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </div>
          </div>
        )}

        {uploadProgress && (
          <p className="fe-banner-info" role="status">{uploadProgress}</p>
        )}
        {savedMsg && (
          <p className="fe-banner-success" role="status">{savedMsg}</p>
        )}
        {error && (
          <p className="field-error" role="alert">{error}</p>
        )}
      </header>

      {/* Multi-Batch Strip («شريط الدفعات والصبّات» — matching image_3.png) */}
      {isMultiBatchMode && (
        <section className="fe-batches-card no-print" aria-label="شريط الدفعات والصبّات">
          <div className="fe-batches-head">
            <span className="fe-batches-accent" aria-hidden="true" />
            <h2>شريط الدفعات والصبّات (كل دفعة مستقلة باختباراتها وجدول رشّها وملف PDF الخاص بها)</h2>
          </div>

          <div className="fe-batches-strip" role="tablist" aria-label="قائمة دفعات الاستمارة">
            {batches.map((b) => {
              const isActive = b.id === activeBatch.id
              const bp = computeBatchProgress(form, b)
              const isDone = b.status === 'completed'
              return (
                <button
                  key={b.id}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  className={`fe-batch-card${isActive ? ' is-active' : ''}${isDone ? ' is-done' : ''}`}
                  onClick={() => switchBatch(b.id)}
                >
                  <div className="fe-batch-card-top">
                    <strong className="fe-batch-card-name">{b.name}</strong>
                    <span className={`fe-batch-status${isDone ? ' is-done' : ''}`}>
                      {isDone ? 'مكتملة ✓' : 'جارية'}
                    </span>
                  </div>
                  <div className="fe-batch-card-meta">
                    <span>
                      {b.description ? `${b.description} • ` : ''}
                      {formatNumber(bp.completedItems)}/{formatNumber(bp.totalItems)}
                    </span>
                    <span dir="ltr">{formatSlashDate(b.date)}</span>
                  </div>
                </button>
              )
            })}

            {canEdit && (
              <button
                type="button"
                className="fe-batch-add-card"
                onClick={openAddBatchModal}
              >
                <span className="fe-batch-add-plus">+</span>
                <span>إضافة دفعة جديدة</span>
              </button>
            )}
          </div>

          <label className="fe-batch-scope-row">
            <span className="fe-batch-scope-label">
              نطاق / تفاصيل {activeBatch.name}:
            </span>
            <input
              type="text"
              className="fe-batch-scope-input"
              maxLength={160}
              placeholder="نطاق / تفاصيل الدفعة (مثال: الأعمدة الشمالية، الميدة الشرقية...)"
              value={activeBatch.description ?? ''}
              disabled={!canEdit}
              onChange={(e) => {
                const nextDesc = e.target.value
                mutateActiveBatch((b) => ({
                  ...b,
                  description: nextDesc || undefined,
                }))
              }}
            />
          </label>
        </section>
      )}

      {/* Active Batch Info Strip (matching image_3.png) */}
      {isMultiBatchMode && viewMode === 'edit' && (
        <div className="fe-batch-info-bar no-print">
          <div className="fe-batch-info-details">
            <span>
              الدفعة: <strong>{activeBatch.name}</strong>
              {activeBatch.description ? ` (${activeBatch.description})` : ''}
            </span>
            <span>
              تاريخ الصب/التنفيذ: <strong dir="ltr">{formatSlashDate(activeBatch.date)}</strong>
            </span>
            <span>
              المشرف: <strong>{activeBatchSupervisor}</strong>
            </span>
          </div>
          <span className={`fe-pill ${activeBatch.status === 'completed' ? 'fe-pill--done' : 'fe-pill--amber'}`}>
            {activeBatch.status === 'completed' ? 'دفعة معتمدة ✓' : 'دفعة قيد المتابعة'}
          </span>
        </div>
      )}

      {/* Main Content: Either Interactive Batch Editor OR Official A4 PDF Preview */}
      {viewMode === 'pdf' ? (
        <FormOfficialPdfView
          project={project}
          form={form}
          v17={v17}
          activeBatch={
            effectivePdfReportMode === 'final_consolidated' ? consolidatedBatch : activeBatch
          }
          batches={batches}
          reportMode={effectivePdfReportMode}
          isMultiBatchMode={isMultiBatchMode}
          stageStartDate={stageStartDate}
          stageEndDate={stageEndDate}
          generalNotes={
            effectivePdfReportMode === 'final_consolidated'
              ? consolidatedBatch.generalNotes || generalNotes
              : activeBatch.generalNotes || generalNotes
          }
          allPhotos={
            effectivePdfReportMode === 'final_consolidated'
              ? consolidatedPhotos.selectedPhotos
              : allPhotos
          }
          byItemNumber={
            effectivePdfReportMode === 'final_consolidated'
              ? consolidatedPhotos.byItemNumber
              : byItemNumber
          }
          photoDensity={photoDensity}
          blankMode={blankPrintMode}
        />
      ) : (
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
                              <th scope="row" className="fe-matrix-zone-td">
                                {zone}
                              </th>
                              {matrix.columns.map((col, ci) => {
                                const isNote = col.trim() === 'الملاحظات'
                                const rawVal = cells[`${zi}_${ci}`]
                                if (isNote) {
                                  const noteStr = typeof rawVal === 'string' ? rawVal : ''
                                  return (
                                    <td key={ci} className="fe-matrix-note-td">
                                      <div className="fe-field-count-wrap">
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
                                        <CharCounter value={noteStr} max={MATRIX_NOTE_MAX} />
                                      </div>
                                    </td>
                                  )
                                }
                                const isChecked = rawVal === true
                                return (
                                  <td key={ci} className="fe-matrix-check-td">
                                    <button
                                      type="button"
                                      className={`fe-check-btn fe-check-btn--matrix${isChecked ? ' is-checked' : ''}`}
                                      aria-label={`${zone} — ${col}`}
                                      aria-pressed={isChecked}
                                      disabled={!canEdit}
                                      onClick={() =>
                                        updateMatrixCell(matrix.matrixIndex, zi, ci, !isChecked)
                                      }
                                    >
                                      {isChecked ? '✓' : ''}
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
                            className={`fe-check-btn${isChecked ? ' is-checked' : ''}`}
                            aria-pressed={isChecked}
                            disabled={!canEdit}
                            onClick={() => toggleFixedNote(idx)}
                          >
                            {isChecked ? '✓' : ''}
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
              {(form.sections ?? []).map((section, secIdx) => (
                <section key={secIdx} className="fe-section-card" aria-label={section.title}>
                  <div className="fe-section-head">
                    <h2 className="fe-section-title">
                      القسم {formatNumber(secIdx + 1)} — {section.title}
                    </h2>
                    <span className="fe-section-count">
                      {formatNumber(section.items.length)}{' '}
                      {section.items.length === 1 ? 'بند' : 'بنود'}
                    </span>
                  </div>

                  <div className="fe-items-list">
                    {section.items.map((item) => {
                      const itemData = activeBatch.items?.[String(item.number)] ?? { checked: false, note: '' }
                      const itemPhotos = byItemNumber.get(item.number) ?? []
                      const isUploadingThis = uploadingItemNum === item.number

                      return (
                        <V17ItemCard
                          key={item.number}
                          item={item}
                          data={itemData}
                          photos={itemPhotos}
                          canEdit={canEdit}
                          isUploading={isUploadingThis}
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
                          isCustom={Boolean(isExtraItem(v17.customization, item.number))}
                          isTextEdited={Boolean(v17.customization?.textOverrides?.[String(item.number)])}
                          onEditText={(text) => editItemText(item.number, text)}
                          onRemoveCustom={() => removeCustomItem(item.number)}
                          onCameraPhoto={() => triggerPhotoPicker(item.number, 'camera')}
                          onGalleryPhoto={() => triggerPhotoPicker(item.number, 'gallery')}
                          onPreviewPhoto={openPhotoLightbox}
                          onDeletePhoto={(p) => void handleDeleteAttachment(p)}
                        />
                      )
                    })}
                  </div>
                  {canEdit && (
                    <AddCustomItemRow
                      sectionNumber={secIdx + 1}
                      onAdd={(text) => addCustomItem(secIdx, text)}
                    />
                  )}
                </section>
              ))}
            </div>
          )}

          {/* General Notes & General Photos Section */}
          <section className="fe-section-card">
            <div className="fe-section-head">
              <h2 className="fe-section-title">
                ملاحظات عامة وتوثيق مصوّر إضافي {isMultiBatchMode ? `(${activeBatch.name})` : ''}
              </h2>
              {canEdit && (
                <div className="fe-photo-inline-btns">
                  <button
                    type="button"
                    className="fe-cam-btn"
                    onClick={() => triggerPhotoPicker(null, 'camera')}
                  >
                    📷 تصوير
                  </button>
                  <button
                    type="button"
                    className="fe-gal-btn"
                    onClick={() => triggerPhotoPicker(null, 'gallery')}
                  >
                    🖼️ الاستوديو
                  </button>
                </div>
              )}
            </div>
            <div className="fe-general-body">
              <textarea
                className="fe-general-textarea"
                rows={3}
                placeholder="أضف أي ملاحظات عامة أو توصيات هندسية على مستوى الدفعة أو الاستمارة…"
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
              {allPhotos.length > 0 && (
                <div className="fe-all-photos-bar">
                  <span>
                    صور {isMultiBatchMode ? activeBatch.name : 'الاستمارة'}:{' '}
                    <strong>{formatNumber(allPhotos.length)}</strong>{' '}
                    (مرقّمة <code>ص1</code>..<code>ص{formatNumber(allPhotos.length)}</code> في ملحق PDF)
                  </span>
                  <button
                    type="button"
                    className="fe-btn fe-btn--subtle"
                    onClick={() => setViewMode('pdf')}
                  >
                    استعراض ملحق الصور في PDF
                  </button>
                </div>
              )}
            </div>
          </section>

          {/* Electronic Signatures Section */}
          {submission && (
            <div className="no-print">
              <FormSignaturesSection
                projectId={project.id}
                submissionId={submission.id}
                userName={user.name}
                canEdit={project.assigned || project.canManage}
              />
            </div>
          )}

          {/* Bottom Action Bar */}
          {(canEdit || submission) && (
            <div className="fe-bottom-bar">
              {canEdit && (
                <div className="fe-bottom-actions">
                  <button
                    type="button"
                    className="fe-btn fe-btn--outline"
                    disabled={saving}
                    onClick={handleSaveDraft}
                  >
                    {saving ? 'جارٍ الحفظ…' : 'حفظ المسودة'}
                  </button>
                  <button
                    type="button"
                    className="fe-btn fe-btn--primary"
                    disabled={saving}
                    onClick={handleApproveCurrentBatch}
                  >
                    {isMultiBatchMode ? 'اعتماد الدفعة الحالية ✓' : 'اعتماد الاستمارة ✓'}
                  </button>
                </div>
              )}
              {submission && !submission.isLocked && submission.canDelete !== false && (
                <button
                  type="button"
                  className="fe-btn fe-btn--danger-ghost"
                  disabled={archiving}
                  onClick={() => {
                    setDeleteSubmissionError('')
                    setDeleteSubmissionOpen(true)
                  }}
                >
                  {archiving ? 'جارٍ الحذف…' : '🗑️ حذف الاستمارة المعبّأة'}
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {/* Modal 1: Add New Batch («+ إضافة دفعة جديدة») */}
      {showAddBatchModal && (
        <div
          className="fe-modal-backdrop no-print"
          role="dialog"
          aria-modal="true"
          aria-labelledby="add-batch-title"
          onClick={() => setShowAddBatchModal(false)}
        >
          <div className="fe-modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="fe-modal-head">
              <h2 id="add-batch-title">إضافة دفعة / صبّة جديدة</h2>
              <button
                type="button"
                className="fe-modal-close"
                aria-label="إغلاق"
                onClick={() => setShowAddBatchModal(false)}
              >
                ×
              </button>
            </div>
            <p className="fe-modal-desc">
              ستُنشأ دفعة مستقلة تمامًا ببنودها واختباراتها وجدول رشّها وصورها وملف الـ PDF الخاص بها دون التأثير على الدفعات السابقة.
            </p>
            <div className="fe-modal-form">
              <label className="fe-field">
                <span>اسم الدفعة *</span>
                <input
                  type="text"
                  maxLength={100}
                  placeholder={`مثال: الدفعة ${batches.length + 1}: أعمدة الجهة الشرقية`}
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
                <span>الوصف أو الكمية (اختياري)</span>
                <input
                  type="text"
                  maxLength={120}
                  placeholder="مثال: 8 أعمدة أو القواعد الشرقية"
                  value={newBatchDesc}
                  onChange={(e) => setNewBatchDesc(e.target.value)}
                />
              </label>
            </div>
            <div className="fe-modal-actions">
              <button
                type="button"
                className="fe-btn fe-btn--primary"
                onClick={confirmAddBatch}
              >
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

      {/* Modal 2: Copy Ready Rafid Log («📋 نسخ سجل رافد الجاهز») */}
      {showRafidModal && (
        <div
          className="fe-modal-backdrop no-print"
          role="dialog"
          aria-modal="true"
          aria-labelledby="rafid-modal-title"
          onClick={() => setShowRafidModal(false)}
        >
          <div className="fe-modal-card fe-modal-card--wide" onClick={(e) => e.stopPropagation()}>
            <div className="fe-modal-head">
              <h2 id="rafid-modal-title">📋 نسخ سجل رافد الجاهز</h2>
              <button
                type="button"
                className="fe-modal-close"
                aria-label="إغلاق"
                onClick={() => setShowRafidModal(false)}
              >
                ×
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
                  جميع دفعات الاستمارة مجمّعة ({formatNumber(batches.length)} دفعات)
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
                {rafidCopied ? '✓ تم النسخ! جاهز للصق في رافد' : '📋 نسخ النص الآن'}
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

      {/* Modal 3: Photo Lightbox with Short Caption & Delete */}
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

      {/* Modal 4: Select Batch Photos for Final Consolidated Report */}
      {showFinalPhotoPicker && (
        <div
          className="fe-modal-backdrop no-print"
          role="dialog"
          aria-modal="true"
          aria-labelledby="final-photos-modal-title"
          onClick={() => setShowFinalPhotoPicker(false)}
        >
          <div
            className="fe-modal-card fe-modal-card--wide"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="fe-modal-head">
              <h2 id="final-photos-modal-title">اختيار صور الدفعات للتقرير النهائي</h2>
              <button
                type="button"
                className="fe-modal-close"
                aria-label="إغلاق"
                onClick={() => setShowFinalPhotoPicker(false)}
              >
                ×
              </button>
            </div>
            <p className="fe-modal-desc">
              حدّد الصور التي ترغب في إظهارها داخل ملحق الصور في التقرير النهائي الموحّد؛ ستُرقّم الصور المختارة تلقائيًا وتظهر عليها شارة رقم الدفعة.
            </p>

            <div className="fe-final-picker-toolbar">
              <span className="fe-final-picker-count">
                المحدّد حاليًا: <strong>{formatNumber(draftFinalPhotoKeys.size)}</strong> من{' '}
                <strong>{formatNumber(consolidatedPhotos.totalAvailableCount)}</strong> صورة
              </span>
              <div className="fe-final-picker-bulk">
                <button
                  type="button"
                  className="fe-btn fe-btn--subtle"
                  onClick={() =>
                    setDraftFinalPhotoKeys(
                      new Set(
                        consolidatedPhotos.allGroups.flatMap((g) =>
                          g.photos.map((p) => p.photoKey),
                        ),
                      ),
                    )
                  }
                >
                  تحديد الكل
                </button>
                <button
                  type="button"
                  className="fe-btn fe-btn--subtle"
                  onClick={() => setDraftFinalPhotoKeys(new Set())}
                >
                  إلغاء الكل
                </button>
              </div>
            </div>

            <div className="fe-final-picker-groups">
              {consolidatedPhotos.allGroups.map((group) => {
                const groupKeys = group.photos.map((p) => p.photoKey)
                const selectedInGroup = groupKeys.filter((k) => draftFinalPhotoKeys.has(k)).length
                const allInGroupSelected =
                  groupKeys.length > 0 && selectedInGroup === groupKeys.length
                const batchDesc = batches
                  .find((b) => b.id === group.batchId)
                  ?.description?.trim()
                return (
                  <section key={group.batchId} className="fe-final-picker-group">
                    <div className="fe-final-picker-group-head">
                      <div>
                        <strong>
                          {group.batchName}
                          {batchDesc ? (
                            <span className="fe-final-picker-desc"> — {batchDesc}</span>
                          ) : null}
                          {group.batchDate ? (
                            <span className="fe-final-picker-date" dir="ltr">
                              {' '}
                              ({formatSlashDate(group.batchDate)})
                            </span>
                          ) : null}
                        </strong>
                        <span className="fe-final-picker-group-meta">
                          {formatNumber(selectedInGroup)} / {formatNumber(group.photos.length)} محددة
                        </span>
                      </div>
                      {group.photos.length > 0 && (
                        <button
                          type="button"
                          className="fe-btn fe-btn--subtle"
                          onClick={() => toggleDraftFinalBatchPhotos(groupKeys)}
                        >
                          {allInGroupSelected ? 'إلغاء صور الدفعة' : 'تحديد صور الدفعة'}
                        </button>
                      )}
                    </div>

                    {group.photos.length === 0 ? (
                      <p className="fe-photo-tray-empty">لا توجد صور مرفقة في هذه الدفعة.</p>
                    ) : (
                      <div className="fe-final-picker-grid">
                        {group.photos.map((photo) => {
                          const isSelected = draftFinalPhotoKeys.has(photo.photoKey)
                          return (
                            <label
                              key={photo.photoKey}
                              className={`fe-final-picker-card${isSelected ? ' is-selected' : ''}`}
                            >
                              <input
                                type="checkbox"
                                checked={isSelected}
                                onChange={() => toggleDraftFinalPhotoKey(photo.photoKey)}
                              />
                              <div className="fe-final-picker-thumb">
                                <img src={photo.imageUrl} alt={photo.caption} loading="lazy" />
                                <span className="fe-final-picker-badge">{photo.itemBadge}</span>
                              </div>
                              <span className="fe-final-picker-caption">{photo.caption}</span>
                            </label>
                          )
                        })}
                      </div>
                    )}
                  </section>
                )
              })}
            </div>

            <div className="fe-modal-actions">
              <button
                type="button"
                className="fe-btn fe-btn--primary"
                onClick={applyFinalPhotoPicker}
              >
                اعتماد الاختيار ({formatNumber(draftFinalPhotoKeys.size)})
              </button>
              <button
                type="button"
                className="fe-btn fe-btn--outline"
                onClick={() => setShowFinalPhotoPicker(false)}
              >
                إلغاء
              </button>
            </div>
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
        open={deleteSubmissionOpen && Boolean(submission)}
        itemName={submission ? `${form.code} — ${submission.title || form.title}` : ''}
        itemContext={
          submission
            ? `${project.mosqueName || project.name} · تاريخ التعبئة: ${formatSaudiDateTime(submission.createdAt)}`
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
        + إضافة بند جديد
      </button>
    )
  }
  return (
    <div className="fe-add-item-form">
      <textarea
        className="fe-item-edit-input"
        aria-label={`نص البند الجديد في القسم ${sectionNumber}`}
        value={text}
        maxLength={MAX_CUSTOM_ITEM_TEXT}
        rows={2}
        placeholder="اكتب نص البند الجديد (يظهر في هذه الاستمارة فقط)"
        onChange={(e) => setText(e.target.value)}
      />
      <div className="fe-item-edit-actions">
        <button
          type="button"
          className="fe-item-edit-btn"
          disabled={!text.trim()}
          onClick={() => {
            onAdd(text)
            setText('')
            setOpen(false)
          }}
        >
          إضافة
        </button>
        <button
          type="button"
          className="fe-item-edit-btn"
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

function V17ItemCard({
  item,
  data,
  photos,
  canEdit,
  isUploading,
  onToggleChecked,
  onChangeNote,
  onChangeSubfield,
  onAddSubfieldColumn,
  onRemoveSubfieldColumn,
  onAddSubfieldEntryRow,
  onRemoveSubfieldEntryRow,
  onAddDay,
  onToggleFixedDay,
  onRemoveDay,
  isCustom,
  isTextEdited,
  onEditText,
  onRemoveCustom,
  onCameraPhoto,
  onGalleryPhoto,
  onPreviewPhoto,
  onDeletePhoto,
}: {
  item: V17FormItem
  data: V17ItemData
  photos: readonly IndexedPdfPhoto[]
  canEdit: boolean
  isUploading: boolean
  onToggleChecked: () => void
  onChangeNote: (val: string) => void
  onChangeSubfield: (cellKey: string, val: string) => void
  onAddSubfieldColumn: () => void
  onRemoveSubfieldColumn: (colIdx: number) => void
  onAddSubfieldEntryRow: () => void
  onRemoveSubfieldEntryRow: (rowIdx: number) => void
  onAddDay: () => void
  onToggleFixedDay: (dayId: string) => void
  onRemoveDay: (dayId: string) => void
  isCustom: boolean
  isTextEdited: boolean
  onEditText: (text: string) => void
  onRemoveCustom: () => void
  onCameraPhoto: () => void
  onGalleryPhoto: () => void
  onPreviewPhoto: (photo: IndexedPdfPhoto) => void
  onDeletePhoto: (photo: IndexedPdfPhoto) => void
}) {
  const [editing, setEditing] = useState(false)
  const [draftText, setDraftText] = useState(item.text)
  const isFixedDays = item.itemType === 'multi_day' && Boolean(item.dayLabels && item.dayLabels.length > 0)
  const multiSummary = item.itemType === 'multi_day' ? getMultiDaySummary(item, data) : null

  return (
    <article className={`fe-item-row${data.checked ? ' is-checked' : ''}`}>
      {/* Header Row: Number + Verbatim Text on Right | Checkbox on Left (matching image_3.png & image.png) */}
      <div className="fe-item-head">
        <div className="fe-item-title-wrap">
          <span className="fe-item-num">{formatNumber(item.number)}</span>
          {editing ? (
            <textarea
              className="fe-item-edit-input"
              aria-label={`تعديل نص البند ${item.number}`}
              value={draftText}
              maxLength={MAX_CUSTOM_ITEM_TEXT}
              rows={2}
              onChange={(e) => setDraftText(e.target.value)}
            />
          ) : (
            <h3 className="fe-item-text">
              {item.text}
              {isCustom && <span className="fe-item-badge"> (بند مخصص)</span>}
              {!isCustom && isTextEdited && <span className="fe-item-badge"> (معدّل)</span>}
            </h3>
          )}
        </div>
        {canEdit && (
          <div className="fe-item-edit-actions">
            {editing ? (
              <>
                <button
                  type="button"
                  className="fe-item-edit-btn"
                  onClick={() => {
                    onEditText(draftText)
                    setEditing(false)
                  }}
                >
                  حفظ النص
                </button>
                <button
                  type="button"
                  className="fe-item-edit-btn"
                  onClick={() => {
                    setDraftText(item.text)
                    setEditing(false)
                  }}
                >
                  إلغاء
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  className="fe-item-edit-btn"
                  aria-label={`تعديل نص البند ${item.number}`}
                  onClick={() => {
                    setDraftText(item.text)
                    setEditing(true)
                  }}
                >
                  ✎ تعديل
                </button>
                {isCustom && (
                  <button
                    type="button"
                    className="fe-item-edit-btn fe-item-edit-btn--danger"
                    aria-label={`حذف البند المخصص ${item.number}`}
                    onClick={onRemoveCustom}
                  >
                    🗑 حذف
                  </button>
                )}
              </>
            )}
          </div>
        )}

        <button
          type="button"
          className={`fe-check-btn${data.checked ? ' is-checked' : ''}`}
          aria-label={`حالة تنفيذ البند ${item.number}: ${item.text}`}
          aria-pressed={data.checked}
          disabled={!canEdit}
          onClick={onToggleChecked}
        >
          {data.checked ? '✓' : ''}
        </button>
      </div>

      {/* Multi-Day Curing Tracker Box (matching image.png #19) */}
      {item.itemType === 'multi_day' && multiSummary && (
        <div className="fe-multiday-box">
          <div className="fe-multiday-top">
            <span className="fe-multiday-label">{multiSummary.statusText}</span>

            {canEdit && (
              <div className="fe-multiday-actions">
                <button
                  type="button"
                  className="fe-day-add-btn"
                  onClick={onAddDay}
                >
                  {isFixedDays ? '+ تسجيل يوم إضافي' : '+ تسجيل يوم'}
                </button>
                {!isFixedDays && (
                  <button
                    type="button"
                    className={`fe-day-complete-btn${data.checked ? ' is-done' : ''}`}
                    aria-pressed={data.checked}
                    onClick={onToggleChecked}
                  >
                    {data.checked ? '✓ تم اعتماد الاكتمال' : 'اعتماد الاكتمال'}
                  </button>
                )}
              </div>
            )}
          </div>

          <div className="fe-days-chips">
            {(data.days ?? []).length === 0 && (
              <span className="fe-days-empty-hint">
                اضغط «+ تسجيل يوم» لتسجيل كل يوم رش بتاريخه دون تقييد بعدد مسبق.
              </span>
            )}
            {(data.days ?? []).map((day, idx) => {
              const isPredefinedSlot = isFixedDays && idx < (item.dayLabels?.length ?? 0)
              if (isPredefinedSlot) {
                return (
                  <button
                    key={day.id}
                    type="button"
                    className={`fe-day-chip fe-day-chip--fixed${day.done ? ' is-done' : ''}`}
                    aria-pressed={day.done}
                    disabled={!canEdit}
                    onClick={() => onToggleFixedDay(day.id)}
                  >
                    <span className="fe-day-chip-mark">{day.done ? '✓' : '○'}</span>
                    <span>{day.label}</span>
                    {day.done && day.date && (
                      <span className="fe-day-chip-date" dir="ltr">({formatShortMonthDay(day.date)})</span>
                    )}
                  </button>
                )
              }
              return (
                <span key={day.id} className="fe-day-chip is-done">
                  <span className="fe-day-chip-mark">✓</span>
                  <span>{day.label}</span>
                  {day.date && (
                    <span className="fe-day-chip-date" dir="ltr">({formatShortMonthDay(day.date)})</span>
                  )}
                  {canEdit && (
                    <button
                      type="button"
                      className="fe-day-chip-del"
                      aria-label={`حذف ${day.label}`}
                      onClick={() => onRemoveDay(day.id)}
                    >
                      ×
                    </button>
                  )}
                </span>
              )
            })}
          </div>
        </div>
      )}

      {/* Subfields Input Grid / Matrix Table */}
      {item.itemType === 'subfields' && item.columns && item.columns.length > 0 && (
        <V17SubfieldsEditor
          item={item}
          data={data}
          canEdit={canEdit}
          onChange={onChangeSubfield}
          onAddColumn={onAddSubfieldColumn}
          onRemoveColumn={onRemoveSubfieldColumn}
          onAddEntryRow={onAddSubfieldEntryRow}
          onRemoveEntryRow={onRemoveSubfieldEntryRow}
        />
      )}

      {/* Notes Textarea + Camera & Gallery Buttons directly beside it (matching image.png & image_3.png) */}
      <div className="fe-note-photo-row">
        <div className="fe-item-note-wrap fe-field-count-wrap">
          <textarea
            rows={1}
            maxLength={ITEM_NOTE_MAX}
            className="fe-item-note-input"
            aria-label={`ملاحظات البند ${item.number}`}
            placeholder={item.noteTemplate || 'ملاحظات المشرف الميداني…'}
            disabled={!canEdit}
            value={data.note}
            onChange={(e) => {
              autoResizeTextarea(e.currentTarget)
              onChangeNote(e.target.value.slice(0, ITEM_NOTE_MAX))
            }}
          />
          <CharCounter value={data.note} max={ITEM_NOTE_MAX} />
        </div>

        {canEdit && (
          <div className="fe-photo-inline-btns">
            <button
              type="button"
              className="fe-cam-btn"
              disabled={isUploading}
              onClick={onCameraPhoto}
              aria-label={`تصوير بالكاميرا للبند ${item.number}`}
            >
              📷 {isUploading ? 'جارٍ الرفع…' : 'تصوير'}
            </button>
            <button
              type="button"
              className="fe-gal-btn"
              disabled={isUploading}
              onClick={onGalleryPhoto}
              aria-label={`اختيار صور من الاستوديو للبند ${item.number}`}
            >
              🖼️ الاستوديو
            </button>
          </div>
        )}
      </div>

      {/* Compact Sequential Thumbnails Strip (ص1، ص2...) right below notes (matching image_3.png) */}
      {photos.length > 0 && (
        <div className="fe-thumb-strip" aria-label={`صور البند ${item.number}`}>
          {photos.map((photo) => (
            <div key={photo.photoIndex} className="fe-thumb-card">
              <button
                type="button"
                className="fe-thumb-btn"
                onClick={() => onPreviewPhoto(photo)}
                title={`${photo.codeLabel} — ${photo.caption}`}
              >
                <img src={photo.imageUrl} alt={photo.caption} />
                <span className="fe-thumb-badge">{photo.codeLabel}</span>
              </button>
              {canEdit && (
                <button
                  type="button"
                  className="fe-thumb-del"
                  aria-label={`حذف ${photo.codeLabel}`}
                  onClick={() => onDeletePhoto(photo)}
                >
                  ×
                </button>
              )}
            </div>
          ))}
        </div>
      )}
    </article>
  )
}

function V17SubfieldsEditor({
  item,
  data,
  canEdit,
  onChange,
  onAddColumn,
  onRemoveColumn,
  onAddEntryRow,
  onRemoveEntryRow,
}: {
  item: V17FormItem
  data: V17ItemData
  canEdit: boolean
  onChange: (cellKey: string, val: string) => void
  onAddColumn: () => void
  onRemoveColumn: (colIdx: number) => void
  onAddEntryRow: () => void
  onRemoveEntryRow: (rowIdx: number) => void
}) {
  const baseColsLen = item.columns?.length ?? 0
  const cols = resolveSubfieldColumns(item, data)
  const values = data.subfields ?? {}
  const columnSeries = detectRepeatableColumnSeries(item.columns)

  if (item.subRows && item.subRows.length > 0) {
    return (
      <div className="fe-subfields-block">
        <div className="fe-subtable-scroll">
          <table className="fe-subtable">
            <thead>
              <tr>
                <th className="fe-subtable-corner">العنصر</th>
                {cols.map((col, ci) => {
                  const isAdded = ci >= baseColsLen
                  return (
                    <th key={ci}>
                      <div className="fe-subtable-th-inner">
                        <span>{col}</span>
                        {isAdded && canEdit && (
                          <button
                            type="button"
                            className="fe-subfield-del-btn"
                            aria-label={`حذف ${col}`}
                            title={`حذف ${col}`}
                            onClick={() => onRemoveColumn(ci)}
                          >
                            ×
                          </button>
                        )}
                      </div>
                    </th>
                  )
                })}
              </tr>
            </thead>
            <tbody>
              {item.subRows.map((rowLabel, ri) => (
                <tr key={ri}>
                  <th scope="row" className="fe-subtable-rowhead">{rowLabel}</th>
                  {cols.map((col, ci) => {
                    const key = `r${ri}_c${ci}`
                    const cellVal = values[key] ?? ''
                    return (
                      <td key={ci}>
                        <div className="fe-field-count-wrap">
                          <input
                            type="text"
                            maxLength={SUBFIELD_MAX}
                            className="fe-subtable-input"
                            aria-label={`${item.text} — ${rowLabel} — ${col}`}
                            placeholder="—"
                            disabled={!canEdit}
                            value={cellVal}
                            onChange={(e) => onChange(key, e.target.value.slice(0, SUBFIELD_MAX))}
                          />
                          <CharCounter value={cellVal} max={SUBFIELD_MAX} />
                        </div>
                      </td>
                    )
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {columnSeries && canEdit && (
          <div className="fe-subfield-actions">
            <button
              type="button"
              className="fe-subfield-add-btn"
              onClick={onAddColumn}
            >
              {columnSeries.addButtonLabel}
            </button>
          </div>
        )}
      </div>
    )
  }

  if (item.entryRows && item.entryRows > 0) {
    const baseEntryRows = item.entryRows
    const totalRows = resolveSubfieldEntryRowCount(item, data)
    const hasAddedRows = totalRows > baseEntryRows
    return (
      <div className="fe-subfields-block">
        <div className="fe-subtable-scroll">
          <table className="fe-subtable">
            <thead>
              <tr>
                {cols.map((col, ci) => (
                  <th key={ci}>{col}</th>
                ))}
                {hasAddedRows && canEdit && (
                  <th className="fe-subtable-act-col" aria-label="حذف صف" />
                )}
              </tr>
            </thead>
            <tbody>
              {Array.from({ length: totalRows }, (_, ri) => {
                const isAddedRow = ri >= baseEntryRows
                return (
                  <tr key={ri}>
                    {cols.map((col, ci) => {
                      const key = `r${ri}_c${ci}`
                      const cellVal = values[key] ?? ''
                      return (
                        <td key={ci}>
                          <div className="fe-field-count-wrap">
                            <input
                              type="text"
                              maxLength={SUBFIELD_MAX}
                              className="fe-subtable-input"
                              aria-label={`${item.text} — صف ${ri + 1} — ${col}`}
                              placeholder={ci === 0 ? String(ri + 1) : 'أدخل القيمة…'}
                              disabled={!canEdit}
                              value={cellVal}
                              onChange={(e) => onChange(key, e.target.value.slice(0, SUBFIELD_MAX))}
                            />
                            <CharCounter value={cellVal} max={SUBFIELD_MAX} />
                          </div>
                        </td>
                      )
                    })}
                    {hasAddedRows && canEdit && (
                      <td className="fe-subtable-act-cell">
                        {isAddedRow && (
                          <button
                            type="button"
                            className="fe-subfield-del-btn"
                            aria-label={`حذف الصف ${ri + 1}`}
                            title={`حذف الصف ${ri + 1}`}
                            onClick={() => onRemoveEntryRow(ri)}
                          >
                            ×
                          </button>
                        )}
                      </td>
                    )}
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
        {canEdit && (
          <div className="fe-subfield-actions">
            <button
              type="button"
              className="fe-subfield-add-btn"
              onClick={onAddEntryRow}
            >
              + إضافة صف
            </button>
          </div>
        )}
      </div>
    )
  }

  return (
    <div className="fe-subfields-block">
      <div className="fe-subcards-grid">
        {cols.map((col, ci) => {
          const key = `r0_c${ci}`
          const cellVal = values[key] ?? ''
          const isAdded = ci >= baseColsLen
          return (
            <div key={ci} className="fe-subcard">
              <div className="fe-subcard-head">
                <span className="fe-subcard-label">{col}</span>
                {isAdded && canEdit && (
                  <button
                    type="button"
                    className="fe-subfield-del-btn"
                    aria-label={`حذف ${col}`}
                    title={`حذف ${col}`}
                    onClick={() => onRemoveColumn(ci)}
                  >
                    ×
                  </button>
                )}
              </div>
              <div className="fe-field-count-wrap">
                <input
                  type="text"
                  maxLength={SUBFIELD_MAX}
                  className="fe-subcard-input"
                  aria-label={`${item.text} — ${col}`}
                  placeholder="أدخل القيمة…"
                  disabled={!canEdit}
                  value={cellVal}
                  onChange={(e) => onChange(key, e.target.value.slice(0, SUBFIELD_MAX))}
                />
                <CharCounter value={cellVal} max={SUBFIELD_MAX} />
              </div>
            </div>
          )
        })}
      </div>
      {columnSeries && canEdit && (
        <div className="fe-subfield-actions">
          <button
            type="button"
            className="fe-subfield-add-btn"
            onClick={onAddColumn}
          >
            {columnSeries.addButtonLabel}
          </button>
        </div>
      )}
    </div>
  )
}
