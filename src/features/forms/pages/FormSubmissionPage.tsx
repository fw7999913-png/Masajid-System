import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router'
import type { VisitRecord } from '../../../../shared/field'
import type {
  FormFieldDefinition,
  FormFieldValue,
  FormSubmissionPayload,
  FormSubmissionRecord,
  FormSubmissionStatus,
  FormTemplateDetail,
  InspectionItemStatus,
  ProjectFormCustomization,
} from '../../../../shared/forms'
import type { Person, ProjectRecord } from '../../../../shared/projects'
import { Icon } from '../../../shared/components/Icon'
import { SaveStatusBadge } from '../../../shared/components/SaveStatusBadge'
import { api, errorMessage, uploadAttachmentFile } from '../../../shared/lib/api'
import { formatSaudiDateTime } from '../../../shared/lib/formatDateTime'
import { formatNumber } from '../../../shared/lib/formatNumber'
import { useUnsavedChangesGuard } from '../../../shared/lib/unsavedGuard'
import { PendingPhotoPicker } from '../../field/components/PendingPhotoPicker'
import { PhotoAttachments } from '../../field/components/PhotoAttachments'
import { createRequestId } from '../../field/domain/observationStatus'
import { downloadReportFile } from '../../reports/lib/downloadReport'
import { FormSignaturesSection } from '../../signatures/components/FormSignaturesSection'
import { FormCustomizationPanel } from '../components/FormCustomizationPanel'
import {
  addContextInstance,
  clearFormDraft,
  formDraftKey,
  initializePayloadForSchema,
  inspectionStatusLabels,
  loadFormDraft,
  renameContextInstance,
  resolveEffectiveSections,
  saveFormDraft,
  submissionStatusLabels,
  summarizeSubmissionProgress,
  updateContextFieldValue,
  type ResolvedSection,
} from '../domain/formsEngine'

