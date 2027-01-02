import { useCallback, useEffect, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router'
import associationLogo from '../../assets/association-logo.png'
import { fetchInventoryBootstrap, getInventoryErrorMessage } from './api/inventoryApi'
import { InvIcon } from './components/InvIcons'
import { InventoryTabView } from './components/InventoryTabViews'
import { YearCloseModal } from './components/YearCloseModal'
import {
  formatInvNumber,
  INV_TABS,
  resolveInvTabFromPathname,
  type InvBootstrapResponse,
  type InvCloseRolloverResponse,
  type InvOperationDto,
  type InvTabKey,
} from './domain/contracts'
import { resolveOfficialFormKeyForOperation } from './domain/officialForms'
import './styles/inventory.css'

const DEFAULT_FISCAL_YEAR = 2026

function normalizeFiscalYear(value: unknown): number | null {
  const num = Number(value)
  if (Number.isInteger(num) && num >= 2000 && num <= 2200) {
    return num
  }
  return null
}

export interface InventoryModuleProps {
  fallbackUser?: {
    id: string
    name: string
  }
}

export default function InventoryModule({ fallbackUser }: InventoryModuleProps) {
  const { pathname } = useLocation()
  const navigate = useNavigate()
  const activeTab: InvTabKey = resolveInvTabFromPathname(pathname)

  const [selectedYear, setSelectedYear] = useState<number | undefined>(undefined)
  const [bootstrap, setBootstrap] = useState<InvBootstrapResponse | null>(null)
  const [loading, setLoading] = useState<boolean>(true)
  const [error, setError] = useState<string>('')
  const [reloadTick, setReloadTick] = useState<number>(0)
  const [pendingFormOperation, setPendingFormOperation] = useState<InvOperationDto | null>(null)
  const [closeModalYear, setCloseModalYear] = useState<number | null>(null)
  const [rolloverBanner, setRolloverBanner] = useState<string>('')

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
        if (selectedYear === undefined) {
          const validActiveYear = normalizeFiscalYear(data.activeYear?.year_number)
          if (validActiveYear !== null) {
            setSelectedYear(validActiveYear)
          }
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

  const handleSelectYear = useCallback((yearNumber: number) => {
    const normalized = normalizeFiscalYear(yearNumber)
    if (normalized !== null) {
      setSelectedYear(normalized)
    }
  }, [])

  const handleOpenOfficialForm = useCallback(
    (operation: InvOperationDto) => {
      const templateKey = resolveOfficialFormKeyForOperation(operation)
      setPendingFormOperation(operation)
      const params = new URLSearchParams({
        op: operation.id,
        template: templateKey,
      })
      void navigate(`/inv/forms?${params.toString()}`)
    },
    [navigate],
  )

  const handleRolloverSuccess = useCallback((result: InvCloseRolloverResponse) => {
    setCloseModalYear(null)
    const closedNum = result.closedYear.year_number
    const nextNum = result.nextYear.year_number
    setRolloverBanner(
      `تم إغلاق سنة ${closedNum} نهائياً وترحيل ${formatInvNumber(result.rolledOverItemsCount)} صنفاً (مجموع الأرصدة ${formatInvNumber(result.totalClosingBalance)}) إلى سنة ${nextNum} بنجاح.`,
    )
    setSelectedYear(nextNum)
    setReloadTick((t) => t + 1)
  }, [])

  const displayName = bootstrap?.user.fullName || fallbackUser?.name || 'المستخدم الحالي'
  const roleLabel = bootstrap?.user.roleLabelAr ?? ''
  const invRole = bootstrap?.user.invRole ?? 'keeper'
  const canManageYears = Boolean(bootstrap?.user.permissions.canManageYears)

  const validYears = (bootstrap?.years ?? [])
    .map((y) => {
      const normalized = normalizeFiscalYear(y.year_number)
      return normalized !== null ? { ...y, year_number: normalized } : null
    })
    .filter((y): y is NonNullable<typeof y> => y !== null)

  const currentYearNumber =
    normalizeFiscalYear(selectedYear)
    ?? normalizeFiscalYear(bootstrap?.activeYear?.year_number)
    ?? validYears[0]?.year_number
    ?? DEFAULT_FISCAL_YEAR

  const isCurrentYearClosed = Boolean(bootstrap?.activeYear?.is_closed)
  const latestOpenYear = validYears.find((y) => !y.is_closed) ?? null
  const showCloseYearBtn = Boolean(
    bootstrap && canManageYears && bootstrap.activeYear && !isCurrentYearClosed,
  )

  function getTabCount(tabKey: InvTabKey): number | null {
    if (!bootstrap) return null
    if (tabKey === 'approvals') return bootstrap.counts.pendingApprovalCount
    return null
  }

  return (
    <div className="inv-shell" dir="rtl" lang="ar">
      {/* Top Header Bar */}
      <header className="inv-topbar" role="banner">
        <div className="inv-topbar-inner">
          <div className="inv-brand-group">
            <span className="inv-brand-badge">
              <img
                src={associationLogo}
                alt="شعار جمعية عمارة بيوت الله"
                className="inv-brand-logo"
              />
            </span>
            <div className="inv-brand-text">
              <span className="inv-brand-title">جمعية عمارة بيوت الله بالمدينة المنورة</span>
              <span className="inv-brand-sub">نظام المخزون والجرد السنوي والاعتماد</span>
            </div>
          </div>

          <div className="inv-topbar-controls">
            {/* Logged-in User + Automatic Role Badge (zero manual role switcher) */}
            <div className="inv-user-chip" aria-label="المستخدم الحالي وصلاحيته التلقائية في المخزون">
              <InvIcon name="user" size={15} />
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
              <InvIcon name="calendar" size={15} />
              <select
                id="inv-fiscal-year-select"
                className="inv-year-select"
                aria-label="اختيار السنة المالية للمخزون"
                value={String(currentYearNumber)}
                onChange={(e) => {
                  const next = normalizeFiscalYear(e.target.value)
                  if (next !== null) setSelectedYear(next)
                }}
                disabled={loading && validYears.length === 0}
              >
                {validYears.length > 0 ? (
                  validYears.map((y) => (
                    <option key={y.id} value={String(y.year_number)}>
                      سنة {y.year_number} ({y.is_closed ? 'أرشيف مغلق' : 'المفتوحة'})
                    </option>
                  ))
                ) : (
                  <option value={String(currentYearNumber)}>
                    سنة {currentYearNumber} (المفتوحة)
                  </option>
                )}
              </select>
            </label>

            {/* Golden Close Year & Rollover Button (canManageYears only, open year only) */}
            {showCloseYearBtn && (
              <button
                type="button"
                className="inv-close-year-btn"
                onClick={() => setCloseModalYear(currentYearNumber)}
              >
                <span>
                  إغلاق <span className="inv-num">{currentYearNumber}</span> والترحيل لـ{' '}
                  <span className="inv-num">{currentYearNumber + 1}</span> →
                </span>
              </button>
            )}

            {/* Return to Association Portal */}
            <Link
              to="/"
              className="inv-portal-back"
              aria-label="العودة لبوابة الجمعية"
            >
              <InvIcon name="portalBack" size={16} />
              <span className="inv-portal-back-label">بوابة الجمعية</span>
            </Link>
          </div>
        </div>
      </header>

      {/* Closed Year Archive Banner */}
      {isCurrentYearClosed && (
        <div className="inv-archive-banner" role="status" aria-live="polite">
          <div className="inv-archive-banner-inner">
            <div className="inv-archive-banner-text">
              <InvIcon name="lock" size={16} />
              <span>
                أرشيف سنة <strong className="inv-num">{currentYearNumber}</strong> (مغلقة) — وضع
                القراءة والطباعة والتصدير فقط
              </span>
            </div>
            {latestOpenYear && latestOpenYear.year_number !== currentYearNumber && (
              <button
                type="button"
                className="inv-archive-banner-btn"
                onClick={() => handleSelectYear(latestOpenYear.year_number)}
              >
                العودة للسنة المفتوحة ({latestOpenYear.year_number})
              </button>
            )}
          </div>
        </div>
      )}

      {/* Rollover Success Notice */}
      {rolloverBanner && (
        <div className="inv-rollover-banner" role="status" aria-live="polite">
          <div className="inv-rollover-banner-inner">
            <div className="inv-rollover-banner-text">
              <InvIcon name="checkCircle" size={17} />
              <span>{rolloverBanner}</span>
            </div>
            <button
              type="button"
              className="inv-rollover-banner-close"
              onClick={() => setRolloverBanner('')}
              aria-label="إخفاء التنبيه"
            >
              <InvIcon name="close" size={15} />
            </button>
          </div>
        </div>
      )}

      {/* Main Responsive Workspace */}
      <div className="inv-body">
        {/* Desktop Side Navigation (Clean 6 Tabs, exact required order) */}
        <aside className="inv-sidebar" aria-label="القائمة الجانبية لقسم المخزون">
          <nav className="inv-sidebar-card" aria-label="أقسام المخزون">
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
                        <InvIcon name={tab.key} size={17} />
                        <span>{tab.labelAr}</span>
                      </span>
                      {badgeCount !== null && badgeCount > 0 && (
                        <span className="inv-nav-count inv-nav-count--pending inv-num">
                          {formatInvNumber(badgeCount)}
                        </span>
                      )}
                    </Link>
                  </li>
                )
              })}
            </ul>
          </nav>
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
              onOpenOfficialForm={handleOpenOfficialForm}
              initialFormOperation={pendingFormOperation}
              onSelectYear={handleSelectYear}
              onOpenCloseYearModal={(yr) => setCloseModalYear(yr)}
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
                  <InvIcon name={tab.key} size={18} />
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

      {/* Fiscal Year Close & Rollover Modal */}
      {closeModalYear !== null && (
        <YearCloseModal
          open={true}
          yearNumber={closeModalYear}
          onClose={() => setCloseModalYear(null)}
          onSuccess={handleRolloverSuccess}
          onGoToApprovals={() => {
            void navigate('/inv/approvals')
          }}
        />
      )}
    </div>
  )
}
