import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { getV17FormByCode } from '../../../../shared/engineeringFormsCatalog'
import type { AttachmentRecord, VisitRecord } from '../../../../shared/field'
import type {
  FormSubmissionPayload,
  FormSubmissionRecord,
  FormSubmissionStatus,
  FormTemplateDetail,
  V17FormItem,
  V17FormPayload,
  V17FormTemplate,
  V17ItemData,
} from '../../../../shared/forms'
import type { Person, ProjectRecord } from '../../../../shared/projects'
import { Icon } from '../../../shared/components/Icon'
import { SaveStatusBadge } from '../../../shared/components/SaveStatusBadge'
import { api, errorMessage, uploadAttachmentFile } from '../../../shared/lib/api'
import { formatSaudiDateTime } from '../../../shared/lib/formatDateTime'
import { formatNumber } from '../../../shared/lib/formatNumber'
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
  buildIndexedPdfPhotos,
  computeLiveProgress,
  formatShortMonthDay,
  formatWeightPercent,
  getMultiDaySummary,
  initializeV17Payload,
  itemAttachmentFieldKey,
  removeDayEntry,
  toggleFixedDay,
  type IndexedPdfPhoto,
} from '../domain/v17FormState'

type EditorViewMode = 'edit' | 'pdf'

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

interface PendingFileItem {
  id: string
  file: File
  previewUrl: string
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

  const form: V17FormTemplate = useMemo(
    () => getV17FormByCode(templateDetail.code) ?? buildFallbackV17Template(templateDetail),
    [templateDetail],
  )

  const initialDraft = canEdit ? loadFormDraft(draftKey) : null
  const preservedContexts = useMemo(
    () => initialDraft?.payload?.contexts ?? submission?.payload?.contexts ?? {},
    [initialDraft, submission],
  )

  const [viewMode, setViewMode] = useState<EditorViewMode>('edit')
  const [blankPrintMode, setBlankPrintMode] = useState(false)
  const [showMetaDrawer, setShowMetaDrawer] = useState(false)
  const [expandedPhotoItem, setExpandedPhotoItem] = useState<number | null>(null)
  const [lightboxPhoto, setLightboxPhoto] = useState<IndexedPdfPhoto | null>(null)

  const [title, setTitle] = useState(() => initialDraft?.title ?? submission?.title ?? '')
  const [stageName, setStageName] = useState(
    () => initialDraft?.stageName ?? submission?.stageName ?? form.portalStageName,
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
    initializeV17Payload(form, initialDraft?.payload ?? submission?.payload, {
      supervisorName: submission?.createdByName || user.name,
      projectCode: `MSJ-${project.id.slice(0, 6).toUpperCase()}`,
    }),
  )

