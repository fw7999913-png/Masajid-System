import { useEffect, useState, type FormEvent } from 'react'
import { Link, useSearchParams } from 'react-router'
import type { ObservationRecord } from '../../../../shared/field'
import type { ProjectRecord } from '../../../../shared/projects'
import type { MeasurementMethod, MeasurementRecord, MeasurementUnit, QuantityItemRecord } from '../../../../shared/quantities'
import { EmptyState } from '../../../shared/components/EmptyState'
import { Icon } from '../../../shared/components/Icon'
import { api, errorMessage } from '../../../shared/lib/api'
import { formatSaudiDateTime } from '../../../shared/lib/formatDateTime'
import { formatNumber } from '../../../shared/lib/formatNumber'
import { createRequestId } from '../../field/domain/observationStatus'
import {
  calculateMeasurement,
  measurementMethodLabels,
  measurementUnitLabels,
  measurementUnitShort,
} from '../domain/calculations'
import { formatDecimalDisplay, parseDecimal, toCanonicalDecimal } from '../domain/decimal'

export function QuantitiesPage({
  project,
  measurements,
  quantities,
  observations,
  onRefresh,
}: {
  project: ProjectRecord
  measurements: readonly MeasurementRecord[]
  quantities: readonly QuantityItemRecord[]
  observations: readonly ObservationRecord[]
  onRefresh: () => void
}) {
  const [searchParams] = useSearchParams()
  const preselectedObsId = searchParams.get('observationId') ?? ''

  useEffect(() => {
    document.title = `المقاسات والكميات — ${project.name} | مساجد`
  }, [project.name])

  // Measurement form state
  const [method, setMethod] = useState<MeasurementMethod>('area')
  const [label, setLabel] = useState('')
  const [length, setLength] = useState('')
  const [width, setWidth] = useState('')
  const [height, setHeight] = useState('')
  const [itemCount, setItemCount] = useState('')
  const [deduction, setDeduction] = useState('')
  const [observationId, setObservationId] = useState(preselectedObsId)
  const [mNotes, setMNotes] = useState('')
  const [alsoCreateQuantity, setAlsoCreateQuantity] = useState(true)
  const [mRequestId, setMRequestId] = useState(() => createRequestId())
  const [savingM, setSavingM] = useState(false)
  const [mError, setMError] = useState('')
  const [notice, setNotice] = useState('')

  // Direct quantity item form state
  const [showDirectForm, setShowDirectForm] = useState(false)
  const [qDesc, setQDesc] = useState('')
  const [qKey, setQKey] = useState('')
  const [qUnit, setQUnit] = useState<MeasurementUnit>('m2')
  const [qQty, setQQty] = useState('')
  const [qObsId, setQObsId] = useState(preselectedObsId)
  const [qNotes, setQNotes] = useState('')
  const [qRequestId, setQRequestId] = useState(() => createRequestId())
  const [savingQ, setSavingQ] = useState(false)
  const [qError, setQError] = useState('')

  // Inline edit state
  const [editingQId, setEditingQId] = useState<string | null>(null)
  const [editQError, setEditQError] = useState('')
  const [busyId, setBusyId] = useState<string | null>(null)

  const liveCalc = calculateMeasurement({
    method,
    length,
    width,
    height,
    count: itemCount,
    deductionArea: method === 'area' ? deduction : undefined,
  })

  async function submitMeasurement(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (savingM) return
    if (!liveCalc.ok) {
      setMError(liveCalc.error)
      return
    }
    if (alsoCreateQuantity && !label.trim()) {
      setMError('أدخل عنوان المقاس لإنشاء بند الحصر المرتبط به.')
      return
    }
    setSavingM(true)
    setMError('')
    setNotice('')
    try {
      await api(`projects/${encodeURIComponent(project.id)}/measurements`, 'POST', {
        observationId: observationId || null,
        method,
        label: label.trim() || null,
        length: liveCalc.canonical.length,
        width: liveCalc.canonical.width,
        height: liveCalc.canonical.height,
        itemCount: liveCalc.canonical.itemCount,
        deduction: liveCalc.canonical.deduction,
        notes: mNotes.trim(),
        clientRequestId: mRequestId,
        quantityDescription: alsoCreateQuantity ? label.trim() : null,
      })
      setLabel('')
      setLength('')
      setWidth('')
      setHeight('')
      setItemCount('')
      setDeduction('')
      setMNotes('')
      setMRequestId(createRequestId())
      setNotice('تم حفظ المقاس الميداني بنجاح.')
      onRefresh()
    } catch (err) {
      setMError(errorMessage(err))
    } finally {
      setSavingM(false)
    }
  }

  async function submitDirectQuantity(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (savingQ) return
    const parsedQty = parseDecimal(qQty)
    if (!parsedQty.ok) {
      setQError(parsedQty.error)
      return
    }
    setSavingQ(true)
    setQError('')
    setNotice('')
    try {
      await api(`projects/${encodeURIComponent(project.id)}/quantities`, 'POST', {
        itemKey: qKey.trim() || null,
        description: qDesc.trim(),
        unit: qUnit,
        quantity: toCanonicalDecimal(parsedQty.value),
        observationId: qObsId || null,
        notes: qNotes.trim(),
        clientRequestId: qRequestId,
      })
      setQDesc('')
      setQKey('')
      setQQty('')
      setQNotes('')
      setQRequestId(createRequestId())
      setShowDirectForm(false)
      setNotice('تم حفظ بند الكمية المباشرة بنجاح.')
      onRefresh()
    } catch (err) {
      setQError(errorMessage(err))
    } finally {
      setSavingQ(false)
    }
  }

  async function saveQuantityEdit(item: QuantityItemRecord, event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const desc = String(form.get('description') ?? '').trim()
    const notes = String(form.get('notes') ?? '').trim()
    const payload: Record<string, unknown> = { description: desc, notes }
    if (!item.measurementId) {
      const rawQty = String(form.get('quantity') ?? '')
      const parsed = parseDecimal(rawQty)
      if (!parsed.ok) {
        setEditQError(parsed.error)
        return
      }
      payload.quantity = toCanonicalDecimal(parsed.value)
    }
    setBusyId(item.id)
    setEditQError('')
    setNotice('')
    try {
      await api(`projects/${encodeURIComponent(project.id)}/quantities/${encodeURIComponent(item.id)}`, 'PATCH', payload)
      setEditingQId(null)
      setNotice('تم تحديث بند الحصر بنجاح.')
      onRefresh()
    } catch (err) {
      setEditQError(errorMessage(err))
    } finally {
      setBusyId(null)
    }
  }

  async function archiveItem(kind: 'measurements' | 'quantities', id: string) {
    setBusyId(id)
    setNotice('')
    try {
      await api(`projects/${encodeURIComponent(project.id)}/${kind}/${encodeURIComponent(id)}/archive`, 'POST', {})
      setNotice('تمت أرشفة السجل بنجاح.')
      onRefresh()
    } catch (err) {
      setMError(errorMessage(err))
    } finally {
      setBusyId(null)
    }
  }

  const base = `/projects/${encodeURIComponent(project.id)}`

  return (
    <div className="field-stack">
      <Link className="back-link" to={base}>
        <Icon name="arrow" />
        العودة إلى المشروع
      </Link>

      <header className="field-page-header">
        <div>
          <p className="eyebrow">{project.mosqueName} · {project.name}</p>
          <h1>المقاسات وحصر الكميات</h1>
        </div>
        {!project.assigned && <span className="status-pill status-pill--readonly">للقراءة فقط</span>}
      </header>

      <nav className="field-subnav" aria-label="التنقل داخل المشروع">
        <Link className="button-secondary compact-btn" to={`${base}/costs`}>التكاليف والمقارنة</Link>
        <Link className="button-secondary compact-btn" to={`/calculator?projectId=${encodeURIComponent(project.id)}`}>الحاسبة الهندسية</Link>
        <Link className="button-secondary compact-btn" to={`${base}/daily-followup`}>المتابعة اليومية</Link>
      </nav>

      {notice && <p className="success-banner" role="status">{notice}</p>}

      {project.assigned && (
        <section className="detail-panel field-stack" aria-labelledby="add-measurement-title">
          <div className="field-item-head">
            <h2 id="add-measurement-title">إضافة مقاس ميداني جديد</h2>
            <button
              type="button"
              className="button-secondary compact-btn"
              onClick={() => setShowDirectForm((v) => !v)}
            >
              {showDirectForm ? 'إخفاء بند الكمية المباشرة' : '+ إضافة بند كمية مباشر'}
            </button>
          </div>

          <form className="project-form inline-edit-form" onSubmit={submitMeasurement}>
            <div className="form-grid-2">
              <label>
                طريقة الحساب
                <select value={method} onChange={(e) => setMethod(e.target.value as MeasurementMethod)}>
                  {(Object.entries(measurementMethodLabels) as [MeasurementMethod, string][]).map(([key, txt]) => (
                    <option key={key} value={key}>{txt}</option>
                  ))}
                </select>
              </label>
              <label>
                وصف / عنوان المقاس
                <input
                  maxLength={200}
                  value={label}
                  onChange={(e) => setLabel(e.target.value)}
                  placeholder="مثال: دهان الجدار الشرقي"
                  required={alsoCreateQuantity}
                />
              </label>
            </div>

            <div className="form-grid-2">
              {method !== 'count' && (
                <label>
                  الطول (م)
                  <input inputMode="decimal" dir="ltr" value={length} onChange={(e) => setLength(e.target.value)} placeholder="10" />
                </label>
              )}
              {(method === 'area' || method === 'volume') && (
                <label>
                  {method === 'area' ? 'العرض / الارتفاع (م)' : 'العرض (م)'}
                  <input inputMode="decimal" dir="ltr" value={width} onChange={(e) => setWidth(e.target.value)} placeholder="3.5" />
                </label>
              )}
              {method === 'volume' && (
                <label>
                  الارتفاع / السماكة (م)
                  <input inputMode="decimal" dir="ltr" value={height} onChange={(e) => setHeight(e.target.value)} placeholder="0.2" />
                </label>
              )}
              <label>
                {method === 'count' ? 'العدد' : 'العدد / التكرار (اختياري)'}
                <input inputMode="decimal" dir="ltr" value={itemCount} onChange={(e) => setItemCount(e.target.value)} placeholder="1" />
              </label>
              {method === 'area' && (
                <label>
                  مساحة فتحات مطروحة م² (اختياري)
                  <input inputMode="decimal" dir="ltr" value={deduction} onChange={(e) => setDeduction(e.target.value)} placeholder="0" />
                </label>
              )}
            </div>

            <div className="form-grid-2">
              <label>
                ربط بملاحظة داخل المشروع (اختياري)
                <select value={observationId} onChange={(e) => setObservationId(e.target.value)}>
                  <option value="">بدون ربط بملاحظة</option>
                  {observations.map((obs) => (
                    <option key={obs.id} value={obs.id}>{obs.description.slice(0, 70)}</option>
                  ))}
                </select>
              </label>
              <label>
                ملاحظات إضافية (اختياري)
                <input maxLength={5000} value={mNotes} onChange={(e) => setMNotes(e.target.value)} />
              </label>
            </div>

            <label className="check-row">
              <input
                type="checkbox"
                checked={alsoCreateQuantity}
                onChange={(e) => setAlsoCreateQuantity(e.target.checked)}
              />
              إنشاء بند حصر كميات فريد مرتبط بهذا المقاس تلقائيًا
            </label>

            <div className="calc-result-box" aria-live="polite">
              {liveCalc.ok ? (
                <span>
                  الناتج المحسوب:{' '}
                  <strong>{formatDecimalDisplay(liveCalc.netQuantity, 4)} {measurementUnitShort[liveCalc.unit]}</strong>
                </span>
              ) : (
                <span className="view-description">{liveCalc.error}</span>
              )}
            </div>

            {mError && <p role="alert">{mError}</p>}
            <div className="form-actions">
              <button className="button-link" disabled={savingM || !liveCalc.ok}>
                {savingM ? 'جارٍ الحفظ…' : 'حفظ المقاس'}
              </button>
            </div>
          </form>

          {showDirectForm && (
            <form className="project-form inline-edit-form" onSubmit={submitDirectQuantity} style={{ paddingBlockStart: '16px', borderBlockStart: '1px solid var(--color-border)' }}>
              <h3>إضافة بند كمية مباشر (دون أبعاد)</h3>
              <div className="form-grid-2">
                <label>
                  وصف بند الحصر
                  <input required maxLength={500} value={qDesc} onChange={(e) => setQDesc(e.target.value)} placeholder="مثال: توريد كشافات LED" />
                </label>
                <label>
                  رمز البند الفريد (اختياري)
                  <input dir="ltr" maxLength={100} value={qKey} onChange={(e) => setQKey(e.target.value)} placeholder="يُولّد تلقائيًا" />
                </label>
              </div>
              <div className="form-grid-2">
                <label>
                  الوحدة
                  <select value={qUnit} onChange={(e) => setQUnit(e.target.value as MeasurementUnit)}>
                    {(Object.entries(measurementUnitLabels) as [MeasurementUnit, string][]).map(([k, lbl]) => (
                      <option key={k} value={k}>{lbl}</option>
                    ))}
                  </select>
                </label>
                <label>
                  الكمية (اتركها فارغة إن لم تُحدد بعد)
                  <input inputMode="decimal" dir="ltr" value={qQty} onChange={(e) => setQQty(e.target.value)} placeholder="لم يُحدد" />
                </label>
              </div>
              <div className="form-grid-2">
                <label>
                  ربط بملاحظة (اختياري)
                  <select value={qObsId} onChange={(e) => setQObsId(e.target.value)}>
                    <option value="">بدون ربط بملاحظة</option>
                    {observations.map((obs) => (
                      <option key={obs.id} value={obs.id}>{obs.description.slice(0, 70)}</option>
                    ))}
                  </select>
                </label>
                <label>
                  ملاحظات (اختياري)
                  <input maxLength={5000} value={qNotes} onChange={(e) => setQNotes(e.target.value)} />
                </label>
              </div>
              {qError && <p role="alert">{qError}</p>}
              <div className="form-actions">
                <button className="button-link" disabled={savingQ}>{savingQ ? 'جارٍ الحفظ…' : 'حفظ بند الكمية'}</button>
              </div>
            </form>
          )}
        </section>
      )}

      <section className="detail-panel field-stack" aria-labelledby="quantities-list-title">
        <h2 id="quantities-list-title">بنود الحصر والكميات ({formatNumber(quantities.length)})</h2>
        {quantities.length > 0 ? (
          <div className="field-stack">
            {quantities.map((item) => (
              <article key={item.id} className="field-item-card" aria-label={item.description}>
                <div className="field-item-head">
                  <div className="field-item-badges">
                    <span className="meta-chip" dir="ltr">{item.itemKey}</span>
                    <span className="status-pill status-pill--saved">
                      {item.resolvedQuantity !== null
                        ? `${formatDecimalDisplay(item.resolvedQuantity, 4)} ${measurementUnitShort[item.unit]}`
                        : `لم يُحدد (${measurementUnitShort[item.unit]})`}
                    </span>
                    <span className="meta-chip">{item.measurementId ? 'مشتق من مقاس' : 'كمية مباشرة'}</span>
                  </div>
                  <div className="form-actions">
                    {project.assigned && (
                      <Link className="button-secondary compact-btn" to={`${base}/costs?quantityId=${encodeURIComponent(item.id)}`}>
                        تسعير البند
                      </Link>
                    )}
                    {item.canEdit && editingQId !== item.id && (
                      <>
                        <button type="button" className="button-secondary compact-btn" onClick={() => { setEditQError(''); setEditingQId(item.id) }}>
                          تعديل
                        </button>
                        <button
                          type="button"
                          className="button-danger compact-btn"
                          disabled={busyId === item.id}
                          onClick={() => void archiveItem('quantities', item.id)}
                        >
                          أرشفة
                        </button>
                      </>
                    )}
                  </div>
                </div>

                {editingQId !== item.id ? (
                  <>
                    <h3 className="field-item-title">{item.description}</h3>
                    {item.linkedObservationDescriptions.length > 0 && (
                      <p className="view-description">الملاحظات المرتبطة: {item.linkedObservationDescriptions.join(' · ')}</p>
                    )}
                    {item.notes && <p className="field-item-notes">{item.notes}</p>}
                    <div className="field-item-meta">
                      <span>المنشئ: <strong>{item.createdByName}</strong></span>
                      <span>التاريخ: {formatSaudiDateTime(item.createdAt)}</span>
                    </div>
                  </>
                ) : (
                  <form className="project-form inline-edit-form" onSubmit={(e) => void saveQuantityEdit(item, e)}>
                    <label>
                      وصف البند
                      <input name="description" required defaultValue={item.description} maxLength={500} />
                    </label>
                    {!item.measurementId && (
                      <label>
                        الكمية (اتركها فارغة لـ «لم يُحدد»)
                        <input name="quantity" inputMode="decimal" dir="ltr" defaultValue={item.quantity ?? ''} />
                      </label>
                    )}
                    <label>
                      ملاحظات
                      <input name="notes" defaultValue={item.notes} maxLength={5000} />
                    </label>
                    {editQError && <p role="alert">{editQError}</p>}
                    <div className="form-actions">
                      <button className="button-link" disabled={busyId === item.id}>حفظ</button>
                      <button type="button" className="button-secondary" onClick={() => setEditingQId(null)}>إلغاء</button>
                    </div>
                  </form>
                )}
              </article>
            ))}
          </div>
        ) : (
          <EmptyState title="لا توجد بنود كميات مسجلة بعد">
            <p>{project.assigned ? 'سجّل مقاسًا أعلاه أو أضف بند كمية مباشرًا.' : 'لم يُضف المشرفون بنود كميات لهذا المشروع بعد.'}</p>
          </EmptyState>
        )}
      </section>

      <section className="detail-panel field-stack" aria-labelledby="measurements-list-title">
        <h2 id="measurements-list-title">سجل المقاسات الميدانية ({formatNumber(measurements.length)})</h2>
        {measurements.length > 0 ? (
          <div className="field-stack">
            {measurements.map((m) => (
              <article key={m.id} className="field-item-card" aria-label={m.label ?? measurementMethodLabels[m.method]}>
                <div className="field-item-head">
                  <div className="field-item-badges">
                    <span className="meta-chip">{measurementMethodLabels[m.method]}</span>
                    <span className="status-pill status-pill--saved">
                      {m.computedQuantity !== null
                        ? `${formatDecimalDisplay(m.computedQuantity, 4)} ${measurementUnitShort[m.unit]}`
                        : 'لم يُحدد'}
                    </span>
                  </div>
                  {m.canEdit && (
                    <button
                      type="button"
                      className="button-danger compact-btn"
                      disabled={busyId === m.id}
                      onClick={() => void archiveItem('measurements', m.id)}
                    >
                      أرشفة المقاس
                    </button>
                  )}
                </div>
                {m.label && <h3 className="field-item-title">{m.label}</h3>}
                <div className="dimension-chips">
                  {m.length !== null && <span className="meta-chip">الطول: {formatDecimalDisplay(m.length, 3)} م</span>}
                  {m.width !== null && <span className="meta-chip">العرض: {formatDecimalDisplay(m.width, 3)} م</span>}
                  {m.height !== null && <span className="meta-chip">الارتفاع: {formatDecimalDisplay(m.height, 3)} م</span>}
                  {m.itemCount !== null && <span className="meta-chip">العدد: {formatDecimalDisplay(m.itemCount, 3)}</span>}
                  {m.deduction !== '0' && <span className="meta-chip">فتحات مطروحة: {formatDecimalDisplay(m.deduction, 3)} م²</span>}
                </div>
                {m.observationDescription && <p className="view-description">مرتبط بالملاحظة: {m.observationDescription}</p>}
                {m.notes && <p className="field-item-notes">{m.notes}</p>}
                <div className="field-item-meta">
                  <span>المنشئ: <strong>{m.createdByName}</strong></span>
                  <span>التاريخ: {formatSaudiDateTime(m.createdAt)}</span>
                </div>
              </article>
            ))}
          </div>
        ) : (
          <EmptyState title="لا توجد مقاسات مسجلة بعد">
            <p>استخدم نموذج المقاسات أعلاه أو الحاسبة الهندسية لحفظ المقاسات.</p>
          </EmptyState>
        )}
      </section>
    </div>
  )
}
