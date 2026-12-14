// Redesigned Daily Follow-Up page:
// - Compact 4-item summary card (Mosque, Project, Supervisor, Visit Date)
// - Clear Arabic field sequence with live character counters (0 / 500)
// - Immediate photo capture & selection with thumbnails BEFORE saving (auto-uploads on Save with live progress)
// - Unified bottom action bar (Save Daily Follow-Up, Attach Photos, Reset)
// - Strictly NO "تحديد الكل: مطابق" button (reserved for the 41 Engineering Forms only).
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router'
import type {
  AttachmentRecord,
  ObservationCategory,
  ObservationRecord,
  ObservationStatus,
  VisitRecord,
} from '../../../../shared/field'
import type { Person, ProjectRecord } from '../../../../shared/projects'
import { EmptyState } from '../../../shared/components/EmptyState'
import { Icon } from '../../../shared/components/Icon'
import { SaveStatusBadge } from '../../../shared/components/SaveStatusBadge'
import { api, errorMessage, uploadAttachmentFile } from '../../../shared/lib/api'
import { formatSaudiDateTime, fromRiyadhInputValue, toRiyadhInputValue } from '../../../shared/lib/formatDateTime'
import { formatNumber } from '../../../shared/lib/formatNumber'
import { useUnsavedChangesGuard } from '../../../shared/lib/unsavedGuard'
import { copyTextToClipboard, formatVisitWhatsAppSummary } from '../../../shared/lib/whatsappSummary'
import { ObservationItemCard } from '../components/ObservationItemCard'
import { PendingPhotoPicker } from '../components/PendingPhotoPicker'
import { PhotoAttachments } from '../components/PhotoAttachments'
import { createRequestId, observationStatusLabels } from '../domain/observationStatus'
import { clearDraft, loadDraft, saveDraft } from '../lib/drafts'

const WORK_DESC_MAX = 500
const NOTES_MAX = 1000

interface VisitDraft {
  occurredAtLocal: string
  followUpActions: string
  notes: string
  clientRequestId: string
  firstItemDescription?: string
  firstItemLocation?: string
  firstItemStatus?: ObservationStatus
  firstItemNotes?: string
  firstItemRequestId?: string
}

interface NewItemDraft {
  description: string
  location: string
  status: ObservationStatus
  categoryCode: string
  notes: string
  clientRequestId: string
}

interface FailedUpload {
  id: string
  visitId: string
  observationId?: string
  file: File
  error: string
}

