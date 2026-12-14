import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import type { VisitRecord } from '../../../../shared/field'
import type { ProjectFormsCatalogResponse } from '../../../../shared/forms'
import type { ProjectRecord } from '../../../../shared/projects'
import { EmptyState } from '../../../shared/components/EmptyState'
import { Icon } from '../../../shared/components/Icon'
import { errorMessage } from '../../../shared/lib/api'
import { formatSaudiDateTime } from '../../../shared/lib/formatDateTime'
import { formatNumber } from '../../../shared/lib/formatNumber'
import { submissionStatusLabels } from '../../forms/domain/formsEngine'
import { downloadReportFile } from '../lib/downloadReport'

export function ReportsPage({
  project,
  visits,
  formsCatalog,
}: {
  project: ProjectRecord
  visits: readonly VisitRecord[]
  formsCatalog: ProjectFormsCatalogResponse
}) {
  useEffect(() => {
    document.title = `التقارير الرسمية — ${project.name} | مساجد`
  }, [project.name])

  const [selectedVisitId, setSelectedVisitId] = useState('')
  const [fromDate, setFromDate] = useState('')
  const [toDate, setToDate] = useState('')
  const [includePhotos, setIncludePhotos] = useState(true)
  const [busyKey, setBusyKey] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [statusMsg, setStatusMsg] = useState('')

  const base = `/projects/${encodeURIComponent(project.id)}`
  const pid = encodeURIComponent(project.id)

  async function triggerDownload(key: string, apiPath: string, fallbackName: string, successLabel: string) {
    setBusyKey(key)
    setError('')
    setStatusMsg('')
    try {
      await downloadReportFile(apiPath, fallbackName)
      setStatusMsg(`تم تجهيز وتنزيل ${successLabel} بنجاح.`)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusyKey(null)
    }
  }

  function visitsQuery(format: 'pdf' | 'xlsx'): string {
    const params = new URLSearchParams({ format })
    if (selectedVisitId) params.set('visitId', selectedVisitId)
    if (fromDate) params.set('fromDate', fromDate)
    if (toDate) params.set('toDate', toDate)
    if (!includePhotos) params.set('includePhotos', 'false')
    return `projects/${pid}/reports/visits?${params.toString()}`
  }

  return (
    <div className="field-stack">
      <Link className="back-link" to={base}>
        <Icon name="arrow" />
        العودة إلى المشروع
      </Link>

      <header className="field-page-header">
        <div>
          <p className="eyebrow">جمعية عمارة بيوت الله · {project.mosqueName} · {project.name}</p>
          <h1>التقارير الرسمية (PDF وExcel)</h1>
          <p className="page-intro">
            صدّر تقارير رسمية جاهزة للطباعة والاعتماد بشعار جمعية عمارة بيوت الله بصيغتي PDF (A4 عربي متصل بروابط صور داخلية) وExcel (RTL).
          </p>
        </div>
        {!project.assigned && <span className="status-pill status-pill--readonly">للقراءة فقط (يُسمح بالتنزيل)</span>}
      </header>

      <nav className="field-subnav" aria-label="التنقل داخل المشروع">
        <Link className="button-secondary compact-btn" to={`${base}/forms`}>الاستمارات الهندسية</Link>
        <Link className="button-secondary compact-btn" to={`${base}/daily-followup`}>المتابعة اليومية</Link>
        <Link className="button-secondary compact-btn" to={`${base}/costs`}>التكاليف والمقارنة</Link>
      </nav>

      {error && <p className="field-error" role="alert">{error}</p>}
      {statusMsg && <p className="success-banner" role="status">{statusMsg}</p>}

      <div className="desktop-two-col">
        {/* 1. Executive Summary Report */}
        <section className="detail-panel field-stack" aria-labelledby="rep-summary-title">
          <div className="field-item-head">
            <div>
              <h2 id="rep-summary-title">التقرير الشامل للمشروع (الملخص التنفيذي)</h2>
              <p className="view-description">
                يجمع بطاقة المسجد والمشروع، وملخص الاستمارات الهندسية المعبّأة وحالاتها، والملاحظات المفتوحة، والملخص المالي لكل عملة.
              </p>
            </div>
          </div>
          <div className="form-actions">
            <button
              type="button"
              className="button-link"
              disabled={busyKey !== null}
              onClick={() =>
                void triggerDownload(
                  'summary-pdf',
                  `projects/${pid}/reports/summary?format=pdf`,
                  `executive-summary-${project.id.slice(0, 8)}.pdf`,
                  'التقرير الشامل (PDF)',
                )
              }
            >
              <Icon name="download" />
              {busyKey === 'summary-pdf' ? 'جارٍ إعداد PDF…' : 'تنزيل PDF — الملخص التنفيذي'}
            </button>
            <button
              type="button"
              className="button-secondary"
              disabled={busyKey !== null}
              onClick={() =>
                void triggerDownload(
                  'summary-xlsx',
                  `projects/${pid}/reports/summary?format=xlsx`,
                  `executive-summary-${project.id.slice(0, 8)}.xlsx`,
                  'التقرير الشامل (Excel)',
                )
              }
            >
              <Icon name="download" />
              {busyKey === 'summary-xlsx' ? 'جارٍ إعداد Excel…' : 'تنزيل Excel — الملخص التنفيذي'}
            </button>
          </div>
        </section>

        {/* 3. Measurements, Quantities & Costs Financial Report */}
        <section className="detail-panel field-stack" aria-labelledby="rep-costs-title">
          <div>
            <h2 id="rep-costs-title">تقرير حصر الكميات والمقاسات والتكاليف والمقارنة المالية</h2>
            <p className="view-description">
              يفصل التكلفة التقديرية عن الفعلية لكل عملة، ويعرض القيم غير المسعّرة كـ «لم يُحدد» دون تحويلها أبدًا إلى صفر، ويمنع تضاعف الأرقام في المشاريع المشتركة.
            </p>
          </div>
          <div className="form-actions">
            <button
              type="button"
              className="button-secondary"
              disabled={busyKey !== null}
              onClick={() =>
                void triggerDownload(
                  'costs-pdf',
                  `projects/${pid}/reports/costs?format=pdf`,
                  `costs-report-${project.id.slice(0, 8)}.pdf`,
                  'تقرير الكميات والتكاليف (PDF)',
                )
              }
            >
              <Icon name="download" />
              {busyKey === 'costs-pdf' ? 'جارٍ إعداد PDF…' : 'تنزيل PDF — الكميات والتكاليف'}
            </button>
            <button
              type="button"
              className="button-secondary"
              disabled={busyKey !== null}
              onClick={() =>
                void triggerDownload(
                  'costs-xlsx',
                  `projects/${pid}/reports/costs?format=xlsx`,
                  `costs-report-${project.id.slice(0, 8)}.xlsx`,
                  'تقرير الكميات والتكاليف (Excel)',
                )
              }
            >
              <Icon name="download" />
              {busyKey === 'costs-xlsx' ? 'جارٍ إعداد Excel…' : 'تنزيل Excel — الكميات والتكاليف'}
            </button>
          </div>
        </section>
      </div>

      {/* 2. Daily Follow-up, Visits & Observations Report */}
      <section className="detail-panel field-stack" aria-labelledby="rep-visits-title">
        <div>
          <h2 id="rep-visits-title">تقرير المتابعة اليومية والزيارات والملاحظات</h2>
          <p className="view-description">
            يعرض الزيارات بتوقيت السعودية وبنود المتابعة والملاحظات مع روابط صور داخلية تقفز مباشرة لكل صورة موثّقة، ويمكن تصفيته بفترة زمنية أو زيارة محددة.
          </p>
        </div>

        <div className="project-form inline-edit-form" style={{ maxWidth: '100%' }}>
          <div className="form-grid-2">
            <label>
              تصفية حسب زيارة محددة (اختياري)
              <select value={selectedVisitId} onChange={(e) => setSelectedVisitId(e.target.value)}>
                <option value="">جميع الزيارات ({formatNumber(visits.length)})</option>
                {visits.map((v) => (
                  <option key={v.id} value={v.id}>
                    {formatSaudiDateTime(v.occurredAt)} — {v.createdByName}
                  </option>
                ))}
              </select>
            </label>
            <div className="form-grid-2">
              <label>
                من تاريخ (اختياري)
                <input type="date" dir="ltr" value={fromDate} onChange={(e) => setFromDate(e.target.value)} />
              </label>
              <label>
                إلى تاريخ (اختياري)
                <input type="date" dir="ltr" value={toDate} onChange={(e) => setToDate(e.target.value)} />
              </label>
            </div>
          </div>

          <label className="check-row" style={{ margin: 0 }}>
            <input type="checkbox" checked={includePhotos} onChange={(e) => setIncludePhotos(e.target.checked)} />
            <span>تضمين الصور المرفقة بالزيارات والبنود داخل تقرير PDF</span>
          </label>
        </div>

        <div className="form-actions">
          <button
            type="button"
            className="button-secondary"
            disabled={busyKey !== null}
            onClick={() =>
              void triggerDownload(
                'visits-pdf',
                visitsQuery('pdf'),
                `visits-report-${project.id.slice(0, 8)}.pdf`,
                'تقرير الزيارات والمتابعة (PDF)',
              )
            }
          >
            <Icon name="download" />
            {busyKey === 'visits-pdf' ? 'جارٍ إعداد PDF…' : 'تنزيل PDF — الزيارات والملاحظات'}
          </button>
          <button
            type="button"
            className="button-secondary"
            disabled={busyKey !== null}
            onClick={() =>
              void triggerDownload(
                'visits-xlsx',
                visitsQuery('xlsx'),
                `visits-report-${project.id.slice(0, 8)}.xlsx`,
                'تقرير الزيارات والمتابعة (Excel)',
              )
            }
          >
            <Icon name="download" />
            {busyKey === 'visits-xlsx' ? 'جارٍ إعداد Excel…' : 'تنزيل Excel — الزيارات والملاحظات'}
          </button>
        </div>
      </section>

      {/* 4. Contractor Defects Report (PDF — strictly zero financial data) */}
      <section className="detail-panel field-stack" aria-labelledby="rep-defects-title">
        <div>
          <h2 id="rep-defects-title">تقرير العيوب والملاحظات للمقاول (قبل / بعد)</h2>
          <p className="view-description">
            تقرير مخصص لإرساله للمقاول يعرض العيوب ومواقعها وروابط صور التوثيق (قبل / بعد) فقط دون أي تكاليف أو أسعار داخلية.
          </p>
        </div>
        <div className="form-actions">
          <button
            type="button"
            className="button-secondary"
            disabled={busyKey !== null}
            onClick={() =>
              void triggerDownload(
                'defects-open-pdf',
                `projects/${pid}/reports/defects?onlyOpen=true`,
                `contractor-defects-open-${project.id.slice(0, 8)}.pdf`,
                'تقرير العيوب المفتوحة للمقاول (PDF)',
              )
            }
          >
            <Icon name="download" />
            {busyKey === 'defects-open-pdf' ? 'جارٍ إعداد PDF…' : 'تنزيل PDF — العيوب المفتوحة للمقاول'}
          </button>
          <button
            type="button"
            className="button-secondary"
            disabled={busyKey !== null}
            onClick={() =>
              void triggerDownload(
                'defects-all-pdf',
                `projects/${pid}/reports/defects`,
                `contractor-defects-all-${project.id.slice(0, 8)}.pdf`,
                'تقرير العيوب الشامل مع قبل/بعد (PDF)',
              )
            }
          >
            <Icon name="download" />
            {busyKey === 'defects-all-pdf' ? 'جارٍ إعداد PDF…' : 'تنزيل PDF — الشامل (قبل / بعد)'}
          </button>
        </div>
      </section>

      {/* 4. Individual Engineering Forms Reports */}
      <section className="detail-panel field-stack" aria-labelledby="rep-forms-title">
        <div>
          <h2 id="rep-forms-title">تقارير الاستمارات الهندسية الفردية ({formatNumber(formsCatalog.submissions.length)})</h2>
          <p className="view-description">
            تصدير أي استمارة معبّأة بجميع أقسامها وسياقاتها المكررة وصورها المرتبطة بكل بند وخانة التوقيع والاعتماد.
          </p>
        </div>

        {formsCatalog.submissions.length > 0 ? (
          <div className="field-stack">
            {formsCatalog.submissions.map((sub) => (
              <article
                key={sub.id}
                className="field-item-card"
                aria-label={`تقرير ${sub.templateCode} — ${sub.templateTitle}`}
              >
                <div className="field-item-head">
                  <div className="field-item-badges">
                    <span className="form-code-badge" dir="ltr">{sub.templateCode}</span>
                    <span className={`status-pill ${sub.status === 'completed' ? 'status-pill--done' : 'status-pill--neutral'}`}>{submissionStatusLabels[sub.status]}</span>
                    <span className="meta-chip">إصدار {formatNumber(sub.templateVersion)}</span>
                    <span className="meta-chip">صور: {formatNumber(sub.attachmentCount)}</span>
                  </div>
                  <div className="form-actions">
                    <button
                      type="button"
                      className="button-secondary compact-btn"
                      disabled={busyKey !== null}
                      onClick={() =>
                        void triggerDownload(
                          `form-pdf-${sub.id}`,
                          `projects/${pid}/reports/forms/${encodeURIComponent(sub.id)}?format=pdf`,
                          `form-${sub.templateCode}.pdf`,
                          `استمارة ${sub.templateCode} (PDF)`,
                        )
                      }
                    >
                      <Icon name="download" />
                      {busyKey === `form-pdf-${sub.id}` ? 'جارٍ التجهيز…' : 'تنزيل PDF'}
                    </button>
                    <button
                      type="button"
                      className="button-secondary compact-btn"
                      disabled={busyKey !== null}
                      onClick={() =>
                        void triggerDownload(
                          `form-xlsx-${sub.id}`,
                          `projects/${pid}/reports/forms/${encodeURIComponent(sub.id)}?format=xlsx`,
                          `form-${sub.templateCode}.xlsx`,
                          `استمارة ${sub.templateCode} (Excel)`,
                        )
                      }
                    >
                      <Icon name="download" />
                      {busyKey === `form-xlsx-${sub.id}` ? 'جارٍ التجهيز…' : 'تنزيل Excel'}
                    </button>
                  </div>
                </div>
                <h3 className="field-item-title">
                  {sub.templateTitle}
                  {sub.title ? ` — ${sub.title}` : ''}
                </h3>
                <div className="field-item-meta">
                  <span>المنشئ: <strong>{sub.createdByName}</strong></span>
                  <span>آخر تحديث: {formatSaudiDateTime(sub.updatedAt)}</span>
                </div>
              </article>
            ))}
          </div>
        ) : (
          <EmptyState title="لا توجد استمارات هندسية معبّأة بعد">
            <p>عند تعبئة أي استمارة من الاستمارات الـ 41 ستظهر هنا مباشرة للتصدير بصيغتي PDF وExcel.</p>
            <Link className="button-secondary" to={`${base}/forms`}>فتح الاستمارات الهندسية</Link>
          </EmptyState>
        )}
      </section>
    </div>
  )
}
