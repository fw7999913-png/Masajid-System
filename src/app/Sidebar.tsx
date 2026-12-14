// Round 2 Collapsible RTL Sidebar & Quick Project Switcher (Procore / Autodesk Build / Fieldwire inspired).
// Two clear navigation levels:
// - Association Level (outside a project): Projects, Create Project, Engineering Calculator, Admin Panel (system_admin only)
// - Project Level (inside /projects/:projectId/*): Quick Project Switcher Dropdown + 4 structured groups:
//   1. العمل الميداني (Overview, Daily Follow-Up, 41 Forms)
//   2. الحسابات والكميات (Quantities, Costs, Calculator)
//   3. المخرجات (Reports PDF/Excel)
//   4. السجلات والأرشيف (collapsed by default: Visits, Observations, Open Defects, Archive & Sync)
// Bottom User Card: Arabic initials avatar, name, role label, Account Settings & Logout.
import { useEffect, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router'
import type { Person, ProjectRecord } from '../../shared/projects'
import associationLogo from '../assets/association-logo.png'
import { Icon } from '../shared/components/Icon'
import { useNavigationGuard } from '../shared/lib/unsavedGuard'

function extractActiveProjectId(pathname: string): string | null {
  const match = pathname.match(/^\/projects\/([^/]+)/)
  if (!match || !match[1] || match[1] === 'new') return null
  return decodeURIComponent(match[1])
}

function getArabicInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return 'م'
  if (parts.length === 1) return parts[0]!.slice(0, 2)
  // Skip short title prefix like "م." if there are 3+ words
  const meaningful = parts.length >= 3 && parts[0]!.length <= 2 ? parts.slice(1) : parts
  return `${meaningful[0]![0] ?? ''}${meaningful[1]?.[0] ?? ''}`.trim() || parts[0]!.slice(0, 2)
}

function getUserRoleLabel(user: Person): string {
  if (user.isAdmin) return 'مدير النظام'
  if (user.roles?.includes('supervisor')) return 'مشرف ميداني'
  if (user.roles?.includes('employee')) return 'موظف'
  return 'مشرف ميداني'
}

