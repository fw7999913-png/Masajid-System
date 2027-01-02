// Redesigned Approvals List Widget (Green Soft Bento PWA — Zero Emojis, Clean Line Icons):
// - 3 main tabs: (1) بانتظار توقيعي [DEFAULT], (2) طلباتي ومتابعة, (3) النماذج الثابتة
// - Light mobile-first cards: title, progress, remaining signers, ONE primary bottom CTA,
//   and secondary actions (WhatsApp reminder, download, edit, delete) inside a ⋮ dropdown menu.
// - Delete confirmation modal (creator before completion, or system_admin).
// - Ready-to-extend Fixed Forms Registry tab (empty until official templates are added).
import { useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router'
import type {
  ApprovalFixedFormRecord,
  ApprovalRequestSummary,
  ApprovalStatus,
} from '../../../../shared/approvals'
import type { ModuleKey, Person } from '../../../../shared/projects'
import { EmptyState } from '../../../shared/components/EmptyState'
import { Icon } from '../../../shared/components/Icon'
import { errorMessage } from '../../../shared/lib/api'
import { formatSaudiDate } from '../../../shared/lib/formatDateTime'
import { formatNumber } from '../../../shared/lib/formatNumber'
import { canCreateApprovals, MODULE_SHORT_LABELS } from '../../../shared/lib/moduleAccess'
import { getWebPushState, subscribeToWebPush, type PushSupportState } from '../../../shared/lib/webPush'
import {
  approvalStampedUrl,
  archiveApprovalRequest,
  buildApprovalWhatsAppUrl,
  listApprovalFixedForms,
  listApprovals,
} from '../data/approvalsClient'
import { getRegisteredFixedForms } from '../templates/fixedFormRegistry'

type MainTab = 'mine' | 'tracking' | 'fixed_forms'
type TrackingSubFilter = 'all' | 'pending' | 'approved' | 'returned'

const STATUS_META: Record<ApprovalStatus, { label: string; tone: string }> = {
  draft: { label: 'مسودة', tone: 'planned' },
  pending: { label: 'قيد التوقيع', tone: 'active' },
  approved: { label: 'معتمد', tone: 'completed' },
  returned: { label: 'مُعاد للتعديل', tone: 'delayed' },
  rejected: { label: 'مرفوض', tone: 'delayed' },
}

const TRACKING_SUBFILTERS: readonly { key: TrackingSubFilter; label: string }[] = [
  { key: 'all', label: 'الكل' },
  { key: 'pending', label: 'قيد التوقيع' },
  { key: 'approved', label: 'معتمد' },
  { key: 'returned', label: 'مُعاد / مرفوض' },
]

function remainingList(item: ApprovalRequestSummary): string[] {
  if (Array.isArray(item.remainingSignerNames) && item.remainingSignerNames.length > 0) {
    return item.remainingSignerNames
  }
  return item.currentSignerName ? [item.currentSignerName] : []
}

function formatRemainingText(names: readonly string[]): string {
  if (names.length === 0) return ''
  if (names.length <= 2) return names.join('، ')
  return `${names[0]}، ${names[1]} و${formatNumber(names.length - 2)} آخرون`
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
  const [dbFixedForms, setDbFixedForms] = useState<ApprovalFixedFormRecord[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [activeTab, setActiveTab] = useState<MainTab>('mine')
  const [subFilter, setSubFilter] = useState<TrackingSubFilter>('all')
  const [query, setQuery] = useState('')
  const [displayMode, setDisplayMode] = useState<'cards' | 'table'>('cards')

  // Overflow menu (⋮) and delete confirmation modal
  const [openMenuId, setOpenMenuId] = useState<string | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<ApprovalRequestSummary | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [actionNotice, setActionNotice] = useState('')

  // Compact Web Push prompt state
  const [pushState, setPushState] = useState<PushSupportState>('unsupported')
  const [pushBusy, setPushBusy] = useState(false)
  const [pushDismissed, setPushDismissed] = useState(false)

  const menuContainerRef = useRef<HTMLDivElement>(null)
  const allowCreate = canCreateApprovals(user, moduleKey)
  const localFixedForms = useMemo(() => getRegisteredFixedForms(moduleKey), [moduleKey])
  const fixedFormsCount = localFixedForms.length + dbFixedForms.length

  useEffect(() => {
    let active = true
    void getWebPushState().then((st) => {
      if (active) setPushState(st)
    })
    return () => {
      active = false
    }
  }, [])

  useEffect(() => {
    if (!openMenuId) return
    function onDocClick(e: MouseEvent) {
      const target = e.target as HTMLElement | null
      if (!target?.closest('[data-appr-menu="1"]')) {
        setOpenMenuId(null)
      }
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') setOpenMenuId(null)
    }
    document.addEventListener('mousedown', onDocClick)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDocClick)
      document.removeEventListener('keydown', onKey)
    }
  }, [openMenuId])

  useEffect(() => {
    const controller = new AbortController()
    Promise.all([
      listApprovals(connected, { moduleKey }, controller.signal),
      listApprovalFixedForms(connected, moduleKey, controller.signal).catch(() => []),
    ])
      .then(([rows, fixedRows]) => {
        if (!controller.signal.aborted) {
          const safeRows = Array.isArray(rows) ? rows : []
          setItems(safeRows)
          setDbFixedForms(Array.isArray(fixedRows) ? fixedRows : [])
          setError('')
          setLoading(false)
          onStatsChange?.({
            total: safeRows.length,
            pendingMine: safeRows.filter((r) => r.isMyTurn).length,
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
    const mine = items.filter((i) => i.isMyTurn).length
    const pending = items.filter((i) => i.status === 'pending').length
    const approved = items.filter((i) => i.status === 'approved').length
    const returned = items.filter((i) => i.status === 'returned' || i.status === 'rejected').length
    return {
      mine,
      all: items.length,
      pending,
      approved,
      returned,
    }
  }, [items])

  const visibleItems = useMemo(() => {
    const q = query.trim().toLowerCase()
    const filtered = items.filter((item) => {
      if (activeTab === 'mine') {
        if (!item.isMyTurn) return false
      } else if (activeTab === 'tracking') {
        if (subFilter === 'pending' && item.status !== 'pending') return false
        if (subFilter === 'approved' && item.status !== 'approved') return false
        if (subFilter === 'returned' && item.status !== 'returned' && item.status !== 'rejected') return false
      } else {
        return false
      }
      if (!q) return true
      return (
        item.title.toLowerCase().includes(q) ||
        item.createdByName.toLowerCase().includes(q) ||
        (item.projectName?.toLowerCase().includes(q) ?? false) ||
        remainingList(item).some((n) => n.toLowerCase().includes(q))
      )
    })
    return maxItems ? filtered.slice(0, maxItems) : filtered
  }, [items, activeTab, subFilter, query, maxItems])

  function progressPct(item: ApprovalRequestSummary): number {
    if (item.totalSteps <= 0) return 0
    return Math.min(100, Math.round((item.approvedSteps / item.totalSteps) * 100))
  }

  function canDeleteItem(item: ApprovalRequestSummary): boolean {
    if (item.canArchive === true) return true
    if (user.isAdmin) return true
    return !item.lockedAt && item.createdBy === user.id
  }

  async function handleConfirmDelete() {
    if (!deleteTarget) return
    setDeleting(true)
    setError('')
    try {
      await archiveApprovalRequest(connected, deleteTarget.id)
      const nextItems = items.filter((r) => r.id !== deleteTarget.id)
      setItems(nextItems)
      onStatsChange?.({
        total: nextItems.length,
        pendingMine: nextItems.filter((r) => r.isMyTurn).length,
      })
      setActionNotice(`تم حذف الطلب «${deleteTarget.title}» بنجاح.`)
      setDeleteTarget(null)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setDeleting(false)
    }
  }

  async function handleEnablePush() {
    setPushBusy(true)
    try {
      const res = await subscribeToWebPush(connected)
      setPushState(res.state)
      if (res.ok) setActionNotice(res.message)
      else setError(res.message)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setPushBusy(false)
    }
  }

  const showPushBanner = !embeddedInHome && !pushDismissed && (pushState === 'prompt' || pushState === 'unsubscribed')

  return (
    <div className="appr-list-widget" ref={menuContainerRef}>
      {/* Compact Web Push Opt-In Strip */}
      {showPushBanner && (
        <div className="bento-card appr-push-banner" role="region" aria-label="تفعيل إشعارات الاعتمادات">
          <div className="appr-push-banner-start">
            <span className="appr-push-banner-icon" aria-hidden="true">
              <Icon name="bell" />
            </span>
            <div>
              <strong>تفعيل الإشعارات الفورية للاعتمادات</strong>
              <span>يصلك إشعار مباشر عند وصول طلب لتوقيعك أو اكتمال تواقيع طلبك.</span>
            </div>
          </div>
          <div className="appr-push-banner-actions">
            <button
              type="button"
              className="appr-primary-pill"
              disabled={pushBusy}
              onClick={() => void handleEnablePush()}
            >
              <span>{pushBusy ? 'جارٍ التفعيل...' : 'تفعيل الآن'}</span>
            </button>
            <button
              type="button"
              className="quick-action-sheet-close"
              aria-label="إخفاء الشريط"
              onClick={() => setPushDismissed(true)}
            >
              <Icon name="close" />
            </button>
          </div>
        </div>
      )}

      {actionNotice && (
        <div className="bento-card appr-alert-banner appr-alert-banner--success" role="status">
          <span>{actionNotice}</span>
        </div>
      )}

      {/* 3 Primary Tabs: (1) بانتظار توقيعي [DEFAULT], (2) طلباتي ومتابعة, (3) النماذج الثابتة */}
      <div className="appr-main-tabs" role="tablist" aria-label="أقسام الاعتمادات">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'mine'}
          className={`appr-main-tab${activeTab === 'mine' ? ' is-active' : ''}`}
          onClick={() => setActiveTab('mine')}
        >
          <Icon name="pen" />
          <span>بانتظار توقيعي</span>
          {counts.mine > 0 ? (
            <span className="appr-tab-red-badge" aria-label={`${formatNumber(counts.mine)} بانتظار توقيعك`}>
              {formatNumber(counts.mine)}
            </span>
          ) : (
            <span className="appr-tab-neutral-badge">{formatNumber(0)}</span>
          )}
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'tracking'}
          className={`appr-main-tab${activeTab === 'tracking' ? ' is-active' : ''}`}
          onClick={() => setActiveTab('tracking')}
        >
          <Icon name="layers" />
          <span>طلباتي ومتابعة</span>
          <span className="appr-tab-neutral-badge">{formatNumber(counts.all)}</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'fixed_forms'}
          className={`appr-main-tab${activeTab === 'fixed_forms' ? ' is-active' : ''}`}
          onClick={() => setActiveTab('fixed_forms')}
        >
          <Icon name="fileCheck" />
          <span>النماذج الثابتة</span>
          {fixedFormsCount > 0 && (
            <span className="appr-tab-neutral-badge">{formatNumber(fixedFormsCount)}</span>
          )}
        </button>
      </div>

      {/* Sub-toolbar for Tracking & Search */}
      {activeTab !== 'fixed_forms' && (
        <div className="appr-toolbar">
          {activeTab === 'tracking' ? (
            <div className="appr-filter-row" role="group" aria-label="تصفية الطلبات">
              {TRACKING_SUBFILTERS.map((opt) => (
                <button
                  key={opt.key}
                  type="button"
                  className={`appr-filter-pill${subFilter === opt.key ? ' is-active' : ''}`}
                  aria-pressed={subFilter === opt.key}
                  onClick={() => setSubFilter(opt.key)}
                >
                  <span>{opt.label}</span>
                  <span className="appr-filter-count">{formatNumber(counts[opt.key])}</span>
                </button>
              ))}
            </div>
          ) : (
            <div className="appr-mine-summary-line">
              {counts.mine > 0
                ? `لديك ${formatNumber(counts.mine)} ${counts.mine === 1 ? 'طلب ينتظر' : 'طلبات تنتظر'} توقيعك الآن`
                : 'لا توجد طلبات معلّقة بانتظار توقيعك حاليًا'}
            </div>
          )}

          <div className="appr-toolbar-controls">
            <div className="portal-search-box appr-search-box">
              <Icon name="search" />
              <input
                type="search"
                aria-label="بحث في طلبات الاعتماد"
                placeholder="بحث بالعنوان أو الموقّع..."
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
      )}

      {/* Tab 3: Fixed Forms («النماذج الثابتة») Ready Architecture */}
      {activeTab === 'fixed_forms' ? (
        <section className="bento-card appr-fixed-forms-panel" aria-label="النماذج الثابتة للجمعية">
          {fixedFormsCount === 0 ? (
            <div className="appr-fixed-forms-ready">
              <span className="appr-fixed-forms-icon" aria-hidden="true">
                <Icon name="fileCheck" />
              </span>
              <h2>مساحة النماذج الثابتة جاهزة لاستقبال قوالب الجمعية</h2>
              <p>
                هذه المساحة مهيّأة معماريًا لإضافة نماذج جمعية عمارة بيوت الله الرسمية واحدًا تلو الآخر كقوالب رقمية حرة التعديل بالكامل من الداخل.
              </p>

              <div className="appr-fixed-forms-capabilities">
                <div className="appr-fixed-cap-item">
                  <Icon name="pen" />
                  <div>
                    <strong>تعديل حر كامل للمحتوى</strong>
                    <span>تعديل جميع النصوص والجداول والأرقام والتواريخ والمبالغ مباشرة داخل النظام</span>
                  </div>
                </div>
                <div className="appr-fixed-cap-item">
                  <Icon name="report" />
                  <div>
                    <strong>توليد PDF رسمي فوري</strong>
                    <span>إخراج الوثيقة بهوية وترويسة الجمعية المعتمدة مع أماكن التوقيع المحفوظة مسبقًا</span>
                  </div>
                </div>
                <div className="appr-fixed-cap-item">
                  <Icon name="send" />
                  <div>
                    <strong>إرسال مباشر للاعتماد</strong>
                    <span>توجيه النموذج تلقائيًا للجنة أو الموقّعين المحددين بضغطة واحدة</span>
                  </div>
                </div>
              </div>

              {allowCreate && (
                <div className="appr-fixed-forms-cta">
                  <Link className="appr-soft-btn appr-soft-btn--emerald" to={`/approvals/new?module=${moduleKey}`}>
                    <Icon name="plus" />
                    <span>رفع وثيقة PDF أو صورة للاعتماد الآن</span>
                  </Link>
                </div>
              )}
            </div>
          ) : (
            <div className="appr-fixed-forms-grid">
              {localFixedForms.map((tpl) => (
                <article key={tpl.id} className="bento-card appr-fixed-form-card">
                  <div className="appr-fixed-form-head">
                    <span className="appr-meta-chip">{tpl.category}</span>
                    <span className="appr-meta-chip">{tpl.code}</span>
                  </div>
                  <h3>{tpl.title}</h3>
                  <p>{tpl.description}</p>
                </article>
              ))}
              {dbFixedForms.map((tpl) => (
                <article key={tpl.id} className="bento-card appr-fixed-form-card">
                  <div className="appr-fixed-form-head">
                    <span className="appr-meta-chip">{tpl.category}</span>
                    <span className="appr-meta-chip">{tpl.code}</span>
                  </div>
                  <h3>{tpl.title}</h3>
                  <p>{tpl.description}</p>
                </article>
              ))}
            </div>
          )}
        </section>
      ) : loading ? (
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
              activeTab === 'mine' && !query.trim()
                ? 'لا توجد طلبات بانتظار توقيعك حاليًا'
                : query.trim() || subFilter !== 'all'
                  ? 'لا توجد طلبات مطابقة للتصفية'
                  : 'لا توجد طلبات اعتماد بعد'
            }
          >
            <p>
              {activeTab === 'mine' && !query.trim()
                ? 'عندما يصلك طلب جديد للتوقيع سيظهر هنا مباشرة، ويمكنك متابعة جميع الطلبات من تبويب «طلباتي ومتابعة».'
                : query.trim() || subFilter !== 'all'
                  ? 'جرّب تغيير الفلتر أو عبارة البحث لعرض بقية الطلبات.'
                  : 'ابدأ بإنشاء طلب اعتماد جديد برفع الورقة الأصلية وتحديد الموقّعين.'}
            </p>
            {activeTab === 'mine' && !query.trim() && counts.all > 0 ? (
              <button
                type="button"
                className="appr-soft-btn appr-soft-btn--emerald"
                onClick={() => setActiveTab('tracking')}
              >
                <span>عرض طلباتي ومتابعة ({formatNumber(counts.all)})</span>
              </button>
            ) : query.trim() || subFilter !== 'all' ? (
              <button
                type="button"
                className="button-secondary"
                onClick={() => {
                  setSubFilter('all')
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
                  <th>الطلب</th>
                  <th>الموقّعون المتبقون</th>
                  <th>التقدم</th>
                  <th>الحالة</th>
                  <th>التاريخ</th>
                  <th>إجراء</th>
                </tr>
              </thead>
              <tbody>
                {visibleItems.map((item) => {
                  const pct = progressPct(item)
                  const st = STATUS_META[item.status]
                  const rem = remainingList(item)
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
                              {item.routingMode === 'parallel' ? 'متوازي' : 'تسلسلي'} •{' '}
                              {item.projectName || MODULE_SHORT_LABELS[item.moduleKey]} • {item.createdByName}
                            </span>
                          </div>
                        </div>
                      </td>
                      <td>
                        {rem.length > 0 ? (
                          <span className="appr-current-signer-chip">{formatRemainingText(rem)}</span>
                        ) : (
                          <span className="muted-line">
                            {item.status === 'approved' ? 'اكتملت التواقيع' : '—'}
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
                          <span>{item.isMyTurn ? 'بانتظار توقيعك' : st.label}</span>
                        </span>
                      </td>
                      <td>{formatSaudiDate(item.updatedAt)}</td>
                      <td>
                        <Link className="appr-card-cta" to={`/approvals/${encodeURIComponent(item.id)}`}>
                          <span>{item.isMyTurn ? 'مراجعة وتوقيع' : 'متابعة'}</span>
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
            const rem = remainingList(item)
            const canRemind = item.status === 'pending' && !item.lockedAt && rem.length > 0
            const deletable = canDeleteItem(item)
            const menuOpen = openMenuId === item.id

            const primaryCtaLabel = item.isMyTurn
              ? 'مراجعة وتوقيع'
              : item.status === 'pending'
                ? 'متابعة وتذكير'
                : item.status === 'approved'
                  ? 'عرض وتحميل PDF'
                  : 'مراجعة وتعديل'

            return (
              <article key={item.id} className={`bento-card appr-card appr-card--light${item.isMyTurn ? ' appr-card--mine' : ''}`}>
                <div className="appr-card-top">
                  <div className="appr-card-titles">
                    <div className="appr-card-pills-row">
                      <span className={`appr-status-badge appr-status-badge--${item.isMyTurn ? 'mine' : item.status}`}>
                        {item.isMyTurn ? 'بانتظار توقيعك' : st.label}
                      </span>
                      <span className="appr-routing-chip">
                        {item.routingMode === 'parallel' ? 'متوازي' : 'تسلسلي'}
                      </span>
                    </div>
                    <h3 className="appr-card-title">{item.title}</h3>
                    <p className="appr-card-sub">
                      {item.projectName || MODULE_SHORT_LABELS[item.moduleKey]} • {formatSaudiDate(item.updatedAt)}
                    </p>
                  </div>

                  {/* Secondary Actions ⋮ Menu */}
                  <div className="appr-card-menu-wrap" data-appr-menu="1">
                    <button
                      type="button"
                      className="appr-kebab-btn"
                      aria-label={`خيارات إضافية لـ ${item.title}`}
                      aria-expanded={menuOpen}
                      aria-haspopup="menu"
                      onClick={() => setOpenMenuId((prev) => (prev === item.id ? null : item.id))}
                    >
                      <Icon name="moreVertical" />
                    </button>

                    {menuOpen && (
                      <div className="appr-kebab-menu" role="menu">
                        <Link
                          role="menuitem"
                          className="appr-kebab-item"
                          to={`/approvals/${encodeURIComponent(item.id)}`}
                          onClick={() => setOpenMenuId(null)}
                        >
                          <Icon name="report" />
                          <span>فتح تفاصيل الطلب</span>
                        </Link>

                        {canRemind && (
                          <a
                            role="menuitem"
                            className="appr-kebab-item appr-kebab-item--whatsapp"
                            href={buildApprovalWhatsAppUrl(item.title, rem, item.id)}
                            target="_blank"
                            rel="noopener noreferrer"
                            onClick={() => setOpenMenuId(null)}
                          >
                            <Icon name="message" />
                            <span>تذكير واتساب</span>
                          </a>
                        )}

                        {item.status === 'approved' && item.hasStampedFile && connected && (
                          <a
                            role="menuitem"
                            className="appr-kebab-item"
                            href={approvalStampedUrl(item.id, true)}
                            download
                            onClick={() => setOpenMenuId(null)}
                          >
                            <Icon name="download" />
                            <span>تحميل PDF المعتمد</span>
                          </a>
                        )}

                        {item.canResubmit && (
                          <Link
                            role="menuitem"
                            className="appr-kebab-item"
                            to={`/approvals/${encodeURIComponent(item.id)}/edit`}
                            onClick={() => setOpenMenuId(null)}
                          >
                            <Icon name="pen" />
                            <span>تعديل وإعادة إرسال</span>
                          </Link>
                        )}

                        {deletable && (
                          <button
                            type="button"
                            role="menuitem"
                            className="appr-kebab-item appr-kebab-item--danger"
                            onClick={() => {
                              setOpenMenuId(null)
                              setDeleteTarget(item)
                            }}
                          >
                            <Icon name="trash" />
                            <span>حذف الطلب</span>
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                </div>

                {/* Progress Bar */}
                <div className="appr-card-progress">
                  <div className="appr-card-progress-meta">
                    <span>تقدم التواقيع</span>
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

                {/* Remaining Signers Line */}
                <div className="appr-card-remaining-row">
                  <Icon name="people" />
                  <span>
                    {rem.length > 0
                      ? `المتبقون: ${formatRemainingText(rem)}`
                      : item.status === 'approved'
                        ? 'اكتملت جميع التواقيع وتم قفل الوثيقة'
                        : item.status === 'returned'
                          ? 'مُعاد لصاحب الطلب للتعديل'
                          : item.status === 'rejected'
                            ? 'تم رفض الطلب'
                            : 'مسودة قيد التجهيز'}
                  </span>
                </div>

                {/* Single Clear Primary Bottom CTA */}
                <div className="appr-card-primary-footer">
                  <Link
                    className={`appr-card-main-btn${item.isMyTurn ? ' is-primary' : ''}`}
                    to={`/approvals/${encodeURIComponent(item.id)}`}
                  >
                    <Icon name={item.isMyTurn ? 'pen' : item.status === 'approved' ? 'download' : 'arrowLeft'} />
                    <span>{primaryCtaLabel}</span>
                  </Link>
                </div>
              </article>
            )
          })}
        </div>
      )}

      {/* Clear Delete Confirmation Modal */}
      {deleteTarget && (
        <div
          className="quick-action-sheet-backdrop no-print"
          role="dialog"
          aria-modal="true"
          aria-label="تأكيد حذف طلب الاعتماد"
          onClick={() => !deleting && setDeleteTarget(null)}
        >
          <div className="quick-action-sheet appr-modal-sheet" onClick={(e) => e.stopPropagation()}>
            <div className="quick-action-sheet-handle" aria-hidden="true" />
            <div className="quick-action-sheet-head">
              <h2>تأكيد حذف الطلب</h2>
              <button
                type="button"
                className="quick-action-sheet-close"
                aria-label="إغلاق"
                disabled={deleting}
                onClick={() => setDeleteTarget(null)}
              >
                <Icon name="close" />
              </button>
            </div>
            <div className="appr-modal-body">
              <p className="appr-confirm-text">
                هل أنت متأكد من حذف طلب الاعتماد <strong>«{deleteTarget.title}»</strong>؟
              </p>
              <p className="muted-line">
                سيتم إخفاء الطلب نهائيًا من قائمة الاعتمادات ولن يظهر للموقّعين بعد الحذف.
              </p>
              <div className="appr-sign-choices">
                <button
                  type="button"
                  className="bento-profile-logout-btn"
                  disabled={deleting}
                  onClick={() => void handleConfirmDelete()}
                >
                  <Icon name="trash" />
                  <span>{deleting ? 'جارٍ الحذف...' : 'تأكيد حذف الطلب'}</span>
                </button>
                <button
                  type="button"
                  className="appr-soft-btn"
                  disabled={deleting}
                  onClick={() => setDeleteTarget(null)}
                >
                  إلغاء
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
