import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  requiresCheckboxForEntityType,
  TRASH_ENTITY_LABELS,
  type TrashEntityType,
} from '../../../shared/trash'
import { TrashPage } from '../../features/trash/pages/TrashPage'
import { demoClearTrash, demoListTrash, demoPushTrashItem } from '../lib/trashClient'
import { ConfirmDeleteModal } from './ConfirmDeleteModal'

beforeEach(() => {
  localStorage.clear()
  demoClearTrash()
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('shared/trash contract (11 positions -> 13 entity types)', () => {
  it('enforces Level 1 checkbox for sensitive/medium entities (1-7) and Level 2 direct confirm for daily items (8-11)', () => {
    const level1: TrashEntityType[] = [
      'project',
      'mosque',
      'visit',
      'document',
      'form_submission',
      'issue',
      'lesson',
    ]
    const level2: TrashEntityType[] = [
      'attachment',
      'observation',
      'measurement',
      'quantity_item',
      'notebook_note',
      'notebook_attachment',
    ]
    expect(Object.keys(TRASH_ENTITY_LABELS).length).toBe(13)
    for (const t of level1) {
      expect(requiresCheckboxForEntityType(t)).toBe(true)
    }
    for (const t of level2) {
      expect(requiresCheckboxForEntityType(t)).toBe(false)
    }
  })
})

describe('ConfirmDeleteModal (Unified 2-Level Modal)', () => {
  it('Level 1 (requireCheckbox=true): keeps confirm button disabled until checkbox is checked', async () => {
    const onConfirm = vi.fn()
    const onCancel = vi.fn()

    render(
      <ConfirmDeleteModal
        open={true}
        itemName="ترميم جامع النور"
        itemContext="جامع النور · حي النرجس"
        requireCheckbox={true}
        onConfirm={onConfirm}
        onCancel={onCancel}
      />,
    )

    expect(screen.getByRole('dialog')).toBeTruthy()
    expect(screen.getByText('ترميم جامع النور')).toBeTruthy()
    expect(screen.getByText(/سلة المحذوفات/)).toBeTruthy()

    const confirmBtn = screen.getByRole('button', { name: 'تأكيد الحذف' }) as HTMLButtonElement
    expect(confirmBtn.disabled).toBe(true)

    fireEvent.click(confirmBtn)
    expect(onConfirm).not.toHaveBeenCalled()

    const checkbox = screen.getByRole('checkbox') as HTMLInputElement
    expect(checkbox.checked).toBe(false)
    fireEvent.click(checkbox)
    expect(checkbox.checked).toBe(true)
    expect(confirmBtn.disabled).toBe(false)

    fireEvent.click(confirmBtn)
    await waitFor(() => {
      expect(onConfirm).toHaveBeenCalledTimes(1)
    })
  })

  it('Level 2 (requireCheckbox=false): enables confirm immediately and renders photo thumbnail when provided', async () => {
    const onConfirm = vi.fn()
    const onCancel = vi.fn()

    render(
      <ConfirmDeleteModal
        open={true}
        itemName="اللياسة_01.jpg"
        itemContext="اللياسة · 23/12/2026"
        thumbnailUrl="data:image/png;base64,iVBORw0KGgo="
        requireCheckbox={false}
        onConfirm={onConfirm}
        onCancel={onCancel}
      />,
    )

    expect(screen.queryByRole('checkbox')).toBeNull()
    const thumb = screen.getByAltText('اللياسة_01.jpg') as HTMLImageElement
    expect(thumb.src).toContain('data:image/png')

    const confirmBtn = screen.getByRole('button', { name: 'تأكيد الحذف' }) as HTMLButtonElement
    expect(confirmBtn.disabled).toBe(false)

    fireEvent.click(confirmBtn)
    await waitFor(() => {
      expect(onConfirm).toHaveBeenCalledTimes(1)
    })
  })
})

describe('TrashPage (/trash — Offline & Hierarchical Restore)', () => {
  it('lists soft-deleted items, filters by category and search, and restores items', async () => {
    demoPushTrashItem({
      entityType: 'lesson',
      entityId: 'lesson-test-1',
      title: 'اختبار غمر العزل 48 ساعة',
      subtitle: 'العزل',
      deletedByName: 'المشرف الأول',
    })
    demoPushTrashItem({
      entityType: 'document',
      entityId: 'doc-test-1',
      title: 'عقد المقاول المعتمد',
      subtitle: 'contract.pdf',
      projectId: 'proj-active',
      projectName: 'جامع الفلاح',
      deletedByName: 'موظف الجمعية',
    })

    render(
      <MemoryRouter initialEntries={['/trash']}>
        <TrashPage connected={false} />
      </MemoryRouter>,
    )

    expect(screen.getByText('اختبار غمر العزل 48 ساعة')).toBeTruthy()
    expect(screen.getByText('عقد المقاول المعتمد')).toBeTruthy()
    expect(screen.getByText(/موظف الجمعية/)).toBeTruthy()

    // Filter by search
    const searchInput = screen.getByRole('searchbox')
    fireEvent.change(searchInput, { target: { value: 'المقاول' } })
    expect(screen.getByText('عقد المقاول المعتمد')).toBeTruthy()
    expect(screen.queryByText('اختبار غمر العزل 48 ساعة')).toBeNull()

    // Restore the filtered document
    const restoreBtn = screen.getByRole('button', { name: /استعادة/ })
    fireEvent.click(restoreBtn)

    await waitFor(() => {
      expect(screen.queryByText('عقد المقاول المعتمد')).toBeNull()
    })
    expect(demoListTrash().some((i) => i.entityId === 'doc-test-1')).toBe(false)
  })

  it('shows hierarchical parent-deleted warning and restores both parent project and child item together', async () => {
    demoPushTrashItem({
      entityType: 'project',
      entityId: 'proj-deleted-9',
      title: 'صيانة جامع الهدى',
      subtitle: 'جامع الهدى',
      projectId: 'proj-deleted-9',
      projectName: 'جامع الهدى',
      deletedByName: 'المشرف الثاني',
    })
    demoPushTrashItem({
      entityType: 'document',
      entityId: 'doc-child-9',
      title: 'مخطط السباكة المعتمد',
      subtitle: 'plumbing.pdf',
      projectId: 'proj-deleted-9',
      projectName: 'جامع الهدى',
      deletedByName: 'المشرف الثاني',
    })

    render(
      <MemoryRouter initialEntries={['/trash']}>
        <TrashPage connected={false} />
      </MemoryRouter>,
    )

    expect(screen.getByText(/المشروع الأب محذوف/)).toBeTruthy()

    const childCard = screen.getByText('مخطط السباكة المعتمد').closest('article')!
    const childRestoreBtn = childCard.querySelector('button')!
    fireEvent.click(childRestoreBtn)

    // Hierarchical warning modal appears
    expect(await screen.findByText(/تنبيه الاستعادة الهرمية/)).toBeTruthy()
    const restoreBothBtn = screen.getByRole('button', { name: /استعادتهما معًا/ })
    fireEvent.click(restoreBothBtn)

    await waitFor(() => {
      expect(demoListTrash().length).toBe(0)
    })
  })
})
