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
  it('renders Association Portal KPIs and shows all 6 demo projects without duplicating shared projects', () => {
    const { container } = renderApp()
    expect(screen.getByRole('heading', { level: 1, name: 'المشاريع الميدانية' })).toBeVisible()
    expect(screen.getByRole('button', { name: /الكل/ })).toHaveAttribute('aria-pressed', 'true')
    const rows = container.querySelectorAll('.portal-table tbody tr, article.portal-card')
    expect(rows).toHaveLength(6)
    expect(screen.getAllByText(/ترميم قاعة الصلاة/)).toHaveLength(1)
    expect(screen.getByText('مسجد السلام التجريبي')).toBeVisible()
  })

  it('switches cleanly between table and cards display modes and filters by status pills', async () => {
    const user = userEvent.setup()
    const { container } = renderApp()
    await user.click(screen.getByRole('button', { name: 'بطاقات' }))
    expect(container.querySelectorAll('article.portal-card')).toHaveLength(6)
    await user.click(screen.getByRole('button', { name: 'جدول' }))
    expect(container.querySelectorAll('.portal-table tbody tr')).toHaveLength(6)

    await user.click(screen.getByRole('group', { name: 'تصفية حسب حالة المشروع' }).querySelectorAll('button')[1]!)
    expect(container.querySelectorAll('.portal-table tbody tr')).toHaveLength(6)
  })

  it('handles no search results and lets the user reset filters', async () => {
    const user = userEvent.setup()
    const { container } = renderApp()
    await user.type(screen.getByRole('searchbox', { name: 'بحث سريع في المشاريع' }), 'غير موجود')
    expect(container.querySelectorAll('.portal-table tbody tr, article.portal-card')).toHaveLength(0)
    expect(screen.getByRole('heading', { name: 'لا توجد مشاريع مطابقة للتصفية' })).toBeVisible()
    await user.click(screen.getByRole('button', { name: 'إعادة ضبط التصفية' }))
    expect(container.querySelectorAll('.portal-table tbody tr, article.portal-card')).toHaveLength(6)
  })

  it('opens details and preserves search query when returning', async () => {
    const user = userEvent.setup()
    const { container } = renderApp('/?q=السلام')
    expect(container.querySelectorAll('.portal-table tbody tr, article.portal-card')).toHaveLength(1)
    await user.click(screen.getByRole('link', { name: /فتح مشروع ترميم قاعة الصلاة/ }))
    expect(screen.getByRole('heading', { level: 1, name: 'ترميم قاعة الصلاة' })).toBeVisible()
    const supervisorsList = screen.getByRole('list')
    expect(within(supervisorsList).getByText('المشرف الأول')).toBeVisible()
    expect(within(supervisorsList).getByText('المشرف الثاني')).toBeVisible()
    expect(screen.getByRole('main')).toHaveFocus()
    await user.click(screen.getByRole('link', { name: 'العودة إلى المشاريع' }))
    expect(screen.getByRole('searchbox', { name: 'بحث سريع في المشاريع' })).toHaveValue('السلام')
    expect(container.querySelectorAll('.portal-table tbody tr, article.portal-card')).toHaveLength(1)
  })

  it('opens another supervisor’s project as read-only', () => {
    renderApp('/projects/demo-project-05')
    expect(screen.getByText('للقراءة فقط · لست مكلّفًا بهذا المشروع')).toBeVisible()
    expect(screen.queryAllByRole('button', { name: /تعديل|حذف|إنشاء/ })).toHaveLength(0)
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
    expect(screen.getByRole('heading', { name: 'لا توجد مشاريع مسجلة بعد' })).toBeVisible()
  })

  it('falls back to all status filter for an invalid status URL', () => {
    const { container } = renderApp('/?status=invalid')
    expect(screen.getByRole('button', { name: /الكل/ })).toHaveAttribute('aria-pressed', 'true')
    expect(container.querySelectorAll('.portal-table tbody tr, article.portal-card')).toHaveLength(6)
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