export function Sidebar({
  user,
  projects,
  collapsed,
  mobileOpen,
  onToggleCollapse,
  onCloseMobile,
  onLogout,
}: {
  user: Person
  projects: readonly ProjectRecord[]
  collapsed: boolean
  mobileOpen: boolean
  onToggleCollapse: () => void
  onCloseMobile: () => void
  onLogout: () => void
}) {
  const { pathname } = useLocation()
  const navigate = useNavigate()
  const { guardNavigation } = useNavigationGuard()

  const activeProjectId = extractActiveProjectId(pathname)
  const activeProjectBase = activeProjectId ? `/projects/${encodeURIComponent(activeProjectId)}` : null

  const isOnRecordsRoute = Boolean(
    activeProjectBase
      && (pathname.startsWith(`${activeProjectBase}/visits`)
        || pathname.startsWith(`${activeProjectBase}/observations`)
        || pathname.startsWith(`${activeProjectBase}/defects`)
        || pathname.startsWith(`${activeProjectBase}/archive`)),
  )

  const [recordsManualOpen, setRecordsManualOpen] = useState<boolean | null>(null)
  const recordsExpanded = recordsManualOpen ?? isOnRecordsRoute

  // Close mobile drawer on Escape
  useEffect(() => {
    if (!mobileOpen) return
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') onCloseMobile()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [mobileOpen, onCloseMobile])

  // Close mobile drawer automatically after route changes
  useEffect(() => {
    onCloseMobile()
  }, [pathname, onCloseMobile])

  const myProjects = projects.filter((p) => p.assigned)
  const otherProjects = projects.filter((p) => !p.assigned)

  function handleProjectSwitch(nextId: string) {
    if (!nextId || nextId === activeProjectId) return
    guardNavigation(() => {
      onCloseMobile()
      navigate(`/projects/${encodeURIComponent(nextId)}`)
    })
  }

  function handleLogoutClick() {
    guardNavigation(() => {
      onCloseMobile()
      onLogout()
    })
  }

  const isExactProjectHome = activeProjectBase !== null && pathname === activeProjectBase

  return (
    <>
      {mobileOpen && (
        <div
          className="sidebar-backdrop"
          aria-hidden="true"
          onClick={onCloseMobile}
        />
      )}

      <aside
        className={`app-sidebar${collapsed ? ' is-collapsed' : ''}${mobileOpen ? ' is-mobile-open' : ''}`}
        aria-label="القائمة الجانبية الرئيسية"
      >
        {/* Top Brand + Collapse/Close Controls */}
        <div className="sidebar-brand-bar">
          <Link
            className="sidebar-brand"
            to="/"
            title="جمعية عمارة بيوت الله — نظام مساجد الميداني"
            aria-label="جمعية عمارة بيوت الله — نظام مساجد الميداني"
          >
            <span className="sidebar-logo-wrap">
              <img src={associationLogo} alt="شعار جمعية عمارة بيوت الله" width={36} height={36} />
            </span>
            {!collapsed && (
              <span className="sidebar-brand-text">
                <strong>جمعية عمارة بيوت الله</strong>
                <span>نظام مساجد الميداني</span>
              </span>
            )}
          </Link>

          <button
            type="button"
            className="sidebar-collapse-btn"
            aria-label={collapsed ? 'توسيع القائمة الجانبية' : 'طي القائمة الجانبية'}
            title={collapsed ? 'توسيع القائمة' : 'طي القائمة'}
            onClick={onToggleCollapse}
          >
            <Icon name="sidebar" />
          </button>

          <button
            type="button"
            className="sidebar-mobile-close"
            aria-label="إغلاق القائمة الجانبية"
            onClick={onCloseMobile}
          >
            <Icon name="close" />
          </button>
        </div>

        {/* Context-Aware Navigation Body */}
        <nav className="sidebar-nav" aria-label="التنقل الرئيسي">
          {activeProjectBase && activeProjectId ? (
            <>
              {/* Quick Project Switcher Dropdown */}
              <div className="sidebar-switcher-box">
                <Link className="sidebar-back-all" to="/" title="العودة إلى قائمة المشاريع">
                  <Icon name="arrow" />
                  {!collapsed && <span>جميع المشاريع</span>}
                </Link>
                {!collapsed && projects.length > 0 && (
                  <label className="sidebar-switcher-label">
                    <span className="sidebar-section-title">التبديل السريع بين المشاريع</span>
                    <select
                      className="sidebar-switcher-select"
                      aria-label="التبديل السريع بين المشاريع"
                      value={activeProjectId}
                      onChange={(e) => handleProjectSwitch(e.target.value)}
                    >
                      {!projects.some((p) => p.id === activeProjectId) && (
                        <option value={activeProjectId}>المشروع الحالي</option>
                      )}
                      {myProjects.length > 0 && (
                        <optgroup label="مشاريعي المكلّف بها">
                          {myProjects.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.name} — {p.mosqueName}
                            </option>
                          ))}
                        </optgroup>
                      )}
                      {otherProjects.length > 0 && (
                        <optgroup label="مشاريع أخرى (للقراءة فقط)">
                          {otherProjects.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.name} — {p.mosqueName}
                            </option>
                          ))}
                        </optgroup>
                      )}
                    </select>
                  </label>
                )}
              </div>

              {/* Group 1: العمل الميداني */}
              <div className="sidebar-group">
                {!collapsed && <p className="sidebar-group-heading">العمل الميداني</p>}
                <Link
                  className={`sidebar-link${isExactProjectHome ? ' is-active' : ''}`}
                  to={activeProjectBase}
                  aria-current={isExactProjectHome ? 'page' : undefined}
                  title="رئيسية المشروع"
                >
                  <Icon name="home" />
                  {!collapsed && <span>رئيسية المشروع</span>}
                </Link>
                <Link
                  className={`sidebar-link${pathname.startsWith(`${activeProjectBase}/daily-followup`) ? ' is-active' : ''}`}
                  to={`${activeProjectBase}/daily-followup`}
                  aria-current={pathname.startsWith(`${activeProjectBase}/daily-followup`) ? 'page' : undefined}
                  title="المتابعة اليومية"
                >
                  <Icon name="clipboard" />
                  {!collapsed && <span>المتابعة اليومية</span>}
                </Link>
                <Link
                  className={`sidebar-link${pathname.startsWith(`${activeProjectBase}/forms`) ? ' is-active' : ''}`}
                  to={`${activeProjectBase}/forms`}
                  aria-current={pathname.startsWith(`${activeProjectBase}/forms`) ? 'page' : undefined}
                  title="الاستمارات الهندسية (41)"
                >
                  <Icon name="layers" />
                  {!collapsed && <span>الاستمارات الهندسية (41)</span>}
                </Link>
              </div>

              {/* Group 2: الحسابات والكميات */}
              <div className="sidebar-group">
                {!collapsed && <p className="sidebar-group-heading">الحسابات والكميات</p>}
                <Link
                  className={`sidebar-link${pathname.startsWith(`${activeProjectBase}/quantities`) ? ' is-active' : ''}`}
                  to={`${activeProjectBase}/quantities`}
                  aria-current={pathname.startsWith(`${activeProjectBase}/quantities`) ? 'page' : undefined}
                  title="المقاسات والكميات"
                >
                  <Icon name="ruler" />
                  {!collapsed && <span>المقاسات والكميات</span>}
                </Link>
                <Link
                  className={`sidebar-link${pathname.startsWith(`${activeProjectBase}/costs`) ? ' is-active' : ''}`}
                  to={`${activeProjectBase}/costs`}
                  aria-current={pathname.startsWith(`${activeProjectBase}/costs`) ? 'page' : undefined}
                  title="التكاليف"
                >
                  <Icon name="coins" />
                  {!collapsed && <span>التكاليف</span>}
                </Link>
                <Link
                  className={`sidebar-link${pathname === '/calculator' ? ' is-active' : ''}`}
                  to={`/calculator?projectId=${encodeURIComponent(activeProjectId)}`}
                  title="الحاسبة الهندسية"
                >
                  <Icon name="calculator" />
                  {!collapsed && <span>الحاسبة الهندسية</span>}
                </Link>
              </div>

              {/* Group 3: المخرجات */}
              <div className="sidebar-group">
                {!collapsed && <p className="sidebar-group-heading">المخرجات</p>}
                <Link
                  className={`sidebar-link${pathname.startsWith(`${activeProjectBase}/reports`) ? ' is-active' : ''}`}
                  to={`${activeProjectBase}/reports`}
                  aria-current={pathname.startsWith(`${activeProjectBase}/reports`) ? 'page' : undefined}
                  title="التقارير (PDF وExcel)"
                >
                  <Icon name="report" />
                  {!collapsed && <span>التقارير (PDF وExcel)</span>}
                </Link>
              </div>

              {/* Group 4: السجلات والأرشيف (Collapsed by default) */}
              <div className="sidebar-group">
                <button
                  type="button"
                  className="sidebar-group-toggle"
                  aria-expanded={recordsExpanded}
                  title="السجلات والأرشيف"
                  onClick={() => setRecordsManualOpen((prev) => !(prev ?? isOnRecordsRoute))}
                >
                  <span className="sidebar-group-toggle-label">
                    <Icon name="archive" />
                    {!collapsed && <span>السجلات والأرشيف</span>}
                  </span>
                  {!collapsed && (
                    <span className={`sidebar-caret${recordsExpanded ? ' is-open' : ''}`} aria-hidden="true">
                      <Icon name="chevronDown" />
                    </span>
                  )}
                </button>

                {recordsExpanded && (
                  <div className="sidebar-sublinks">
                    <Link
                      className={`sidebar-link${pathname.startsWith(`${activeProjectBase}/visits`) ? ' is-active' : ''}`}
                      to={`${activeProjectBase}/visits`}
                      aria-current={pathname.startsWith(`${activeProjectBase}/visits`) ? 'page' : undefined}
                      title="سجل الزيارات"
                    >
                      <Icon name="calendar" />
                      {!collapsed && <span>سجل الزيارات</span>}
                    </Link>
                    <Link
                      className={`sidebar-link${pathname.startsWith(`${activeProjectBase}/observations`) ? ' is-active' : ''}`}
                      to={`${activeProjectBase}/observations`}
                      aria-current={pathname.startsWith(`${activeProjectBase}/observations`) ? 'page' : undefined}
                      title="الملاحظات والصور"
                    >
                      <Icon name="photo" />
                      {!collapsed && <span>الملاحظات والصور</span>}
                    </Link>
                    <Link
                      className={`sidebar-link${pathname.startsWith(`${activeProjectBase}/defects`) ? ' is-active' : ''}`}
                      to={`${activeProjectBase}/defects`}
                      aria-current={pathname.startsWith(`${activeProjectBase}/defects`) ? 'page' : undefined}
                      title="العيوب المفتوحة"
                    >
                      <Icon name="alert" />
                      {!collapsed && <span>العيوب المفتوحة</span>}
                    </Link>
                    <Link
                      className={`sidebar-link${pathname.startsWith(`${activeProjectBase}/archive`) ? ' is-active' : ''}`}
                      to={`${activeProjectBase}/archive`}
                      aria-current={pathname.startsWith(`${activeProjectBase}/archive`) ? 'page' : undefined}
                      title="الأرشفة والمزامنة"
                    >
                      <Icon name="download" />
                      {!collapsed && <span>الأرشفة والمزامنة</span>}
                    </Link>
                  </div>
                )}
              </div>

              {user.isAdmin && (
                <div className="sidebar-group sidebar-group--divider">
                  <Link
                    className={`sidebar-link${pathname.startsWith('/admin') ? ' is-active' : ''}`}
                    to="/admin"
                    title="لوحة المدير"
                  >
                    <Icon name="shield" />
                    {!collapsed && <span>لوحة المدير</span>}
                  </Link>
                </div>
              )}
            </>
          ) : (
            /* Association Level Navigation */
            <div className="sidebar-group">
              {!collapsed && <p className="sidebar-group-heading">بوابة الجمعية</p>}
              <Link
                className={`sidebar-link${pathname === '/' ? ' is-active' : ''}`}
                to="/"
                aria-current={pathname === '/' ? 'page' : undefined}
                title="المشاريع الميدانية"
              >
                <Icon name="mosque" />
                {!collapsed && <span>المشاريع الميدانية</span>}
              </Link>
              <Link
                className={`sidebar-link${pathname === '/projects/new' ? ' is-active' : ''}`}
                to="/projects/new"
                aria-current={pathname === '/projects/new' ? 'page' : undefined}
                title="إنشاء مشروع جديد"
              >
                <Icon name="plus" />
                {!collapsed && <span>إنشاء مشروع جديد</span>}
              </Link>
              <Link
                className={`sidebar-link${pathname === '/calculator' ? ' is-active' : ''}`}
                to="/calculator"
                aria-current={pathname === '/calculator' ? 'page' : undefined}
                title="الحاسبة الهندسية"
              >
                <Icon name="calculator" />
                {!collapsed && <span>الحاسبة الهندسية</span>}
              </Link>
              {user.isAdmin && (
                <Link
                  className={`sidebar-link${pathname.startsWith('/admin') ? ' is-active' : ''}`}
                  to="/admin"
                  aria-current={pathname.startsWith('/admin') ? 'page' : undefined}
                  title="لوحة المدير"
                >
                  <Icon name="shield" />
                  {!collapsed && <span>لوحة المدير</span>}
                </Link>
              )}
            </div>
          )}
        </nav>

        {/* Bottom User Card */}
        <div className="sidebar-user-card">
          <div className="sidebar-user-meta">
            <span className="sidebar-avatar" aria-hidden="true">{getArabicInitials(user.name)}</span>
            {!collapsed && (
              <div className="sidebar-user-info">
                <strong>{user.name}</strong>
                <span>{getUserRoleLabel(user)}</span>
              </div>
            )}
          </div>
          <div className="sidebar-user-actions">
            <Link
              className={`sidebar-user-btn${pathname === '/account' ? ' is-active' : ''}`}
              to="/account"
              aria-current={pathname === '/account' ? 'page' : undefined}
              title="إعداداتي"
            >
              <Icon name="settings" />
              {!collapsed && <span>إعداداتي</span>}
            </Link>
            <button
              type="button"
              className="sidebar-user-btn sidebar-user-btn--danger"
              onClick={handleLogoutClick}
              title="تسجيل الخروج"
            >
              <Icon name="logout" />
              {!collapsed && <span>تسجيل الخروج</span>}
            </button>
          </div>
        </div>
      </aside>
    </>
  )
}
