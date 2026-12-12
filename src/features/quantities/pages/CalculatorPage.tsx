import { useEffect, useState, type FormEvent } from 'react'
import { Link, useSearchParams } from 'react-router'
import type { ObservationRecord } from '../../../../shared/field'
import type { ProjectRecord } from '../../../../shared/projects'
import type { MeasurementMethod } from '../../../../shared/quantities'
import { Icon } from '../../../shared/components/Icon'
import { api, errorMessage } from '../../../shared/lib/api'
import { createRequestId } from '../../field/domain/observationStatus'
import {
  calculateMeasurement,
  measurementMethodLabels,
  measurementUnitShort,
  type OpeningDimensionInput,
} from '../domain/calculations'
import { formatDecimalDisplay } from '../domain/decimal'

interface OpeningRow extends OpeningDimensionInput {
  id: string
}

export function CalculatorPage({ projects }: { projects: readonly ProjectRecord[] }) {
  const [searchParams] = useSearchParams()
  const preselectedProjectId = searchParams.get('projectId') ?? ''
  const preselectedObservationId = searchParams.get('observationId') ?? ''

  useEffect(() => {
    document.title = 'الحاسبة الهندسية | مساجد'
  }, [])

  const writableProjects = projects.filter((p) => p.assigned)
  const initialProjectId = writableProjects.some((p) => p.id === preselectedProjectId) ? preselectedProjectId : ''

  const [method, setMethod] = useState<MeasurementMethod>('area')
  const [length, setLength] = useState('')
  const [width, setWidth] = useState('')
  const [height, setHeight] = useState('')
  const [count, setCount] = useState('')
  const [openings, setOpenings] = useState<OpeningRow[]>([])
  const [unitPrice, setUnitPrice] = useState('')

  const [showSave, setShowSave] = useState<boolean>(() => Boolean(initialProjectId))
  const [targetProjectId, setTargetProjectId] = useState<string>(initialProjectId)
  const [loadedObs, setLoadedObs] = useState<{ projectId: string; list: ObservationRecord[] }>({ projectId: '', list: [] })
  const [targetObservationId, setTargetObservationId] = useState<string>(preselectedObservationId)
  const [itemDescription, setItemDescription] = useState('')
  const [itemKey, setItemKey] = useState('')
  const [notes, setNotes] = useState('')
  const [clientRequestId, setClientRequestId] = useState<string>(() => createRequestId())
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState('')
  const [savedTarget, setSavedTarget] = useState<{ projectId: string; projectName: string; hasCost: boolean } | null>(null)

  useEffect(() => {
    if (!targetProjectId) return
    const controller = new AbortController()
    api<ObservationRecord[]>(`projects/${encodeURIComponent(targetProjectId)}/observations`, 'GET', undefined, controller.signal)
      .then((list) => {
        if (!controller.signal.aborted) setLoadedObs({ projectId: targetProjectId, list })
      })
      .catch(() => {
        if (!controller.signal.aborted) setLoadedObs({ projectId: targetProjectId, list: [] })
      })
    return () => controller.abort()
  }, [targetProjectId])

  const observations = targetProjectId && loadedObs.projectId === targetProjectId ? loadedObs.list : []

  const calculation = calculateMeasurement({
    method,
    length,
    width,
    height,
    count,
    openings: method === 'area' ? openings : undefined,
    unitPrice,
  })

  function resetCalculator() {
    setLength('')
    setWidth('')
    setHeight('')
    setCount('')
    setOpenings([])
    setUnitPrice('')
    setSaveError('')
    setSavedTarget(null)
    setClientRequestId(createRequestId())
  }

  async function saveToProject(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (saving || !calculation.ok) return
    if (!targetProjectId) {
      setSaveError('اختر مشروعًا مكلّفًا به لحفظ النتيجة.')
      return
    }
    if (!itemDescription.trim()) {
      setSaveError('أدخل وصف البند أو المقاس لحفظه في المشروع.')
      return
    }

    setSaving(true)
    setSaveError('')
    setSavedTarget(null)
    try {
      await api(`projects/${encodeURIComponent(targetProjectId)}/measurements`, 'POST', {
        observationId: targetObservationId || null,
        method,
        label: itemDescription.trim(),
        length: calculation.canonical.length,
        width: calculation.canonical.width,
        height: calculation.canonical.height,
        itemCount: calculation.canonical.itemCount,
        deduction: calculation.canonical.deduction,
        notes: notes.trim(),
        clientRequestId,
        quantityDescription: itemDescription.trim(),
        quantityItemKey: itemKey.trim() || null,
        estimatedUnitPrice: calculation.canonical.unitPrice,
        currency: 'SAR',
      })
      const proj = writableProjects.find((p) => p.id === targetProjectId)
      setSavedTarget({
        projectId: targetProjectId,
        projectName: proj?.name ?? 'المشروع',
        hasCost: calculation.canonical.unitPrice !== null,
      })
      setClientRequestId(createRequestId())
      setItemKey('')
    } catch (err) {
      setSaveError(errorMessage(err))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="field-stack">
      <Link className="back-link" to={preselectedProjectId ? `/projects/${encodeURIComponent(preselectedProjectId)}` : '/'}>
        <Icon name="arrow" />
        {preselectedProjectId ? 'العودة إلى المشروع' : 'العودة إلى المشاريع'}
      </Link>

      <header className="field-page-header">
        <div>
          <p className="eyebrow">أداة ميدانية مستقلة</p>
          <h1>الحاسبة الهندسية</h1>
          <p className="page-intro">
            احسب المساحات والأحجام والأطوال والأعداد فورًا دون الحاجة لاختيار مشروع، ويمكنك حفظ النتيجة في أي مشروع مكلّف به بضغطة واحدة.
          </p>
        </div>
      </header>

      <section className="detail-panel field-stack" aria-labelledby="calc-inputs-title">
        <h2 id="calc-inputs-title">نوع الحساب والمدخلات</h2>

        <div className="filter-bar" role="group" aria-label="طريقة الحساب الهندسي">
          {(Object.entries(measurementMethodLabels) as [MeasurementMethod, string][]).map(([key, label]) => (
            <button
              key={key}
              type="button"
              className="filter-btn"
              aria-pressed={method === key}
              onClick={() => {
                setMethod(key)
                setSaveError('')
                setSavedTarget(null)
              }}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="project-form inline-edit-form">
          {method !== 'count' && (
            <div className="form-grid-2">
              <label>
                الطول (م)
                <input
                  inputMode="decimal"
                  dir="ltr"
                  value={length}
                  onChange={(e) => setLength(e.target.value)}
                  placeholder="مثال: 12.5"
                />
              </label>
              {(method === 'area' || method === 'volume') && (
                <label>
                  {method === 'area' ? 'العرض أو الارتفاع (م)' : 'العرض (م)'}
                  <input
                    inputMode="decimal"
                    dir="ltr"
                    value={width}
                    onChange={(e) => setWidth(e.target.value)}
                    placeholder="مثال: 3.2"
                  />
                </label>
              )}
            </div>
          )}

          <div className="form-grid-2">
            {method === 'volume' && (
              <label>
                الارتفاع / السماكة (م)
                <input
                  inputMode="decimal"
                  dir="ltr"
                  value={height}
                  onChange={(e) => setHeight(e.target.value)}
                  placeholder="مثال: 0.25"
                />
              </label>
            )}
            <label>
              {method === 'count' ? 'العدد' : 'العدد / التكرار (اختياري — الافتراضي 1)'}
              <input
                inputMode="decimal"
                dir="ltr"
                value={count}
                onChange={(e) => setCount(e.target.value)}
                placeholder={method === 'count' ? 'مثال: 24' : '1'}
              />
            </label>
            <label>
              سعر الوحدة التقديري بالريال (اختياري)
              <input
                inputMode="decimal"
                dir="ltr"
                value={unitPrice}
                onChange={(e) => setUnitPrice(e.target.value)}
                placeholder="اتركه فارغًا إن لم يُحدد"
              />
            </label>
          </div>

          {method === 'area' && (
            <fieldset className="openings-list">
              <legend>طرح فتحات الأبواب والنوافذ (اختياري)</legend>
              {openings.map((op, index) => (
                <div key={op.id} className="opening-row">
                  <label>
                    عرض الفتحة {index + 1} (م)
                    <input
                      inputMode="decimal"
                      dir="ltr"
                      value={op.width}
                      onChange={(e) =>
                        setOpenings((prev) => prev.map((row) => (row.id === op.id ? { ...row, width: e.target.value } : row)))
                      }
                      placeholder="1.2"
                    />
                  </label>
                  <label>
                    ارتفاع الفتحة {index + 1} (م)
                    <input
                      inputMode="decimal"
                      dir="ltr"
                      value={op.height}
                      onChange={(e) =>
                        setOpenings((prev) => prev.map((row) => (row.id === op.id ? { ...row, height: e.target.value } : row)))
                      }
                      placeholder="2.2"
                    />
                  </label>
                  <label>
                    العدد
                    <input
                      inputMode="decimal"
                      dir="ltr"
                      value={op.count ?? '1'}
                      onChange={(e) =>
                        setOpenings((prev) => prev.map((row) => (row.id === op.id ? { ...row, count: e.target.value } : row)))
                      }
                      placeholder="1"
                    />
                  </label>
                  <button
                    type="button"
                    className="button-secondary compact-btn"
                    onClick={() => setOpenings((prev) => prev.filter((row) => row.id !== op.id))}
                  >
                    حذف
                  </button>
                </div>
              ))}
              <div>
                <button
                  type="button"
                  className="button-secondary compact-btn"
                  onClick={() => setOpenings((prev) => [...prev, { id: createRequestId(), width: '', height: '', count: '1' }])}
                >
                  + إضافة فتحة (باب / نافذة)
                </button>
              </div>
            </fieldset>
          )}

          <div className="form-actions">
            <button type="button" className="button-secondary compact-btn" onClick={resetCalculator}>
              تفريغ الحقول
            </button>
          </div>
        </div>

        <div className="calc-result-box" role="region" aria-label="نتيجة الحاسبة الهندسية" aria-live="polite">
          {calculation.ok ? (
            <>
              <div>
                <span className="field-label">الصافي المحسوب</span>
                <p className="calc-result-primary">
                  {formatDecimalDisplay(calculation.netQuantity, 4)} {measurementUnitShort[calculation.unit]}
                </p>
              </div>
              <div className="calc-result-meta">
                {method === 'area' && calculation.deduction > 0n && (
                  <>
                    <span>الإجمالي قبل الطرح: <strong>{formatDecimalDisplay(calculation.grossQuantity, 4)} م²</strong></span>
                    <span>الفتحات المطروحة: <strong>{formatDecimalDisplay(calculation.deduction, 4)} م²</strong></span>
                  </>
                )}
                <span>
                  التكلفة التقديرية:{' '}
                  <strong>
                    {calculation.estimatedTotal !== null
                      ? `${formatDecimalDisplay(calculation.estimatedTotal, 2)} ريال`
                      : 'لم يُحدد (لم يُدخل سعر وحدة)'}
                  </strong>
                </span>
              </div>
            </>
          ) : (
            <p className="view-description">{calculation.error}</p>
          )}
        </div>
      </section>

      <section className="detail-panel field-stack" aria-labelledby="calc-save-title">
        <div className="field-item-head">
          <h2 id="calc-save-title">حفظ النتيجة في مشروع</h2>
          {!showSave && (
            <button
              type="button"
              className="button-link"
              disabled={!calculation.ok || writableProjects.length === 0}
              onClick={() => setShowSave(true)}
            >
              حفظ النتيجة في مشروع
            </button>
          )}
        </div>

        {writableProjects.length === 0 ? (
          <p className="view-description">لا توجد مشاريع مكلّف بها حاليًا للحفظ فيها؛ يمكنك الاستمرار باستخدام الحاسبة بشكل مستقل.</p>
        ) : showSave ? (
          <form className="project-form inline-edit-form" onSubmit={saveToProject}>
            <div className="form-grid-2">
              <label>
                المشروع المستهدف
                <select
                  required
                  value={targetProjectId}
                  onChange={(e) => {
                    setTargetProjectId(e.target.value)
                    setTargetObservationId('')
                    setSavedTarget(null)
                  }}
                >
                  <option value="">اختر مشروعًا…</option>
                  {writableProjects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} — {p.mosqueName}
                    </option>
                  ))}
                </select>
              </label>

              <label>
                ربط بملاحظة قائمة (اختياري)
                <select
                  value={targetObservationId}
                  disabled={!targetProjectId}
                  onChange={(e) => setTargetObservationId(e.target.value)}
                >
                  <option value="">بدون ربط بملاحظة محددة</option>
                  {observations.map((obs) => (
                    <option key={obs.id} value={obs.id}>
                      {obs.description.slice(0, 70)}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <div className="form-grid-2">
              <label>
                وصف المقاس وبند الحصر
                <input
                  required
                  maxLength={200}
                  value={itemDescription}
                  onChange={(e) => setItemDescription(e.target.value)}
                  placeholder="مثال: دهان جدران قاعة الصلاة"
                />
              </label>
              <label>
                رمز بند الحصر (اختياري — يُولّد تلقائيًا إن تُرك فارغًا)
                <input
                  dir="ltr"
                  maxLength={100}
                  value={itemKey}
                  onChange={(e) => setItemKey(e.target.value)}
                  placeholder="مثال: PAINT-01"
                />
              </label>
            </div>

            <label>
              ملاحظات إضافية (اختياري)
              <textarea rows={2} maxLength={5000} value={notes} onChange={(e) => setNotes(e.target.value)} />
            </label>

            {saveError && <p role="alert">{saveError}</p>}
            {savedTarget && (
              <div className="upcoming-note" role="status">
                <Icon name="check" />
                <div>
                  <p>
                    <strong>تم حفظ المقاس وبند الكمية{savedTarget.hasCost ? ' والتكلفة التقديرية' : ''} في «{savedTarget.projectName}».</strong>
                  </p>
                  <div className="form-actions" style={{ marginBlockStart: '8px' }}>
                    <Link className="button-secondary compact-btn" to={`/projects/${encodeURIComponent(savedTarget.projectId)}/quantities`}>
                      فتح المقاسات والكميات
                    </Link>
                    <Link className="button-secondary compact-btn" to={`/projects/${encodeURIComponent(savedTarget.projectId)}/costs`}>
                      فتح التكاليف
                    </Link>
                  </div>
                </div>
              </div>
            )}

            <div className="form-actions">
              <button className="button-link" disabled={saving || !calculation.ok}>
                {saving ? 'جارٍ الحفظ…' : 'تأكيد الحفظ في المشروع'}
              </button>
            </div>
          </form>
        ) : (
          <p className="view-description">أدخل الأبعاد أعلاه ثم اضغط «حفظ النتيجة في مشروع» لتحويلها مباشرة إلى مقاس وبند حصر داخل المشروع.</p>
        )}
      </section>
    </div>
  )
}
