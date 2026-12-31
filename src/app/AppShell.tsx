import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Link, useLocation, useNavigate } from 'react-router'
import type { ModuleKey, Person, ProjectRecord } from '../../shared/projects'
import associationLogo from '../assets/association-logo.png'
import { Icon } from '../shared/components/Icon'
import { getVisibleModules, moduleHomePath } from '../shared/lib/moduleAccess'
import { useNavigationGuard } from '../shared/lib/unsavedGuard'
import { MobileBottomNav } from './MobileBottomNav'

type TopMenuKey = 'section' | 'daily' | 'forms' | null

interface SectionOption {
  readonly id: 'portal' | 'projects' | 'inv' | 'mgmt'
  readonly moduleKey?: ModuleKey
  readonly label: string
  readonly subtitle: string
  readonly to: string
  readonly icon: 'grid' | 'mosque' | 'box' | 'briefcase'
}

const SECTION_OPTIONS: readonly SectionOption[] = [
  {
    id: 'portal',
    label: 'بوابة الجمعية',
    subtitle: 'الرئيسية الموحدة لجميع الأقسام',
    to: '/portal',
    icon: 'grid',
  },
  {
    id: 'projects',
    moduleKey: 'projects',
    label: 'إدارة المشاريع',
    subtitle: 'المساجد والزيارات والاستمارات الـ 41',
    to: '/',
    icon: 'mosque',
  },
  {
    id: 'inv',
    moduleKey: 'inventory',
    label: 'قسم المخزون',
    subtitle: 'المستودع والجرد وسلة الصرف',
    to: '/inv',
    icon: 'box',
  },
  {
    id: 'mgmt',
    moduleKey: 'management',
    label: 'قسم الإدارة',
    subtitle: 'العمليات الإدارية والمراسلات',
    to: '/mgmt',
    icon: 'briefcase',
  },
] as const

function resolveCurrentSection(pathname: string): SectionOption {
  if (pathname === '/portal') return SECTION_OPTIONS[0]!
  if (pathname.startsWith('/inv')) return SECTION_OPTIONS[2]!
  if (pathname.startsWith('/mgmt')) return SECTION_OPTIONS[3]!
  return SECTION_OPTIONS[1]!
}

