import { useEffect, useState, type FormEvent } from 'react'
import { Link, useSearchParams } from 'react-router'
import type { ProjectRecord } from '../../../../shared/projects'
import type {
  CostItemRecord,
  CostKind,
  CostVerificationStatus,
  ProjectCostsResponse,
  QuantityItemRecord,
} from '../../../../shared/quantities'
import { EmptyState } from '../../../shared/components/EmptyState'
import { Icon } from '../../../shared/components/Icon'
import { SlideOverDrawer } from '../../../shared/components/SlideOverDrawer'
import { api, errorMessage } from '../../../shared/lib/api'
import { formatSaudiDateTime } from '../../../shared/lib/formatDateTime'
import { formatNumber } from '../../../shared/lib/formatNumber'
import { createRequestId } from '../../field/domain/observationStatus'
import {
  computeCostComparison,
  costKindLabels,
  costVerificationLabels,
  currencyLabels,
  measurementUnitShort,
} from '../domain/calculations'
import { formatDecimalDisplay, parseDecimal, toCanonicalDecimal } from '../domain/decimal'

export function CostsPage({
  project,
  costs,
  quantities,
  onRefresh,
}: {
  project: ProjectRecord
  costs: ProjectCostsResponse
  quantities: readonly QuantityItemRecord[]
  onRefresh: () => void
}) {
  const [searchParams] = useSearchParams()
  const preselectedQuantityId = searchParams.get('quantityId') ?? ''

  useEffect(() => {
    document.title = `التكاليف — ${project.name} | مساجد`
  }, [project.name])

  const [drawerMode, setDrawerMode] = useState<'add' | 'edit' | null>(
    () => (preselectedQuantityId && project.assigned && quantities.length > 0 ? 'add' : null),
  )

  const [kindFilter, setKindFilter] = useState<'all' | CostKind>('all')
  const [quantityId, setQuantityId] = useState(preselectedQuantityId || quantities[0]?.id || '')
  const [kind, setKind] = useState<CostKind>('estimated')
  const [currency, setCurrency] = useState('SAR')
  const [pricingMode, setPricingMode] = useState<'unit' | 'direct'>('unit')
  const [priceValue, setPriceValue] = useState('')
  const [verificationStatus, setVerificationStatus] = useState<CostVerificationStatus>('pending')
  const [notes, setNotes] = useState('')
  const [requestId, setRequestId] = useState(() => createRequestId())
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const [editingItem, setEditingItem] = useState<CostItemRecord | null>(null)
  const [editError, setEditError] = useState('')
  const [busyId, setBusyId] = useState<string | null>(null)

  function openAddDrawer() {
    setError('')
    if (!quantityId && quantities[0]) setQuantityId(quantities[0].id)
    setDrawerMode('add')
  }

  function openEditDrawer(item: CostItemRecord) {
    setEditError('')
    setEditingItem(item)
    setDrawerMode('edit')
  }

  function closeDrawer() {
    setDrawerMode(null)
    setEditingItem(null)
  }

  async function submitCost(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (saving) return
    if (!quantityId) {
      setError('اختر بند حصر من المشروع قبل حفظ التكلفة.')
      return
    }
    const parsed = parseDecimal(priceValue)
    if (!parsed.ok) {
      setError(parsed.error)
      return
    }
    const canonicalVal = toCanonicalDecimal(parsed.value)
    setSaving(true)
    setError('')
    setNotice('')
    try {
      await api(`projects/${encodeURIComponent(project.id)}/costs`, 'POST', {
        quantityId,
        kind,
        currency,
        unitPrice: pricingMode === 'unit' ? canonicalVal : null,
        directAmount: pricingMode === 'direct' ? canonicalVal : null,
        verificationStatus,
        notes: notes.trim(),
        clientRequestId: requestId,
      })
      setPriceValue('')
      setNotes('')
      setRequestId(createRequestId())
      setDrawerMode(null)
      setNotice('تم حفظ بند التكلفة بنجاح.')
      onRefresh()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setSaving(false)
    }
  }

  async function saveCostEdit(item: CostItemRecord, event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const mode = String(form.get('pricingMode') ?? 'unit')
    const rawVal = String(form.get('priceValue') ?? '')
    const parsed = parseDecimal(rawVal)
    if (!parsed.ok) {
      setEditError(parsed.error)
      return
    }
    const canonicalVal = toCanonicalDecimal(parsed.value)
    setBusyId(item.id)
    setEditError('')
    setNotice('')
    try {
      await api(`projects/${encodeURIComponent(project.id)}/costs/${encodeURIComponent(item.id)}`, 'PATCH', {
        unitPrice: mode === 'unit' ? canonicalVal : null,
        directAmount: mode === 'direct' ? canonicalVal : null,
        verificationStatus: String(form.get('verificationStatus') ?? item.verificationStatus) as CostVerificationStatus,
        notes: String(form.get('notes') ?? '').trim(),
      })
      closeDrawer()
      setNotice('تم تحديث بند التكلفة بنجاح.')
      onRefresh()
    } catch (err) {
      setEditError(errorMessage(err))
    } finally {
      setBusyId(null)
    }
  }

  async function archiveCost(costId: string) {
    setBusyId(costId)
    setNotice('')
    try {
      await api(`projects/${encodeURIComponent(project.id)}/costs/${encodeURIComponent(costId)}/archive`, 'POST', {})
      setNotice('تمت أرشفة بند التكلفة بنجاح.')
      onRefresh()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusyId(null)
    }
  }

  const base = `/projects/${encodeURIComponent(project.id)}`
  const visibleItems = kindFilter === 'all' ? costs.items : costs.items.filter((i) => i.kind === kindFilter)

  return (
    <div className="field-stack">
      <header className="field-page-header">
        <div>
          <p className="eyebrow">{project.mosqueName} · {project.name}</p>
          <h1>التكاليف التقديرية والفعلية والمقارنة</h1>
        </div>
        <div className="form-actions">
          {project.assigned && quantities.length > 0 && (
            <button type="button" className="button-link" onClick={openAddDrawer}>
              <Icon name="plus" />
              إضافة بند تكلفة
            </button>
          )}
          <Link className="button-secondary compact-btn" to={`${base}/quantities`}>المقاسات والكميات</Link>
          <Link className="button-secondary compact-btn" to={`/calculator?projectId=${encodeURIComponent(project.id)}`}>الحاسبة الهندسية</Link>
        </div>
      </header>

      {notice && <p className="success-banner" role="status">{notice}</p>}

      {project.assigned && quantities.length === 0 && (
        <section className="detail-panel">
          <p className="view-description">
            أضف بند كمية واحدًا على الأقل في{' '}
            <Link to={`${base}/quantities`} style={{ textDecoration: 'underline', fontWeight: 'bold' }}>المقاسات والكميات</Link>{' '}
            قبل تسجيل التكاليف.
          </p>
        </section>
      )}

      <section className="detail-panel field-stack" aria-labelledby="cost-summary-title">
        <h2 id="cost-summary-title">ملخص المقارنة المالية للمشروع</h2>
        {costs.totals.length > 0 ? (
          costs.totals.map((summary) => {
            const comparison = computeCostComparison(summary)
            const currName = currencyLabels[summary.currency] ?? summary.currency
            return (
              <div key={summary.currency} className="field-stack">
                <h3>العملة: {currName}</h3>
                <div className="cost-summary-grid">
                  <div className="cost-card cost-card--estimated">
                    <span className="field-label">إجمالي التكلفة التقديرية ({formatNumber(summary.estimated.itemCount)} بنود)</span>
                    <p className="cost-card-value">
                      {summary.estimated.total !== null
                        ? `${formatDecimalDisplay(summary.estimated.total, 2)} ${summary.currency}`
                        : 'غير مكتمل (لم يُحدد)'}
                    </p>
                    {summary.estimated.unknownCount > 0 && (
                      <p className="cost-card-note">
                        بنود غير مسعّرة: <strong>{formatNumber(summary.estimated.unknownCount)}</strong> · المجموع الجزئي المعروف:{' '}
                        <strong>{formatDecimalDisplay(summary.estimated.knownSubtotal, 2)}</strong>
                      </p>
                    )}
                  </div>

                  <div className="cost-card cost-card--actual">
                    <span className="field-label">إجمالي التكلفة الفعلية ({formatNumber(summary.actual.itemCount)} بنود)</span>
                    <p className="cost-card-value">
                      {summary.actual.total !== null
                        ? `${formatDecimalDisplay(summary.actual.total, 2)} ${summary.currency}`
                        : 'غير مكتمل (لم يُحدد)'}
                    </p>
                    {summary.actual.unknownCount > 0 && (
                      <p className="cost-card-note">
                        بنود غير مسعّرة: <strong>{formatNumber(summary.actual.unknownCount)}</strong> · المجموع الجزئي المعروف:{' '}
                        <strong>{formatDecimalDisplay(summary.actual.knownSubtotal, 2)}</strong>
                      </p>
                    )}
                  </div>

                  <div className="cost-card cost-card--variance">
                    <span className="field-label">الفرق (الفعلي مقابل التقديري)</span>
                    <div>
                      <span className={`status-pill status-pill--${comparison.status}`}>
                        <Icon name={comparison.status === 'saving' || comparison.status === 'on_budget' ? 'check' : 'info'} />
                        {comparison.statusLabel}
                      </span>
                    </div>
                    <p className="cost-card-value">
                      {comparison.varianceFormatted !== null
                        ? `${comparison.varianceFormatted} ${summary.currency}`
                        : 'غير محسوم'}
                    </p>
                    {comparison.hasUnknowns && (
                      <p className="cost-card-note">
                        لا تُحتسب البنود المجهولة ({formatNumber(comparison.totalUnknownCount)}) كأنها صفر.
                      </p>
                    )}
                  </div>
                </div>
              </div>
            )
          })
        ) : (
          <p className="view-description">لم تُسجّل بنود تكلفة بعد لهذا المشروع.</p>
        )}
      </section>

      <section className="detail-panel field-stack" aria-labelledby="costs-list-title">
        <div className="field-item-head">
          <h2 id="costs-list-title">بنود التكاليف ({formatNumber(costs.items.length)})</h2>
          <div className="filter-pills" role="group" aria-label="تصفية التكاليف حسب النوع">
            <button type="button" className={`filter-pill${kindFilter === 'all' ? ' is-active' : ''}`} aria-pressed={kindFilter === 'all'} onClick={() => setKindFilter('all')}>
              الكل ({formatNumber(costs.items.length)})
            </button>
            <button type="button" className={`filter-pill${kindFilter === 'estimated' ? ' is-active' : ''}`} aria-pressed={kindFilter === 'estimated'} onClick={() => setKindFilter('estimated')}>
              تقديرية ({formatNumber(costs.items.filter((i) => i.kind === 'estimated').length)})
            </button>
            <button type="button" className={`filter-pill${kindFilter === 'actual' ? ' is-active' : ''}`} aria-pressed={kindFilter === 'actual'} onClick={() => setKindFilter('actual')}>
              فعلية ({formatNumber(costs.items.filter((i) => i.kind === 'actual').length)})
            </button>
          </div>
        </div>

        {visibleItems.length > 0 ? (
          <div className="field-stack">
            {visibleItems.map((item) => (
              <article key={item.id} className="field-item-card" aria-label={`${costKindLabels[item.kind]} — ${item.quantityDescription}`}>
                <div className="field-item-head">
                  <div className="field-item-badges">
                    <span className={`status-pill status-pill--${item.kind}`}>{costKindLabels[item.kind]}</span>
                    <span className={`status-pill status-pill--${item.verificationStatus}`}>
                      {costVerificationLabels[item.verificationStatus]}
                    </span>
                    <span className="meta-chip" dir="ltr">{item.quantityItemKey}</span>
                  </div>
                  {item.canEdit && (
                    <div className="form-actions">
                      <button type="button" className="button-secondary compact-btn" onClick={() => openEditDrawer(item)}>
                        تعديل
                      </button>
                      <button
                        type="button"
                        className="button-danger compact-btn"
                        disabled={busyId === item.id}
                        onClick={() => void archiveCost(item.id)}
                      >
                        أرشفة
                      </button>
                    </div>
                  )}
                </div>

                <h3 className="field-item-title">{item.quantityDescription}</h3>
                <div className="dimension-chips">
                  <span className="meta-chip">
                    الكمية: {item.resolvedQuantity !== null ? `${formatDecimalDisplay(item.resolvedQuantity, 4)} ${measurementUnitShort[item.quantityUnit]}` : 'لم يُحدد'}
                  </span>
                  {item.directAmount !== null ? (
                    <span className="meta-chip">مبلغ مباشر: {formatDecimalDisplay(item.directAmount, 2)} {item.currency}</span>
                  ) : (
                    <span className="meta-chip">
                      سعر الوحدة: {item.unitPrice !== null ? `${formatDecimalDisplay(item.unitPrice, 2)} ${item.currency}` : 'لم يُحدد'}
                    </span>
                  )}
                  <span className="meta-chip">
                    الإجمالي: <strong>{item.amount !== null ? `${formatDecimalDisplay(item.amount, 2)} ${item.currency}` : 'لم يُحدد'}</strong>
                  </span>
                </div>
                {item.notes && <p className="field-item-notes">{item.notes}</p>}
                <div className="field-item-meta">
                  <span>المنشئ: <strong>{item.createdByName}</strong></span>
                  <span>التاريخ: {formatSaudiDateTime(item.createdAt)}</span>
                </div>
              </article>
            ))}
          </div>
        ) : (
          <EmptyState title="لا توجد بنود تكلفة في هذا العرض">
            <p>{project.assigned ? 'ابدأ بتسجيل أول بند تكلفة تقديرية أو فعلية لمتابعة المقارنة المالية.' : 'لم تُسجّل تكاليف لهذا المشروع بعد.'}</p>
            {project.assigned && quantities.length > 0 && (
              <button type="button" className="button-link" onClick={openAddDrawer}>
                <Icon name="plus" />
                إضافة بند تكلفة
              </button>
            )}
          </EmptyState>
        )}
      </section>

      {/* Slide-Over Drawer: Add Cost Item */}
      <SlideOverDrawer
        open={drawerMode === 'add'}
        title="إضافة بند تكلفة"
        subtitle={`${project.mosqueName} · ${project.name}`}
        onClose={closeDrawer}
      >
        <form className="project-form inline-edit-form" onSubmit={submitCost}>
          <label>
            بند الحصر / الكمية
            <select required value={quantityId} onChange={(e) => setQuantityId(e.target.value)}>
              <option value="">اختر بند كمية…</option>
              {quantities.map((q) => (
                <option key={q.id} value={q.id}>
                  [{q.itemKey}] {q.description} ({q.resolvedQuantity !== null ? `${formatDecimalDisplay(q.resolvedQuantity, 3)} ${measurementUnitShort[q.unit]}` : 'كمية لم تُحدد'})
                </option>
              ))}
            </select>
          </label>

          <div className="form-grid-2">
            <label>
              نوع التكلفة
              <select value={kind} onChange={(e) => setKind(e.target.value as CostKind)}>
                <option value="estimated">تقديرية</option>
                <option value="actual">فعلية</option>
              </select>
            </label>
            <label>
              العملة
              <select value={currency} onChange={(e) => setCurrency(e.target.value)}>
                <option value="SAR">ريال سعودي (SAR)</option>
                <option value="USD">دولار أمريكي (USD)</option>
              </select>
            </label>
          </div>

          <div className="form-grid-2">
            <label>
              طريقة التسعير
              <select value={pricingMode} onChange={(e) => setPricingMode(e.target.value as 'unit' | 'direct')}>
                <option value="unit">سعر الوحدة (الكمية × سعر الوحدة)</option>
                <option value="direct">مبلغ مباشر للبند</option>
              </select>
            </label>
            <label>
              {pricingMode === 'unit' ? 'سعر الوحدة (اتركه فارغًا لـ «لم يُحدد»)' : 'المبلغ المباشر (اتركه فارغًا لـ «لم يُحدد»)'}
              <input
                inputMode="decimal"
                dir="ltr"
                value={priceValue}
                onChange={(e) => setPriceValue(e.target.value)}
                placeholder="لم يُحدد"
              />
            </label>
          </div>

          <label>
            حالة التحقق
            <select value={verificationStatus} onChange={(e) => setVerificationStatus(e.target.value as CostVerificationStatus)}>
              {(Object.entries(costVerificationLabels) as [CostVerificationStatus, string][]).map(([k, lbl]) => (
                <option key={k} value={k}>{lbl}</option>
              ))}
            </select>
          </label>

          <label>
            ملاحظات (اختياري)
            <input maxLength={5000} value={notes} onChange={(e) => setNotes(e.target.value)} />
          </label>

          {error && <p role="alert">{error}</p>}
          <div className="form-actions">
            <button className="button-link" disabled={saving}>
              {saving ? 'جارٍ الحفظ…' : 'حفظ بند التكلفة'}
            </button>
            <button type="button" className="button-secondary" onClick={closeDrawer}>إلغاء</button>
          </div>
        </form>
      </SlideOverDrawer>

      {/* Slide-Over Drawer: Edit Cost Item */}
      <SlideOverDrawer
        open={drawerMode === 'edit' && Boolean(editingItem)}
        title="تعديل بند التكلفة"
        subtitle={editingItem ? `${editingItem.quantityItemKey} — ${editingItem.quantityDescription}` : undefined}
        onClose={closeDrawer}
      >
        {editingItem && (
          <form className="project-form inline-edit-form" onSubmit={(e) => void saveCostEdit(editingItem, e)}>
            <div className="form-grid-2">
              <label>
                طريقة التسعير
                <select name="pricingMode" defaultValue={editingItem.directAmount !== null ? 'direct' : 'unit'}>
                  <option value="unit">سعر الوحدة</option>
                  <option value="direct">مبلغ مباشر</option>
                </select>
              </label>
              <label>
                القيمة (اتركها فارغة لـ «لم يُحدد»)
                <input
                  name="priceValue"
                  inputMode="decimal"
                  dir="ltr"
                  defaultValue={editingItem.directAmount ?? editingItem.unitPrice ?? ''}
                />
              </label>
            </div>
            <label>
              حالة التحقق
              <select name="verificationStatus" defaultValue={editingItem.verificationStatus}>
                {(Object.entries(costVerificationLabels) as [CostVerificationStatus, string][]).map(([k, lbl]) => (
                  <option key={k} value={k}>{lbl}</option>
                ))}
              </select>
            </label>
            <label>
              ملاحظات
              <input name="notes" defaultValue={editingItem.notes} maxLength={5000} />
            </label>
            {editError && <p role="alert">{editError}</p>}
            <div className="form-actions">
              <button className="button-link" disabled={busyId === editingItem.id}>حفظ التعديل</button>
              <button type="button" className="button-secondary" onClick={closeDrawer}>إلغاء</button>
            </div>
          </form>
        )}
      </SlideOverDrawer>
    </div>
  )
}
