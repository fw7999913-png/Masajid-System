import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Link, useLocation, useNavigate } from 'react-router'
import type { ProjectRecord } from '../../shared/projects'
import associationLogo from '../assets/association-logo.png'
import { Icon } from '../shared/components/Icon'
import { useNavigationGuard } from '../shared/lib/unsavedGuard'

type TopMenuKey = 'daily' | 'forms' | null

function WorkspaceDarkTopBar({
  projects,
  mobileNavOpen,
  onOpenMobileNav,
}: {
  projects: readonly ProjectRecord[]
  mobileNavOpen: boolean
  onOpenMobileNav?: () => void
}) {
  const { pathname } = useLocation()
  const navigate = useNavigate()
  const { guardNavigation } = useNavigationGuard()
  const [openMenuState, setOpenMenuState] = useState<{ pathname: string; key: TopMenuKey }>({
    pathname,
    key: null,
  })
  const openMenu: TopMenuKey = openMenuState.pathname === pathname ? openMenuState.key : null
  const setOpenMenu = (next: TopMenuKey | ((prev: TopMenuKey) => TopMenuKey)) => {
    setOpenMenuState((prev) => {
      const current = prev.pathname === pathname ? prev.key : null
      const resolved = typeof next === 'function' ? next(current) : next
      return { pathname, key: resolved }
    })
  }
  const navRef = useRef<HTMLDivElement>(null)

  const isPortalActive = pathname === '/'
  const isDailyActive = pathname.includes('/daily-followup')
  const isFormsActive = pathname.includes('/forms')

  useEffect(() => {
    if (!openMenu) return
    function onPointerDown(event: MouseEvent) {
      if (navRef.current && !navRef.current.contains(event.target as Node)) {
        setOpenMenuState({ pathname, key: null })
      }
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') setOpenMenuState({ pathname, key: null })
    }
    document.addEventListener('mousedown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('mousedown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [openMenu, pathname])

  function goToProjectSubpage(projectId: string, section: 'daily-followup' | 'forms') {
    setOpenMenu(null)
    guardNavigation(() => {
      navigate(`/projects/${encodeURIComponent(projectId)}/${section}`)
    })
  }

  function goHome() {
    setOpenMenu(null)
    if (pathname === '/') return
    guardNavigation(() => {
      navigate('/')
    })
  }

  return (
    <header className="portal-dark-topbar" role="banner">
      <div className="portal-dark-topbar-inner">
        <div className="portal-topbar-brand-zone">
          {onOpenMobileNav && (
            <button
              type="button"
              className="portal-mobile-menu-btn"
              aria-label="فتح القائمة الجانبية"
              aria-expanded={mobileNavOpen}
              onClick={onOpenMobileNav}
            >
              <Icon name="menu" />
            </button>
          )}
          <Link className="portal-topbar-title" to="/" aria-label="نظام مساجد — جمعية عمارة بيوت الله">
            <span className="portal-topbar-dot" aria-hidden="true" />
            <span>نظام مساجد — جمعية عمارة بيوت الله</span>
          </Link>
        </div>

        <nav className="portal-topbar-pills" aria-label="التنقل السريع العلوي" ref={navRef}>
          <button
            type="button"
            className={`portal-topbar-pill${isPortalActive ? ' is-active' : ''}`}
            aria-current={isPortalActive ? 'page' : undefined}
            onClick={goHome}
          >
            بوابة الجمعية
          </button>

          <div className="portal-topbar-dropdown">
            <button
              type="button"
              className={`portal-topbar-pill${isDailyActive ? ' is-active' : ''}`}
              aria-expanded={openMenu === 'daily'}
              aria-haspopup="menu"
              onClick={() => setOpenMenu((prev) => (prev === 'daily' ? null : 'daily'))}
            >
              <span>المتابعة اليومية</span>
              <Icon name="chevronDown" className={`portal-topbar-caret${openMenu === 'daily' ? ' is-open' : ''}`} />
            </button>

            {openMenu === 'daily' && (
              <div className="portal-topbar-menu" role="menu" aria-label="اختر مسجدًا للمتابعة اليومية">
                <p className="portal-topbar-menu-header">اختر المسجد للمتابعة اليومية</p>
                {projects.length === 0 ? (
                  <p className="portal-topbar-menu-empty">لا توجد مشاريع متاحة حاليًا</p>
                ) : (
                  <ul className="portal-topbar-menu-list">
                    {projects.map((p) => (
                      <li key={p.id} role="none">
                        <button
                          type="button"
                          role="menuitem"
                          className="portal-topbar-menu-item"
                          onClick={() => goToProjectSubpage(p.id, 'daily-followup')}
                        >
                          <span className="portal-topbar-menu-icon"><Icon name="mosque" /></span>
                          <span className="portal-topbar-menu-text">
                            <strong>{p.mosqueName || p.name}</strong>
                            <span>{p.area ? `${p.area} • ` : ''}{p.name}</span>
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>

          <div className="portal-topbar-dropdown">
            <button
              type="button"
              className={`portal-topbar-pill${isFormsActive ? ' is-active' : ''}`}
              aria-expanded={openMenu === 'forms'}
              aria-haspopup="menu"
              onClick={() => setOpenMenu((prev) => (prev === 'forms' ? null : 'forms'))}
            >
              <span>الاستمارات (41)</span>
              <Icon name="chevronDown" className={`portal-topbar-caret${openMenu === 'forms' ? ' is-open' : ''}`} />
            </button>

            {openMenu === 'forms' && (
              <div className="portal-topbar-menu" role="menu" aria-label="اختر مسجدًا للاستمارات الهندسية">
                <p className="portal-topbar-menu-header">اختر المسجد للاستمارات (41)</p>
                {projects.length === 0 ? (
                  <p className="portal-topbar-menu-empty">لا توجد مشاريع متاحة حاليًا</p>
                ) : (
                  <ul className="portal-topbar-menu-list">
                    {projects.map((p) => (
                      <li key={p.id} role="none">
                        <button
                          type="button"
                          role="menuitem"
                          className="portal-topbar-menu-item"
                          onClick={() => goToProjectSubpage(p.id, 'forms')}
                        >
                          <span className="portal-topbar-menu-icon"><Icon name="layers" /></span>
                          <span className="portal-topbar-menu-text">
                            <strong>{p.mosqueName || p.name}</strong>
                            <span>{p.area ? `${p.area} • ` : ''}{p.name}</span>
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>
        </nav>

        <div className="portal-topbar-spacer" aria-hidden="true" />
      </div>
    </header>
  )
}

export function AppShell({
  children,
  actions,
  connected,
  sidebar,
  projects = [],
  sidebarCollapsed = false,
  mobileNavOpen = false,
  onOpenMobileNav,
}: {
  children: ReactNode
  actions?: ReactNode
  connected?: boolean
  sidebar?: ReactNode
  projects?: readonly ProjectRecord[]
  sidebarCollapsed?: boolean
  mobileNavOpen?: boolean
  onOpenMobileNav?: () => void
}) {
  const { pathname } = useLocation()
  const mainRef = useRef<HTMLElement>(null)
  const previousPath = useRef(pathname)

  useEffect(() => {
    if (previousPath.current !== pathname) {
      mainRef.current?.focus()
      window.scrollTo(0, 0)
      previousPath.current = pathname
    }
  }, [pathname])

  // Connected authenticated workspace: Full-width Dark Top Bar + Collapsible RTL Right Sidebar
  if (sidebar) {
    const isFullBleedHome = pathname === '/' || /^\/projects\/[^/]+$/.test(pathname) && pathname !== '/projects/new'
    return (
      <div className="portal-shell-root">
        <a className="skip-link" href="#main-content">تجاوز إلى المحتوى</a>
        <WorkspaceDarkTopBar
          projects={projects}
          mobileNavOpen={mobileNavOpen}
          onOpenMobileNav={onOpenMobileNav}
        />
        <div className={`app-workspace${sidebarCollapsed ? ' is-sidebar-collapsed' : ''}`}>
          {sidebar}

          <div className="workspace-column">
            <main
              className={`workspace-main${isFullBleedHome ? ' workspace-main--portal' : ''}`}
              id="main-content"
              tabIndex={-1}
              ref={mainRef}
            >
              {children}
            </main>

            <footer className="workspace-footer">
              <span>جمعية عمارة بيوت الله <span aria-hidden="true">/</span> نظام مساجد لإدارة المشاريع الميدانية</span>
              <span>واجهة متصلة ومحمية · التوقيت بتوقيت السعودية (Asia/Riyadh)</span>
            </footer>
          </div>
        </div>
      </div>
    )
  }

  // Standalone offline preview & unauthenticated Login shell
  return (
    <>
      <a className="skip-link" href="#main-content">تجاوز إلى المحتوى</a>
      <header className="site-header">
        <div className="container header-content">
          <Link className="brand" to="/" aria-label="جمعية عمارة بيوت الله — مساجد — صفحة المشاريع">
            <span className="brand-logo-wrap">
              <img className="brand-logo" src={associationLogo} alt="شعار جمعية عمارة بيوت الله" width={48} height={48} />
            </span>
            <span>
              <strong>جمعية عمارة بيوت الله</strong>
              <span className="brand-subtitle">نظام مساجد · إدارة المشاريع الميدانية</span>
            </span>
          </Link>
          {actions ?? <span className="demo-badge"><span className="demo-dot" />معاينة تفاعلية</span>}
        </div>
      </header>
      <main className="container main-content" id="main-content" tabIndex={-1} ref={mainRef}>
        {children}
      </main>
      <footer className="container site-footer">
        <span>جمعية عمارة بيوت الله <span aria-hidden="true">/</span> نظام مساجد لإدارة المشاريع الميدانية</span>
        <span>{connected ? 'واجهة متصلة ومحمية · التوقيت بتوقيت السعودية (Asia/Riyadh)' : 'بيانات افتراضية للمعاينة فقط · لا تُحفظ أي تغييرات'}</span>
      </footer>
    </>
  )
}
