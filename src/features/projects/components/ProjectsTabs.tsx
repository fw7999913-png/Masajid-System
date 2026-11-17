import { useRef, type KeyboardEvent } from 'react'
import type { ProjectView } from '../domain/project'
import { formatNumber } from '../../../shared/lib/formatNumber'

const tabs: readonly { value: ProjectView; label: string }[] = [
  { value: 'mine', label: 'مشاريعي' },
  { value: 'shared', label: 'المشاريع المشتركة' },
  { value: 'all', label: 'جميع المشاريع' },
]

export function ProjectsTabs({ value, counts, onChange }: {
  value: ProjectView
  counts: Record<ProjectView, number>
  onChange: (value: ProjectView) => void
}) {
  const refs = useRef<(HTMLButtonElement | null)[]>([])

  function handleKeyDown(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    // Tab order follows visual RTL order: ArrowLeft moves to the next item.
    let next: number
    if (event.key === 'ArrowLeft') next = (index + 1) % tabs.length
    else if (event.key === 'ArrowRight') next = (index - 1 + tabs.length) % tabs.length
    else if (event.key === 'Home') next = 0
    else if (event.key === 'End') next = tabs.length - 1
    else return
    event.preventDefault()
    const tab = tabs[next]
    if (tab) {
      onChange(tab.value)
      refs.current[next]?.focus()
    }
  }

  return (
    <div className="projects-tabs" role="tablist" aria-label="عرض المشاريع">
      {tabs.map((tab, index) => (
        <button key={tab.value} ref={(element) => { refs.current[index] = element }}
          type="button" role="tab" id={`tab-${tab.value}`} aria-controls="projects-panel"
          aria-selected={value === tab.value} tabIndex={value === tab.value ? 0 : -1}
          onKeyDown={(event) => handleKeyDown(event, index)} onClick={() => onChange(tab.value)}>
          {tab.label}<span className="tab-count">{formatNumber(counts[tab.value])}</span>
        </button>
      ))}
    </div>
  )
}