export function DailyFollowUpPage({
  project,
  user,
  visits,
  categories,
  activeVisitId,
  onRefresh,
}: {
  project: ProjectRecord
  user: Person
  visits: readonly VisitRecord[]
  categories: readonly ObservationCategory[]
  activeVisitId?: string
  onRefresh: () => void
}) {
  const navigate = useNavigate()
  const activeVisit = activeVisitId ? visits.find((v) => v.id === activeVisitId) : undefined
  const visitDraftKey = `visit:${user.id}:${project.id}:${activeVisit?.id ?? 'new'}`
  const itemDraftKey = `item:${user.id}:${project.id}:${activeVisit?.id ?? 'none'}`

  useEffect(() => {
    document.title = `المتابعة اليومية — ${project.name} | مساجد`
  }, [project.name])

  const initialVisitDraft = (): VisitDraft => {
    const stored = loadDraft<VisitDraft>(visitDraftKey)
    if (stored) return stored
    return {
      occurredAtLocal: toRiyadhInputValue(activeVisit?.occurredAt),
      followUpActions: activeVisit?.followUpActions ?? '',
      notes: activeVisit?.notes ?? '',
      clientRequestId: createRequestId(),
      firstItemDescription: '',
      firstItemLocation: '',
      firstItemStatus: 'in_progress',
      firstItemNotes: '',
      firstItemRequestId: createRequestId(),
    }
  }

  const initialItemDraft = (): NewItemDraft => {
    const stored = loadDraft<NewItemDraft>(itemDraftKey)
    if (stored) return stored
    return {
      description: '',
      location: '',
      status: 'in_progress',
      categoryCode: categories.some((c) => c.code === 'followup') ? 'followup' : '',
      notes: '',
      clientRequestId: createRequestId(),
    }
  }

  const [visitDraft, setVisitDraft] = useState<VisitDraft>(initialVisitDraft)
  const [hasUnsavedVisitDraft, setHasUnsavedVisitDraft] = useState<boolean>(() => Boolean(loadDraft<VisitDraft>(visitDraftKey)))
  const [lastSavedAt, setLastSavedAt] = useState<string | null>(() => activeVisit?.updatedAt ?? activeVisit?.createdAt ?? null)
  const [visitPendingFiles, setVisitPendingFiles] = useState<File[]>([])
  const [savingVisit, setSavingVisit] = useState(false)
  const [uploadProgressText, setUploadProgressText] = useState('')
  const [visitError, setVisitError] = useState('')
  const [visitNotice, setVisitNotice] = useState('')

  const [itemDraft, setItemDraft] = useState<NewItemDraft>(initialItemDraft)
  const [hasItemDraft, setHasItemDraft] = useState<boolean>(() => Boolean(loadDraft<NewItemDraft>(itemDraftKey)))
  const [pendingItemFiles, setPendingItemFiles] = useState<File[]>([])
  const [savingItem, setSavingItem] = useState(false)
  const [itemUploadProgress, setItemUploadProgress] = useState('')
  const [itemError, setItemError] = useState('')
  const [failedUploads, setFailedUploads] = useState<FailedUpload[]>([])

  const visitGalleryRef = useRef<HTMLInputElement>(null)
  const visitCameraRef = useRef<HTMLInputElement>(null)

  const isFormDirty =
    (activeVisit ? activeVisit.canEdit : project.assigned)
    && (hasUnsavedVisitDraft || visitPendingFiles.length > 0 || hasItemDraft || pendingItemFiles.length > 0)

  useUnsavedChangesGuard(
    isFormDirty,
    'لديك بيانات متابعة يومية أو صور غير محفوظة. هل تريد المغادرة وتجاهل التعديلات؟',
  )

  function updateVisitDraft(patch: Partial<VisitDraft>) {
    setVisitDraft((prev) => {
      const next = { ...prev, ...patch }
      saveDraft(visitDraftKey, next)
      return next
    })
    setHasUnsavedVisitDraft(true)
    setVisitNotice('')
  }

  function updateItemDraft(patch: Partial<NewItemDraft>) {
    setItemDraft((prev) => {
      const next = { ...prev, ...patch }
      saveDraft(itemDraftKey, next)
      return next
    })
    setHasItemDraft(true)
  }

  function resetVisitForm() {
    clearDraft(visitDraftKey)
    setHasUnsavedVisitDraft(false)
    setVisitPendingFiles([])
    setVisitError('')
    setVisitNotice('')
    setVisitDraft({
      occurredAtLocal: toRiyadhInputValue(activeVisit?.occurredAt),
      followUpActions: activeVisit?.followUpActions ?? '',
      notes: activeVisit?.notes ?? '',
      clientRequestId: createRequestId(),
      firstItemDescription: '',
      firstItemLocation: '',
      firstItemStatus: 'in_progress',
      firstItemNotes: '',
      firstItemRequestId: createRequestId(),
    })
  }

  async function saveVisit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (savingVisit) return
    const occurredAt = fromRiyadhInputValue(visitDraft.occurredAtLocal)
    if (!occurredAt) {
      setVisitError('اختر تاريخ ووقت الزيارة بصيغة صحيحة قبل الحفظ.')
      return
    }
    setSavingVisit(true)
    setVisitError('')
    setVisitNotice('')
    setUploadProgressText('')
    try {
      if (activeVisit) {
        await api<VisitRecord>(
          `projects/${encodeURIComponent(project.id)}/visits/${encodeURIComponent(activeVisit.id)}`,
          'PATCH',
          {
            occurredAt,
            followUpActions: visitDraft.followUpActions,
            notes: visitDraft.notes,
          },
        )
        const filesToUpload = [...visitPendingFiles]
        const newFailures: FailedUpload[] = []
        for (let i = 0; i < filesToUpload.length; i++) {
          const file = filesToUpload[i]!
          setUploadProgressText(`جارٍ رفع الصورة ${i + 1} من ${filesToUpload.length}…`)
          const reqId = createRequestId()
          try {
            await uploadAttachmentFile<AttachmentRecord>({
              projectId: project.id,
              visitId: activeVisit.id,
              clientRequestId: reqId,
              file,
            })
          } catch (err) {
            newFailures.push({ id: reqId, visitId: activeVisit.id, file, error: errorMessage(err) })
          }
        }
        setVisitPendingFiles([])
        if (newFailures.length > 0) setFailedUploads((prev) => [...prev, ...newFailures])
        clearDraft(visitDraftKey)
        setHasUnsavedVisitDraft(false)
        setLastSavedAt(new Date().toISOString())
        setVisitNotice(
          newFailures.length > 0
            ? 'تم حفظ المتابعة، وتعذّر رفع بعض الصور — يمكنك إعادة المحاولة أدناه دون فقدان النص.'
            : 'تم حفظ تحديثات المتابعة اليومية في النظام.',
        )
        onRefresh()
      } else {
        const created = await api<VisitRecord>(
          `projects/${encodeURIComponent(project.id)}/visits`,
          'POST',
          {
            occurredAt,
            followUpActions: visitDraft.followUpActions,
            notes: visitDraft.notes,
            clientRequestId: visitDraft.clientRequestId,
          },
        )
        let firstObservationId: string | undefined
        if (visitDraft.firstItemDescription?.trim()) {
          const createdObs = await api<ObservationRecord>(
            `projects/${encodeURIComponent(project.id)}/observations`,
            'POST',
            {
              visitId: created.id,
              description: visitDraft.firstItemDescription.trim(),
              location: visitDraft.firstItemLocation?.trim() || null,
              status: visitDraft.firstItemStatus ?? 'in_progress',
              notes: visitDraft.firstItemNotes?.trim() || '',
              categoryCode: categories.some((c) => c.code === 'followup') ? 'followup' : null,
              clientRequestId: visitDraft.firstItemRequestId ?? createRequestId(),
            },
          )
          firstObservationId = createdObs.id
        }

        // Automatically upload any photos picked before saving!
        const filesToUpload = [...visitPendingFiles]
        const newFailures: FailedUpload[] = []
        for (let i = 0; i < filesToUpload.length; i++) {
          const file = filesToUpload[i]!
          setUploadProgressText(`جارٍ رفع الصورة ${i + 1} من ${filesToUpload.length}…`)
          const reqId = createRequestId()
          try {
            await uploadAttachmentFile<AttachmentRecord>({
              projectId: project.id,
              visitId: created.id,
              observationId: firstObservationId,
              clientRequestId: reqId,
              file,
            })
          } catch (err) {
            newFailures.push({
              id: reqId,
              visitId: created.id,
              observationId: firstObservationId,
              file,
              error: errorMessage(err),
            })
          }
        }
        setVisitPendingFiles([])
        if (newFailures.length > 0) setFailedUploads((prev) => [...prev, ...newFailures])
        clearDraft(visitDraftKey)
        setHasUnsavedVisitDraft(false)
        setLastSavedAt(new Date().toISOString())
        navigate(`/projects/${encodeURIComponent(project.id)}/daily-followup/${encodeURIComponent(created.id)}`, { replace: true })
        onRefresh()
      }
    } catch (err) {
      setVisitError(errorMessage(err))
    } finally {
      setSavingVisit(false)
      setUploadProgressText('')
    }
  }

  async function saveNewItem(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!activeVisit || savingItem) return
    if (!itemDraft.description.trim()) {
      setItemError('أدخل تفاصيل الأعمال التي تمت متابعتها قبل الحفظ.')
      return
    }
    setSavingItem(true)
    setItemError('')
    setItemUploadProgress('')
    try {
      const created = await api<ObservationRecord>(
        `projects/${encodeURIComponent(project.id)}/observations`,
        'POST',
        {
          visitId: activeVisit.id,
          description: itemDraft.description.trim(),
          location: itemDraft.location.trim() || null,
          status: itemDraft.status,
          categoryCode: itemDraft.categoryCode || null,
          notes: itemDraft.notes.trim(),
          clientRequestId: itemDraft.clientRequestId,
        },
      )

      const filesToUpload = [...pendingItemFiles]
      clearDraft(itemDraftKey)
      setHasItemDraft(false)
      setItemDraft({
        description: '',
        location: '',
        status: 'in_progress',
        categoryCode: categories.some((c) => c.code === 'followup') ? 'followup' : '',
        notes: '',
        clientRequestId: createRequestId(),
      })
      setPendingItemFiles([])

      const newFailures: FailedUpload[] = []
      for (let i = 0; i < filesToUpload.length; i++) {
        const file = filesToUpload[i]!
        setItemUploadProgress(`جارٍ رفع الصورة ${i + 1} من ${filesToUpload.length}…`)
        const reqId = createRequestId()
        try {
          await uploadAttachmentFile<AttachmentRecord>({
            projectId: project.id,
            visitId: activeVisit.id,
            observationId: created.id,
            clientRequestId: reqId,
            file,
          })
        } catch (err) {
          newFailures.push({ id: reqId, visitId: activeVisit.id, observationId: created.id, file, error: errorMessage(err) })
        }
      }
      if (newFailures.length > 0) setFailedUploads((prev) => [...prev, ...newFailures])
      setLastSavedAt(new Date().toISOString())
      onRefresh()
    } catch (err) {
      setItemError(errorMessage(err))
    } finally {
      setSavingItem(false)
      setItemUploadProgress('')
    }
  }

  async function retryFailedUpload(failed: FailedUpload) {
    try {
      await uploadAttachmentFile<AttachmentRecord>({
        projectId: project.id,
        visitId: failed.visitId,
        observationId: failed.observationId,
        clientRequestId: failed.id,
        file: failed.file,
      })
      setFailedUploads((prev) => prev.filter((item) => item.id !== failed.id))
      onRefresh()
    } catch (err) {
      setFailedUploads((prev) =>
        prev.map((item) => (item.id === failed.id ? { ...item, error: errorMessage(err) } : item)),
      )
    }
  }

  const base = `/projects/${encodeURIComponent(project.id)}`
  const canCreateOrEditVisit = activeVisit ? activeVisit.canEdit : project.assigned
  const visitDisplayDate = activeVisit
    ? formatSaudiDateTime(activeVisit.occurredAt)
    : fromRiyadhInputValue(visitDraft.occurredAtLocal)
      ? formatSaudiDateTime(fromRiyadhInputValue(visitDraft.occurredAtLocal))
      : 'الآن'

  const firstDescLen = (visitDraft.firstItemDescription ?? '').length
  const firstNotesLen = (visitDraft.firstItemNotes ?? '').length

  return (
    <div className="field-stack">
      <header className="field-page-header">
        <div>
          <p className="eyebrow">{project.mosqueName} · {project.name}</p>
          <h1>{activeVisit ? 'استكمال استمارة المتابعة اليومية' : 'استمارة المتابعة اليومية'}</h1>
        </div>
        <div className="field-item-badges">
          <SaveStatusBadge
            dirty={isFormDirty}
            saving={savingVisit || savingItem}
            lastSavedAt={lastSavedAt}
            isSavedRecord={Boolean(activeVisit)}
          />
          {activeVisit && project.assigned && (
            <Link className="button-secondary compact-btn" to={`${base}/daily-followup`}>
              بدء متابعة جديدة
            </Link>
          )}
          <Link className="button-secondary compact-btn" to={`${base}/visits`}>
            سجل الزيارات
          </Link>
        </div>
      </header>

      {failedUploads.length > 0 && (
        <ul className="upload-queue" aria-live="polite">
          {failedUploads.map((failed) => (
            <li key={failed.id} className="upload-item upload-item--failed">
              <div className="upload-item-info">
                <strong>تعذّر رفع الصورة: {failed.file.name}</strong>
                <span role="alert">{failed.error}</span>
              </div>
              <div className="upload-item-actions">
                <button type="button" className="button-link" onClick={() => void retryFailedUpload(failed)}>
                  إعادة المحاولة
                </button>
                <button
                  type="button"
                  className="button-secondary"
                  onClick={() => setFailedUploads((prev) => prev.filter((item) => item.id !== failed.id))}
                >
                  تجاهل
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}

      {activeVisitId && !activeVisit ? (
        <EmptyState title="المتابعة غير موجودة">
          <p>تعذّر العثور على سجل المتابعة اليومية المطلوب ضمن هذا المشروع.</p>
          <Link className="button-link" to={`${base}/daily-followup`}>الانتقال إلى المتابعة اليومية</Link>
        </EmptyState>
      ) : (
        <>
          <section className="detail-panel field-stack" aria-labelledby="visit-summary-title">
            <h2 id="visit-summary-title" className="visually-hidden">ملخص وبيانات المتابعة اليومية</h2>

            {/* 4-item clean top summary card */}
            <dl className="summary-strip-4">
              <div><dt>المسجد</dt><dd>{project.mosqueName}</dd></div>
              <div><dt>المشروع</dt><dd>{project.name}</dd></div>
              <div><dt>المشرف</dt><dd>{activeVisit ? activeVisit.createdByName : user.name}</dd></div>
              <div><dt>تاريخ الزيارة</dt><dd>{visitDisplayDate}</dd></div>
            </dl>

            {canCreateOrEditVisit ? (
              <form className="project-form inline-edit-form" onSubmit={saveVisit}>
                <label>
                  تاريخ ووقت الزيارة (بتوقيت السعودية)
                  <input
                    type="datetime-local"
                    dir="ltr"
                    required
                    value={visitDraft.occurredAtLocal}
                    onChange={(e) => updateVisitDraft({ occurredAtLocal: e.target.value })}
                  />
                </label>

                {!activeVisit && (
                  <>
                    <label>
                      <span className="label-head-row">
                        <span>الأعمال التي تمت متابعتها</span>
                        <span className={`char-counter${firstDescLen > WORK_DESC_MAX * 0.9 ? ' char-counter--warn' : ''}`}>
                          {firstDescLen} / {WORK_DESC_MAX}
                        </span>
                      </span>
                      <textarea
                        rows={3}
                        maxLength={WORK_DESC_MAX}
                        value={visitDraft.firstItemDescription ?? ''}
                        onChange={(e) => updateVisitDraft({ firstItemDescription: e.target.value })}
                        placeholder="اكتب وصف الأعمال التي تمت متابعتها اليوم في المسجد…"
                      />
                    </label>

                    <div className="form-grid-2">
                      <label>
                        موقع العمل داخل المسجد (اختياري)
                        <input
                          value={visitDraft.firstItemLocation ?? ''}
                          onChange={(e) => updateVisitDraft({ firstItemLocation: e.target.value })}
                          placeholder="مثال: قاعة الصلاة / دورات المياه / السطح"
                          maxLength={500}
                        />
                      </label>
                      <label>
                        حالة الأعمال
                        <select
                          value={visitDraft.firstItemStatus ?? 'in_progress'}
                          onChange={(e) => updateVisitDraft({ firstItemStatus: e.target.value as ObservationStatus })}
                        >
                          {Object.entries(observationStatusLabels).map(([val, lbl]) => (
                            <option key={val} value={val}>{lbl}</option>
                          ))}
                        </select>
                      </label>
                    </div>

                    <label>
                      <span className="label-head-row">
                        <span>الملاحظات والمشكلات (اختيارية)</span>
                        <span className={`char-counter${firstNotesLen > NOTES_MAX * 0.9 ? ' char-counter--warn' : ''}`}>
                          {firstNotesLen} / {NOTES_MAX}
                        </span>
                      </span>
                      <textarea
                        rows={2}
                        maxLength={NOTES_MAX}
                        value={visitDraft.firstItemNotes ?? ''}
                        onChange={(e) => updateVisitDraft({ firstItemNotes: e.target.value })}
                        placeholder="أي ملاحظات ميدانية أو مشكلات تستدعي المعالجة…"
                      />
                    </label>
                  </>
                )}

                <div className="form-grid-2">
                  <label>
                    الأعمال المطلوبة للمتابعة القادمة (اختيارية)
                    <textarea
                      value={visitDraft.followUpActions}
                      onChange={(e) => updateVisitDraft({ followUpActions: e.target.value })}
                      rows={2}
                      maxLength={10000}
                      placeholder="مثال: توريد قطع غيار ومراجعة المقاول غدًا"
                    />
                  </label>
                  <label>
                    ملاحظات عامة للزيارة (اختيارية)
                    <textarea
                      value={visitDraft.notes}
                      onChange={(e) => updateVisitDraft({ notes: e.target.value })}
                      rows={2}
                      maxLength={10000}
                      placeholder="ملاحظات عامة إضافية حول الزيارة…"
                    />
                  </label>
                </div>

                {/* Immediate photos picked BEFORE saving — rendered with thumbnails and uploaded automatically on Save */}
                <PendingPhotoPicker
                  files={visitPendingFiles}
                  onAdd={(added) => setVisitPendingFiles((prev) => [...prev, ...added])}
                  onRemove={(idx) => setVisitPendingFiles((prev) => prev.filter((_, i) => i !== idx))}
                  label="صور المتابعة اليومية"
                  disabled={savingVisit}
                  hideActionButtons
                  externalGalleryRef={visitGalleryRef}
                  externalCameraRef={visitCameraRef}
                />

                {uploadProgressText && <p className="success-banner" role="status">{uploadProgressText}</p>}
                {visitError && <p role="alert">{visitError}</p>}
                {visitNotice && <p className="success-banner" role="status">{visitNotice}</p>}

                {/* Unified bottom action bar */}
                <div className="followup-action-bar">
                  <div className="followup-action-bar-group">
                    <button type="submit" className="button-link" disabled={savingVisit}>
                      <Icon name="check" />
                      <span>
                        {savingVisit
                          ? (uploadProgressText || 'جارٍ الحفظ…')
                          : activeVisit
                            ? 'حفظ تحديثات المتابعة'
                            : 'حفظ المتابعة اليومية'}
                      </span>
                    </button>
                    <button
                      type="button"
                      className="button-secondary"
                      disabled={savingVisit}
                      onClick={() => visitGalleryRef.current?.click()}
                    >
                      <Icon name="photo" />
                      <span>
                        إرفاق صور{visitPendingFiles.length > 0 ? ` (${formatNumber(visitPendingFiles.length)})` : ''}
                      </span>
                    </button>
                    <button
                      type="button"
                      className="button-secondary"
                      disabled={savingVisit}
                      onClick={() => visitCameraRef.current?.click()}
                    >
                      <Icon name="camera" />
                      <span>التقاط صورة</span>
                    </button>
                  </div>

                  <button
                    type="button"
                    className="button-secondary compact-btn"
                    disabled={savingVisit}
                    onClick={resetVisitForm}
                  >
                    إعادة تعيين
                  </button>
                </div>
              </form>
            ) : (
              <div className="field-stack">
                {activeVisit?.followUpActions && (
                  <p><strong>الأعمال المطلوبة للمتابعة القادمة:</strong> {activeVisit.followUpActions}</p>
                )}
                {activeVisit?.notes && (
                  <p><strong>ملاحظات عامة:</strong> {activeVisit.notes}</p>
                )}
                {!project.assigned && (
                  <p className="view-description">أنت تستعرض هذا المشروع للقراءة فقط، ولا يمكنك إضافة أو تعديل المتابعات اليومية.</p>
                )}
              </div>
            )}

            {activeVisit && (
              <div className="field-stack" style={{ marginBlockStart: '12px' }}>
                <h3>صور عامة للزيارة</h3>
                <PhotoAttachments
                  projectId={project.id}
                  visitId={activeVisit.id}
                  attachments={activeVisit.attachments}
                  canEdit={activeVisit.canEdit}
                  label="صور عامة للزيارة"
                  onChanged={onRefresh}
                />
              </div>
            )}
          </section>

          {activeVisit && (
            <section className="detail-panel field-stack" aria-labelledby="visit-items-title">
              <div className="field-item-head">
                <h2 id="visit-items-title">بنود المتابعة في هذه الزيارة ({formatNumber(activeVisit.observations.length)})</h2>
                {hasItemDraft && <span className="status-pill status-pill--draft"><Icon name="clock" />مسودة بند محلية</span>}
              </div>

              {project.assigned && (
                <form className="project-form inline-edit-form" onSubmit={saveNewItem}>
                  <h3>إضافة بند متابعة جديد</h3>
                  <label>
                    <span className="label-head-row">
                      <span>الأعمال التي تمت متابعتها</span>
                      <span className={`char-counter${itemDraft.description.length > WORK_DESC_MAX * 0.9 ? ' char-counter--warn' : ''}`}>
                        {itemDraft.description.length} / {WORK_DESC_MAX}
                      </span>
                    </span>
                    <textarea
                      required
                      rows={2}
                      maxLength={WORK_DESC_MAX}
                      value={itemDraft.description}
                      onChange={(e) => updateItemDraft({ description: e.target.value })}
                      placeholder="اكتب البند أو العمل الذي تمت متابعته…"
                    />
                  </label>
                  <div className="form-grid-2">
                    <label>
                      موقع العمل داخل المسجد (اختياري)
                      <input
                        maxLength={500}
                        value={itemDraft.location}
                        onChange={(e) => updateItemDraft({ location: e.target.value })}
                        placeholder="مثال: المدخل الشمالي / السطح"
                      />
                    </label>
                    <label>
                      حالة الأعمال
                      <select
                        value={itemDraft.status}
                        onChange={(e) => updateItemDraft({ status: e.target.value as ObservationStatus })}
                      >
                        {Object.entries(observationStatusLabels).map(([val, lbl]) => (
                          <option key={val} value={val}>{lbl}</option>
                        ))}
                      </select>
                    </label>
                  </div>
                  <div className="form-grid-2">
                    <label>
                      التصنيف (اختياري)
                      <select
                        value={itemDraft.categoryCode}
                        onChange={(e) => updateItemDraft({ categoryCode: e.target.value })}
                      >
                        <option value="">بدون تصنيف</option>
                        {categories.map((cat) => (
                          <option key={cat.code} value={cat.code}>{cat.label}</option>
                        ))}
                      </select>
                    </label>
                    <label>
                      <span className="label-head-row">
                        <span>الملاحظات والمشكلات (اختيارية)</span>
                        <span className="char-counter">{itemDraft.notes.length} / {NOTES_MAX}</span>
                      </span>
                      <textarea
                        rows={2}
                        maxLength={NOTES_MAX}
                        value={itemDraft.notes}
                        onChange={(e) => updateItemDraft({ notes: e.target.value })}
                      />
                    </label>
                  </div>

                  <PendingPhotoPicker
                    files={pendingItemFiles}
                    onAdd={(added) => setPendingItemFiles((prev) => [...prev, ...added])}
                    onRemove={(idx) => setPendingItemFiles((prev) => prev.filter((_, i) => i !== idx))}
                    label="صور البند الجديد"
                    disabled={savingItem}
                  />

                  {itemUploadProgress && <p className="success-banner" role="status">{itemUploadProgress}</p>}
                  {itemError && <p role="alert">{itemError}</p>}
                  <div className="form-actions">
                    <button className="button-link" disabled={savingItem}>
                      {savingItem ? (itemUploadProgress || 'جارٍ إضافة البند…') : 'إضافة البند للمتابعة'}
                    </button>
                  </div>
                </form>
              )}

              {activeVisit.observations.length > 0 ? (
                <div className="field-stack">
                  {activeVisit.observations.map((obs) => (
                    <ObservationItemCard
                      key={obs.id}
                      item={obs}
                      categories={categories}
                      onChanged={onRefresh}
                    />
                  ))}
                </div>
              ) : (
                <p className="view-description">لا توجد بنود مضافة لهذه الزيارة بعد.</p>
              )}
            </section>
          )}
        </>
      )}

      <section className="detail-panel field-stack" aria-labelledby="previous-followups-title">
        <h2 id="previous-followups-title">المتابعات اليومية السابقة ({formatNumber(visits.length)})</h2>
        {visits.length > 0 ? (
          <div className="field-stack">
            {visits.map((visit) => {
              const photoCount = visit.attachments.length + visit.observations.reduce((sum, o) => sum + o.attachments.length, 0)
              return (
                <article key={visit.id} className="visit-card">
                  <div className="visit-card-head">
                    <div>
                      <strong>{formatSaudiDateTime(visit.occurredAt)}</strong>
                      <p className="field-label">المشرف: {visit.createdByName}</p>
                    </div>
                    <div className="visit-counts">
                      <span className="meta-chip">{formatNumber(visit.observations.length)} بنود</span>
                      <span className="meta-chip">{formatNumber(photoCount)} صور</span>
                    </div>
                  </div>
                  {visit.followUpActions && <p><strong>للمتابعة القادمة:</strong> {visit.followUpActions}</p>}
                  {visit.notes && <p className="field-item-notes">{visit.notes}</p>}
                  <div className="form-actions">
                    <Link className="button-secondary compact-btn" to={`${base}/daily-followup/${encodeURIComponent(visit.id)}`}>
                      {visit.canEdit ? 'استكمال / تعديل المتابعة' : 'عرض المتابعة'}
                    </Link>
                    <button
                      type="button"
                      className="button-secondary compact-btn"
                      onClick={async () => {
                        const ok = await copyTextToClipboard(formatVisitWhatsAppSummary(project, visit))
                        if (ok) setVisitNotice('تم نسخ الملخص للواتساب')
                      }}
                    >
                      <Icon name="copy" />
                      <span>نسخ للواتساب</span>
                    </button>
                  </div>
                </article>
              )
            })}
          </div>
        ) : (
          <EmptyState title="لا توجد متابعات يومية مسجلة بعد">
            <p>ابدأ بتسجيل أول متابعة يومية من النموذج أعلاه.</p>
          </EmptyState>
        )}
      </section>
    </div>
  )
}
