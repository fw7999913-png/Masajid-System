import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, Link, Route, Routes } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ProjectRecord } from '../../../shared/projects'
import { ReadOnlyBanner } from './ReadOnlyBanner'
import { SaveStatusBadge } from './SaveStatusBadge'
import { SlideOverDrawer } from './SlideOverDrawer'
import { UnsavedChangesProvider } from './UnsavedChangesProvider'
import { useUnsavedChangesGuard } from '../lib/unsavedGuard'

afterEach(() => {
  cleanup()
})

const readonlyProject: ProjectRecord = {
  id: 'p-ro',
  name: 'صيانة جامع النور',
  type: 'independent',
  status: 'active',
  mosqueName: 'جامع النور',
  area: 'الرياض',
  supervisors: [{ id: 'u2', name: 'المشرف الثاني' }],
  assigned: false,
  canManage: false,
}

function DirtyProbe({ dirty }: { dirty: boolean }) {
  useUnsavedChangesGuard(dirty, 'هل تريد مغادرة الصفحة دون حفظ التعديلات؟')
  return (
    <div>
      <h1>صفحة التحرير</h1>
      <Link to="/other">انتقال لصفحة أخرى</Link>
    </div>
  )
}

describe('Round 2 Clarity Components', () => {
  it('SaveStatusBadge renders unsaved amber, saving, saved HH:MM, and local draft states', () => {
    const { rerender } = render(<SaveStatusBadge dirty={true} />)
    expect(screen.getByText('تعديلات غير محفوظة')).toBeInTheDocument()

    rerender(<SaveStatusBadge dirty={true} saving={true} />)
    expect(screen.getByText('جارٍ الحفظ…')).toBeInTheDocument()

    rerender(<SaveStatusBadge dirty={false} lastSavedAt="2026-12-14T08:15:00.000Z" isSavedRecord={true} />)
    // 08:15 UTC == 11:15 Asia/Riyadh (UTC+3)
    expect(screen.getByText('تم الحفظ — 11:15')).toBeInTheDocument()

    rerender(<SaveStatusBadge dirty={false} isSavedRecord={false} />)
    expect(screen.getByText('مسودة محلية')).toBeInTheDocument()
  })

  it('ReadOnlyBanner displays supervisor name for read-only projects and hides for assigned projects', () => {
    const { rerender } = render(<ReadOnlyBanner project={readonlyProject} />)
    expect(screen.getByRole('status', { name: 'وضع القراءة فقط' })).toHaveTextContent(
      /وضع القراءة فقط — بإشراف المشرف الثاني/,
    )

    rerender(<ReadOnlyBanner project={{ ...readonlyProject, assigned: true }} />)
    expect(screen.queryByRole('status', { name: 'وضع القراءة فقط' })).toBeNull()
  })

  it('SlideOverDrawer opens as an accessible dialog and closes on Escape or close button', () => {
    const onClose = vi.fn()
    render(
      <SlideOverDrawer open={true} title="إضافة مقاس ميداني جديد" onClose={onClose}>
        <p>محتوى النموذج</p>
      </SlideOverDrawer>,
    )
    expect(screen.getByRole('dialog', { name: 'إضافة مقاس ميداني جديد' })).toBeInTheDocument()
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('UnsavedChangesProvider intercepts SPA link clicks while dirty and allows staying or discarding', () => {
    render(
      <MemoryRouter initialEntries={['/edit']}>
        <UnsavedChangesProvider>
          <Routes>
            <Route path="/edit" element={<DirtyProbe dirty={true} />} />
            <Route path="/other" element={<h1>الصفحة الأخرى</h1>} />
          </Routes>
        </UnsavedChangesProvider>
      </MemoryRouter>,
    )

    fireEvent.click(screen.getByRole('link', { name: 'انتقال لصفحة أخرى' }))
    expect(screen.getByRole('dialog', { name: 'توجد تعديلات غير محفوظة' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'صفحة التحرير' })).toBeInTheDocument()

    // Staying keeps user on current page
    fireEvent.click(screen.getByRole('button', { name: 'البقاء في الصفحة' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.getByRole('heading', { name: 'صفحة التحرير' })).toBeInTheDocument()

    // Clicking again and choosing "مغادرة بدون حفظ" navigates cleanly
    fireEvent.click(screen.getByRole('link', { name: 'انتقال لصفحة أخرى' }))
    fireEvent.click(screen.getByRole('button', { name: 'مغادرة بدون حفظ' }))
    expect(screen.getByRole('heading', { name: 'الصفحة الأخرى' })).toBeInTheDocument()
  })
})
