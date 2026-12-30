// Redesigned RTL Right Sidebar matching Association Portal & Project Home specifications:
// - Fixed collapsible width (~264px desktop, slide-over drawer on mobile)
// - Quick Switcher dropdown showing active mosque + unified completion % or Association Portal count
// - Project Level: العمل الميداني (رئيسية المسجد, المتابعة اليومية, الاستمارات (41) with live N/41 counter),
//   الحسابات والكميات (المقاسات والكميات, الحاسبة الهندسية — zero Costs links),
//   المخرجات (التقارير وPDF), السجلات والأرشيف (collapsed by default)
// - Association Level: المشاريع الميدانية (live count), الحاسبة الهندسية, لوحة المدير (system_admin only)
import { useEffect, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router'
import type { Person, ProjectRecord } from '../../shared/projects'
import {
  deriveProjectPortalSummary,
  TOTAL_ENGINEERING_FORMS,
} from '../features/projects/domain/projectPortal'
import {
  loadManualProgress,
  PROGRESS_CHANGED_EVENT,
} from '../features/projects/data/projectProgressStore'
import { Icon } from '../shared/components/Icon'
import { formatNumber } from '../shared/lib/formatNumber'
import { canAccessTrash } from '../shared/lib/moduleAccess'
import { useNavigationGuard } from '../shared/lib/unsavedGuard'

function extractActiveProjectId(pathname: string): string | null {
  const match = pathname.match(/^\/projects\/([^/]+)/)
  if (!match || !match[1] || match[1] === 'new') return null
  return decodeURIComponent(match[1])
}

function getUserInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return 'م'
  const isLatin = /^[A-Za-z]/.test(parts[0]!)
  if (parts.length === 1) return isLatin ? parts[0]!.slice(0, 2).toUpperCase() : parts[0]!.slice(0, 2)
  const meaningful = parts.length >= 3 && parts[0]!.length <= 2 ? parts.slice(1) : parts
  const raw = `${meaningful[0]![0] ?? ''}${meaningful[1]?.[0] ?? ''}`.trim() || parts[0]!.slice(0, 2)
  return isLatin ? raw.toUpperCase() : raw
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
  const activeProject = activeProjectId ? projects.find((p) => p.id === activeProjectId) ?? null : null

  const isOnRecordsRoute = Boolean(
    activeProjectBase
      && (pathname.startsWith(`${activeProjectBase}/visits`)
        || pathname.startsWith(`${activeProjectBase}/observations`)
        || pathname.startsWith(`${activeProjectBase}/defects`)
        || pathname.startsWith(`${activeProjectBase}/archive`)),
  )

  const [recordsManualOpen, setRecordsManualOpen] = useState<boolean | null>(null)
  const [progressRevision, setProgressRevision] = useState(0)
  const recordsExpanded = recordsManualOpen ?? isOnRecordsRoute

  useEffect(() => {
    if (typeof window === 'undefined') return
    const onProgressChange = () => setProgressRevision((r) => r + 1)
    window.addEventListener(PROGRESS_CHANGED_EVENT, onProgressChange)
    return () => window.removeEventListener(PROGRESS_CHANGED_EVENT, onProgressChange)
  }, [])

  useEffect(() => {
    if (!mobileOpen) return
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') onCloseMobile()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [mobileOpen, onCloseMobile])

  useEffect(() => {
    onCloseMobile()
  }, [pathname, onCloseMobile])

  // Synced live completion % for switcher and live completed forms counter for active project
  void progressRevision
  function projectOptionLabel(p: ProjectRecord): string {
    const manual = loadManualProgress(p.id)?.percent ?? null
    const summary = deriveProjectPortalSummary(p, manual)
    const label = p.mosqueName.trim() || p.name
    return `${label} (${formatNumber(summary.completionPercent)}%)`
  }

  const activeCompletedForms = activeProject?.metrics?.completedTemplatesCount ?? 0
  const myProjects = projects.filter((p) => p.assigned)
  const otherProjects = projects.filter((p) => !p.assigned)

  function handleQuickSwitch(nextValue: string) {
    if (nextValue === '__portal__') {
      if (pathname === '/') return
      guardNavigation(() => {
        onCloseMobile()
        navigate('/')
      })
      return
    }
    if (!nextValue || nextValue === activeProjectId) return
    guardNavigation(() => {
      onCloseMobile()
      navigate(`/projects/${encodeURIComponent(nextValue)}`)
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
            title="جمعية عمارة بيوت الله — نظام مساجد"
            aria-label="جمعية عمارة بيوت الله — نظام مساجد"
          >
            <span className="sidebar-mosque-badge" aria-hidden="true">
              <Icon name="mosque" />
            </span>
            {!collapsed && (
              <span className="sidebar-brand-text">
                <strong>جمعية عمارة بيوت الله</strong>
                <span>نظام مساجد</span>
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
            <Icon name={collapsed ? 'chevronLeft' : 'chevronRight'} />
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

        {/* Navigation Body */}
        <nav className="sidebar-nav" aria-label="التنقل الرئيسي">
          {/* Quick Switcher (shows active mosque & unified completion %, or Association Portal) */}
          {!collapsed && (
            <div className="sidebar-switcher-box">
              <span className="sidebar-section-title">التبديل السريع</span>
              <div className="sidebar-switcher-field">
                <span className="sidebar-switcher-icon" aria-hidden="true">
                  <Icon name={activeProjectId ? 'mosque' : 'grid'} />
                </span>
                <select
                  className="sidebar-switcher-select"
                  aria-label="التبديل السريع بين المشاريع"
                  value={activeProjectId ?? '__portal__'}
                  onChange={(e) => handleQuickSwitch(e.target.value)}
                >
                  <option value="__portal__">
                    بوابة الجمعية ({formatNumber(projects.length)} مشروع)
                  </option>
                  {activeProjectId && !projects.some((p) => p.id === activeProjectId) && (
                    <option value={activeProjectId}>المشروع الحالي</option>
                  )}
                  {myProjects.length > 0 && (
                    <optgroup label="مشاريعي المكلّف بها">
                      {myProjects.map((p) => (
                        <option key={p.id} value={p.id}>
                          {projectOptionLabel(p)}
                        </option>
                      ))}
                    </optgroup>
                  )}
                  {otherProjects.length > 0 && (
                    <optgroup label="مشاريع أخرى (للقراءة فقط)">
                      {otherProjects.map((p) => (
                        <option key={p.id} value={p.id}>
                          {projectOptionLabel(p)}
                        </option>
                      ))}
                    </optgroup>
                  )}
                </select>
                <span className="sidebar-switcher-chevron" aria-hidden="true">
                  <Icon name="chevronDown" />
                </span>
              </div>
            </div>
          )}

          {activeProjectBase && activeProjectId ? (
            <>
              {collapsed && (
                <div className="sidebar-group">
                  <Link className="sidebar-link" to="/" title="العودة إلى بوابة الجمعية">
                    <Icon name="grid" />
                  </Link>
                </div>
              )}

              {/* Project Level Group 1: العمل الميداني */}
              <div className="sidebar-group">
                {!collapsed && <p className="sidebar-group-heading">العمل الميداني</p>}
                <Link
                  className={`sidebar-link${isExactProjectHome ? ' is-active' : ''}`}
                  to={activeProjectBase}
                  aria-current={isExactProjectHome ? 'page' : undefined}
                  title="رئيسية المسجد"
                >
                  <Icon name="home" />
                  {!collapsed && <span className="sidebar-link-label">رئيسية المسجد</span>}
                </Link>
                <Link
                  className={`sidebar-link${pathname.startsWith(`${activeProjectBase}/daily-followup`) ? ' is-active' : ''}`}
                  to={`${activeProjectBase}/daily-followup`}
                  aria-current={pathname.startsWith(`${activeProjectBase}/daily-followup`) ? 'page' : undefined}
                  title="المتابعة اليومية"
                >
                  <Icon name="clipboard" />
                  {!collapsed && <span className="sidebar-link-label">المتابعة اليومية</span>}
                </Link>
                <Link
                  className={`sidebar-link${pathname.startsWith(`${activeProjectBase}/forms`) ? ' is-active' : ''}`}
                  to={`${activeProjectBase}/forms`}
                  aria-current={pathname.startsWith(`${activeProjectBase}/forms`) ? 'page' : undefined}
                  title="الاستمارات (41)"
                >
                  <Icon name="layers" />
                  {!collapsed && <span className="sidebar-link-label">الاستمارات (41)</span>}
                  {!collapsed && (
                    <span
                      className="sidebar-forms-pill"
                      aria-label={`مكتمل ${formatNumber(activeCompletedForms)} من ${formatNumber(TOTAL_ENGINEERING_FORMS)}`}
                    >
                      {formatNumber(activeCompletedForms)}/{formatNumber(TOTAL_ENGINEERING_FORMS)}
                    </span>
                  )}
                </Link>
              </div>

              {/* Project Level Group 2: أدوات ومرفقات المشروع */}
              <div className="sidebar-group">
                {!collapsed && <p className="sidebar-group-heading">الأدوات والملفات</p>}
                <Link
                  className={`sidebar-link${pathname.startsWith(`${activeProjectBase}/notebook`) ? ' is-active' : ''}`}
                  to={`${activeProjectBase}/notebook`}
                  aria-current={pathname.startsWith(`${activeProjectBase}/notebook`) ? 'page' : undefined}
                  title="الكشكول"
                >
                  <Icon name="note" />
                  {!collapsed && <span className="sidebar-link-label">الكشكول</span>}
                </Link>
                <Link
                  className={`sidebar-link${pathname.startsWith(`${activeProjectBase}/quantities`) ? ' is-active' : ''}`}
                  to={`${activeProjectBase}/quantities`}
                  aria-current={pathname.startsWith(`${activeProjectBase}/quantities`) ? 'page' : undefined}
                  title="المقاسات والكميات"
                >
                  <Icon name="ruler" />
                  {!collapsed && <span className="sidebar-link-label">المقاسات والكميات</span>}
                </Link>
                <Link
                  className={`sidebar-link${pathname === '/calculator' ? ' is-active' : ''}`}
                  to={`/calculator?projectId=${encodeURIComponent(activeProjectId)}`}
                  title="الحاسبة الهندسية"
                >
                  <Icon name="calculator" />
                  {!collapsed && <span className="sidebar-link-label">الحاسبة الهندسية</span>}
                </Link>
                <Link
                  className={`sidebar-link${pathname.startsWith(`${activeProjectBase}/documents`) ? ' is-active' : ''}`}
                  to={`${activeProjectBase}/documents`}
                  aria-current={pathname.startsWith(`${activeProjectBase}/documents`) ? 'page' : undefined}
                  title="ملفات وعقود المشروع"
                >
                  <Icon name="folder" />
                  {!collapsed && <span className="sidebar-link-label">ملفات وعقود المشروع</span>}
                </Link>
                <Link
                  className={`sidebar-link${pathname.startsWith(`${activeProjectBase}/issues`) ? ' is-active' : ''}`}
                  to={`${activeProjectBase}/issues`}
                  aria-current={pathname.startsWith(`${activeProjectBase}/issues`) ? 'page' : undefined}
                  title="الأخطاء والدروس المستفادة"
                >
                  <Icon name="alert" />
                  {!collapsed && <span className="sidebar-link-label">الأخطاء والدروس</span>}
                </Link>
              </div>

              {/* Project Level Group 3: المخرجات */}
              <div className="sidebar-group">
                {!collapsed && <p className="sidebar-group-heading">المخرجات</p>}
                <Link
                  className={`sidebar-link${pathname.startsWith(`${activeProjectBase}/reports`) ? ' is-active' : ''}`}
                  to={`${activeProjectBase}/reports`}
                  aria-current={pathname.startsWith(`${activeProjectBase}/reports`) ? 'page' : undefined}
                  title="التقارير وPDF"
                >
                  <Icon name="report" />
                  {!collapsed && <span className="sidebar-link-label">التقارير وPDF</span>}
                </Link>
              </div>

              {/* Project Level Group 4: السجلات والأرشيف (Collapsed by default) */}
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
                      {!collapsed && <span className="sidebar-link-label">سجل الزيارات</span>}
                    </Link>
                    <Link
                      className={`sidebar-link${pathname.startsWith(`${activeProjectBase}/observations`) ? ' is-active' : ''}`}
                      to={`${activeProjectBase}/observations`}
                      aria-current={pathname.startsWith(`${activeProjectBase}/observations`) ? 'page' : undefined}
                      title="الملاحظات والصور"
                    >
                      <Icon name="photo" />
                      {!collapsed && <span className="sidebar-link-label">الملاحظات والصور</span>}
                    </Link>
                    <Link
                      className={`sidebar-link${pathname.startsWith(`${activeProjectBase}/defects`) ? ' is-active' : ''}`}
                      to={`${activeProjectBase}/defects`}
                      aria-current={pathname.startsWith(`${activeProjectBase}/defects`) ? 'page' : undefined}
                      title="العيوب المفتوحة"
                    >
                      <Icon name="alert" />
                      {!collapsed && <span className="sidebar-link-label">العيوب المفتوحة</span>}
                    </Link>
                    <Link
                      className={`sidebar-link${pathname.startsWith(`${activeProjectBase}/archive`) ? ' is-active' : ''}`}
                      to={`${activeProjectBase}/archive`}
                      aria-current={pathname.startsWith(`${activeProjectBase}/archive`) ? 'page' : undefined}
                      title="الأرشفة والمزامنة"
                    >
                      <Icon name="download" />
                      {!collapsed && <span className="sidebar-link-label">الأرشفة والمزامنة</span>}
                    </Link>
                  </div>
                )}
              </div>

              {(canAccessTrash(user) || user.isAdmin) && (
              <div className="sidebar-group sidebar-group--divider">
                {canAccessTrash(user) && (
                  <Link
                    className={`sidebar-link${pathname === '/trash' ? ' is-active' : ''}`}
                    to="/trash"
                    aria-current={pathname === '/trash' ? 'page' : undefined}
                    title="سلة المحذوفات"
                  >
                    <Icon name="archive" />
                    {!collapsed && <span className="sidebar-link-label">سلة المحذوفات</span>}
                  </Link>
                )}
                {user.isAdmin && (
                  <Link
                    className={`sidebar-link${pathname.startsWith('/admin') ? ' is-active' : ''}`}
                    to="/admin"
                    title="إدارة النظام"
                  >
                    <Icon name="shield" />
                    {!collapsed && <span className="sidebar-link-label">إدارة النظام</span>}
                    {!collapsed && <span className="sidebar-role-badge">مدير</span>}
                  </Link>
                )}
              </div>
              )}
            </>
          ) : (
            /* Association Level Navigation */
            <div className="sidebar-group">
              {!collapsed && <p className="sidebar-group-heading">مستوى الجمعية</p>}
              <Link
                className={`sidebar-link${pathname === '/portal' ? ' is-active' : ''}`}
                to="/portal"
                aria-current={pathname === '/portal' ? 'page' : undefined}
                title="بوابة الجمعية"
              >
                <Icon name="grid" />
                {!collapsed && <span className="sidebar-link-label">بوابة الجمعية</span>}
              </Link>
              <Link
                className={`sidebar-link${pathname === '/' || pathname === '/projects' ? ' is-active' : ''}`}
                to="/"
                aria-current={pathname === '/' ? 'page' : undefined}
                title="إدارة المشاريع"
              >
                <Icon name="mosque" />
                {!collapsed && <span className="sidebar-link-label">إدارة المشاريع</span>}
                {!collapsed && (
                  <span className="sidebar-count-pill" aria-label={`${formatNumber(projects.length)} مشروع`}>
                    {formatNumber(projects.length)}
                  </span>
                )}
              </Link>
              <Link
                className={`sidebar-link${pathname === '/lessons' ? ' is-active' : ''}`}
                to="/lessons"
                aria-current={pathname === '/lessons' ? 'page' : undefined}
                title="بنك الدروس المستفادة"
              >
                <Icon name="alert" />
                {!collapsed && <span className="sidebar-link-label">بنك الدروس المستفادة</span>}
              </Link>
              <Link
                className={`sidebar-link${pathname === '/notebook' ? ' is-active' : ''}`}
                to="/notebook"
                aria-current={pathname === '/notebook' ? 'page' : undefined}
                title="الكشكول العام"
              >
                <Icon name="note" />
                {!collapsed && <span className="sidebar-link-label">الكشكول العام</span>}
              </Link>
              <Link
                className={`sidebar-link${pathname === '/calculator' ? ' is-active' : ''}`}
                to="/calculator"
                aria-current={pathname === '/calculator' ? 'page' : undefined}
                title="الحاسبة الهندسية"
              >
                <Icon name="calculator" />
                {!collapsed && <span className="sidebar-link-label">الحاسبة الهندسية</span>}
              </Link>
              <Link
                className={`sidebar-link${pathname === '/profile' ? ' is-active' : ''}`}
                to="/profile"
                aria-current={pathname === '/profile' ? 'page' : undefined}
                title="البروفايل والإعدادات"
              >
                <Icon name="user" />
                {!collapsed && <span className="sidebar-link-label">البروفايل</span>}
              </Link>
              {user.isAdmin && (
                <Link
                  className={`sidebar-link${pathname.startsWith('/admin') ? ' is-active' : ''}`}
                  to="/admin"
                  aria-current={pathname.startsWith('/admin') ? 'page' : undefined}
                  title="إدارة النظام"
                >
                  <Icon name="shield" />
                  {!collapsed && <span className="sidebar-link-label">إدارة النظام</span>}
                  {!collapsed && <span className="sidebar-role-badge">مدير</span>}
                </Link>
              )}
            </div>
          )}
        </nav>

        {/* Bottom User Card */}
        <div className="sidebar-user-card">
          <Link className="sidebar-user-meta" to="/profile" title="الملف الشخصي">
            <span className="sidebar-avatar" aria-hidden="true">{getUserInitials(user.name)}</span>
            {!collapsed && (
              <div className="sidebar-user-info">
                <strong>{user.name}</strong>
                <span className="sidebar-user-role">
                  <Icon name="shield" />
                  <span>{getUserRoleLabel(user)}</span>
                </span>
              </div>
            )}
          </Link>
          <div className="sidebar-user-actions">
            <Link
              className={`sidebar-user-btn${pathname === '/profile' || pathname === '/account' ? ' is-active' : ''}`}
              to="/profile"
              aria-current={pathname === '/profile' ? 'page' : undefined}
              title="البروفايل"
            >
              <Icon name="settings" />
              {!collapsed && <span>البروفايل</span>}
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
