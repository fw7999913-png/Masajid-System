import { useEffect, useState, type FormEvent } from 'react'
import { Link, useSearchParams } from 'react-router'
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
import { formatSaudiDateTime } from '../../../shared/lib/formatDateTime'
import { formatNumber } from '../../../shared/lib/formatNumber'
import { useUnsavedChangesGuard } from '../../../shared/lib/unsavedGuard'
import { ObservationItemCard } from '../components/ObservationItemCard'
import { PendingPhotoPicker } from '../components/PendingPhotoPicker'
import { createRequestId, observationStatusLabels } from '../domain/observationStatus'
import { clearDraft, loadDraft, saveDraft } from '../lib/drafts'

interface QuickObsDraft {
  visitId: string
  description: string
  location: string
  categoryCode: string
  status: ObservationStatus
  notes: string
  clientRequestId: string
  autoVisitRequestId: string
}

interface FailedQuickUpload {
  id: string
  visitId: string
  observationId: string
  file: File
  error: string
}

export function ObservationsPage({
  project,
  user,
  visits,
  observations,
  categories,
  onRefresh,
}: {
  project: ProjectRecord
  user: Person
  visits: readonly VisitRecord[]
  observations: readonly ObservationRecord[]
  categories: readonly ObservationCategory[]
  onRefresh: () => void
}) {
  const [searchParams] = useSearchParams()
  const draftKey = `quick-obs:${user.id}:${project.id}`

  useEffect(() => {
    document.title = `الملاحظات والصور — ${project.name} | مساجد`
  }, [project.name])

  const [statusFilter, setStatusFilter] = useState<'all' | ObservationStatus>('all')
  const [showForm, setShowForm] = useState<boolean>(() => searchParams.get('new') === '1' || Boolean(loadDraft<QuickObsDraft>(draftKey)))
  const [draft, setDraft] = useState<QuickObsDraft>(() => {
    const saved = loadDraft<QuickObsDraft>(draftKey)
    if (saved) return saved
    return {
      visitId: visits[0]?.id ?? '',
      description: '',
      location: '',
      categoryCode: '',
      status: 'open',
      notes: '',
      clientRequestId: createRequestId(),
      autoVisitRequestId: createRequestId(),
    }
  })
  const [hasDraft, setHasDraft] = useState<boolean>(() => Boolean(loadDraft<QuickObsDraft>(draftKey)))
  const [lastSavedAt, setLastSavedAt] = useState<string | null>(null)
  const [pendingFiles, setPendingFiles] = useState<File[]>([])
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [failedUploads, setFailedUploads] = useState<FailedQuickUpload[]>([])

  const isDirty = project.assigned && (hasDraft || pendingFiles.length > 0)
  useUnsavedChangesGuard(
    isDirty,
    'لديك ملاحظة ميدانية أو صور غير محفوظة. هل تريد المغادرة وتجاهل التعديلات؟',
  )

  function updateDraft(patch: Partial<QuickObsDraft>) {
    setDraft((prev) => {
      const next = { ...prev, ...patch }
      saveDraft(draftKey, next)
      return next
    })
    setHasDraft(true)
  }

  async function submitObservation(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (saving) return
    if (!draft.description.trim()) {
      setError('أدخل تفاصيل الملاحظة الميدانية قبل الحفظ.')
      return
    }
    setSaving(true)
    setError('')
    try {
      let targetVisitId = draft.visitId
      if (!targetVisitId) {
        const createdVisit = await api<VisitRecord>(
          `projects/${encodeURIComponent(project.id)}/visits`,
          'POST',
          {
            occurredAt: new Date().toISOString(),
            notes: '',
            followUpActions: '',
            clientRequestId: draft.autoVisitRequestId,
          },
        )
        targetVisitId = createdVisit.id
      }

      const created = await api<ObservationRecord>(
        `projects/${encodeURIComponent(project.id)}/observations`,
        'POST',
        {
          visitId: targetVisitId,
          description: draft.description.trim(),
          location: draft.location.trim() || null,
          categoryCode: draft.categoryCode || null,
          status: draft.status,
          notes: draft.notes.trim(),
          clientRequestId: draft.clientRequestId,
        },
      )

      const filesToUpload = [...pendingFiles]
      clearDraft(draftKey)
      setHasDraft(false)
      setLastSavedAt(new Date().toISOString())
      setDraft({
        visitId: targetVisitId,
        description: '',
        location: '',
        categoryCode: '',
        status: 'open',
        notes: '',
        clientRequestId: createRequestId(),
        autoVisitRequestId: createRequestId(),
      })
      setPendingFiles([])

      const newFailures: FailedQuickUpload[] = []
      for (const file of filesToUpload) {
        const reqId = createRequestId()
        try {
          await uploadAttachmentFile<AttachmentRecord>({
            projectId: project.id,
            visitId: targetVisitId,
            observationId: created.id,
            clientRequestId: reqId,
            file,
          })
        } catch (err) {
          newFailures.push({ id: reqId, visitId: targetVisitId, observationId: created.id, file, error: errorMessage(err) })
        }
      }
      if (newFailures.length > 0) setFailedUploads((prev) => [...prev, ...newFailures])
      onRefresh()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setSaving(false)
    }
  }

  async function retryUpload(failed: FailedQuickUpload) {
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
  const visible = statusFilter === 'all' ? observations : observations.filter((o) => o.status === statusFilter)

  return (
    <div className="field-stack">
      <Link className="back-link" to={base}>
        <Icon name="arrow" />
        العودة إلى المشروع
      </Link>

      <header className="field-page-header">
        <div>
          <p className="eyebrow">{project.mosqueName} · {project.name}</p>
          <h1>الملاحظات والصور ({formatNumber(observations.length)})</h1>
        </div>
        {project.assigned && (
          <button
            type="button"
            className="button-link"
            onClick={() => setShowForm((prev) => !prev)}
          >
            {showForm ? 'إخفاء نموذج الملاحظة' : 'إضافة ملاحظة سريعة'}
          </button>
        )}
      </header>

      <nav className="field-subnav" aria-label="أقسام المتابعة الميدانية">
        <Link className="button-secondary compact-btn" to={`${base}/daily-followup`}>المتابعة اليومية</Link>
        <Link className="button-secondary compact-btn" to={`${base}/visits`}>سجل الزيارات</Link>
      </nav>

      {failedUploads.length > 0 && (
        <ul className="upload-queue" aria-live="polite">
          {failedUploads.map((failed) => (
            <li key={failed.id} className="upload-item upload-item--failed">
              <div className="upload-item-info">
                <strong>تعذّر رفع الصورة: {failed.file.name}</strong>
                <span role="alert">{failed.error}</span>
              </div>
              <div className="upload-item-actions">
                <button type="button" className="button-link" onClick={() => void retryUpload(failed)}>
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

      {project.assigned && showForm && (
        <section className="detail-panel field-stack" aria-labelledby="quick-obs-title">
          <div className="field-item-head">
            <h2 id="quick-obs-title">إضافة ملاحظة سريعة</h2>
            <SaveStatusBadge dirty={isDirty} saving={saving} lastSavedAt={lastSavedAt} />
          </div>

          <form className="project-form inline-edit-form" onSubmit={submitObservation}>
            <label>
              الزيارة المرتبطة
              <select
                value={draft.visitId}
                onChange={(e) => updateDraft({ visitId: e.target.value })}
              >
                <option value="">إنشاء زيارة جديدة الآن (بتوقيت السعودية)</option>
                {visits.map((v) => (
                  <option key={v.id} value={v.id}>
                    {formatSaudiDateTime(v.occurredAt)} — {v.createdByName}
                  </option>
                ))}
              </select>
            </label>

            <label>
              نص الملاحظة
              <textarea
                required
                rows={2}
                maxLength={10000}
                value={draft.description}
                onChange={(e) => updateDraft({ description: e.target.value })}
                placeholder="اكتب الملاحظة الميدانية بإيجاز…"
              />
            </label>

            <div className="form-grid-2">
              <label>
                الموقع داخل المسجد (اختياري)
                <input
                  maxLength={500}
                  value={draft.location}
                  onChange={(e) => updateDraft({ location: e.target.value })}
                  placeholder="مثال: دورات المياه / المصلى"
                />
              </label>
              <label>
                التصنيف (اختياري)
                <select
                  value={draft.categoryCode}
                  onChange={(e) => updateDraft({ categoryCode: e.target.value })}
                >
                  <option value="">بدون تصنيف</option>
                  {categories.map((cat) => (
                    <option key={cat.code} value={cat.code}>{cat.label}</option>
                  ))}
                </select>
              </label>
            </div>

            <label>
              الحالة
              <select
                value={draft.status}
                onChange={(e) => updateDraft({ status: e.target.value as ObservationStatus })}
              >
                {Object.entries(observationStatusLabels).map(([val, lbl]) => (
                  <option key={val} value={val}>{lbl}</option>
                ))}
              </select>
            </label>

            <label>
              تفاصيل إضافية (اختياري)
              <textarea
                rows={2}
                maxLength={10000}
                value={draft.notes}
                onChange={(e) => updateDraft({ notes: e.target.value })}
              />
            </label>

            <PendingPhotoPicker
              files={pendingFiles}
              onAdd={(added) => setPendingFiles((prev) => [...prev, ...added])}
              onRemove={(idx) => setPendingFiles((prev) => prev.filter((_, i) => i !== idx))}
              label="صور الملاحظة السريعة"
              disabled={saving}
            />

            {error && <p role="alert">{error}</p>}
            <div className="form-actions">
              <button className="button-link" disabled={saving}>
                {saving ? 'جارٍ الحفظ…' : 'حفظ الملاحظة'}
              </button>
              {hasDraft && (
                <button
                  type="button"
                  className="button-secondary"
                  disabled={saving}
                  onClick={() => {
                    clearDraft(draftKey)
                    setHasDraft(false)
                    setDraft({
                      visitId: visits[0]?.id ?? '',
                      description: '',
                      location: '',
                      categoryCode: '',
                      status: 'open',
                      notes: '',
                      clientRequestId: createRequestId(),
                      autoVisitRequestId: createRequestId(),
                    })
                    setPendingFiles([])
                  }}
                >
                  مسح المسودة
                </button>
              )}
            </div>
          </form>
        </section>
      )}

      <div className="filter-bar" role="group" aria-label="تصفية الملاحظات حسب الحالة">
        <button
          type="button"
          className="filter-btn"
          aria-pressed={statusFilter === 'all'}
          onClick={() => setStatusFilter('all')}
        >
          الكل ({formatNumber(observations.length)})
        </button>
        {(Object.entries(observationStatusLabels) as [ObservationStatus, string][]).map(([key, label]) => (
          <button
            key={key}
            type="button"
            className="filter-btn"
            aria-pressed={statusFilter === key}
            onClick={() => setStatusFilter(key)}
          >
            {label} ({formatNumber(observations.filter((o) => o.status === key).length)})
          </button>
        ))}
      </div>

      {visible.length > 0 ? (
        <div className="field-stack">
          {visible.map((obs) => (
            <ObservationItemCard
              key={obs.id}
              item={obs}
              categories={categories}
              showVisitDate
              onChanged={onRefresh}
            />
          ))}
        </div>
      ) : (
        <EmptyState title="لا توجد ملاحظات في هذا العرض">
          <p>{project.assigned ? 'سجّل ملاحظة ميدانية سريعة مرفقة بالصور لمتابعة معالجتها داخل المشروع.' : 'لا توجد ملاحظات مسجلة حاليًا.'}</p>
          {project.assigned && !showForm && (
            <button type="button" className="button-link compact-btn" onClick={() => setShowForm(true)}>
              إضافة أول ملاحظة سريعة
            </button>
          )}
        </EmptyState>
      )}
    </div>
  )
}
