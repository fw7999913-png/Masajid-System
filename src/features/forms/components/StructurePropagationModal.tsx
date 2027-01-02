import { useEffect, useMemo, useState } from 'react'
import type {
  StructurePropagationResult,
  StructurePropagationTarget,
  V17FormCustomization,
} from '../../../../shared/forms'
import { Icon } from '../../../shared/components/Icon'
import { api, errorMessage } from '../../../shared/lib/api'
import { formatNumber } from '../../../shared/lib/formatNumber'

export function StructurePropagationModal({
  open,
  projectId,
  templateId,
  formCode,
  formTitle,
  customization,
  onClose,
}: {
  open: boolean
  projectId: string
  templateId: string
  formCode: string
  formTitle: string
  customization: V17FormCustomization | undefined
  onClose: () => void
}) {
  const [targets, setTargets] = useState<StructurePropagationTarget[]>([])
  const [loading, setLoading] = useState(false)
  const [query, setQuery] = useState('')
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set())
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')
  const [result, setResult] = useState<StructurePropagationResult | null>(null)

  useEffect(() => {
    if (!open) return
    let active = true
    setLoading(true)
    setError('')
    setResult(null)
    setSelectedIds(new Set())
    setQuery('')
    api<StructurePropagationTarget[]>(
      `projects/${encodeURIComponent(projectId)}/forms/templates/${encodeURIComponent(templateId)}/propagation-targets`,
    )
      .then((list) => {
        if (active) setTargets(list)
      })
      .catch((err) => {
        if (active) setError(errorMessage(err))
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [open, projectId, templateId])

  const filteredTargets = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return targets
    return targets.filter(
      (t) =>
        t.mosqueName.toLowerCase().includes(q) ||
        t.projectName.toLowerCase().includes(q) ||
        t.area.toLowerCase().includes(q),
    )
  }, [targets, query])

  const selectableTargets = useMemo(
    () => filteredTargets.filter((t) => t.canApply),
    [filteredTargets],
  )

  if (!open) return null

  function toggleTarget(id: string) {
    setSelectedIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  function selectAllEligible() {
    setSelectedIds(new Set(selectableTargets.map((t) => t.projectId)))
  }

  async function handlePropagate() {
    if (selectedIds.size === 0 || submitting) return
    setSubmitting(true)
    setError('')
    try {
      const res = await api<StructurePropagationResult>(
        `projects/${encodeURIComponent(projectId)}/forms/templates/${encodeURIComponent(templateId)}/propagate-structure`,
        'POST',
        {
          targetProjectIds: Array.from(selectedIds),
          customization: customization ?? null,
        },
      )
      setResult(res)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div
      className="fe-modal-backdrop no-print"
      role="dialog"
      aria-modal="true"
      aria-labelledby="prop-modal-title"
      onClick={() => !submitting && onClose()}
    >
      <div className="fe-modal-card fe-modal-card--wide" onClick={(e) => e.stopPropagation()}>
        <div className="fe-modal-head">
          <div>
            <h2 id="prop-modal-title">تعميم تعديلات الهيكلة على مساجد أخرى</h2>
            <p className="fe-modal-sub">
              {formCode} — {formTitle}
            </p>
          </div>
          <button
            type="button"
            className="fe-modal-close"
            aria-label="إغلاق"
            disabled={submitting}
            onClick={onClose}
          >
            <Icon name="close" />
          </button>
        </div>

        <p className="fe-modal-desc">
          اختر المساجد التي تريد تطبيق نفس هيكلة البنود والأقسام عليها بالاسم. الاستمارات المعتمدة والمقفولة محمية تلقائيًا ولن تُمس بأي تعديل، كما تبقى جميع البيانات والصور المحفوظة في المسودات سليمة.
        </p>

        {error && <p className="field-error" role="alert">{error}</p>}

        {result ? (
          <div className="fe-prop-result" role="status">
            <p className="fe-banner-success">
              ✓ تم تعميم هيكلة الاستمارة بنجاح على {formatNumber(result.appliedCount)}{' '}
              {result.appliedCount === 1 ? 'مسجد' : 'مساجد'}.
            </p>
            {result.skippedLocked.length > 0 && (
              <div className="fe-prop-skipped">
                <strong>تم استثناء المساجد التالية تلقائيًا لأن الاستمارة معتمدة ومقفولة:</strong>
                <ul>
                  {result.skippedLocked.map((s) => (
                    <li key={s.projectId}>
                      {s.projectName} — {s.reason}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <div className="fe-modal-actions">
              <button type="button" className="fe-btn fe-btn--primary" onClick={onClose}>
                تم وإغلاق
              </button>
            </div>
          </div>
        ) : (
          <>
            <div className="fe-prop-toolbar">
              <input
                type="search"
                className="fe-search-mini"
                placeholder="ابحث باسم المسجد أو المنطقة…"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
              {selectableTargets.length > 0 && (
                <div className="fe-final-picker-bulk">
                  <button type="button" className="fe-btn fe-btn--subtle" onClick={selectAllEligible}>
                    تحديد المتاحة ({formatNumber(selectableTargets.length)})
                  </button>
                  <button
                    type="button"
                    className="fe-btn fe-btn--subtle"
                    onClick={() => setSelectedIds(new Set())}
                  >
                    مسح التحديد
                  </button>
                </div>
              )}
            </div>

            {loading ? (
              <p className="fe-banner-info">جارٍ تحميل قائمة المساجد…</p>
            ) : filteredTargets.length === 0 ? (
              <div className="fe-empty-box">
                <p>لا توجد مساجد أخرى متاحة لك للتعميم حاليًا.</p>
              </div>
            ) : (
              <div className="fe-prop-list">
                {filteredTargets.map((t) => {
                  const checked = selectedIds.has(t.projectId)
                  const isLocked = !t.canApply
                  return (
                    <label
                      key={t.projectId}
                      className={`fe-prop-row${isLocked ? ' is-locked' : ''}${checked ? ' is-selected' : ''}`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={isLocked || submitting}
                        onChange={() => toggleTarget(t.projectId)}
                      />
                      <div className="fe-prop-row-info">
                        <strong>{t.mosqueName}</strong>
                        <span>
                          {t.projectName !== t.mosqueName ? `${t.projectName} · ` : ''}
                          {t.area || 'بدون حي محدد'}
                        </span>
                      </div>
                      <span
                        className={`fe-prop-status fe-prop-status--${t.status}`}
                        title={t.reason}
                      >
                        {t.status === 'locked'
                          ? '🔒 معتمدة ومقفولة (محمية)'
                          : t.status === 'draft'
                            ? 'مسودة جارية'
                            : 'متاحة (لم تبدأ)'}
                      </span>
                    </label>
                  )
                })}
              </div>
            )}

            <div className="fe-modal-actions">
              <button
                type="button"
                className="fe-btn fe-btn--primary"
                disabled={submitting || selectedIds.size === 0}
                onClick={() => void handlePropagate()}
              >
                {submitting
                  ? 'جارٍ التعميم…'
                  : `تعميم التعديلات على (${formatNumber(selectedIds.size)}) مسجد`}
              </button>
              <button
                type="button"
                className="fe-btn fe-btn--outline"
                disabled={submitting}
                onClick={onClose}
              >
                إلغاء
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  )
}
