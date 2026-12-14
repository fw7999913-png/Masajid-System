// Sticky Arabic RTL top navigation bar with accessible keyboard/pointer dropdown menus
// and responsive mobile drawer.
import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import { Link, useLocation } from 'react-router'
import type { Person } from '../../shared/projects'
import { Icon } from '../shared/components/Icon'

type MenuKey = 'projects' | 'tools' | 'admin' | 'account'

export function TopNav({
  user,
  onLogout,
}: {
  user: Person
  onLogout: () => void
}) {
  const location = useLocation()
  const navRef = useRef<HTMLElement>(null)
  const triggerRefs = useRef<Partial<Record<MenuKey, HTMLButtonElement | null>>>({})
  const [openMenu, setOpenMenu] = useState<MenuKey | null>(null)
  const [mobileOpen, setMobileOpen] = useState(false)

  const pathname = location.pathname
  const searchParams = new URLSearchParams(location.search)
  const activeView = searchParams.get('view') ?? 'mine'
  const activeAdminTab = searchParams.get('tab') ?? 'users'

  // Detect active project from URL (e.g. /projects/:projectId/...)
  const projectMatch = pathname.match(/^\/projects\/([^/]+)/)
  const activeProjectId = projectMatch?.[1] && projectMatch[1] !== 'new' ? decodeURIComponent(projectMatch[1]) : null
  const activeProjectBase = activeProjectId ? `/projects/${encodeURIComponent(activeProjectId)}` : null

  // Determine which top-level menu is currently active
  const isProjectsSection = pathname === '/' || pathname === '/projects/new' || Boolean(activeProjectId && pathname === activeProjectBase)
  const isToolsSection =
    pathname.startsWith('/calculator')
    || Boolean(activeProjectId && pathname !== activeProjectBase)
  const isAdminSection = pathname.startsWith('/admin')
  const isAccountSection = pathname.startsWith('/account')

  // Close menus on outside click or Escape key
  useEffect(() => {
    if (!openMenu && !mobileOpen) return
    const handlePointerDown = (event: MouseEvent) => {
      if (navRef.current && !navRef.current.contains(event.target as Node)) {
        setOpenMenu(null)
        setMobileOpen(false)
      }
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        const previous = openMenu
        setOpenMenu(null)
        setMobileOpen(false)
        if (previous) triggerRefs.current[previous]?.focus()
      }
    }
    document.addEventListener('mousedown', handlePointerDown)
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('mousedown', handlePointerDown)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [openMenu, mobileOpen])

  function closeAll() {
    setOpenMenu(null)
    setMobileOpen(false)
  }

  function toggleMenu(key: MenuKey) {
    setOpenMenu((prev) => (prev === key ? null : key))
  }

  function handleMenuKeyDown(event: ReactKeyboardEvent<HTMLDivElement>, key: MenuKey) {
    const items = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('a, button'))
    if (items.length === 0) return
    const index = items.indexOf(document.activeElement as HTMLElement)
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      items[(index + 1) % items.length]?.focus()
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      items[(index - 1 + items.length) % items.length]?.focus()
    } else if (event.key === 'Home') {
      event.preventDefault()
      items[0]?.focus()
    } else if (event.key === 'End') {
      event.preventDefault()
      items[items.length - 1]?.focus()
    } else if (event.key === 'Escape') {
      event.preventDefault()
      setOpenMenu(null)
      triggerRefs.current[key]?.focus()
    }
  }

  return (
    <nav className="top-nav" ref={navRef} aria-label="التنقل الرئيسي">
      <button
        type="button"
        className="top-nav-mobile-toggle"
        aria-expanded={mobileOpen}
        aria-controls="masajid-main-nav"
        onClick={() => {
          setMobileOpen((v) => !v)
          setOpenMenu(null)
        }}
      >
        <Icon name={mobileOpen ? 'close' : 'layers'} />
        <span>القائمة</span>
      </button>

      <ul id="masajid-main-nav" className={`top-nav-list${mobileOpen ? ' is-open' : ''}`}>
        {/* 1. المشاريع ▾ */}
        <li className="nav-dropdown">
          <button
            ref={(el) => { triggerRefs.current.projects = el }}
            type="button"
            className={`nav-trigger${isProjectsSection ? ' nav-trigger--active' : ''}`}
            aria-haspopup="menu"
            aria-expanded={openMenu === 'projects'}
            onClick={() => toggleMenu('projects')}
          >
            <span>المشاريع</span>
            <span className="nav-caret" aria-hidden="true">▾</span>
          </button>
          {openMenu === 'projects' && (
            <div className="nav-menu" role="menu" aria-label="قائمة المشاريع" onKeyDown={(e) => handleMenuKeyDown(e, 'projects')}>
              <Link
                role="menuitem"
                className={`nav-menu-item${pathname === '/' && activeView === 'all' ? ' nav-menu-item--active' : ''}`}
                to="/?view=all"
                onClick={closeAll}
              >
                <span>جميع المشاريع</span>
              </Link>
              <Link
                role="menuitem"
                className={`nav-menu-item${pathname === '/' && activeView === 'mine' ? ' nav-menu-item--active' : ''}`}
                to="/?view=mine"
                onClick={closeAll}
              >
                <span>مشاريعي</span>
              </Link>
              <Link
                role="menuitem"
                className={`nav-menu-item${pathname === '/' && activeView === 'shared' ? ' nav-menu-item--active' : ''}`}
                to="/?view=shared"
                onClick={closeAll}
              >
                <span>المشاريع المشتركة</span>
              </Link>
              <Link
                role="menuitem"
                className={`nav-menu-item${pathname === '/projects/new' ? ' nav-menu-item--active' : ''}`}
                to="/projects/new"
                onClick={closeAll}
              >
                <span>+ إنشاء مشروع جديد</span>
              </Link>
            </div>
          )}
        </li>

        {/* 2. الأدوات الهندسية ▾ */}
        <li className="nav-dropdown">
          <button
            ref={(el) => { triggerRefs.current.tools = el }}
            type="button"
            className={`nav-trigger${isToolsSection ? ' nav-trigger--active' : ''}`}
            aria-haspopup="menu"
            aria-expanded={openMenu === 'tools'}
            onClick={() => toggleMenu('tools')}
          >
            <span>الأدوات الهندسية</span>
            <span className="nav-caret" aria-hidden="true">▾</span>
          </button>
          {openMenu === 'tools' && (
            <div className="nav-menu" role="menu" aria-label="قائمة الأدوات الهندسية" onKeyDown={(e) => handleMenuKeyDown(e, 'tools')}>
              <Link
                role="menuitem"
                className={`nav-menu-item${pathname === '/calculator' ? ' nav-menu-item--active' : ''}`}
                to={activeProjectId ? `/calculator?projectId=${encodeURIComponent(activeProjectId)}` : '/calculator'}
                onClick={closeAll}
              >
                <span>الحاسبة الهندسية</span>
              </Link>

              {activeProjectBase && (
                <>
                  <div className="nav-menu-section">أدوات المشروع المفتوح</div>
                  <Link
                    role="menuitem"
                    className={`nav-menu-item${pathname.includes('/daily-followup') ? ' nav-menu-item--active' : ''}`}
                    to={`${activeProjectBase}/daily-followup`}
                    onClick={closeAll}
                  >
                    <span>المتابعة اليومية</span>
                  </Link>
                  <Link
                    role="menuitem"
                    className={`nav-menu-item${pathname.includes('/forms') ? ' nav-menu-item--active' : ''}`}
                    to={`${activeProjectBase}/forms`}
                    onClick={closeAll}
                  >
                    <span>الاستمارات الهندسية (41)</span>
                  </Link>
                  <Link
                    role="menuitem"
                    className={`nav-menu-item${pathname.includes('/quantities') ? ' nav-menu-item--active' : ''}`}
                    to={`${activeProjectBase}/quantities`}
                    onClick={closeAll}
                  >
                    <span>المقاسات والكميات</span>
                  </Link>
                  <Link
                    role="menuitem"
                    className={`nav-menu-item${pathname.includes('/costs') ? ' nav-menu-item--active' : ''}`}
                    to={`${activeProjectBase}/costs`}
                    onClick={closeAll}
                  >
                    <span>التكاليف والمقارنة</span>
                  </Link>
                  <Link
                    role="menuitem"
                    className={`nav-menu-item${pathname.includes('/reports') ? ' nav-menu-item--active' : ''}`}
                    to={`${activeProjectBase}/reports`}
                    onClick={closeAll}
                  >
                    <span>التقارير الرسمية</span>
                  </Link>
                  <Link
                    role="menuitem"
                    className={`nav-menu-item${pathname.includes('/defects') ? ' nav-menu-item--active' : ''}`}
                    to={`${activeProjectBase}/defects`}
                    onClick={closeAll}
                  >
                    <span>العيوب المفتوحة</span>
                  </Link>
                  <Link
                    role="menuitem"
                    className={`nav-menu-item${pathname.includes('/archive') ? ' nav-menu-item--active' : ''}`}
                    to={`${activeProjectBase}/archive`}
                    onClick={closeAll}
                  >
                    <span>الأرشفة والمزامنة</span>
                  </Link>
                </>
              )}
            </div>
          )}
        </li>

        {/* 3. الإدارة ▾ (system_admin only) */}
        {user.isAdmin && (
          <li className="nav-dropdown">
            <button
              ref={(el) => { triggerRefs.current.admin = el }}
              type="button"
              className={`nav-trigger${isAdminSection ? ' nav-trigger--active' : ''}`}
              aria-haspopup="menu"
              aria-expanded={openMenu === 'admin'}
              onClick={() => toggleMenu('admin')}
            >
              <span>الإدارة</span>
              <span className="nav-caret" aria-hidden="true">▾</span>
            </button>
            {openMenu === 'admin' && (
              <div className="nav-menu" role="menu" aria-label="قائمة الإدارة" onKeyDown={(e) => handleMenuKeyDown(e, 'admin')}>
                <Link
                  role="menuitem"
                  className={`nav-menu-item${isAdminSection && activeAdminTab === 'users' ? ' nav-menu-item--active' : ''}`}
                  to="/admin?tab=users"
                  onClick={closeAll}
                >
                  <span>لوحة المدير — المستخدمون</span>
                </Link>
                <Link
                  role="menuitem"
                  className={`nav-menu-item${isAdminSection && activeAdminTab === 'projects' ? ' nav-menu-item--active' : ''}`}
                  to="/admin?tab=projects"
                  onClick={closeAll}
                >
                  <span>ربط المشرفين بالمشاريع</span>
                </Link>
                <Link
                  role="menuitem"
                  className={`nav-menu-item${isAdminSection && activeAdminTab === 'status' ? ' nav-menu-item--active' : ''}`}
                  to="/admin?tab=status"
                  onClick={closeAll}
                >
                  <span>حالة النظام والنسخ الاحتياطي</span>
                </Link>
                <Link
                  role="menuitem"
                  className={`nav-menu-item${isAdminSection && activeAdminTab === 'audit' ? ' nav-menu-item--active' : ''}`}
                  to="/admin?tab=audit"
                  onClick={closeAll}
                >
                  <span>سجل التدقيق</span>
                </Link>
              </div>
            )}
          </li>
        )}

        {/* 4. قائمة الحساب ▾ */}
        <li className="nav-dropdown">
          <button
            ref={(el) => { triggerRefs.current.account = el }}
            type="button"
            className={`nav-trigger nav-trigger--account${isAccountSection ? ' nav-trigger--active' : ''}`}
            aria-haspopup="menu"
            aria-expanded={openMenu === 'account'}
            onClick={() => toggleMenu('account')}
          >
            <Icon name="user" />
            <span>{user.name}</span>
            <span className="nav-caret" aria-hidden="true">▾</span>
          </button>
          {openMenu === 'account' && (
            <div className="nav-menu nav-menu--end" role="menu" aria-label="قائمة الحساب" onKeyDown={(e) => handleMenuKeyDown(e, 'account')}>
              <Link
                role="menuitem"
                className={`nav-menu-item${isAccountSection ? ' nav-menu-item--active' : ''}`}
                to="/account"
                onClick={closeAll}
              >
                <span>إعداداتي وتوقيعي</span>
              </Link>
              <button
                type="button"
                role="menuitem"
                className="nav-menu-item nav-menu-item--danger"
                onClick={() => {
                  closeAll()
                  onLogout()
                }}
              >
                <span>تسجيل الخروج</span>
              </button>
            </div>
          )}
        </li>
      </ul>
    </nav>
  )
}
