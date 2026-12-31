import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CONTRACTOR_DEFECTS_SECTION_ID } from '../../../shared/dailyVisit'
import { DEFAULT_DAILY_SECTION_LABELS, sanitizeLabelList } from '../../../shared/labels'
import type { FileChoice, Person, ProjectRecord } from '../../../shared/projects'
import { decodeLessonCustomCategory, encodeLessonCustomCategory } from '../../../shared/workspace'
import { DailyFollowUpPage } from '../../features/field/pages/DailyFollowUpPage'
import { CreateProject } from '../../features/projects/pages/CreateProject'
import { LessonsBankPage } from '../../features/workspace/pages/LessonsBankPage'
import {
  addLabelToList,
  removeLabelFromList,
  renameLabelInList,
  resetCustomLabelsCacheForTests,
} from '../lib/customLabels'
import { RemoteData } from './RemoteData'

const sampleUser: Person = { id: 'user-1', name: 'المشرف الأول' }

const sampleFiles: FileChoice[] = [
  { id: 'file-1', name: 'مسجد النور', location: 'حي النرجس', ownerId: 'user-1', ownerName: 'المشرف الأول' },
  { id: 'file-2', name: 'مسجد السلام', location: 'حي الياسمين', ownerId: 'user-1', ownerName: 'المشرف الأول' },
  { id: 'file-3', name: 'مسجد السلام', location: 'حي الياسمين', ownerId: 'user-2', ownerName: 'المشرف الثاني' },
]

const sampleProject: ProjectRecord = {
  id: 'proj-1',
  name: 'صيانة مرافق الوضوء',
  type: 'independent',
  status: 'active',
  mosqueName: 'مسجد النور',
  area: 'حي النرجس',
  supervisors: [sampleUser],
  assigned: true,
  canManage: true,
}

describe('RemoteData route-reuse white-screen regression', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('never renders stale data from a previous path when RemoteData is reused across routes', async () => {
    const fetchMock = vi.fn((input: RequestInfo | URL) => {
      const url = String(input)
      if (url.endsWith('/api/project-files')) {
        return Promise.resolve(
          new Response(JSON.stringify(sampleFiles), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          }),
        )
      }
      if (url.endsWith('/api/projects')) {
        return Promise.resolve(
          new Response(JSON.stringify([sampleProject]), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          }),
        )
      }
      return Promise.reject(new Error(`Unexpected URL: ${url}`))
    })
    vi.stubGlobal('fetch', fetchMock)

    // Render /projects/new first, then switch the SAME RemoteData instance to / (projects)
    const { rerender } = render(
      <RemoteData<FileChoice[]> path="project-files">
        {(files) => <div data-testid="files-view">{files[0]!.ownerName}</div>}
      </RemoteData>,
    )

    await waitFor(() => {
      expect(screen.getByTestId('files-view')).toHaveTextContent('المشرف الأول')
    })

    // Reusing the exact same component with a new path MUST show loading first and NEVER
    // invoke children with stale FileChoice[] (where mosqueName is undefined and .trim() throws!)
    rerender(
      <RemoteData<ProjectRecord[]> path="projects">
        {(projects) => <div data-testid="projects-view">{projects[0]!.mosqueName.trim()}</div>}
      </RemoteData>,
    )

    expect(screen.getByRole('status')).toHaveTextContent('جارٍ تحميل البيانات')
    await waitFor(() => {
      expect(screen.getByTestId('projects-view')).toHaveTextContent('مسجد النور')
    })
  })
})

