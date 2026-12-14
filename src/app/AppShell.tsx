import { useEffect, useRef, type ReactNode } from 'react'
import { Link, useLocation } from 'react-router'
import associationLogo from '../assets/association-logo.png'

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
