// Clean topbar inside the content workspace: Breadcrumbs + current page title + single primary CTA only.
import type { ReactNode } from 'react'
import { Breadcrumbs, type BreadcrumbItem } from './Breadcrumbs'

export function ContentTopBar({
  breadcrumbs,
  title,
  subtitle,
  action,
}: {
  breadcrumbs?: readonly BreadcrumbItem[]
  title?: string
  subtitle?: string
  action?: ReactNode
}) {
  return (
    <div className="content-topbar">
      <div className="content-topbar-main">
        {breadcrumbs && breadcrumbs.length > 0 && <Breadcrumbs items={breadcrumbs} />}
        {title && (
          <div className="content-topbar-heading">
            <h1>{title}</h1>
            {subtitle && <p className="muted-line">{subtitle}</p>}
          </div>
        )}
      </div>
      {action && <div className="content-topbar-action">{action}</div>}
    </div>
  )
}