function WorkspaceDarkTopBar({
  user,
  projects,
  onRefresh,
  refreshing = false,
}: {
  user?: Person
  projects: readonly ProjectRecord[]
  onRefresh?: () => void
  refreshing?: boolean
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
  const headerRef = useRef<HTMLElement>(null)

  const visibleModules: readonly ModuleKey[] = user
    ? getVisibleModules(user)
    : ['projects', 'inventory', 'management']
  const showSectionSwitcher = visibleModules.length > 1
  const allowedSectionOptions = showSectionSwitcher
    ? SECTION_OPTIONS.filter((opt) => !opt.moduleKey || visibleModules.includes(opt.moduleKey))
    : []
  const homeTo = visibleModules.length === 1 ? moduleHomePath(visibleModules[0]!) : '/'

  const currentSection = resolveCurrentSection(pathname)
  const showProjectsQuickMenus = visibleModules.includes('projects')
  const isDailyActive = pathname.includes('/daily-followup')
  const isFormsActive = pathname.includes('/forms')

  useEffect(() => {
    if (!openMenu) return
    function onPointerDown(event: MouseEvent) {
      if (headerRef.current && !headerRef.current.contains(event.target as Node)) {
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

  function goToPath(target: string) {
    setOpenMenu(null)
    if (pathname === target) return
    guardNavigation(() => {
      navigate(target)
    })
  }

  function goToProjectSubpage(projectId: string, section: 'daily-followup' | 'forms') {
    setOpenMenu(null)
    guardNavigation(() => {
      navigate(`/projects/${encodeURIComponent(projectId)}/${section}`)
    })
  }

  return (
    <header className="portal-dark-topbar bento-topbar" role="banner" ref={headerRef}>
      <div className="portal-dark-topbar-inner bento-topbar-inner">
        {/* Right (Start in RTL): Mosque Icon + Title + Section Switcher Dropdown */}
        <div className="bento-topbar-brand-wrap">
          <Link className="bento-topbar-logo-badge" to={homeTo} aria-label="نظام مساجد — الرئيسية">
            <Icon name="mosque" />
          </Link>

          <div className="bento-topbar-brand-stack">
            <Link className="bento-topbar-app-name" to={homeTo}>
              نظام مساجد
            </Link>

            {showSectionSwitcher ? (
              <div className="portal-topbar-dropdown bento-section-dropdown">
                <button
                  type="button"
                  className="bento-section-trigger"
                  aria-expanded={openMenu === 'section'}
                  aria-haspopup="menu"
                  aria-label={`القسم الحالي: ${currentSection.label} — اضغط للتبديل بين الأقسام`}
                  onClick={() => setOpenMenu((prev) => (prev === 'section' ? null : 'section'))}
                >
                  <span>{currentSection.label}</span>
                  <span className={`bento-section-caret${openMenu === 'section' ? ' is-open' : ''}`} aria-hidden="true">
                    ▾
                  </span>
                </button>

                {openMenu === 'section' && (
                  <div
                    className="portal-topbar-menu bento-section-menu"
                    role="menu"
                    aria-label="التبديل بين أقسام بوابة الجمعية"
                  >
                    <p className="portal-topbar-menu-header">التبديل السريع بين الأقسام</p>
                    <ul className="portal-topbar-menu-list">
                      {allowedSectionOptions.map((opt) => {
                        const isCurrent = opt.id === currentSection.id
                        return (
                          <li key={opt.id} role="none">
                            <button
                              type="button"
                              role="menuitem"
                              className={`portal-topbar-menu-item${isCurrent ? ' is-current-section' : ''}`}
                              onClick={() => goToPath(opt.to)}
                            >
                              <span className="portal-topbar-menu-icon">
                                <Icon name={opt.icon} />
                              </span>
                              <span className="portal-topbar-menu-text">
                                <strong>{opt.label}</strong>
                                <span>{opt.subtitle}</span>
                              </span>
                              {isCurrent && (
                                <span className="bento-section-check" aria-hidden="true">
                                  <Icon name="check" />
                                </span>
                              )}
                            </button>
                          </li>
                        )
                      })}
                    </ul>
                  </div>
                )}
              </div>
            ) : (
              visibleModules.length === 1 && (
                <span className="bento-section-trigger" style={{ cursor: 'default' }}>
                  <span>{currentSection.label}</span>
                </span>
              )
            )}
          </div>
        </div>

        {/* Center (Desktop quick navigation pills) */}
        {showProjectsQuickMenus && (
        <nav className="portal-topbar-pills bento-desktop-pills" aria-label="التنقل السريع العلوي">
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
        )}

        {/* Left (End in RTL): Circular Refresh Button */}
        <div className="bento-topbar-actions">
          {onRefresh && (
            <button
              type="button"
              className={`bento-refresh-btn${refreshing ? ' is-spinning' : ''}`}
              aria-label="تحديث بيانات الصفحة"
              title="تحديث البيانات"
              onClick={onRefresh}
            >
              <Icon name="refresh" />
            </button>
          )}
        </div>
      </div>
    </header>
  )
}

export function AppShell({
  children,
  actions,
  connected,
  sidebar,
  user,
  projects = [],
  sidebarCollapsed = false,
  onRefresh,
  refreshing = false,
}: {
  children: ReactNode
  actions?: ReactNode
  connected?: boolean
  sidebar?: ReactNode
  user?: Person
  projects?: readonly ProjectRecord[]
  sidebarCollapsed?: boolean
  mobileNavOpen?: boolean
  onOpenMobileNav?: () => void
  onRefresh?: () => void
  refreshing?: boolean
}) {
  const { pathname } = useLocation()
  const mainRef = useRef<HTMLElement>(null)
  const previousPath = useRef(pathname)

  useEffect(() => {
    if (previousPath.current !== pathname) {
      mainRef.current?.focus({ preventScroll: true })
      window.scrollTo({ top: 0, left: 0, behavior: 'auto' })
      previousPath.current = pathname
    }
  }, [pathname])

  // Connected authenticated workspace: Green Soft-Bento Top Bar + Desktop Sidebar + Mobile 5-item Bottom Nav
  if (sidebar) {
    const isFullBleedHome =
      pathname === '/'
      || pathname === '/projects'
      || pathname === '/portal'
      || pathname === '/profile'
      || pathname.startsWith('/approvals')
      || pathname === '/projects/approvals'
      || (/^\/projects\/[^/]+$/.test(pathname) && pathname !== '/projects/new')
    return (
      <div className="portal-shell-root">
        <a className="skip-link" href="#main-content">تجاوز إلى المحتوى</a>
        <WorkspaceDarkTopBar
          user={user}
          projects={projects}
          onRefresh={onRefresh}
          refreshing={refreshing}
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
        <MobileBottomNav projects={projects} />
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
