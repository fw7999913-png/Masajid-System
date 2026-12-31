// Reusable Green Soft Bento list widget for Approvals (cards + table + progress bar + single-row filter bar).
import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router'
import type { ApprovalListFilter, ApprovalRequestSummary, ApprovalStatus } from '../../../../shared/approvals'
import type { ModuleKey, Person } from '../../../../shared/projects'
import { EmptyState } from '../../../shared/components/EmptyState'
import { Icon } from '../../../shared/components/Icon'
import { errorMessage } from '../../../shared/lib/api'
import { formatSaudiDate } from '../../../shared/lib/formatDateTime'
import { formatNumber } from '../../../shared/lib/formatNumber'
import { canCreateApprovals, MODULE_SHORT_LABELS } from '../../../shared/lib/moduleAccess'
import { buildApprovalWhatsAppUrl, listApprovals } from '../data/approvalsClient'

const STATUS_META: Record<ApprovalStatus, { label: string; tone: string }> = {
  draft: { label: 'مسودة', tone: 'planned' },
  pending: { label: 'قيد التوقيع', tone: 'active' },
  approved: { label: 'معتمد', tone: 'completed' },
  returned: { label: 'مُعاد', tone: 'delayed' },
  rejected: { label: 'مرفوض', tone: 'delayed' },
}

const FILTER_OPTIONS: readonly { key: ApprovalListFilter; label: string }[] = [
  { key: 'all', label: 'الكل' },
  { key: 'mine', label: 'بانتظار اعتمادي' },
  { key: 'pending', label: 'قيد التوقيع' },
  { key: 'approved', label: 'معتمد' },
  { key: 'returned', label: 'مُعاد' },
]

function getInitial(name: string | null): string {
  if (!name) return 'م'
  const parts = name.trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return 'م'
  const pick = parts.length >= 2 && parts[0]!.length <= 2 ? parts[1]! : parts[0]!
  return pick.charAt(0) || 'م'
}