const statusChoices: readonly InspectionItemStatus[] = ['done', 'needs_fix', 'not_applicable', 'unchecked']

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
  const schema = submission ? submission.schemaSnapshot : templateDetail.schema
  const canEdit = submission ? submission.canEdit : project.assigned
  const draftKey = formDraftKey(project.id, templateDetail.id, submission?.id)

  const initialDraft = canEdit ? loadFormDraft(draftKey) : null

  const [customization, setCustomization] = useState<ProjectFormCustomization | null>(
    templateDetail.customization,
  )
  const [title, setTitle] = useState(() => initialDraft?.title ?? submission?.title ?? '')
  const [stageName, setStageName] = useState(() => initialDraft?.stageName ?? submission?.stageName ?? '')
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
  const [payload, setPayload] = useState<FormSubmissionPayload>(() =>
    initializePayloadForSchema(schema, initialDraft?.payload ?? submission?.payload),
  )
  const [hasUnsavedLocal, setHasUnsavedLocal] = useState<boolean>(() => Boolean(initialDraft) || !submission)
  const [hasEdited, setHasEdited] = useState<boolean>(() => Boolean(initialDraft))
  const [lastSavedAt, setLastSavedAt] = useState<string | null>(() => submission?.updatedAt ?? null)
  const [clientRequestId, setClientRequestId] = useState<string>(() => createRequestId())
  const [showCustomization, setShowCustomization] = useState(false)
  const [showHiddenData, setShowHiddenData] = useState(false)
  const [newContextLabels, setNewContextLabels] = useState<Record<string, string>>({})
  const [bulkUndoSnapshots, setBulkUndoSnapshots] = useState<Record<string, Record<string, FormFieldValue>>>({})
  const [saving, setSaving] = useState(false)
  const [uploadProgress, setUploadProgress] = useState('')
  const [archiving, setArchiving] = useState(false)
  const [error, setError] = useState('')
  const [savedMsg, setSavedMsg] = useState('')
  const [pendingFieldPhotos, setPendingFieldPhotos] = useState<Record<string, File[]>>({})
  const [pendingGeneralPhotos, setPendingGeneralPhotos] = useState<File[]>([])

  const pendingPhotosCount =
    pendingGeneralPhotos.length + Object.values(pendingFieldPhotos).reduce((sum, arr) => sum + arr.length, 0)
  const isDirty = canEdit && (hasEdited || pendingPhotosCount > 0)

  useUnsavedChangesGuard(
    isDirty,
    'لديك بيانات أو صور غير محفوظة في هذه الاستمارة الهندسية. هل تريد المغادرة وتجاهل التعديلات؟',
  )

  // Persist local draft automatically whenever the user edits fields.
  useEffect(() => {
    if (!canEdit || !hasUnsavedLocal) return
    saveFormDraft(draftKey, {
      title,
      stageName,
      stageStartDate,
      stageEndDate,
      visitId,
      generalNotes,
      payload,
      updatedAt: new Date().toISOString(),
    })
  }, [canEdit, hasUnsavedLocal, draftKey, title, stageName, stageStartDate, stageEndDate, visitId, generalNotes, payload])

  const { visibleSections, hiddenSectionsWithData } = resolveEffectiveSections(schema, customization, payload)
  const progress = summarizeSubmissionProgress(schema, payload, customization)

  function markDirty() {
    setHasUnsavedLocal(true)
    setHasEdited(true)
    setSavedMsg('')
    setError('')
  }

  function handleFieldChange(sectionKey: string, contextKey: string, fieldKey: string, value: FormFieldValue) {
    setPayload((prev) => updateContextFieldValue(prev, sectionKey, contextKey, fieldKey, value))
    markDirty()
  }

  function handleMarkAllDone(sectionKey: string, contextKey: string, fields: readonly FormFieldDefinition[]) {
    const statusFields = fields.filter((f) => f.type === 'status')
    if (statusFields.length === 0) return
    const snapKey = `${sectionKey}:${contextKey}`
    const currentInst = (payload.contexts[sectionKey] ?? []).find((c) => c.contextKey === contextKey)
    const previousValues: Record<string, FormFieldValue> = {}
    for (const f of statusFields) {
      previousValues[f.key] = currentInst?.values[f.key] ?? 'unchecked'
    }
    setBulkUndoSnapshots((prev) => ({ ...prev, [snapKey]: previousValues }))
    setPayload((prev) => {
      let next = prev
      for (const f of statusFields) {
        next = updateContextFieldValue(next, sectionKey, contextKey, f.key, 'done')
      }
      return next
    })
    markDirty()
  }

  function handleUndoMarkAllDone(sectionKey: string, contextKey: string) {
    const snapKey = `${sectionKey}:${contextKey}`
    const prevVals = bulkUndoSnapshots[snapKey]
    if (!prevVals) return
    setPayload((prev) => {
      let next = prev
      for (const [fKey, val] of Object.entries(prevVals)) {
        next = updateContextFieldValue(next, sectionKey, contextKey, fKey, val)
      }
      return next
    })
    setBulkUndoSnapshots((prev) => {
      const rest = { ...prev }
      delete rest[snapKey]
      return rest
    })
    markDirty()
  }

  function handleAddContext(section: ResolvedSection) {
    const customLabel = newContextLabels[section.key]?.trim()
    setPayload((prev) => addContextInstance(prev, section, customLabel).payload)
    setNewContextLabels((prev) => ({ ...prev, [section.key]: '' }))
    markDirty()
  }

  function handleRenameContext(sectionKey: string, contextKey: string, nextLabel: string) {
    setPayload((prev) => renameContextInstance(prev, sectionKey, contextKey, nextLabel))
    markDirty()
  }

  async function saveSubmission(targetStatus: FormSubmissionStatus) {
    setSaving(true)
    setUploadProgress('')
    setError('')
    setSavedMsg('')
    try {
      if (!submission) {
        const created = await api<FormSubmissionRecord>(
          `projects/${encodeURIComponent(project.id)}/forms/submissions`,
          'POST',
          {
            templateId: templateDetail.id,
            visitId: visitId || null,
            title: title.trim(),
            stageName: stageName.trim(),
            stageStartDate: stageStartDate || null,
            stageEndDate: stageEndDate || null,
            status: targetStatus,
            payload,
            generalNotes: generalNotes.trim(),
            clientRequestId,
          },
        )

        // Upload any photos selected before saving so the user never has to save first to take photos!
        const queued: Array<{ file: File; fieldKey?: string; contextKey?: string }> = []
        for (const [compositeKey, files] of Object.entries(pendingFieldPhotos)) {
          const [ctxKey, fKey] = compositeKey.split('::')
          for (const file of files) queued.push({ file, contextKey: ctxKey, fieldKey: fKey })
        }
        for (const file of pendingGeneralPhotos) {
          queued.push({ file })
        }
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
            // Keep the saved submission intact even if an individual photo fails.
          }
        }
        setPendingFieldPhotos({})
        setPendingGeneralPhotos([])
        clearFormDraft(draftKey)
        setHasUnsavedLocal(false)
        setHasEdited(false)
        setLastSavedAt(new Date().toISOString())
        setClientRequestId(createRequestId())
        void navigate(`${base}/forms/submissions/${encodeURIComponent(created.id)}`, { replace: true })
      } else {
        await api<FormSubmissionRecord>(
          `projects/${encodeURIComponent(project.id)}/forms/submissions/${encodeURIComponent(submission.id)}`,
          'PATCH',
          {
            visitId: visitId || null,
            title: title.trim(),
            stageName: stageName.trim(),
            stageStartDate: stageStartDate || null,
            stageEndDate: stageEndDate || null,
            status: targetStatus,
            payload,
            generalNotes: generalNotes.trim(),
          },
        )
        clearFormDraft(draftKey)
        setHasUnsavedLocal(false)
        setHasEdited(false)
        setLastSavedAt(new Date().toISOString())
        setSavedMsg(targetStatus === 'completed' ? 'تم حفظ الاستمارة كمكتملة في النظام.' : 'تم حفظ التعديلات كمسودة في النظام.')
        onRefresh()
      }
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setSaving(false)
    }
  }

  async function archiveCurrentSubmission() {
    if (!submission) return
    setArchiving(true)
    setError('')
    try {
      await api(
        `projects/${encodeURIComponent(project.id)}/forms/submissions/${encodeURIComponent(submission.id)}/archive`,
        'POST',
        {},
      )
      clearFormDraft(draftKey)
      void navigate(`${base}/forms`, { replace: true })
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setArchiving(false)
    }
  }

  function renderFieldInput(
    sectionKey: string,
    contextKey: string,
    contextLabel: string,
    field: FormFieldDefinition,
    value: FormFieldValue | undefined,
    readOnly: boolean,
  ) {
    const fieldAttachments = submission
      ? submission.attachments.filter(
          (a) =>
            a.scopeType === 'form_field'
            && a.formContextKey === contextKey
            && a.formFieldKey === field.key,
        )
      : []

    return (
      <div
        key={`${contextKey}:${field.key}`}
        className="form-field-row"
        data-section-key={sectionKey}
        data-context-key={contextKey}
        data-field-key={field.key}
      >
        <div className="form-field-head">
          <span className="form-field-title">
            {field.label}
            {field.unit ? ` (${field.unit})` : ''}
            {field.isCustom && <span className="meta-chip" style={{ marginInlineStart: '6px' }}>حقل مخصص</span>}
          </span>
        </div>

        {field.type === 'status' && (
          <div className="inspection-status-group" role="group" aria-label={`حالة ${field.label} — ${contextLabel}`}>
            {statusChoices.map((choice) => {
              const current = (typeof value === 'string' ? value : 'unchecked') as InspectionItemStatus
              const pressed = current === choice
              return (
                <button
                  key={choice}
                  type="button"
                  className={`status-choice-btn status-choice-btn--${choice}`}
                  aria-pressed={pressed}
                  disabled={readOnly}
                  onClick={() => handleFieldChange(sectionKey, contextKey, field.key, choice)}
                >
                  {choice === 'done' && <Icon name="check" />}
                  {choice === 'needs_fix' && <Icon name="info" />}
                  {inspectionStatusLabels[choice]}
                </button>
              )
            })}
          </div>
        )}

        {field.type === 'text' && (
          <input
            type="text"
            maxLength={500}
            aria-label={`${field.label} — ${contextLabel}`}
            placeholder={field.placeholder ?? 'اختياري'}
            disabled={readOnly}
            value={typeof value === 'string' ? value : ''}
            onChange={(e) => handleFieldChange(sectionKey, contextKey, field.key, e.target.value)}
          />
        )}

        {field.type === 'textarea' && (
          <textarea
            rows={2}
            maxLength={5000}
            aria-label={`${field.label} — ${contextLabel}`}
            placeholder={field.placeholder ?? 'اختياري'}
            disabled={readOnly}
            value={typeof value === 'string' ? value : ''}
            onChange={(e) => handleFieldChange(sectionKey, contextKey, field.key, e.target.value)}
          />
        )}

        {field.type === 'number' && (
          <input
            type="text"
            inputMode="decimal"
            dir="ltr"
            aria-label={`${field.label} — ${contextLabel}`}
            placeholder={field.placeholder ?? 'اختياري'}
            disabled={readOnly}
            value={value === null || value === undefined ? '' : String(value)}
            onChange={(e) => {
              const raw = e.target.value
              if (!raw.trim()) {
                handleFieldChange(sectionKey, contextKey, field.key, null)
              } else {
                handleFieldChange(sectionKey, contextKey, field.key, raw)
              }
            }}
          />
        )}

        {field.type === 'date' && (
          <input
            type="date"
            dir="ltr"
            aria-label={`${field.label} — ${contextLabel}`}
            disabled={readOnly}
            value={typeof value === 'string' ? value : ''}
            onChange={(e) => handleFieldChange(sectionKey, contextKey, field.key, e.target.value || null)}
          />
        )}

        {field.type === 'boolean' && (
          <label className="check-row" style={{ margin: 0 }}>
            <input
              type="checkbox"
              disabled={readOnly}
              checked={value === true}
              onChange={(e) => handleFieldChange(sectionKey, contextKey, field.key, e.target.checked)}
            />
            <span>{value === true ? 'نعم (متحقق)' : 'لا / غير محدد'}</span>
          </label>
        )}

        {field.type === 'select' && (
          <select
            aria-label={`${field.label} — ${contextLabel}`}
            disabled={readOnly}
            value={typeof value === 'string' ? value : ''}
            onChange={(e) => handleFieldChange(sectionKey, contextKey, field.key, e.target.value || null)}
          >
            <option value="">اختر…</option>
            {(field.options ?? []).map((opt) => (
              <option key={opt} value={opt}>{opt}</option>
            ))}
          </select>
        )}

        {/* Independent per-field / per-context photo attachment bar (works immediately even before saving!) */}
        {submission ? (
          <PhotoAttachments
            projectId={project.id}
            visitId={submission.visitId ?? undefined}
            formSubmissionId={submission.id}
            formFieldKey={field.key}
            formContextKey={contextKey}
            attachments={fieldAttachments}
            canEdit={canEdit && !readOnly}
            label={`صور بند ${field.label} (${contextLabel})`}
            onChanged={onRefresh}
          />
        ) : (
          canEdit && !readOnly && (
            <PendingPhotoPicker
              files={pendingFieldPhotos[`${contextKey}::${field.key}`] ?? []}
              onAdd={(added) =>
                setPendingFieldPhotos((prev) => ({
                  ...prev,
                  [`${contextKey}::${field.key}`]: [...(prev[`${contextKey}::${field.key}`] ?? []), ...added],
                }))
              }
              onRemove={(idx) =>
                setPendingFieldPhotos((prev) => ({
                  ...prev,
                  [`${contextKey}::${field.key}`]: (prev[`${contextKey}::${field.key}`] ?? []).filter((_, i) => i !== idx),
                }))
              }
              label={`صور بند ${field.label} (${contextLabel})`}
              disabled={saving}
              compact
            />
          )
        )}
      </div>
    )
  }

  function renderSection(section: ResolvedSection, readOnlyOverride = false) {
    const instances = payload.contexts[section.key] ?? [
      { contextKey: 'default', label: section.title, values: {} },
    ]
    const fieldsToRender = readOnlyOverride
      ? section.fields
      : [...section.visibleFields, ...section.hiddenFieldsWithData]

    return (
      <section
        key={section.key}
        className="detail-panel field-stack"
        aria-labelledby={`sec-heading-${section.key}`}
      >
        <div className="field-item-head">
          <div>
            <h2 id={`sec-heading-${section.key}`}>
              {section.title}
              {section.hiddenByCustomization && (
                <span className="status-pill status-pill--hidden-tag" style={{ marginInlineStart: '8px' }}>
                  قسم مخفي (بيانات محفوظة)
                </span>
              )}
            </h2>
            {section.description && <p className="view-description">{section.description}</p>}
          </div>
          {section.repeatable && (
            <span className="meta-chip">
              سياقات: {formatNumber(instances.length)}
            </span>
          )}
        </div>

        <div className="field-stack">
          {instances.map((inst) => {
            const hasStatusFields = fieldsToRender.some((f) => f.type === 'status')
            const snapKey = `${section.key}:${inst.contextKey}`
            const canUndoBulk = Boolean(bulkUndoSnapshots[snapKey])
            return (
              <article
                key={snapKey}
                className="form-context-card"
                aria-label={`${section.title} — ${inst.label}`}
              >
                {(section.repeatable || (hasStatusFields && canEdit && !readOnlyOverride)) && (
                  <div className="form-context-head">
                    {section.repeatable && (
                      <>
                        <label style={{ flex: '1 1 12rem', minWidth: 0, maxWidth: '100%', display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: '4px', fontWeight: 'bold' }}>
                          <span className="field-label">{section.contextLabel ?? 'اسم السياق'}</span>
                          <input
                            type="text"
                            maxLength={120}
                            disabled={!canEdit || readOnlyOverride}
                            aria-label={`اسم السياق (${inst.label})`}
                            value={inst.label}
                            onChange={(e) => handleRenameContext(section.key, inst.contextKey, e.target.value)}
                            style={{ width: '100%', minWidth: 0, minHeight: '44px', padding: '8px 12px', border: '1.5px solid #b4ccc4', borderRadius: '10px', background: '#fff' }}
                          />
                        </label>
                        <span className="meta-chip" dir="ltr">{inst.contextKey}</span>
                      </>
                    )}
                    {hasStatusFields && canEdit && !readOnlyOverride && (
                      <div className="bulk-done-controls">
                        <button
                          type="button"
                          className="button-secondary compact-btn"
                          onClick={() => handleMarkAllDone(section.key, inst.contextKey, fieldsToRender)}
                        >
                          <Icon name="check" />
                          <span>تحديد الكل: مطابق</span>
                        </button>
                        {canUndoBulk && (
                          <button
                            type="button"
                            className="button-secondary compact-btn"
                            onClick={() => handleUndoMarkAllDone(section.key, inst.contextKey)}
                          >
                            تراجع
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                )}

                <div className="form-fields-grid project-form inline-edit-form" style={{ maxWidth: '100%' }}>
                  {fieldsToRender.map((field) =>
                    renderFieldInput(
                      section.key,
                      inst.contextKey,
                      inst.label,
                      field,
                      inst.values[field.key],
                      !canEdit || readOnlyOverride,
                    ),
                  )}
                </div>
              </article>
            )
          })}
        </div>

        {section.repeatable && canEdit && !readOnlyOverride && (
          <div className="form-actions" style={{ alignItems: 'flex-end' }}>
            <label style={{ flex: '1 1 12rem', minWidth: 0, maxWidth: '100%', display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: '4px' }}>
              <span className="field-label">اسم السياق الجديد (اختياري)</span>
              <input
                type="text"
                maxLength={120}
                placeholder={`مثال: ${section.contextLabel ?? 'سياق'} ${instances.length + 1}`}
                value={newContextLabels[section.key] ?? ''}
                onChange={(e) =>
                  setNewContextLabels((prev) => ({ ...prev, [section.key]: e.target.value }))
                }
                style={{ width: '100%', minWidth: 0, minHeight: '44px', padding: '8px 12px', border: '1.5px solid #b4ccc4', borderRadius: '10px', background: '#fff' }}
              />
            </label>
            <button
              type="button"
              className="button-secondary"
              onClick={() => handleAddContext(section)}
            >
              <Icon name="plus" />
              إضافة {section.contextLabel ?? 'سياق'} جديد
            </button>
          </div>
        )}
      </section>
    )
  }

  const generalFormAttachments = submission
    ? submission.attachments.filter((a) => a.scopeType === 'form_submission')
    : []

  return (
    <div className="field-stack">
      <Link className="back-link" to={`${base}/forms`}>
        <Icon name="arrow" />
        العودة إلى فهرس الاستمارات
      </Link>

      <header className="field-page-header">
        <div>
          <p className="eyebrow">
            {project.mosqueName} · {project.name} · {templateDetail.categoryLabel}
          </p>
          <h1>
            <span className="form-code-badge" dir="ltr" style={{ marginInlineEnd: '8px' }}>
              {submission?.templateCode ?? templateDetail.code}
            </span>
            {submission?.templateTitle ?? templateDetail.title}
          </h1>
          <div className="dimension-chips" style={{ marginBlockStart: '8px' }}>
            <span className="meta-chip">
              إصدار القالب: <strong>{formatNumber(submission?.templateVersion ?? templateDetail.activeVersion)}</strong>
            </span>
            <span className="meta-chip">
              المشرف: <strong>{submission?.createdByName ?? user.name}</strong>
            </span>
            {submission && (
              <span className="meta-chip">أُنشئت: {formatSaudiDateTime(submission.createdAt)}</span>
            )}
            <span className="meta-chip" dir="ltr">ID: {project.id.slice(0, 8)}</span>
          </div>
        </div>

        <div className="field-item-badges">
          {!canEdit && <span className="status-pill status-pill--readonly">للقراءة فقط</span>}
          {canEdit && (
            <SaveStatusBadge
              dirty={isDirty}
              saving={saving}
              lastSavedAt={lastSavedAt}
              isSavedRecord={Boolean(submission)}
            />
          )}
          {submission && (
            <span className={`status-pill ${submission.status === 'completed' ? 'status-pill--done' : 'status-pill--neutral'}`}>
              {submissionStatusLabels[submission.status]}
            </span>
          )}
        </div>
      </header>

      <div className="form-actions">
        {submission && (
          <>
            <button
              type="button"
              className={canEdit ? 'button-secondary compact-btn' : 'button-link compact-btn'}
              disabled={saving}
              onClick={async () => {
                setError('')
                setSavedMsg('')
                try {
                  await downloadReportFile(
                    `projects/${encodeURIComponent(project.id)}/reports/forms/${encodeURIComponent(submission.id)}?format=pdf`,
                    `form-${submission.templateCode}.pdf`,
                  )
                  setSavedMsg('تم تنزيل تقرير الاستمارة بصيغة PDF.')
                } catch (err) {
                  setError(errorMessage(err))
                }
              }}
            >
              <Icon name="download" />
              تنزيل PDF
            </button>
            <button
              type="button"
              className="button-secondary compact-btn"
              disabled={saving}
              onClick={async () => {
                setError('')
                setSavedMsg('')
                try {
                  await downloadReportFile(
                    `projects/${encodeURIComponent(project.id)}/reports/forms/${encodeURIComponent(submission.id)}?format=xlsx`,
                    `form-${submission.templateCode}.xlsx`,
                  )
                  setSavedMsg('تم تنزيل تقرير الاستمارة بصيغة Excel.')
                } catch (err) {
                  setError(errorMessage(err))
                }
              }}
            >
              <Icon name="download" />
              تنزيل Excel
            </button>
          </>
        )}
        {project.canManage && (
          <button
            type="button"
            className="button-secondary compact-btn"
            aria-expanded={showCustomization}
            onClick={() => setShowCustomization((v) => !v)}
          >
            <Icon name="sliders" />
            {showCustomization ? 'إخفاء تخصيص الأقسام والحقول' : 'تخصيص الأقسام والحقول للمشروع'}
          </button>
        )}
        <div className="form-progress-bar">
          <span className="meta-chip">منفذ: <strong>{formatNumber(progress.doneCount)}</strong></span>
          <span className="meta-chip">يحتاج معالجة: <strong>{formatNumber(progress.needsFixCount)}</strong></span>
          <span className="meta-chip">غير منطبق: <strong>{formatNumber(progress.notApplicableCount)}</strong></span>
          <span className="meta-chip">غير مفحوص: <strong>{formatNumber(progress.uncheckedCount)}</strong></span>
        </div>
      </div>

      {showCustomization && project.canManage && (
        <FormCustomizationPanel
          projectId={project.id}
          templateId={templateDetail.id}
          schema={schema}
          initialCustomization={customization}
          onSaved={(updated) => {
            setCustomization(updated)
            onRefresh()
          }}
        />
      )}

      {hiddenSectionsWithData.length > 0 && (
        <div className="form-hidden-data-banner" role="region" aria-label="بيانات محفوظة في أقسام مخفية">
          <div className="field-item-head">
            <p>
              <strong>توجد بيانات محفوظة في {formatNumber(hiddenSectionsWithData.length)} قسم/أقسام مخفية في هذا المشروع</strong>{' '}
              — لم تُحذف البيانات التاريخية ويمكنك عرضها في أي وقت.
            </p>
            <button
              type="button"
              className="button-secondary compact-btn"
              onClick={() => setShowHiddenData((v) => !v)}
            >
              {showHiddenData ? 'إخفاء الأقسام المخفية' : 'عرض البيانات المخفية'}
            </button>
          </div>
        </div>
      )}

      <section className="detail-panel field-stack" aria-labelledby="form-meta-title">
        <h2 id="form-meta-title">بيانات رأس الاستمارة (اختيارية)</h2>
        <div className="project-form inline-edit-form" style={{ maxWidth: '100%' }}>
          <div className="form-grid-2">
            <label>
              عنوان / نطاق الاستمارة (اختياري)
              <input
                type="text"
                maxLength={200}
                disabled={!canEdit}
                placeholder="مثال: الدور الأرضي — المرحلة الأولى"
                value={title}
                onChange={(e) => { setTitle(e.target.value); markDirty() }}
              />
            </label>
            <label>
              اسم / رقم المرحلة (اختياري)
              <input
                type="text"
                maxLength={200}
                disabled={!canEdit}
                placeholder="مثال: المرحلة الثانية"
                value={stageName}
                onChange={(e) => { setStageName(e.target.value); markDirty() }}
              />
            </label>
          </div>

          <div className="form-grid-2">
            <label>
              بداية المرحلة (اختياري)
              <input
                type="date"
                dir="ltr"
                disabled={!canEdit}
                value={stageStartDate}
                onChange={(e) => { setStageStartDate(e.target.value); markDirty() }}
              />
            </label>
            <label>
              نهاية المرحلة (اختياري)
              <input
                type="date"
                dir="ltr"
                disabled={!canEdit}
                value={stageEndDate}
                onChange={(e) => { setStageEndDate(e.target.value); markDirty() }}
              />
            </label>
          </div>

          <label>
            ربط بزيارة ميدانية قائمة (اختياري)
            <select
              disabled={!canEdit}
              value={visitId}
              onChange={(e) => { setVisitId(e.target.value); markDirty() }}
            >
              <option value="">بدون ربط بزيارة محددة</option>
              {visits.map((v) => (
                <option key={v.id} value={v.id}>
                  {formatSaudiDateTime(v.occurredAt)} — {v.createdByName}
                </option>
              ))}
            </select>
          </label>
        </div>
      </section>

      {visibleSections.map((sec) => renderSection(sec, false))}

      {showHiddenData && hiddenSectionsWithData.map((sec) => renderSection(sec, true))}

      <section className="detail-panel field-stack" aria-labelledby="form-general-notes-title">
        <h2 id="form-general-notes-title">ملاحظات عامة وصور عامة للاستمارة</h2>
        <div className="project-form inline-edit-form" style={{ maxWidth: '100%' }}>
          <label>
            ملاحظات عامة (اختياري)
            <textarea
              rows={3}
              maxLength={10000}
              disabled={!canEdit}
              placeholder="أي ملاحظات شاملة على الاستمارة أو توصيات للمقاول…"
              value={generalNotes}
              onChange={(e) => { setGeneralNotes(e.target.value); markDirty() }}
            />
          </label>
        </div>

        {submission ? (
          <PhotoAttachments
            projectId={project.id}
            visitId={submission.visitId ?? undefined}
            formSubmissionId={submission.id}
            attachments={generalFormAttachments}
            canEdit={canEdit}
            label="صور عامة للاستمارة"
            onChanged={onRefresh}
          />
        ) : (
          canEdit && (
            <PendingPhotoPicker
              files={pendingGeneralPhotos}
              onAdd={(added) => setPendingGeneralPhotos((prev) => [...prev, ...added])}
              onRemove={(idx) => setPendingGeneralPhotos((prev) => prev.filter((_, i) => i !== idx))}
              label="صور عامة للاستمارة"
              disabled={saving}
            />
          )
        )}

        {uploadProgress && <p className="success-banner" role="status">{uploadProgress}</p>}
        {error && <p role="alert">{error}</p>}
        {savedMsg && <p role="status" className="success-banner"><strong>{savedMsg}</strong></p>}

        {canEdit && (
          <div className="form-actions">
            <button
              type="button"
              className="button-link"
              disabled={saving}
              onClick={() => void saveSubmission('draft')}
            >
              {saving ? (uploadProgress || 'جارٍ الحفظ…') : submission ? 'حفظ التعديلات (مسودة)' : 'حفظ الاستمارة (مسودة)'}
            </button>
            <button
              type="button"
              className="button-secondary"
              disabled={saving}
              onClick={() => void saveSubmission('completed')}
            >
              <Icon name="check" />
              حفظ كمكتملة
            </button>
            {submission && (
              <button
                type="button"
                className="button-danger"
                disabled={archiving}
                onClick={() => void archiveCurrentSubmission()}
              >
                {archiving ? 'جارٍ الأرشفة…' : 'أرشفة الاستمارة'}
              </button>
            )}
          </div>
        )}
      </section>

      {submission && (
        <FormSignaturesSection
          projectId={project.id}
          submissionId={submission.id}
          userName={user.name}
          canEdit={canEdit}
        />
      )}
    </div>
  )
}
