import type { ReactNode } from 'react'
import { Icon } from './Icon'

export function EmptyState({ title, children, heading = 'h2' }: {
  title: string
  children: ReactNode
  heading?: 'h1' | 'h2'
}) {
  const Heading = heading
  return (
    <div className="empty-state">
      <span className="empty-icon"><Icon name="folder" /></span>
      <Heading>{title}</Heading>
      {children}
    </div>
  )
}