export function ApprovalsListWidget({
  user,
  connected,
  moduleKey = 'projects',
  embeddedInHome = false,
  hideEmptyCreateBtn = false,
  maxItems,
  onStatsChange,
}: {
  user: Person
  connected: boolean
  moduleKey?: ModuleKey
  embeddedInHome?: boolean
  hideEmptyCreateBtn?: boolean
  maxItems?: number
  onStatsChange?: (stats: { total: number; pendingMine: number }) => void
}) {
  const [items, setItems] = useState<ApprovalRequestSummary[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [filter, setFilter] = useState<ApprovalListFilter>('all')
  const [query, setQuery] = useState('')
  const [displayMode, setDisplayMode] = useState<'cards' | 'table'>('cards')

  const allowCreate = canCreateApprovals(user, moduleKey)

  useEffect(() => {
    const controller = new AbortController()
    listApprovals(connected, { moduleKey }, controller.signal)
      .then((rows) => {
        if (!controller.signal.aborted) {
          setItems(rows)
          setError('')
          setLoading(false)
          onStatsChange?.({
            total: rows.length,
            pendingMine: rows.filter((r) => r.isMyTurn).length,
          })
        }
      })
      .catch((err) => {
        if (!controller.signal.aborted) {
          setError(errorMessage(err))
          setLoading(false)
        }
      })
    return () => controller.abort()
  }, [connected, moduleKey, onStatsChange])

  const counts = useMemo(() => {
    return {
      all: items.length,
      mine: items.filter((i) => i.isMyTurn).length,
      pending: items.filter((i) => i.status === 'pending').length,
      approved: items.filter((i) => i.status === 'approved').length,
      returned: items.filter((i) => i.status === 'returned' || i.status === 'rejected').length,
    }
  }, [items])

  const visibleItems = useMemo(() => {
    const q = query.trim().toLowerCase()
    const filtered = items.filter((item) => {
      if (filter === 'mine' && !item.isMyTurn) return false
      if (filter === 'pending' && item.status !== 'pending') return false
      if (filter === 'approved' && item.status !== 'approved') return false
      if (filter === 'returned' && item.status !== 'returned' && item.status !== 'rejected') return false
      if (!q) return true
      return (
        item.title.toLowerCase().includes(q) ||
        item.createdByName.toLowerCase().includes(q) ||
        (item.projectName?.toLowerCase().includes(q) ?? false) ||
        (item.currentSignerName?.toLowerCase().includes(q) ?? false)
      )
    })
    return maxItems ? filtered.slice(0, maxItems) : filtered
  }, [items, filter, query, maxItems])

  function progressPct(item: ApprovalRequestSummary): number {
    if (item.totalSteps <= 0) return 0
    return Math.min(100, Math.round((item.approvedSteps / item.totalSteps) * 100))
  }

  return (
    <div className="appr-list-widget">
      {/* Uniform-height single horizontal filter row + search + cards/table toggle */}
      <div className="appr-toolbar">
        <div className="appr-filter-row" role="group" aria-label="تصفية طلبات الاعتماد">
          {FILTER_OPTIONS.map((opt) => (
            <button
              key={opt.key}
              type="button"
              className={`appr-filter-pill${opt.key === 'mine' ? ' appr-filter-pill--mine' : ''}${filter === opt.key ? ' is-active' : ''}`}
              aria-pressed={filter === opt.key}
              onClick={() => setFilter(opt.key)}
            >
              <span>{opt.label}</span>
              <span className="appr-filter-count">{formatNumber(counts[opt.key])}</span>
            </button>
          ))}
        </div>

        <div className="appr-toolbar-controls">
          <div className="portal-search-box appr-search-box">
            <Icon name="search" />
            <input
              type="search"
              aria-label="بحث في طلبات الاعتماد"
              placeholder="بحث سريع..."
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>

          <div className="portal-view-toggle appr-view-toggle" role="group" aria-label="طريقة عرض الاعتمادات">
            <button
              type="button"
              className={displayMode === 'cards' ? 'is-active' : undefined}
              aria-pressed={displayMode === 'cards'}
              onClick={() => setDisplayMode('cards')}
            >
              بطاقات
            </button>
            <button
              type="button"
              className={displayMode === 'table' ? 'is-active' : undefined}
              aria-pressed={displayMode === 'table'}
              onClick={() => setDisplayMode('table')}
            >
              جدول
            </button>
          </div>
        </div>
      </div>

      {loading ? (
        <div className="bento-card appr-state-card">
          <span>جارٍ تحميل طلبات الاعتماد...</span>
        </div>
      ) : error ? (
        <div className="bento-card appr-state-card appr-state-card--error" role="alert">
          <span>{error}</span>
        </div>
      ) : visibleItems.length === 0 ? (
        <div className="bento-empty-wrap appr-empty-wrap">
          <EmptyState
            title={
              query.trim() || filter !== 'all'
                ? 'لا توجد طلبات اعتماد مطابقة للتصفية'
                : 'لا توجد طلبات اعتماد بعد'
            }
          >
            <p>
              {query.trim() || filter !== 'all'
                ? 'جرّب تغيير الفلتر أو عبارة البحث لعرض جميع الطلبات.'
                : 'ابدأ برفع الورقة الأصلية (PDF أو صورة) وتحديد الموقّعين بالتسلسل.'}
            </p>
            {query.trim() || filter !== 'all' ? (
              <button
                type="button"
                className="button-secondary"
                onClick={() => {
                  setFilter('all')
                  setQuery('')
                }}
              >
                إعادة ضبط التصفية
              </button>
            ) : (
              allowCreate && !hideEmptyCreateBtn && (
                <Link className="appr-primary-pill" to={`/approvals/new?module=${moduleKey}`}>
                  <Icon name="plus" />
                  <span>طلب جديد</span>
                </Link>
              )
            )}
          </EmptyState>
        </div>
      ) : displayMode === 'table' ? (
        <div className="bento-table-wrap">
          <div className="portal-table-scroll">
            <table className="portal-table">
              <thead>
                <tr>
                  <th>الوثيقة</th>
                  <th>الموقّع الحالي / المسار</th>
                  <th>اكتمال التوقيعات</th>
                  <th>الحالة</th>
                  <th>التاريخ</th>
                  <th>إجراء</th>
                </tr>
              </thead>
              <tbody>
                {visibleItems.map((item) => {
                  const pct = progressPct(item)
                  const st = STATUS_META[item.status]
                  return (
                    <tr key={item.id}>
                      <td>
                        <div className="portal-mosque-cell">
                          <span className={`portal-mosque-icon portal-mosque-icon--${st.tone}`} aria-hidden="true">
                            <Icon name="pen" />
                          </span>
                          <div className="portal-mosque-titles">
                            <strong>{item.title}</strong>
                            <span>
                              {item.projectName ? `${item.projectName} • ` : `${MODULE_SHORT_LABELS[item.moduleKey]} • `}
                              {item.createdByName}
                            </span>
                          </div>
                        </div>
                      </td>
                      <td>
                        {item.currentSignerName ? (
                          <span className="appr-current-signer-chip">
                            {item.isMyTurn ? 'دورك الآن: ' : ''}
                            {item.currentSignerName}
                          </span>
                        ) : (
                          <span className="muted-line">
                            {item.status === 'approved' ? 'اكتملت جميع التوقيعات' : '—'}
                          </span>
                        )}
                      </td>
                      <td>
                        <div className="portal-progress-cell">
                          <span className="portal-progress-pct" dir="ltr">
                            {formatNumber(item.approvedSteps)} / {formatNumber(item.totalSteps)}
                          </span>
                          <div className="portal-progress-track" aria-hidden="true">
                            <span
                              className={`portal-progress-fill${item.status === 'returned' || item.status === 'rejected' ? ' is-delayed' : ''}`}
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                        </div>
                      </td>
                      <td>
                        <span className={`appr-status-badge appr-status-badge--${item.isMyTurn ? 'mine' : item.status}`}>
                          <span>{item.isMyTurn ? 'بانتظارك' : st.label}</span>
                        </span>
                      </td>
                      <td>{formatSaudiDate(item.updatedAt)}</td>
                      <td>
                        <Link
                          className="appr-card-cta"
                          to={`/approvals/${encodeURIComponent(item.id)}`}
                        >
                          <span>{item.isMyTurn ? 'توقيع' : 'فتح'}</span>
                          <span aria-hidden="true">←</span>
                        </Link>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className={`bento-mosques-grid appr-cards-grid${embeddedInHome ? ' bento-mosques-grid--carousel-mobile' : ''}`}>
          {visibleItems.map((item) => {
            const pct = progressPct(item)
            const st = STATUS_META[item.status]
            const fileKindLabel = item.sourceMediaType === 'application/pdf' ? 'ورقة PDF أصلية' : 'صورة أصلية'
            const canRemind = item.status === 'pending' && !item.lockedAt && Boolean(item.currentSignerName)
            return (
              <article key={item.id} className={`bento-card appr-card${item.isMyTurn ? ' appr-card--mine' : ''}`}>
                <div className="appr-card-top">
                  <div className="appr-card-titles">
                    <h3 className="appr-card-title">{item.title}</h3>
                    <p className="appr-card-sub">
                      {item.projectName || MODULE_SHORT_LABELS[item.moduleKey]} • {fileKindLabel}
                    </p>
                    <p className="appr-card-meta-line">
                      مسار توقيع تسلسلي — {formatNumber(item.totalSteps)} {item.totalSteps === 1 ? 'موقّع' : 'موقّعين'} • {formatSaudiDate(item.updatedAt)}
                    </p>
                  </div>
                  <span className={`appr-status-badge appr-status-badge--${item.isMyTurn ? 'mine' : item.status}`}>
                    {item.isMyTurn ? 'بانتظارك' : st.label}
                  </span>
                </div>

                <div className="appr-card-progress">
                  <div className="appr-card-progress-meta">
                    <span>اكتمال التوقيعات</span>
                    <strong dir="ltr">
                      {formatNumber(item.approvedSteps)} / {formatNumber(item.totalSteps)}
                    </strong>
                  </div>
                  <div className="appr-progress-track" aria-hidden="true">
                    <span
                      className={`appr-progress-fill${item.status === 'returned' || item.status === 'rejected' ? ' is-delayed' : ''}`}
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>

                <div className="appr-card-foot">
                  <div className="appr-card-turn-wrap">
                    <span className="appr-card-avatar" aria-hidden="true">
                      {getInitial(item.currentSignerName || item.createdByName)}
                    </span>
                    <span className="appr-card-turn">
                      {item.currentSignerName
                        ? `الدور: ${item.currentSignerName}`
                        : item.verificationCode
                          ? `رمز التحقق: ${item.verificationCode}`
                          : item.returnReason
                            ? 'مُعاد للتعديل'
                            : 'معتمد ومقفول'}
                    </span>
                  </div>

                  <div className="appr-card-foot-actions">
                    {canRemind && (
                      <a
                        href={buildApprovalWhatsAppUrl(item.title, item.currentSignerName!, item.id)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="appr-icon-circle-btn"
                        title={`تذكير ${item.currentSignerName} عبر واتساب`}
                        aria-label={`تذكير ${item.currentSignerName} عبر واتساب`}
                      >
                        <Icon name="note" />
                      </a>
                    )}
                    <Link
                      className="appr-card-cta"
                      to={`/approvals/${encodeURIComponent(item.id)}`}
                    >
                      <span>{item.isMyTurn ? 'توقيع' : 'فتح'}</span>
                      <span aria-hidden="true">←</span>
                    </Link>
                  </div>
                </div>
              </article>
            )
          })}
        </div>
      )}
    </div>
  )
}
