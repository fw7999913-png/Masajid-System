import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { describe, expect, it } from 'vitest'
import { App } from './App'
import type { ProjectRepository } from '../features/projects/domain/projectRepository'

function renderApp(path = '/', repository?: ProjectRepository) {
  return render(<MemoryRouter initialEntries={[path]}><App repository={repository} /></MemoryRouter>)
}

describe('projects UI', () => {
  it('defaults to my projects and shows card information', () => {
    renderApp()
    expect(screen.getByRole('tab', { name: /مشاريعي/ })).toHaveAttribute('aria-selected', 'true')
    expect(screen.getAllByRole('article')).toHaveLength(4)
    const card = screen.getByRole('article', { name: 'ترميم قاعة الصلاة' })
    expect(within(card).getByText('مسجد السلام التجريبي')).toBeVisible()
    expect(within(card).getByText('مشروع مشترك')).toBeVisible()
    expect(within(card).getByText('المشرف الأول، المشرف الثاني')).toBeVisible()
  })

  it('switches views without duplicating the shared card', async () => {
    const user = userEvent.setup()
    renderApp()
    await user.click(screen.getByRole('tab', { name: /المشاريع المشتركة/ }))
    expect(screen.getAllByRole('article')).toHaveLength(2)
    await user.click(screen.getByRole('tab', { name: /جميع المشاريع/ }))
    expect(screen.getAllByRole('article')).toHaveLength(6)
    expect(screen.getAllByRole('article', { name: 'ترميم قاعة الصلاة' })).toHaveLength(1)
  })

  it('supports RTL arrow keys and Home/End tab navigation', async () => {
    const user = userEvent.setup()
    renderApp()
    screen.getByRole('tab', { name: /مشاريعي/ }).focus()
    await user.keyboard('{ArrowLeft}')
    expect(screen.getByRole('tab', { name: /المشاريع المشتركة/ })).toHaveFocus()
    expect(screen.getAllByRole('article')).toHaveLength(2)
    await user.keyboard('{End}')
    expect(screen.getByRole('tab', { name: /جميع المشاريع/ })).toHaveFocus()
    await user.keyboard('{Home}{ArrowRight}')
    expect(screen.getByRole('tab', { name: /جميع المشاريع/ })).toHaveFocus()
  })

  it('handles no search results and lets the user clear the search', async () => {
    const user = userEvent.setup()
    renderApp()
    await user.type(screen.getByRole('searchbox', { name: 'البحث في المشاريع' }), 'غير موجود')
    expect(screen.queryAllByRole('article')).toHaveLength(0)
    expect(screen.getByRole('heading', { name: 'لا توجد مشاريع تطابق بحثك' })).toBeVisible()
    await user.click(screen.getByRole('button', { name: 'مسح البحث' }))
    expect(screen.getAllByRole('article')).toHaveLength(4)
  })

  it('opens details and preserves the view and search when returning', async () => {
    const user = userEvent.setup()
    renderApp('/?view=shared&q=السلام')
    await user.click(screen.getByRole('link', { name: /فتح مشروع ترميم قاعة الصلاة/ }))
    expect(screen.getByRole('heading', { level: 1, name: 'ترميم قاعة الصلاة' })).toBeVisible()
    expect(screen.getByRole('list')).toHaveTextContent('المشرف الأول')
    expect(screen.getByRole('list')).toHaveTextContent('المشرف الثاني')
    expect(screen.getByRole('main')).toHaveFocus()
    await user.click(screen.getByRole('link', { name: 'العودة إلى المشاريع' }))
    expect(screen.getByRole('searchbox')).toHaveValue('السلام')
    expect(screen.getByRole('tab', { name: /المشاريع المشتركة/ })).toHaveAttribute('aria-selected', 'true')
    expect(screen.getAllByRole('article')).toHaveLength(1)
  })

  it('opens another supervisor’s project as read-only', () => {
    renderApp('/projects/demo-project-05')
    expect(screen.getByText('للقراءة فقط · لست مكلّفًا بهذا المشروع')).toBeVisible()
    expect(screen.queryAllByRole('button')).toHaveLength(0)
  })

  it.each([
    ['/projects/missing', 'المشروع غير موجود'],
    ['/missing-page', 'الصفحة غير موجودة'],
  ])('shows a recoverable not-found page for %s', (path, heading) => {
    renderApp(path)
    expect(screen.getByRole('heading', { name: heading })).toBeVisible()
    expect(screen.getByRole('link', { name: 'العودة إلى المشاريع' })).toHaveAttribute('href', '/')
  })

  it('handles an empty data source', () => {
    renderApp('/', { list: () => [], findById: () => undefined })
    expect(screen.getByRole('heading', { name: 'لا توجد مشاريع في هذا العرض' })).toBeVisible()
  })

  it('falls back to my projects for an invalid view URL', () => {
    renderApp('/?view=invalid')
    expect(screen.getByRole('tab', { name: /مشاريعي/ })).toHaveAttribute('aria-selected', 'true')
    expect(screen.getAllByRole('article')).toHaveLength(4)
  })

  it('hides the location area when empty on cards and project details', () => {
    const project = {
      id: 'no-area', name: 'مشروع بلا موقع', mosqueName: 'مسجد تجريبي',
      area: '   ', type: 'independent' as const, supervisors: [{ id: 'demo-supervisor-1', name: 'المشرف الأول' }],
    }
    const repository: ProjectRepository = { list: () => [project], findById: (id) => id === project.id ? project : undefined }
    const { container, unmount } = renderApp('/', repository)
    expect(container.querySelector('.project-area')).toBeNull()
    unmount()
    const detail = renderApp('/projects/no-area', repository)
    expect(detail.container.querySelector('.project-area')).toBeNull()
  })
})
