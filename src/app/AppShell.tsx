import { useEffect, useRef, type ReactNode } from 'react'
import { Link, useLocation } from 'react-router'
import { Icon } from '../shared/components/Icon'

export function AppShell({ children, actions, connected }: { children: ReactNode; actions?: ReactNode; connected?: boolean }) {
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

  return (
    <>
      <a className="skip-link" href="#main-content">تجاوز إلى المحتوى</a>
      <header className="site-header">
        <div className="container header-content">
          <Link className="brand" to="/" aria-label="مساجد — صفحة المشاريع">
            <span className="brand-mark"><Icon name="mosque" /></span>
            <span><strong>مساجد</strong><span className="brand-subtitle">إدارة المشاريع الميدانية</span></span>
          </Link>
          {actions ?? <span className="demo-badge"><span className="demo-dot" />نسخة تجريبية</span>}
        </div>
      </header>
      <main className="container main-content" id="main-content" tabIndex={-1} ref={mainRef}>
        {children}
      </main>
      <footer className="container site-footer">
        <span>مساجد <span aria-hidden="true">/</span> عنايةٌ بالمكان، ووضوحٌ في العمل.</span>
        <span>{connected ? 'بيئة تطوير محلية · بيانات تجريبية' : 'بيانات افتراضية فقط · لا تُحفظ أي تغييرات'}</span>
      </footer>
    </>
  )
}
