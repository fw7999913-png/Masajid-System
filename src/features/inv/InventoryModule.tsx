import { useCallback, useEffect, useState } from 'react'
import { Link, useLocation } from 'react-router'
import { fetchInventoryBootstrap, getInventoryErrorMessage } from './api/inventoryApi'
import { InvIcon } from './components/InvIcons'
import { InventoryTabView } from './components/InventoryTabViews'
import {
  formatInvNumber,
  INV_TABS,
  resolveInvTabFromPathname,
  type InvBootstrapResponse,
  type InvTabKey,
} from './domain/contracts'
import './styles/inventory.css'

export interface InventoryModuleProps {
  fallbackUser?: {
    id: string
    name: string
  }
}

export default function InventoryModule({ fallbackUser }: InventoryModuleProps) {
  const { pathname } = useLocation()
  const activeTab: InvTabKey = resolveInvTabFromPathname(pathname)

  const [selectedYear, setSelectedYear] = useState<number | undefined>(undefined)
  const [bootstrap, setBootstrap] = useState<InvBootstrapResponse | null>(null)
  const [loading, setLoading] = useState<boolean>(true)
  const [error, setError] = useState<string>('')
  const [reloadTick, setReloadTick] = useState<number>(0)

  const activeTabDef = INV_TABS.find((t) => t.key === activeTab) ?? INV_TABS[0]!

  useEffect(() => {
    document.title = `${activeTabDef.labelAr} | قسم المخزون — نظام مساجد`
  }, [activeTabDef.labelAr])

  useEffect(() => {
    const controller = new AbortController()
    let active = true

    async function load() {
      setLoading(true)
      setError('')
      try {
        const data = await fetchInventoryBootstrap(selectedYear, controller.signal)
        if (!active || controller.signal.aborted) return
        setBootstrap(data)
        if (selectedYear === undefined && data.activeYear) {
          setSelectedYear(data.activeYear.year_number)
        }
      } catch (err) {
        if (!active || controller.signal.aborted) return
        setError(getInventoryErrorMessage(err))
      } finally {
        if (active && !controller.signal.aborted) {
          setLoading(false)
        }
      }
    }

    void load()
    return () => {
      active = false
      controller.abort()
    }
  }, [selectedYear, reloadTick])

  const handleRetry = useCallback(() => {
    setReloadTick((t) => t + 1)
  }, [])

  const displayName = bootstrap?.user.fullName || fallbackUser?.name || 'المستخدم الحالي'
  const roleLabel = bootstrap?.user.roleLabelAr ?? ''
  const invRole = bootstrap?.user.invRole ?? 'keeper'
  const years = bootstrap?.years ?? []
  const currentYearNumber = selectedYear ?? bootstrap?.activeYear?.year_number ?? 2026

  function getTabCount(tabKey: InvTabKey): number | null {
    if (!bootstrap) return null
    if (tabKey === 'approvals') return bootstrap.counts.pendingApprovalCount
    if (tabKey === 'log') return bootstrap.counts.completedCount
    return null
  }

  return (
    <div className="inv-shell" dir="rtl" lang="ar">
      {/* Top Bar */}
      <header className="inv-topbar" role="banner">
        <div className="inv-topbar-inner">
          <div className="inv-brand-group">
            <span className="inv-brand-badge">
              <InvIcon name="warehouse" size={22} />
            </span>
            <div className="inv-brand-text">
              <span className="inv-brand-title">قسم المخزون</span>
              <span className="inv-brand-sub">جمعية عمارة بيوت الله — نظام مساجد</span>
            </div>
          </div>

          <div className="inv-topbar-controls">
            {/* Logged-in User + Automatic Role Badge (zero manual role switcher) */}
            <div className="inv-user-chip" aria-label="المستخدم الحالي وصلاحيته التلقائية في المخزون">
              <InvIcon name="user" size={16} />
              <span className="inv-user-name" title={displayName}>
                {displayName}
              </span>
              {roleLabel && (
                <span className={`inv-role-badge inv-role-badge--${invRole}`}>
                  {roleLabel}
                </span>
              )}
            </div>

            {/* Fiscal Year Selector */}
            <label className="inv-year-picker" htmlFor="inv-fiscal-year-select">
              <InvIcon name="calendar" size={16} />
              <span className="inv-year-picker-label">السنة</span>
              <select
                id="inv-fiscal-year-select"
                className="inv-year-select"
                aria-label="اختيار السنة المالية للمخزون"
                value={String(currentYearNumber)}
                onChange={(e) => {
                  const next = Number(e.target.value)
                  if (Number.isInteger(next)) setSelectedYear(next)
                }}
                disabled={loading && years.length === 0}
              >
                {years.length > 0 ? (
                  years.map((y) => (
                    <option key={y.id} value={String(y.year_number)}>
                      {formatInvNumber(y.year_number)}{y.is_closed ? ' (مغلقة)' : ''}
                    </option>
                  ))
                ) : (
                  <option value={String(currentYearNumber)}>
                    {formatInvNumber(currentYearNumber)}
                  </option>
                )}
              </select>
            </label>

            {/* Return to Association Portal */}
            <Link
              to="/"
              className="inv-portal-back"
              aria-label="العودة لبوابة الجمعية"
            >
              <InvIcon name="portalBack" size={17} />
              <span className="inv-portal-back-label">بوابة الجمعية</span>
            </Link>
          </div>
        </div>
      </header>

      {/* Main Responsive Workspace */}
      <div className="inv-body">
        {/* Desktop Side Navigation */}
        <aside className="inv-sidebar" aria-label="القائمة الجانبية لقسم المخزون">
          <nav className="inv-sidebar-card" aria-label="أقسام المخزون">
            <p className="inv-sidebar-heading">التنقل في قسم المخزون</p>
            <ul className="inv-nav-list">
              {INV_TABS.map((tab) => {
                const isActive = tab.key === activeTab
                const badgeCount = getTabCount(tab.key)
                return (
                  <li key={tab.key}>
                    <Link
                      to={tab.path}
                      className={`inv-nav-link${isActive ? ' is-active' : ''}`}
                      aria-current={isActive ? 'page' : undefined}
                    >
                      <span className="inv-nav-link-main">
                        <InvIcon name={tab.key} size={19} />
                        <span>{tab.labelAr}</span>
                      </span>
                      {badgeCount !== null && (
                        <span className="inv-nav-count inv-num">
                          {formatInvNumber(badgeCount)}
                        </span>
                      )}
                    </Link>
                  </li>
                )
              })}
            </ul>
          </nav>

          {bootstrap && (
            <section className="inv-sidebar-summary" aria-label="ملخص الصلاحيات التلقائية">
              <div className="inv-sidebar-summary-title">
                <InvIcon name="shield" size={16} />
                <span>صلاحياتك التلقائية ({bootstrap.user.roleLabelAr})</span>
              </div>
              <ul className="inv-perm-list">
                <li className="inv-perm-item">
                  <span>تعديل لوحة الجرد</span>
                  <span
                    className={`inv-perm-pill ${
                      bootstrap.user.permissions.canEditInventory
                        ? 'inv-perm-pill--yes'
                        : 'inv-perm-pill--no'
                    }`}
                  >
                    {bootstrap.user.permissions.canEditInventory ? 'متاح' : 'عرض فقط'}
                  </span>
                </li>
                <li className="inv-perm-item">
                  <span>قبول/رفض الاعتمادات</span>
                  <span
                    className={`inv-perm-pill ${
                      bootstrap.user.permissions.canApprove
                        ? 'inv-perm-pill--yes'
                        : 'inv-perm-pill--no'
                    }`}
                  >
                    {bootstrap.user.permissions.canApprove ? 'متاح' : 'غير متاح'}
                  </span>
                </li>
                <li className="inv-perm-item">
                  <span>إدارة السنوات المالية</span>
                  <span
                    className={`inv-perm-pill ${
                      bootstrap.user.permissions.canManageYears
                        ? 'inv-perm-pill--yes'
                        : 'inv-perm-pill--no'
                    }`}
                  >
                    {bootstrap.user.permissions.canManageYears ? 'متاح' : 'غير متاح'}
                  </span>
                </li>
                <li className="inv-perm-item">
                  <span>الصرف والتوريد والاستلام</span>
                  <span
                    className={`inv-perm-pill ${
                      bootstrap.user.permissions.canCreateOperations
                        ? 'inv-perm-pill--yes'
                        : 'inv-perm-pill--no'
                    }`}
                  >
                    {bootstrap.user.permissions.canCreateOperations ? 'متاح' : 'غير متاح'}
                  </span>
                </li>
              </ul>
            </section>
          )}
        </aside>

        {/* Active Tab Content */}
        <main className="inv-main" id="inv-main-content" tabIndex={-1}>
          {error ? (
            <section className="inv-state-card inv-state-card--error" role="alert">
              <h2>تعذّر تحميل بيانات قسم المخزون</h2>
              <p>{error}</p>
              <button type="button" className="inv-retry-btn" onClick={handleRetry}>
                <InvIcon name="refresh" size={17} />
                <span>إعادة المحاولة</span>
              </button>
            </section>
          ) : loading && !bootstrap ? (
            <section className="inv-state-card" role="status" aria-live="polite">
              <div className="inv-skeleton-bar" style={{ inlineSize: '42%' }} />
              <div className="inv-skeleton-bar" style={{ inlineSize: '68%' }} />
              <p>جارٍ تحميل بيانات قسم المخزون والسنة المالية…</p>
            </section>
          ) : bootstrap ? (
            <InventoryTabView
              tab={activeTab}
              bootstrap={bootstrap}
              onRefreshBootstrap={handleRetry}
            />
          ) : null}
        </main>
      </div>

      {/* Mobile Bottom Navigation Bar (exact 6 tabs in order) */}
      <nav className="inv-bottom-nav" aria-label="التنقل السفلي لقسم المخزون">
        <ul className="inv-bottom-nav-list">
          {INV_TABS.map((tab) => {
            const isActive = tab.key === activeTab
            const badgeCount = getTabCount(tab.key)
            return (
              <li key={tab.key}>
                <Link
                  to={tab.path}
                  className={`inv-bottom-link${isActive ? ' is-active' : ''}`}
                  aria-current={isActive ? 'page' : undefined}
                  aria-label={tab.labelAr}
                >
                  <InvIcon name={tab.key} size={19} />
                  <span className="inv-bottom-label">{tab.shortLabelAr}</span>
                  {badgeCount !== null && badgeCount > 0 && (
                    <span className="inv-bottom-badge inv-num">
                      {formatInvNumber(badgeCount)}
                    </span>
                  )}
                </Link>
              </li>
            )
          })}
        </ul>
      </nav>
    </div>
  )
}
