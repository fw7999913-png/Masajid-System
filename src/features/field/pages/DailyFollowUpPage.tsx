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
import { api, errorMessage, uploadAttachmentFile } from '../../../shared/lib/api'
import { formatSaudiDateTime, fromRiyadhInputValue, toRiyadhInputValue } from '../../../shared/lib/formatDateTime'
import { formatNumber } from '../../../shared/lib/formatNumber'
import { copyTextToClipboard, formatVisitWhatsAppSummary } from '../../../shared/lib/whatsappSummary'
import { ObservationItemCard } from '../components/ObservationItemCard'
import { PhotoAttachments } from '../components/PhotoAttachments'
import { createRequestId, observationStatusLabels } from '../domain/observationStatus'
import { clearDraft, loadDraft, saveDraft } from '../lib/drafts'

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
  observationId: string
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
      firstItemStatus: 'open',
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
      status: 'open',
      categoryCode: categories.some((c) => c.code === 'followup') ? 'followup' : '',
      notes: '',
      clientRequestId: createRequestId(),
    }
  }

  const [visitDraft, setVisitDraft] = useState<VisitDraft>(initialVisitDraft)
  const [hasUnsavedVisitDraft, setHasUnsavedVisitDraft] = useState<boolean>(() => Boolean(loadDraft<VisitDraft>(visitDraftKey)))
  const [savingVisit, setSavingVisit] = useState(false)
  const [visitError, setVisitError] = useState('')
  const [visitNotice, setVisitNotice] = useState('')

  const [itemDraft, setItemDraft] = useState<NewItemDraft>(initialItemDraft)
  const [hasItemDraft, setHasItemDraft] = useState<boolean>(() => Boolean(loadDraft<NewItemDraft>(itemDraftKey)))
  const [pendingFiles, setPendingFiles] = useState<File[]>([])
  const [savingItem, setSavingItem] = useState(false)
  const [itemError, setItemError] = useState('')
  const [failedUploads, setFailedUploads] = useState<FailedUpload[]>([])

  const itemCameraRef = useRef<HTMLInputElement>(null)
  const itemGalleryRef = useRef<HTMLInputElement>(null)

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

  async function saveVisit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (savingVisit) return
    const occurredAt = fromRiyadhInputValue(visitDraft.occurredAtLocal)
    if (!occurredAt) {
      setVisitError('أدخل تاريخ ووقت الزيارة بصيغة صحيحة.')
      return
    }
    setSavingVisit(true)
    setVisitError('')
    setVisitNotice('')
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
        clearDraft(visitDraftKey)
        setHasUnsavedVisitDraft(false)
        setVisitNotice('تم حفظ تحديثات المتابعة اليومية في النظام.')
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
        if (visitDraft.firstItemDescription?.trim()) {
          await api<ObservationRecord>(
            `projects/${encodeURIComponent(project.id)}/observations`,
            'POST',
            {
              visitId: created.id,
              description: visitDraft.firstItemDescription.trim(),
              location: visitDraft.firstItemLocation?.trim() || null,
              status: visitDraft.firstItemStatus ?? 'open',
              notes: visitDraft.firstItemNotes?.trim() || '',
              categoryCode: categories.some((c) => c.code === 'followup') ? 'followup' : null,
              clientRequestId: visitDraft.firstItemRequestId ?? createRequestId(),
            },
          )
        }
        clearDraft(visitDraftKey)
        setHasUnsavedVisitDraft(false)
        navigate(`/projects/${encodeURIComponent(project.id)}/daily-followup/${encodeURIComponent(created.id)}`, { replace: true })
        onRefresh()
      }
    } catch (err) {
      setVisitError(errorMessage(err))
    } finally {
      setSavingVisit(false)
    }
  }

  async function saveNewItem(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!activeVisit || savingItem) return
    if (!itemDraft.description.trim()) {
      setItemError('أدخل وصف الأعمال التي تمت متابعتها.')
      return
    }
    setSavingItem(true)
    setItemError('')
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

      const filesToUpload = [...pendingFiles]
      clearDraft(itemDraftKey)
      setHasItemDraft(false)
      setItemDraft({
        description: '',
        location: '',
        status: 'open',
        categoryCode: categories.some((c) => c.code === 'followup') ? 'followup' : '',
        notes: '',
        clientRequestId: createRequestId(),
      })
      setPendingFiles([])

      const newFailures: FailedUpload[] = []
      for (const file of filesToUpload) {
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
          newFailures.push({ id: reqId, observationId: created.id, file, error: errorMessage(err) })
        }
      }
      if (newFailures.length > 0) setFailedUploads((prev) => [...prev, ...newFailures])
      onRefresh()
    } catch (err) {
      setItemError(errorMessage(err))
    } finally {
      setSavingItem(false)
    }
  }

  async function retryFailedUpload(failed: FailedUpload) {
    if (!activeVisit) return
    try {
      await uploadAttachmentFile<AttachmentRecord>({
        projectId: project.id,
        visitId: activeVisit.id,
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

  return (
    <div className="field-stack">
      <Link className="back-link" to={base}>
        <Icon name="arrow" />
        العودة إلى المشروع
      </Link>

      <header className="field-page-header">
        <div>
          <p className="eyebrow">{project.mosqueName} · {project.name}</p>
          <h1>{activeVisit ? 'استكمال استمارة المتابعة اليومية' : 'استمارة المتابعة اليومية'}</h1>
        </div>
        <div className="field-item-badges">
          {activeVisit ? (
            hasUnsavedVisitDraft ? (
              <span className="status-pill status-pill--draft"><Icon name="clock" />مسودة محلية لتعديلات غير محفوظة</span>
            ) : (
              <span className="status-pill status-pill--saved"><Icon name="check" />محفوظ في النظام</span>
            )
          ) : (
            <span className="status-pill status-pill--draft"><Icon name="clock" />مسودة محلية</span>
          )}
          {activeVisit && project.assigned && (
            <Link className="button-secondary compact-btn" to={`${base}/daily-followup`}>
              بدء متابعة جديدة
            </Link>
          )}
        </div>
      </header>

      <nav className="field-subnav" aria-label="أقسام المتابعة الميدانية">
        <Link className="button-secondary compact-btn" to={`${base}/visits`}>سجل الزيارات</Link>
        <Link className="button-secondary compact-btn" to={`${base}/observations`}>الملاحظات والصور</Link>
      </nav>

      {activeVisitId && !activeVisit ? (
        <EmptyState title="المتابعة غير موجودة">
          <p>تعذّر العثور على سجل المتابعة اليومية المطلوب ضمن هذا المشروع.</p>
          <Link className="button-link" to={`${base}/daily-followup`}>الانتقال إلى المتابعة اليومية</Link>
        </EmptyState>
      ) : (
        <>
          <section className="detail-panel" aria-labelledby="visit-auto-meta">
            <h2 id="visit-auto-meta">بيانات المتابعة التلقائية</h2>
            <dl className="meta-grid">
              <div><dt>المسجد</dt><dd>{project.mosqueName}</dd></div>
              <div><dt>المشروع</dt><dd>{project.name}</dd></div>
              <div><dt>معرّف المشروع</dt><dd dir="ltr">{project.id}</dd></div>
              <div><dt>المشرف</dt><dd>{activeVisit ? activeVisit.createdByName : user.name}</dd></div>
              <div>
                <dt>تاريخ ووقت الزيارة</dt>
                <dd>{activeVisit ? formatSaudiDateTime(activeVisit.occurredAt) : (fromRiyadhInputValue(visitDraft.occurredAtLocal) ? formatSaudiDateTime(fromRiyadhInputValue(visitDraft.occurredAtLocal)) : 'الآن')}</dd>
              </div>
              <div>
                <dt>تاريخ ووقت التسجيل</dt>
                <dd>{activeVisit ? formatSaudiDateTime(activeVisit.createdAt) : 'يُسجّل تلقائيًا عند الحفظ'}</dd>
              </div>
            </dl>

            {canCreateOrEditVisit ? (
              <form className="project-form inline-edit-form" onSubmit={saveVisit}>
                <label>
                  تاريخ ووقت الزيارة (بتوقيت السعودية — يمكن اختيار تاريخ سابق)
                  <input
                    type="datetime-local"
                    dir="ltr"
                    required
                    value={visitDraft.occurredAtLocal}
                    onChange={(e) => updateVisitDraft({ occurredAtLocal: e.target.value })}
                  />
                </label>

                {!activeVisit && (
                  <fieldset className="field-stack">
                    <legend>أول بند متابعة يومية (اختياري الآن — ويمكن إضافة عدة بنود بعد الحفظ)</legend>
                    <label>
                      الأعمال التي تمت متابعتها
                      <input
                        value={visitDraft.firstItemDescription ?? ''}
                        onChange={(e) => updateVisitDraft({ firstItemDescription: e.target.value })}
                        placeholder="مثال: فحص توصيلات الإنارة ودورات المياه"
                        maxLength={10000}
                      />
                    </label>
                    <div className="form-grid-2">
                      <label>
                        موقع العمل داخل المسجد (اختياري)
                        <input
                          value={visitDraft.firstItemLocation ?? ''}
                          onChange={(e) => updateVisitDraft({ firstItemLocation: e.target.value })}
                          placeholder="مثال: قاعة الصلاة / المواضي"
                          maxLength={500}
                        />
                      </label>
                      <label>
                        حالة الأعمال
                        <select
                          value={visitDraft.firstItemStatus ?? 'open'}
                          onChange={(e) => updateVisitDraft({ firstItemStatus: e.target.value as ObservationStatus })}
                        >
                          {Object.entries(observationStatusLabels).map(([val, lbl]) => (
                            <option key={val} value={val}>{lbl}</option>
                          ))}
                        </select>
                      </label>
                    </div>
                    <label>
                      الملاحظات والمشكلات (اختياري)
                      <textarea
                        value={visitDraft.firstItemNotes ?? ''}
                        onChange={(e) => updateVisitDraft({ firstItemNotes: e.target.value })}
                        rows={2}
                        maxLength={10000}
                      />
                    </label>
                  </fieldset>
                )}

                <label>
                  الأعمال المطلوبة للمتابعة القادمة (اختياري)
                  <textarea
                    value={visitDraft.followUpActions}
                    onChange={(e) => updateVisitDraft({ followUpActions: e.target.value })}
                    rows={2}
                    maxLength={10000}
                    placeholder="مثال: توريد قطع غيار ومراجعة المقاول غدًا"
                  />
                </label>

                <label>
                  ملاحظات عامة للزيارة (اختياري)
                  <textarea
                    value={visitDraft.notes}
                    onChange={(e) => updateVisitDraft({ notes: e.target.value })}
                    rows={2}
                    maxLength={10000}
                  />
                </label>

                {visitError && <p role="alert">{visitError}</p>}
                {visitNotice && <p role="status">{visitNotice}</p>}

                <div className="form-actions">
                  <button className="button-link" disabled={savingVisit}>
                    {savingVisit ? 'جارٍ الحفظ…' : activeVisit ? 'حفظ تحديثات المتابعة' : 'حفظ المتابعة اليومية'}
                  </button>
                  {hasUnsavedVisitDraft && (
                    <button
                      type="button"
                      className="button-secondary"
                      disabled={savingVisit}
                      onClick={() => {
                        clearDraft(visitDraftKey)
                        setHasUnsavedVisitDraft(false)
                        setVisitDraft({
                          occurredAtLocal: toRiyadhInputValue(activeVisit?.occurredAt),
                          followUpActions: activeVisit?.followUpActions ?? '',
                          notes: activeVisit?.notes ?? '',
                          clientRequestId: createRequestId(),
                          firstItemDescription: '',
                          firstItemLocation: '',
                          firstItemStatus: 'open',
                          firstItemNotes: '',
                          firstItemRequestId: createRequestId(),
                        })
                      }}
                    >
                      مسح المسودة
                    </button>
                  )}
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
              <div className="field-stack" style={{ marginBlockStart: '20px' }}>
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

              {project.assigned && (
                <form className="project-form inline-edit-form" onSubmit={saveNewItem}>
                  <h3>إضافة بند متابعة جديد</h3>
                  <label>
                    الأعمال التي تمت متابعتها
                    <textarea
                      required
                      rows={2}
                      maxLength={10000}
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
                    الملاحظات والمشكلات (اختياري)
                    <textarea
                      rows={2}
                      maxLength={10000}
                      value={itemDraft.notes}
                      onChange={(e) => updateItemDraft({ notes: e.target.value })}
                    />
                  </label>

                  <div className="photo-actions">
                    <input
                      ref={itemCameraRef}
                      className="visually-hidden"
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      capture="environment"
                      onChange={(e) => {
                        if (e.target.files) setPendingFiles((prev) => [...prev, ...Array.from(e.target.files!)])
                        e.target.value = ''
                      }}
                    />
                    <input
                      ref={itemGalleryRef}
                      className="visually-hidden"
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      multiple
                      onChange={(e) => {
                        if (e.target.files) setPendingFiles((prev) => [...prev, ...Array.from(e.target.files!)])
                        e.target.value = ''
                      }}
                    />
                    <button type="button" className="button-secondary photo-btn" onClick={() => itemCameraRef.current?.click()}>
                      <Icon name="camera" />
                      <span>التقاط صورة للبند</span>
                    </button>
                    <button type="button" className="button-secondary photo-btn" onClick={() => itemGalleryRef.current?.click()}>
                      <Icon name="photo" />
                      <span>اختيار صور للبند</span>
                    </button>
                  </div>

                  {pendingFiles.length > 0 && (
                    <ul className="pending-files-list">
                      {pendingFiles.map((file, idx) => (
                        <li key={`${file.name}-${idx}`}>
                          <span>{file.name}</span>
                          <button
                            type="button"
                            className="button-secondary compact-btn"
                            onClick={() => setPendingFiles((prev) => prev.filter((_, i) => i !== idx))}
                          >
                            إزالة
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}

                  {itemError && <p role="alert">{itemError}</p>}
                  <div className="form-actions">
                    <button className="button-link" disabled={savingItem}>
                      {savingItem ? 'جارٍ إضافة البند…' : 'إضافة البند للمتابعة'}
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
        {visitNotice && <p className="success-banner" role="status">{visitNotice}</p>}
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