  const [photoDensity, setPhotoDensity] = useState<12 | 16>(() =>
    v17.photoDensity === 16 ? 16 : 12,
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
  const [error, setError] = useState('')
  const [savedMsg, setSavedMsg] = useState('')

  // Pending photos queued before first save (for new unsaved submissions)
  const [pendingByItem, setPendingByItem] = useState<Record<string, PendingFileItem[]>>({})
  const [pendingGeneral, setPendingGeneral] = useState<PendingFileItem[]>([])
  const fileInputRef = useRef<HTMLInputElement>(null)
  const activeUploadTargetRef = useRef<number | 'general' | null>(null)

  const pendingPhotosCount =
    pendingGeneral.length +
    Object.values(pendingByItem).reduce((sum, list) => sum + list.length, 0)
  const isDirty = canEdit && (hasEdited || pendingPhotosCount > 0)

  useUnsavedChangesGuard(
    isDirty,
    'لديك تعديلات أو صور غير محفوظة في هذه الاستمارة الهندسية. هل تريد المغادرة وتجاهلها؟',
  )

  useEffect(() => {
    document.title = `${form.code} — ${form.title} | مساجد`
  }, [form.code, form.title])

  // Revoke object URLs on unmount
  useEffect(() => {
    return () => {
      for (const list of Object.values(pendingByItem)) {
        for (const item of list) URL.revokeObjectURL(item.previewUrl)
      }
      for (const item of pendingGeneral) URL.revokeObjectURL(item.previewUrl)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Persist local draft automatically
  useEffect(() => {
    if (!canEdit || !hasUnsavedLocal) return
    const mergedPayload: FormSubmissionPayload = {
      contexts: preservedContexts,
      v17: { ...v17, photoDensity },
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
  ])

  const progress = useMemo(() => computeLiveProgress(form, v17), [form, v17])

  const { allPhotos, byItemNumber } = useMemo(
    () =>
      buildIndexedPdfPhotos({
        form,
        attachments: submission?.attachments ?? [],
        pendingByItem,
        pendingGeneral,
      }),
    [form, submission?.attachments, pendingByItem, pendingGeneral],
  )

  function markDirty() {
    setHasUnsavedLocal(true)
    setHasEdited(true)
    setSavedMsg('')
    setError('')
  }

  function updateItem(itemNumber: number, updater: (prev: V17ItemData) => V17ItemData) {
    if (!canEdit) return
    const key = String(itemNumber)
    setV17((prev) => {
      const current: V17ItemData = prev.items?.[key] ?? { checked: false, note: '' }
      return {
        ...prev,
        items: {
          ...(prev.items ?? {}),
          [key]: updater(current),
        },
      }
    })
    markDirty()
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
    if (!canEdit) return
    const mKey = String(matrixIndex)
    const cKey = `${zoneIdx}_${colIdx}`
    setV17((prev) => {
      const prevMatrix = prev.matrices?.[mKey] ?? { cells: {} }
      return {
        ...prev,
        matrices: {
          ...(prev.matrices ?? {}),
          [mKey]: {
            cells: {
              ...prevMatrix.cells,
              [cKey]: value,
            },
          },
        },
      }
    })
    markDirty()
  }

  function toggleFixedNote(idx: number) {
    if (!canEdit) return
    setV17((prev) => {
      const next = [...(prev.fixedNotesChecked ?? [])]
      next[idx] = !next[idx]
      return { ...prev, fixedNotesChecked: next }
    })
    markDirty()
  }

  function triggerPhotoPicker(target: number | 'general') {
    if (!canEdit) return
    activeUploadTargetRef.current = target
    fileInputRef.current?.click()
  }

  async function handleFilesPicked(files: FileList | null) {
    if (!files || files.length === 0 || !canEdit) return
    const target = activeUploadTargetRef.current
    const picked = Array.from(files)
    if (fileInputRef.current) fileInputRef.current.value = ''

    const fieldKey = typeof target === 'number' ? itemAttachmentFieldKey(target) : undefined
    const contextKey = typeof target === 'number' ? 'default' : undefined

    // If submission already exists, upload directly to the real attachments endpoint!
    if (submission) {
      setUploadingItemNum(typeof target === 'number' ? target : 0)
      setError('')
      try {
        for (let i = 0; i < picked.length; i++) {
          const file = picked[i]!
          setUploadProgress(`جارٍ رفع الصورة ${i + 1} من ${picked.length}…`)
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
        setSavedMsg(`تم إرفاق ${picked.length === 1 ? 'صورة واحدة' : `${picked.length} صور`} بنجاح.`)
        if (typeof target === 'number') setExpandedPhotoItem(target)
        onRefresh()
      } catch (err) {
        setError(errorMessage(err))
      } finally {
        setUploadingItemNum(null)
        setUploadProgress('')
      }
      return
    }

    // For unsaved new submission: queue locally with immediate preview URLs (auto-uploaded on Save!)
    const wrapped: PendingFileItem[] = picked.map((file) => ({
      id: createRequestId(),
      file,
      previewUrl: URL.createObjectURL(file),
    }))
    if (fieldKey && typeof target === 'number') {
      setPendingByItem((prev) => ({
        ...prev,
        [fieldKey]: [...(prev[fieldKey] ?? []), ...wrapped],
      }))
      setExpandedPhotoItem(target)
    } else {
      setPendingGeneral((prev) => [...prev, ...wrapped])
    }
    markDirty()
  }

  async function handleDeleteAttachment(photo: IndexedPdfPhoto) {
    if (!canEdit) return
    if (photo.isPending) {
      if (photo.itemNumber !== null) {
        const key = itemAttachmentFieldKey(photo.itemNumber)
        setPendingByItem((prev) => ({
          ...prev,
          [key]: (prev[key] ?? []).filter((f) => f.previewUrl !== photo.imageUrl),
        }))
      } else {
        setPendingGeneral((prev) => prev.filter((f) => f.previewUrl !== photo.imageUrl))
      }
      URL.revokeObjectURL(photo.imageUrl)
      return
    }
    if (!photo.attachmentId) return
    if (!window.confirm('هل تريد حذف هذه الصورة من الاستمارة؟')) return
    setError('')
    try {
      await api(`projects/${encodeURIComponent(project.id)}/attachments/${encodeURIComponent(photo.attachmentId)}`, 'DELETE')
      onRefresh()
    } catch (err) {
      setError(errorMessage(err))
    }
  }

  async function saveSubmission(targetStatus: FormSubmissionStatus) {
    if (!canEdit) return
    setSaving(true)
    setUploadProgress('')
    setError('')
    setSavedMsg('')

    const payloadToSend: FormSubmissionPayload = {
      contexts: preservedContexts,
      v17: { ...v17, photoDensity },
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

        // Upload any photos selected before the first save
        const queued: Array<{ file: File; fieldKey?: string; contextKey?: string }> = []
        for (const [fKey, list] of Object.entries(pendingByItem)) {
          for (const item of list) queued.push({ file: item.file, fieldKey: fKey, contextKey: 'default' })
        }
        for (const item of pendingGeneral) queued.push({ file: item.file })

        for (let i = 0; i < queued.length; i++) {
          const item = queued[i]!
          setUploadProgress(`جارٍ رفع الصورة ${i + 1} من ${queued.length}…`)
          try {
            await uploadAttachmentFile({
              projectId: project.id,
              visitId: visitId || undefined,
              formSubmissionId: created.id,
              formFieldKey: item.fieldKey,
              formContextKey: item.contextKey,
              clientRequestId: createRequestId(),
              file: item.file,
            })
          } catch {
            // Keep saved submission intact even if an individual photo fails
          }
        }
        setPendingByItem({})
        setPendingGeneral([])
        clearFormDraft(draftKey)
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
        setHasUnsavedLocal(false)
        setHasEdited(false)
        setLastSavedAt(updated.updatedAt)
        setSavedMsg(
          targetStatus === 'completed'
            ? 'تم اعتماد الاستمارة كمكتملة وحفظها بنجاح.'
            : 'تم حفظ المسودة بنجاح.',
        )
        onRefresh()
      }
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setSaving(false)
      setUploadProgress('')
    }
  }

  async function handleArchiveSubmission() {
    if (!submission || !canEdit) return
    if (!window.confirm('هل تريد أرشفة هذه الاستمارة وإخفاءها من القائمة النشطة؟')) return
    setArchiving(true)
    setError('')
    try {
      await api(
        `projects/${encodeURIComponent(project.id)}/forms/submissions/${encodeURIComponent(submission.id)}`,
        'DELETE',
      )
      clearFormDraft(draftKey)
      void navigate(`${base}/forms`, { replace: true })
    } catch (err) {
      setError(errorMessage(err))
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

  const currentStatus: FormSubmissionStatus | 'new' = submission?.status ?? 'new'

  return (
    <div className="fe-page">
      {/* Hidden shared file input for item photo uploads */}
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        multiple
        className="sr-only"
        aria-hidden="true"
        tabIndex={-1}
        onChange={(e) => void handleFilesPicked(e.target.files)}
      />

      {/* Sticky Unified Top Workspace Toolbar (excluded from print) */}
      <header className="fe-toolbar-card no-print">
        <div className="fe-toolbar-top">
          <div className="fe-toolbar-identity">
            <div className="fe-toolbar-title-row">
              <h1 className="fe-toolbar-title">
                <span className="fe-toolbar-code" dir="ltr">{form.code}</span>
                <span aria-hidden="true"> — </span>
                <span>{form.title}</span>
              </h1>
            </div>
            <div className="fe-toolbar-pills">
              <span className="fe-pill fe-pill--stage">
                المرحلة {formatNumber(form.portalStage)}: {form.portalStageName}
              </span>
              <span className="fe-pill fe-pill--weight">
                الوزن الهندسي: {formatWeightPercent(form.weight)}
              </span>
              <span className={`fe-pill ${progress.percent === 100 ? 'fe-pill--done' : 'fe-pill--progress'}`}>
                {formatNumber(progress.completedItems)} / {formatNumber(progress.totalItems)}{' '}
                {form.layout === 'zone_matrix' ? 'منطقة منجزة' : 'بند منجز'} ({formatNumber(progress.percent)}%)
              </span>
              {currentStatus === 'completed' && (
                <span className="fe-pill fe-pill--done">مكتملة ومعتمدة</span>
              )}
              {currentStatus === 'draft' && (
                <span className="fe-pill fe-pill--amber">مسودة محفوظة</span>
              )}
              <SaveStatusBadge
                dirty={isDirty}
                saving={saving}
                lastSavedAt={lastSavedAt}
                isSavedRecord={Boolean(submission)}
              />
            </div>
          </div>

          <div className="fe-toolbar-actions">
            {canEdit && (
              <>
                <button
                  type="button"
                  className="fe-btn fe-btn--outline"
                  disabled={saving}
                  onClick={() => void saveSubmission('draft')}
                >
                  {saving ? 'جارٍ الحفظ…' : 'حفظ المسودة'}
                </button>
                <button
                  type="button"
                  className="fe-btn fe-btn--primary"
                  disabled={saving}
                  onClick={() => void saveSubmission('completed')}
                >
                  <Icon name="check" />
                  اعتماد كمكتملة
                </button>
              </>
            )}
            <button
              type="button"
              className="fe-btn fe-btn--emerald-dark"
              onClick={handlePrintPdf}
            >
              <Icon name="clipboard" />
              تصدير / طباعة PDF
            </button>
          </div>
        </div>

        {/* Second Row: Mode Switcher + Photo Density Switcher + Meta Toggle */}
        <div className="fe-toolbar-bottom">
          <div className="fe-segmented" role="tablist" aria-label="وضع عرض الاستمارة">
            <button
              type="button"
              role="tab"
              className={`fe-segmented-btn${viewMode === 'edit' ? ' is-active' : ''}`}
              aria-selected={viewMode === 'edit'}
              onClick={() => setViewMode('edit')}
            >
              تعبئة الاستمارة في النظام
            </button>
            <button
              type="button"
              role="tab"
              className={`fe-segmented-btn${viewMode === 'pdf' ? ' is-active' : ''}`}
              aria-selected={viewMode === 'pdf'}
              onClick={() => setViewMode('pdf')}
            >
              معاينة وتصدير PDF الرسمي (A4)
            </button>
          </div>

          <div className="fe-density-group" aria-label="كثافة ملحق الصور في ملف PDF">
            <span className="fe-density-label">ملحق الصور في PDF:</span>
            <div className="fe-density-pills">
              <button
                type="button"
                className={`fe-density-btn${photoDensity === 12 ? ' is-active' : ''}`}
                aria-pressed={photoDensity === 12}
                onClick={() => {
                  setPhotoDensity(12)
                  if (canEdit) markDirty()
                }}
              >
                12 صورة/صفحة (3×4)
              </button>
              <button
                type="button"
                className={`fe-density-btn${photoDensity === 16 ? ' is-active' : ''}`}
                aria-pressed={photoDensity === 16}
                onClick={() => {
                  setPhotoDensity(16)
                  if (canEdit) markDirty()
                }}
              >
                16 صورة/صفحة (4×4)
              </button>
            </div>
          </div>

          <div className="fe-toolbar-extras">
            {viewMode === 'pdf' && (
              <label className="fe-blank-toggle">
                <input
                  type="checkbox"
                  checked={blankPrintMode}
                  onChange={(e) => setBlankPrintMode(e.target.checked)}
                />
                <span>نسخة فارغة للطباعة</span>
              </label>
            )}
            <button
              type="button"
              className="fe-btn fe-btn--subtle"
              aria-expanded={showMetaDrawer}
              onClick={() => setShowMetaDrawer((v) => !v)}
            >
              بيانات الترويسة {showMetaDrawer ? '▲' : '▼'}
            </button>
            <Link className="fe-btn fe-btn--subtle" to={`${base}/forms`}>
              العودة للفهرس
            </Link>
          </div>
        </div>

        {/* Collapsible Header Metadata Fields */}
        {showMetaDrawer && (
          <div className="fe-meta-drawer">
            <div className="fe-meta-grid">
              <label className="fe-field">
                <span>تاريخ الزيارة</span>
                <input
                  type="date"
                  value={v17.visitDate ?? ''}
                  disabled={!canEdit}
                  onChange={(e) => {
                    setV17((p) => ({ ...p, visitDate: e.target.value }))
                    markDirty()
                  }}
                />
              </label>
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
                  value={v17.supervisorName ?? ''}
                  disabled={!canEdit}
                  onChange={(e) => {
                    setV17((p) => ({ ...p, supervisorName: e.target.value }))
                    markDirty()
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

      {/* Main Content: Either Interactive Editor OR Official A4 PDF Preview */}
      {viewMode === 'pdf' ? (
        <FormOfficialPdfView
          project={project}
          form={form}
          v17={v17}
          stageStartDate={stageStartDate}
          stageEndDate={stageEndDate}
          generalNotes={generalNotes}
          allPhotos={allPhotos}
          byItemNumber={byItemNumber}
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
                const cells = v17.matrices?.[String(matrix.matrixIndex)]?.cells ?? {}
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

              {/* Fixed Notes for F22 */}
              {form.fixedNotes && form.fixedNotes.length > 0 && (
                <section className="fe-section-card">
                  <div className="fe-section-head">
                    <h2 className="fe-section-title">الملاحظات الثابتة المعتمدة للاستمارة</h2>
                    <span className="fe-section-count">{formatNumber(form.fixedNotes.length)} ملاحظات</span>
                  </div>
                  <div className="fe-fixed-notes-list">
                    {form.fixedNotes.map((note, idx) => {
                      const isChecked = Boolean(v17.fixedNotesChecked?.[idx])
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
                      const itemData = v17.items?.[String(item.number)] ?? { checked: false, note: '' }
                      const itemPhotos = byItemNumber.get(item.number) ?? []
                      const isExpanded = expandedPhotoItem === item.number
                      const isUploadingThis = uploadingItemNum === item.number

                      return (
                        <V17ItemCard
                          key={item.number}
                          item={item}
                          data={itemData}
                          photos={itemPhotos}
                          canEdit={canEdit}
                          isPhotoTrayOpen={isExpanded}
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
                          onTogglePhotoTray={() =>
                            setExpandedPhotoItem((prev) => (prev === item.number ? null : item.number))
                          }
                          onAttachPhoto={() => triggerPhotoPicker(item.number)}
                          onPreviewPhoto={setLightboxPhoto}
                          onDeletePhoto={(p) => void handleDeleteAttachment(p)}
                        />
                      )
                    })}
                  </div>
                </section>
              ))}
            </div>
          )}

          {/* General Notes & General Photos Section */}
          <section className="fe-section-card">
            <div className="fe-section-head">
              <h2 className="fe-section-title">ملاحظات عامة وتوثيق مصوّر إضافي</h2>
              {canEdit && (
                <button
                  type="button"
                  className="fe-photo-btn"
                  onClick={() => triggerPhotoPicker('general')}
                >
                  <Icon name="camera" />
                  <span>+ صورة عامة</span>
                </button>
              )}
            </div>
            <div className="fe-general-body">
              <textarea
                className="fe-general-textarea"
                rows={3}
                placeholder="أضف أي ملاحظات عامة أو توصيات هندسية على مستوى الاستمارة بالكامل…"
                disabled={!canEdit}
                value={generalNotes}
                onChange={(e) => {
                  setGeneralNotes(e.target.value)
                  markDirty()
                }}
              />
              {allPhotos.length > 0 && (
                <div className="fe-all-photos-bar">
                  <span>
                    إجمالي الصور المرفقة في هذه الاستمارة: <strong>{formatNumber(allPhotos.length)}</strong>{' '}
                    (تظهر مرقّمة <code>ص1</code>..<code>ص{formatNumber(allPhotos.length)}</code> في ملحق PDF)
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

          {/* Electronic Signatures Section (for saved submissions) */}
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

          {/* Bottom Save / Archive Footer */}
          {canEdit && (
            <div className="fe-bottom-bar">
              <div className="fe-bottom-actions">
                <button
                  type="button"
                  className="fe-btn fe-btn--outline"
                  disabled={saving}
                  onClick={() => void saveSubmission('draft')}
                >
                  {saving ? 'جارٍ الحفظ…' : 'حفظ المسودة'}
                </button>
                <button
                  type="button"
                  className="fe-btn fe-btn--primary"
                  disabled={saving}
                  onClick={() => void saveSubmission('completed')}
                >
                  <Icon name="check" />
                  اعتماد كمكتملة
                </button>
              </div>
              {submission && (
                <button
                  type="button"
                  className="fe-btn fe-btn--danger-ghost"
                  disabled={archiving}
                  onClick={() => void handleArchiveSubmission()}
                >
                  {archiving ? 'جارٍ الأرشفة…' : 'أرشفة هذه النسخة'}
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {/* Photo Lightbox Modal */}
      {lightboxPhoto && (
        <div
          className="fe-lightbox"
          role="dialog"
          aria-modal="true"
          aria-label={`معاينة الصورة ${lightboxPhoto.codeLabel}`}
          onClick={() => setLightboxPhoto(null)}
        >
          <div className="fe-lightbox-inner" onClick={(e) => e.stopPropagation()}>
            <div className="fe-lightbox-head">
              <div>
                <span className="pdf-photo-badge-num">{lightboxPhoto.codeLabel}</span>{' '}
                <span className="pdf-photo-badge-item">{lightboxPhoto.itemBadge}</span>{' '}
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
          </div>
        </div>
      )}
    </div>
  )
}

function V17ItemCard({
  item,
  data,
  photos,
  canEdit,
  isPhotoTrayOpen,
  isUploading,
  onToggleChecked,
  onChangeNote,
  onChangeSubfield,
  onAddDay,
  onToggleFixedDay,
  onRemoveDay,
  onTogglePhotoTray,
  onAttachPhoto,
  onPreviewPhoto,
  onDeletePhoto,
}: {
  item: V17FormItem
  data: V17ItemData
  photos: readonly IndexedPdfPhoto[]
  canEdit: boolean
  isPhotoTrayOpen: boolean
  isUploading: boolean
  onToggleChecked: () => void
  onChangeNote: (val: string) => void
  onChangeSubfield: (cellKey: string, val: string) => void
  onAddDay: () => void
  onToggleFixedDay: (dayId: string) => void
  onRemoveDay: (dayId: string) => void
  onTogglePhotoTray: () => void
  onAttachPhoto: () => void
  onPreviewPhoto: (photo: IndexedPdfPhoto) => void
  onDeletePhoto: (photo: IndexedPdfPhoto) => void
}) {
  const isFixedDays = item.itemType === 'multi_day' && Boolean(item.dayLabels && item.dayLabels.length > 0)
  const multiSummary = item.itemType === 'multi_day' ? getMultiDaySummary(item, data) : null

  return (
    <article className={`fe-item-row${data.checked ? ' is-checked' : ''}`}>
      {/* Header Row: Number + Verbatim Text on Right | Photo Button + Checkbox on Left */}
      <div className="fe-item-head">
        <div className="fe-item-title-wrap">
          <span className="fe-item-num">{formatNumber(item.number)}</span>
          <h3 className="fe-item-text">{item.text}</h3>
        </div>

        <div className="fe-item-controls">
          <button
            type="button"
            className={`fe-photo-btn${photos.length > 0 ? ' has-photos' : ''}`}
            disabled={!canEdit && photos.length === 0}
            onClick={() => {
              if (photos.length > 0 || !canEdit) onTogglePhotoTray()
              else onAttachPhoto()
            }}
            aria-label={`صور البند ${item.number}`}
          >
            <Icon name="camera" />
            <span>
              {isUploading
                ? 'جارٍ الرفع…'
                : photos.length > 0
                  ? `+ صورة • ${formatNumber(photos.length)}`
                  : '+ صورة'}
            </span>
          </button>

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
      </div>

      {/* Multi-Day Tracker Box (Fixed dayLabels OR Flexible + تسجيل يوم) */}
      {item.itemType === 'multi_day' && multiSummary && (
        <div className="fe-multiday-box">
          <div className="fe-multiday-top">
            <span className={`fe-multiday-status fe-multiday-status--${multiSummary.tone}`}>
              {multiSummary.statusText}
            </span>

            {canEdit && (
              <div className="fe-multiday-actions">
                <button
                  type="button"
                  className="fe-day-add-btn"
                  onClick={onAddDay}
                >
                  + تسجيل يوم
                </button>
                <button
                  type="button"
                  className={`fe-day-complete-btn${data.checked ? ' is-done' : ''}`}
                  aria-pressed={data.checked}
                  onClick={onToggleChecked}
                >
                  {data.checked ? '✓ تم اعتماد الاكتمال' : 'اعتماد الاكتمال'}
                </button>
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
          values={data.subfields ?? {}}
          canEdit={canEdit}
          onChange={onChangeSubfield}
        />
      )}

      {/* Inline Notes Textarea (auto-wrapping, max 300 chars) */}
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

      {/* Expandable Item Photo Tray */}
      {(isPhotoTrayOpen || photos.length > 0) && isPhotoTrayOpen && (
        <div className="fe-photo-tray">
          <div className="fe-photo-tray-head">
            <span>صور البند ({formatNumber(photos.length)})</span>
            {canEdit && (
              <button type="button" className="fe-btn fe-btn--subtle" onClick={onAttachPhoto}>
                <Icon name="camera" /> إضافة صور أخرى
              </button>
            )}
          </div>
          {photos.length > 0 ? (
            <div className="fe-photo-thumbs">
              {photos.map((photo) => (
                <div key={photo.photoIndex} className="fe-photo-thumb">
                  <button
                    type="button"
                    className="fe-photo-thumb-btn"
                    onClick={() => onPreviewPhoto(photo)}
                    title={`معاينة ${photo.codeLabel}`}
                  >
                    <img src={photo.imageUrl} alt={photo.caption} />
                    <span className="fe-photo-thumb-badge">{photo.codeLabel}</span>
                  </button>
                  {canEdit && (
                    <button
                      type="button"
                      className="fe-photo-thumb-del"
                      aria-label={`حذف ${photo.codeLabel}`}
                      onClick={() => onDeletePhoto(photo)}
                    >
                      ×
                    </button>
                  )}
                </div>
              ))}
            </div>
          ) : (
            <p className="fe-photo-tray-empty">لا توجد صور مرفقة لهذا البند بعد.</p>
          )}
        </div>
      )}
    </article>
  )
}

function V17SubfieldsEditor({
  item,
  values,
  canEdit,
  onChange,
}: {
  item: V17FormItem
  values: Readonly<Record<string, string>>
  canEdit: boolean
  onChange: (cellKey: string, val: string) => void
}) {
  const cols = item.columns ?? []

  // Variant A: subRows table (e.g., F02 #13, F03 #22)
  if (item.subRows && item.subRows.length > 0) {
    return (
      <div className="fe-subtable-scroll">
        <table className="fe-subtable">
          <thead>
            <tr>
              <th className="fe-subtable-corner">العنصر</th>
              {cols.map((col, ci) => (
                <th key={ci}>{col}</th>
              ))}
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
    )
  }

  // Variant B: multi-row entry table (e.g., F02 #1 أبعاد البيارة, F03 #1 أبعاد الخزان)
  if (item.entryRows && item.entryRows > 0) {
    return (
      <div className="fe-subtable-scroll">
        <table className="fe-subtable">
          <thead>
            <tr>
              {cols.map((col, ci) => (
                <th key={ci}>{col}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {Array.from({ length: item.entryRows }, (_, ri) => (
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
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    )
  }

  // Variant C: clean horizontal grid of labeled cards (matching image.png items 14-17)
  return (
    <div className="fe-subcards-grid">
      {cols.map((col, ci) => {
        const key = `r0_c${ci}`
        const cellVal = values[key] ?? ''
        return (
          <label key={ci} className="fe-subcard">
            <span className="fe-subcard-label">{col}</span>
            <div className="fe-field-count-wrap">
              <input
                type="text"
                maxLength={SUBFIELD_MAX}
                className="fe-subcard-input"
                placeholder="أدخل القيمة…"
                disabled={!canEdit}
                value={cellVal}
                onChange={(e) => onChange(key, e.target.value.slice(0, SUBFIELD_MAX))}
              />
              <CharCounter value={cellVal} max={SUBFIELD_MAX} />
            </div>
          </label>
        )
      })}
    </div>
  )
}
