import { useEffect, useRef, type ReactNode } from 'react'
import { Link, useLocation } from 'react-router'
import associationLogo from '../assets/association-logo.png'
import { Icon } from '../shared/components/Icon'

export function AppShell({
  children,
  actions,
  connected,
  sidebar,
  sidebarCollapsed = false,
  mobileNavOpen = false,
  onOpenMobileNav,
}: {
  children: ReactNode
  actions?: ReactNode
  connected?: boolean
  sidebar?: ReactNode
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

  // Connected authenticated workspace: Collapsible RTL Right Sidebar (desktop) + compact single-row mobile drawer bar (< 1024px)
  if (sidebar) {
    return (
      <div className={`app-workspace${sidebarCollapsed ? ' is-sidebar-collapsed' : ''}`}>
        <a className="skip-link" href="#main-content">تجاوز إلى المحتوى</a>
        {sidebar}

        <div className="workspace-column">
          <header className="mobile-shell-bar">
            <button
              type="button"
              className="mobile-menu-btn"
              aria-label="فتح القائمة الجانبية"
              aria-expanded={mobileNavOpen}
              onClick={onOpenMobileNav}
            >
              <Icon name="menu" />
              <span>القائمة</span>
            </button>
            <Link className="mobile-shell-brand" to="/" aria-label="جمعية عمارة بيوت الله — صفحة المشاريع">
              <img src={associationLogo} alt="شعار جمعية عمارة بيوت الله" width={30} height={30} />
              <strong>جمعية عمارة بيوت الله</strong>
            </Link>
          </header>

          <main className="workspace-main" id="main-content" tabIndex={-1} ref={mainRef}>
            {children}
          </main>

          <footer className="workspace-footer">
            <span>جمعية عمارة بيوت الله <span aria-hidden="true">/</span> نظام مساجد لإدارة المشاريع الميدانية</span>
            <span>واجهة متصلة ومحمية · التوقيت بتوقيت السعودية (Asia/Riyadh)</span>
          </footer>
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
