// Accessible RTL Slide-over Drawer for table add/edit workflows (Quantities, Costs, Admin Users).
// Keeps the user anchored in table context on desktop and adapts cleanly to 360px mobile screens.
import { useEffect, useId, type ReactNode } from 'react'
import { Icon } from './Icon'

export function SlideOverDrawer({
  open,
  title,
  subtitle,
  onClose,
  children,
}: {
  open: boolean
  title: string
  subtitle?: string
  onClose: () => void
  children: ReactNode
}) {
  const titleId = useId()

  useEffect(() => {
    if (!open) return
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') onClose()
    }
    const prevOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.body.style.overflow = prevOverflow
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [open, onClose])

  if (!open) return null

  return (
    <div
      className="slideover-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div className="slideover-panel">
        <header className="slideover-head">
          <div>
            <h2 id={titleId}>{title}</h2>
            {subtitle && <p className="muted-line">{subtitle}</p>}
          </div>
          <button
            type="button"
            className="slideover-close"
            aria-label="إغلاق اللوحة الجانبية"
            onClick={onClose}
          >
            <Icon name="close" />
          </button>
        </header>
        <div className="slideover-body">{children}</div>
      </div>
    </div>
  )
}