describe('customLabels helpers & lesson category encoding', () => {
  it('validates add, rename, duplicate prevention, last-item protection, and reserved IDs', () => {
    const base = [{ id: 'a', label: 'اللياسة' }]
    expect(removeLabelFromList(base, 'a').ok).toBe(false)
    expect(addLabelToList(base, '   ').ok).toBe(false)
    expect(addLabelToList(base, 'اللياسة').ok).toBe(false)

    const added = addLabelToList(base, 'أعمال القبة')
    expect(added.ok).toBe(true)
    if (!added.ok) return
    expect(added.items).toHaveLength(2)

    expect(renameLabelInList(added.items, added.added.id, 'اللياسة').ok).toBe(false)
    const renamed = renameLabelInList(added.items, added.added.id, 'أعمال القبة والمئذنة')
    expect(renamed.ok).toBe(true)
    if (!renamed.ok) return
    expect(renamed.items[1]!.label).toBe('أعمال القبة والمئذنة')

    const removed = removeLabelFromList(renamed.items, added.added.id)
    expect(removed.ok).toBe(true)
    if (!removed.ok) return
    expect(removed.items).toHaveLength(1)

    // Reserved IDs cannot slip into sanitized lists
    const sanitized = sanitizeLabelList(
      [
        { id: CONTRACTOR_DEFECTS_SECTION_ID, label: 'محاولة' },
        { id: 'all', label: 'الكل' },
        { id: 'plastering', label: 'اللياسة' },
      ],
      'dailySections',
    )
    expect(sanitized).toEqual([{ id: 'plastering', label: 'اللياسة' }])
  })

  it('encodes and decodes custom lesson categories cleanly without touching built-in disciplines', () => {
    expect(encodeLessonCustomCategory('نص وقائي', 'plastering', 'اللياسة')).toBe('نص وقائي')

    const stored = encodeLessonCustomCategory('فحص الوصلات جيدًا', 'custom_ac_1', 'التكييف المركزي')
    const decoded = decodeLessonCustomCategory(stored, 'general')
    expect(decoded).toEqual({
      preventionTip: 'فحص الوصلات جيدًا',
      categoryId: 'custom_ac_1',
      categoryLabel: 'التكييف المركزي',
    })
  })
})

describe('CreateProject redesign, cancel navigation, and project type label manager', () => {
  beforeEach(() => {
    localStorage.clear()
    resetCustomLabelsCacheForTests()
  })

  it('renders only core sections (no additional details), supports mosque toggle/search, label management, and smooth cancel', async () => {
    const user = userEvent.setup()
    render(
      <MemoryRouter initialEntries={['/projects/new']}>
        <Routes>
          <Route path="/" element={<div data-testid="home-list">قائمة المشاريع</div>} />
          <Route path="/projects/new" element={<CreateProject user={sampleUser} files={sampleFiles} connected={false} />} />
        </Routes>
      </MemoryRouter>,
    )

    // Must NOT include "التفاصيل الإضافية"
    expect(screen.queryByText(/التفاصيل الإضافية/)).toBeNull()

    // Search existing mosques
    await user.type(screen.getByLabelText(/بحث سريع في المساجد المسجّلة/), 'الياسمين')
    const ownSelect = screen.getByLabelText(/ملف المسجد · المشرف الأول/)
    expect(within(ownSelect).getAllByRole('option')).toHaveLength(2) // placeholder + 1 match

    // Toggle to "+ مسجد جديد"
    await user.click(screen.getByRole('button', { name: '+ مسجد جديد' }))
    expect(screen.getByLabelText('اسم المسجد')).toBeVisible()
    expect(screen.getByLabelText('الحي')).toBeVisible()

    // Manage project type labels (add + rename + delete + reset)
    await user.click(screen.getByRole('button', { name: /إدارة التسميات/ }))
    const dialog = screen.getByRole('dialog')
    await user.type(within(dialog).getByLabelText('اسم التسمية الجديدة'), 'تطوير المواقف')
    await user.click(within(dialog).getByRole('button', { name: '+ إضافة' }))
    expect(within(dialog).getByText('تطوير المواقف')).toBeVisible()
    await user.click(within(dialog).getByRole('button', { name: 'تم' }))
    expect(screen.getByRole('button', { name: 'تطوير المواقف' })).toBeVisible()

    // Cancel returns cleanly to /
    await user.click(screen.getByRole('button', { name: /إلغاء \/ تراجع/ }))
    expect(screen.getByTestId('home-list')).toBeVisible()
  })
})

