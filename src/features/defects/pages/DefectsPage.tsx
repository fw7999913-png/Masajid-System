// Unified Open Defects page (Daily Follow-Up observations + 41 Engineering Forms needs_fix)
// with Before/After photo comparison, WhatsApp copy, and Contractor PDF export (zero financial data).
import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import type { ProjectDefectRecord, ProjectDefectsResponse } from '../../../../shared/defects'
import type { ProjectRecord } from '../../../../shared/projects'
import { EmptyState } from '../../../shared/components/EmptyState'
import { Icon } from '../../../shared/components/Icon'
import { api, errorMessage, uploadAttachmentFile } from '../../../shared/lib/api'
import { formatSaudiDateTime } from '../../../shared/lib/formatDateTime'
import { formatNumber } from '../../../shared/lib/formatNumber'
import { copyTextToClipboard, formatDefectsWhatsAppSummary } from '../../../shared/lib/whatsappSummary'
import { createRequestId } from '../../field/domain/observationStatus'
import { downloadReportFile } from '../../reports/lib/downloadReport'

type FilterTab = 'all' | 'open' | 'resolved'

export function DefectsPage({
  project,
  initialData,
}: {
  project: ProjectRecord
  initialData: ProjectDefectsResponse
}) {
  const base = `/projects/${encodeURIComponent(project.id)}`
  const [data, setData] = useState<ProjectDefectsResponse>(initialData)
  const [filter, setFilter] = useState<FilterTab>('all')
  const [onlyOpenExport, setOnlyOpenExport] = useState(true)
  const [resolvingKey, setResolvingKey] = useState<string | null>(null)
  const [resolutionNotes, setResolutionNotes] = useState('')
  const [afterFile, setAfterFile] = useState<File | null>(null)
  const [busy, setBusy] = useState(false)
  const [downloading, setDownloading] = useState(false)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')

  useEffect(() => {
    document.title = `العيوب المفتوحة — ${project.name} | مساجد`
  }, [project.name])

  const visibleItems = data.items.filter((item) => {
    if (filter === 'open') return item.status === 'open'
    if (filter === 'resolved') return item.status === 'resolved'
    return true
  })

  async function handleCopyWhatsApp() {
    const text = formatDefectsWhatsAppSummary(project, data.items, onlyOpenExport)
    const ok = await copyTextToClipboard(text)
    if (ok) setNotice('تم نسخ الملخص للواتساب')
    else setError('تعذّر النسخ إلى الحافظة تلقائيًا.')
  }

  async function handleDownloadContractorPdf() {
    setDownloading(true)
    setError('')
    setNotice('')
    try {
      const qs = onlyOpenExport ? '?onlyOpen=true' : ''
      await downloadReportFile(
        `projects/${encodeURIComponent(project.id)}/reports/defects${qs}`,
        `تقرير-العيوب-للمقاول-${project.id.slice(0, 8)}.pdf`,
      )
      setNotice('تم تنزيل تقرير العيوب للمقاول (PDF) بنجاح.')
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setDownloading(false)
    }
  }

  function startResolve(defect: ProjectDefectRecord) {
    setResolvingKey(defect.key)
    setResolutionNotes(defect.resolutionNotes)
    setAfterFile(null)
    setError('')
    setNotice('')
  }

  async function submitResolve(defect: ProjectDefectRecord) {
    setBusy(true)
    setError('')
    setNotice('')
    try {
      if (afterFile) {
        await uploadAttachmentFile({
          projectId: project.id,
          ...(defect.sourceType === 'observation'
            ? { observationId: defect.observationId ?? undefined, visitId: defect.visitId ?? undefined }
            : {
                formSubmissionId: defect.formSubmissionId ?? undefined,
                formContextKey: defect.formContextKey ?? undefined,
                formFieldKey: defect.formFieldKey ?? undefined,
              }),
          photoRole: 'after',
          clientRequestId: createRequestId(),
          caption: 'صورة بعد الإصلاح',
          file: afterFile,
        })
      }

      await api<ProjectDefectRecord>(`projects/${encodeURIComponent(project.id)}/defects/resolve`, 'POST', {
        sourceType: defect.sourceType,
        ...(defect.sourceType === 'observation'
          ? { observationId: defect.observationId }
          : {
              formSubmissionId: defect.formSubmissionId,
              formContextKey: defect.formContextKey,
              formFieldKey: defect.formFieldKey,
            }),
        status: 'resolved',
        resolutionNotes: resolutionNotes.trim(),
      })

      const refreshed = await api<ProjectDefectsResponse>(`projects/${encodeURIComponent(project.id)}/defects`)
      setData(refreshed)
      setResolvingKey(null)
      setResolutionNotes('')
      setAfterFile(null)
      setNotice('تم تسجيل معالجة العيب بنجاح.')
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="page-stack">
      <div className="subpage-header">
        <div>
          <p className="eyebrow">{project.mosqueName} · {project.name}</p>
          <h1>العيوب والملاحظات المفتوحة</h1>
        </div>
        <Link className="button-secondary compact-btn" to={base}>
          العودة للمشروع
        </Link>
      </div>

      <section className="detail-panel defects-toolbar-panel">
        <div className="defects-toolbar-top">
          <div className="filter-bar filter-pills" role="tablist" aria-label="تصفية العيوب">
            <button
              type="button"
              role="tab"
              aria-selected={filter === 'all'}
              className="filter-btn"
              onClick={() => setFilter('all')}
            >
              الكل ({formatNumber(data.items.length)})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={filter === 'open'}
              className="filter-btn"
              onClick={() => setFilter('open')}
            >
              مفتوحة ({formatNumber(data.openCount)})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={filter === 'resolved'}
              className="filter-btn"
              onClick={() => setFilter('resolved')}
            >
              تمت المعالجة ({formatNumber(data.resolvedCount)})
            </button>
          </div>

          <div className="button-row">
            <button type="button" className="button-secondary compact-btn" onClick={() => void handleCopyWhatsApp()}>
              <Icon name="copy" />
              <span>نسخ للواتساب</span>
            </button>
            <button
              type="button"
              className="button-link compact-btn"
              disabled={downloading}
              onClick={() => void handleDownloadContractorPdf()}
            >
              <Icon name="download" />
              <span>{downloading ? 'جارٍ التجهيز…' : 'تقرير العيوب للمقاول (PDF)'}</span>
            </button>
          </div>
        </div>

        <label className="checkbox-inline">
          <input
            type="checkbox"
            checked={onlyOpenExport}
            onChange={(e) => setOnlyOpenExport(e.target.checked)}
          />
          <span>تضمين العيوب المفتوحة فقط في ملخص الواتساب وتقرير المقاول</span>
        </label>

        {notice && <p className="success-banner" role="status">{notice}</p>}
        {error && <p className="field-error" role="alert">{error}</p>}
      </section>

      {visibleItems.length === 0 ? (
        <EmptyState title="لا توجد عيوب في هذا التصنيف">
          <p>تُجمع هذه القائمة تلقائيًا من ملاحظات المتابعة اليومية وبنود «يحتاج معالجة» في الاستمارات الهندسية الـ 41.</p>
          {project.assigned && (
            <Link className="button-secondary compact-btn" to={`${base}/daily-followup`}>
              تسجيل متابعة يومية أو ملاحظة
            </Link>
          )}
        </EmptyState>
      ) : (
        <div className="defects-list">
          {visibleItems.map((defect) => (
            <article key={defect.key} className="detail-panel defect-card">
              <div className="defect-card-head">
                <div className="defect-badges">
                  <span className="pill-badge">{defect.sourceBadge}</span>
                  <span className={`status-pill ${defect.status === 'resolved' ? 'status-pill--done' : 'status-pill--fix'}`}>
                    {defect.status === 'resolved' ? 'تمت المعالجة' : 'مفتوحة'}
                  </span>
                </div>
                {defect.canEdit && defect.status === 'open' && resolvingKey !== defect.key && (
                  <button
                    type="button"
                    className="button-secondary compact-btn"
                    onClick={() => startResolve(defect)}
                  >
                    <Icon name="check" />
                    <span>تمت المعالجة</span>
                  </button>
                )}
              </div>

              <h2 className="defect-title">{defect.title}</h2>

              <p className="muted-line">
                {defect.location ? <>الموقع: <strong>{defect.location}</strong> · </> : null}
                رُصدت بواسطة {defect.createdByName} · {formatSaudiDateTime(defect.createdAt)}
              </p>

              {defect.notes && <p className="defect-notes">{defect.notes}</p>}

              {defect.status === 'resolved' && (defect.resolutionNotes || defect.resolvedByName) && (
                <div className="resolution-box">
                  <strong>توثيق المعالجة:</strong>{' '}
                  {defect.resolutionNotes || 'تمت المعالجة والإغلاق.'}
                  {defect.resolvedByName && (
                    <span className="muted-line">
                      {' '}— بواسطة {defect.resolvedByName}
                      {defect.resolvedAt ? ` · ${formatSaudiDateTime(defect.resolvedAt)}` : ''}
                    </span>
                  )}
                </div>
              )}

              {(defect.beforePhotos.length > 0 || defect.afterPhotos.length > 0) && (
                <div className={defect.beforePhotos.length > 0 && defect.afterPhotos.length > 0 ? 'before-after-pair' : 'photo-thumbs'}>
                  {defect.beforePhotos.length > 0 && (
                    <div className="ba-pane">
                      <span className="ba-label ba-label--before">قبل الإصلاح</span>
                      <div className="photo-thumbs">
                        {defect.beforePhotos.map((att) => (
                          <a
                            key={att.id}
                            href={`/api/attachments/${encodeURIComponent(att.id)}/content`}
                            target="_blank"
                            rel="noreferrer"
                            className="photo-thumb-btn"
                          >
                            <img
                              src={`/api/attachments/${encodeURIComponent(att.id)}/content`}
                              alt={`قبل — ${defect.title}`}
                              loading="lazy"
                            />
                          </a>
                        ))}
                      </div>
                    </div>
                  )}

                  {defect.afterPhotos.length > 0 && (
                    <div className="ba-pane">
                      <span className="ba-label ba-label--after">بعد الإصلاح</span>
                      <div className="photo-thumbs">
                        {defect.afterPhotos.map((att) => (
                          <a
                            key={att.id}
                            href={`/api/attachments/${encodeURIComponent(att.id)}/content`}
                            target="_blank"
                            rel="noreferrer"
                            className="photo-thumb-btn"
                          >
                            <img
                              src={`/api/attachments/${encodeURIComponent(att.id)}/content`}
                              alt={`بعد — ${defect.title}`}
                              loading="lazy"
                            />
                          </a>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {resolvingKey === defect.key && (
                <div className="resolve-form">
                  <div className="field-group">
                    <label htmlFor={`res-notes-${defect.key}`}>ملاحظة الإصلاح (اختياري)</label>
                    <textarea
                      id={`res-notes-${defect.key}`}
                      rows={2}
                      value={resolutionNotes}
                      onChange={(e) => setResolutionNotes(e.target.value)}
                      placeholder="وصف مختصر لما تم إصلاحه…"
                    />
                  </div>
                  <div className="field-group">
                    <span className="field-label">صورة «بعد الإصلاح» (اختياري)</span>
                    <div className="button-row" style={{ alignItems: 'center' }}>
                      <label htmlFor={`res-photo-${defect.key}`} className="button-secondary compact-btn" style={{ cursor: 'pointer' }}>
                        <span>📷 اختيار صورة «بعد الإصلاح»</span>
                      </label>
                      <input
                        id={`res-photo-${defect.key}`}
                        type="file"
                        accept="image/jpeg,image/png,image/webp"
                        className="sr-only"
                        onChange={(e) => setAfterFile(e.target.files?.[0] ?? null)}
                      />
                      {afterFile && (
                        <span className="muted-line">{afterFile.name}</span>
                      )}
                    </div>
                  </div>
                  <div className="button-row">
                    <button
                      type="button"
                      className="button-link compact-btn"
                      disabled={busy}
                      onClick={() => void submitResolve(defect)}
                    >
                      <Icon name="check" />
                      <span>{busy ? 'جارٍ الحفظ…' : 'تأكيد إغلاق العيب'}</span>
                    </button>
                    <button
                      type="button"
                      className="button-secondary compact-btn"
                      disabled={busy}
                      onClick={() => setResolvingKey(null)}
                    >
                      إلغاء
                    </button>
                  </div>
                </div>
              )}
            </article>
          ))}
        </div>
      )}
    </div>
  )
}