describe('DailyFollowUpPage hidden file inputs & sticky-tag label management', () => {
  beforeEach(() => {
    localStorage.clear()
    resetCustomLabelsCacheForTests()
  })

  it('hides all raw file inputs completely and protects contractor_defects while allowing label edits', async () => {
    const user = userEvent.setup()
    const { container } = render(
      <MemoryRouter>
        <DailyFollowUpPage
          project={sampleProject}
          user={sampleUser}
          visits={[]}
          categories={[]}
          onRefresh={() => {}}
        />
      </MemoryRouter>,
    )

    const fileInputs = Array.from(container.querySelectorAll('input[type="file"]'))
    expect(fileInputs.length).toBeGreaterThanOrEqual(2)
    for (const input of fileInputs) {
      expect((input as HTMLInputElement).style.display).toBe('none')
      expect(input).toHaveAttribute('aria-hidden', 'true')
      expect(input).toHaveAttribute('tabindex', '-1')
    }

    // Navigate from Camera-First to Review view to open LabelManagerModal
    await user.click(screen.getByRole('button', { name: /مراجعة وإنهاء/ }))

    // Open label manager and verify contractor_defects is protected and not in the editable list
    await user.click(screen.getByRole('button', { name: /إدارة التسميات/ }))
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByText(/عيوب المقاول \(داخلي\)/)).toBeVisible()
    expect(within(dialog).queryByRole('button', { name: /حذف عيوب المقاول/ })).toBeNull()

    // Rename "اللياسة" and add a new section
    await user.click(within(dialog).getByRole('button', { name: 'تعديل اللياسة' }))
    const editInput = within(dialog).getByLabelText('تعديل تسمية اللياسة')
    await user.clear(editInput)
    await user.type(editInput, 'أعمال اللياسة والطرطشة')
    await user.click(within(dialog).getByRole('button', { name: 'حفظ' }))

    await user.type(within(dialog).getByLabelText('اسم التسمية الجديدة'), 'أعمال القبة')
    await user.click(within(dialog).getByRole('button', { name: '+ إضافة' }))
    await user.click(within(dialog).getByRole('button', { name: 'تم' }))

    // Return to camera view and verify updated tags + quiet "داخلي" tab
    await user.click(screen.getByRole('button', { name: /الكاميرا/ }))
    expect(screen.getByRole('tab', { name: /أعمال اللياسة والطرطشة/ })).toBeVisible()
    expect(screen.getByRole('tab', { name: /أعمال القبة/ })).toBeVisible()
    expect(screen.getByRole('tab', { name: 'داخلي' })).toBeVisible()

    // Reset restores defaults
    await user.click(screen.getByRole('button', { name: /مراجعة وإنهاء/ }))
    await user.click(screen.getByRole('button', { name: /إدارة التسميات/ }))
    await user.click(screen.getByRole('button', { name: /إعادة التسميات الافتراضية/ }))
    await user.click(screen.getByRole('button', { name: 'تم' }))
    await user.click(screen.getByRole('button', { name: /الكاميرا/ }))
    expect(screen.getByRole('tab', { name: DEFAULT_DAILY_SECTION_LABELS[0]!.label })).toBeVisible()
  })
})

describe('LessonsBankPage label manager with protected All tab & historical data safety', () => {
  beforeEach(() => {
    localStorage.clear()
    resetCustomLabelsCacheForTests()
  })

  it('protects All tab, uses added custom category when creating a lesson, and preserves history after deleting category', async () => {
    const user = userEvent.setup()
    render(
      <MemoryRouter>
        <LessonsBankPage connected={false} />
      </MemoryRouter>,
    )

    // Add a custom category "التكييف المركزي"
    await user.click(screen.getByRole('button', { name: /إدارة التسميات/ }))
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).queryByRole('button', { name: /حذف الكل/ })).toBeNull()
    await user.type(within(dialog).getByLabelText('اسم التسمية الجديدة'), 'التكييف المركزي')
    await user.click(within(dialog).getByRole('button', { name: '+ إضافة' }))
    await user.click(within(dialog).getByRole('button', { name: 'تم' }))

    // Create a new lesson using the custom category
    await user.click(screen.getByRole('button', { name: /إضافة درس/ }))
    await user.type(screen.getByLabelText('عنوان الدرس المستفاد'), 'تنظيف فلاتر التكييف قبل التسليم')
    const select = screen.getByLabelText('البند / التخصص')
    const customOption = within(select).getByRole('option', { name: 'التكييف المركزي' }) as HTMLOptionElement
    await user.selectOptions(select, customOption.value)
    await user.type(screen.getByLabelText('وصف الخطأ المتكرر'), 'تشغيل التكييف أثناء الصنفرة')
    await user.type(screen.getByLabelText('كيف نتفاداه مستقبلًا؟'), 'تغطية فتحات الدكت بالكامل قبل التشطيب')
    await user.click(screen.getByRole('button', { name: 'حفظ الدرس' }))

    // Filter by the new custom category
    await user.click(screen.getByRole('button', { name: /التكييف المركزي/ }))
    expect(screen.getByText('تنظيف فلاتر التكييف قبل التسليم')).toBeVisible()

    // Delete the custom category -> historical lesson remains intact and readable under "الكل"!
    await user.click(screen.getByRole('button', { name: /إدارة التسميات/ }))
    const dialog2 = screen.getByRole('dialog')
    await user.click(within(dialog2).getByRole('button', { name: 'حذف التكييف المركزي' }))
    await user.click(within(dialog2).getByRole('button', { name: 'تم' }))

    expect(screen.getByText('تنظيف فلاتر التكييف قبل التسليم')).toBeVisible()
    expect(screen.getByText('التكييف المركزي')).toBeVisible()
  })
})
