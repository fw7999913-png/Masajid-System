import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router'
import { describe, expect, it } from 'vitest'
import type { Person } from '../../../shared/projects'
import { AssociationPortalPage } from '../../app/AssociationPortalPage'
import { ProfilePage } from '../../app/ProfilePage'
import { ProjectsPage } from '../projects/pages/ProjectsPage'
import { demoProjects } from '../projects/data/demoProjects'
import { ApprovalsListPage } from './pages/ApprovalsListPage'
import { ApprovalDetailPage } from './pages/ApprovalDetailPage'
import { ApprovalEditorPage } from './pages/ApprovalEditorPage'

const supervisorUser: Person = {
  id: 'sup-demo-1',
  name: 'م. عبدالله القحطاني',
  accountType: 'internal',
  roles: ['supervisor'],
  moduleAccess: { projects: 'supervisor', inventory: 'viewer', management: 'hidden' },
  canApplyOfficialStamp: false,
}

const ceoUser: Person = {
  id: 'ceo-demo-1',
  name: 'د. عبدالله الغامدي',
  accountType: 'internal',
  roles: ['supervisor'],
  moduleAccess: { projects: 'dept_manager', inventory: 'dept_manager', management: 'dept_manager' },
  canApplyOfficialStamp: true,
}

const viewerUser: Person = {
  id: 'viewer-demo-1',
  name: 'أ. سالم المطّلع',
  accountType: 'internal',
  roles: ['employee'],
  moduleAccess: { projects: 'viewer', inventory: 'hidden', management: 'hidden' },
  canApplyOfficialStamp: false,
}

describe('Approvals UI & Soft Bento integration', () => {
  it('renders ApprovalsListPage directly with title, 5 filters, and shows (+ طلب جديد) for supervisor but hides it for viewer', async () => {
    const { unmount } = render(
      <MemoryRouter initialEntries={['/approvals?module=projects']}>
        <ApprovalsListPage user={supervisorUser} connected={false} />
      </MemoryRouter>,
    )

    expect(screen.getByRole('heading', { name: 'قسم الاعتمادات' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /طلب جديد/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /بانتظار اعتمادي/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /قيد التوقيع/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /معتمد/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /مُعاد/ })).toBeInTheDocument()
    await waitFor(() => {
      expect(screen.getByText('اعتماد مستخلص أعمال التكييف رقم 3')).toBeInTheDocument()
    })
    unmount()

    render(
      <MemoryRouter initialEntries={['/approvals?module=projects']}>
        <ApprovalsListPage user={viewerUser} connected={false} />
      </MemoryRouter>,
    )
    expect(screen.queryByRole('link', { name: /طلب جديد/ })).not.toBeInTheDocument()
  })

  it('renders ApprovalEditorPage with mint Dropzone, accessible Toggle Switch, and zero QR references', () => {
    render(
      <MemoryRouter initialEntries={['/approvals/new?module=projects']}>
        <ApprovalEditorPage user={supervisorUser} connected={false} />
      </MemoryRouter>,
    )
    expect(screen.getByRole('heading', { name: 'طلب اعتماد جديد' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /رفع ورقة PDF أو صورة من جهازك/ })).toBeInTheDocument()
    const toggle = screen.getByRole('switch', { name: 'إضافة صفحة توقيعات مستقلة' })
    expect(toggle).toHaveAttribute('aria-checked', 'false')
    expect(document.body.textContent ?? '').not.toMatch(/QR|باركود/i)
  })

  it('blocks viewer from ApprovalEditorPage', () => {
    render(
      <MemoryRouter initialEntries={['/approvals/new?module=projects']}>
        <ApprovalEditorPage user={viewerUser} connected={false} />
      </MemoryRouter>,
    )
    expect(screen.getByRole('alert')).toHaveTextContent('صلاحية غير متاحة')
  })

  it('shows WhatsApp reminder when pending, hides it when locked, and restricts Official Stamp toggle exclusively to CEO', async () => {
    // 1. Non-CEO signer opens Sign Modal -> Official Stamp toggle MUST NOT appear
    const { unmount } = render(
      <MemoryRouter initialEntries={['/approvals/demo-appr-1']}>
        <Routes>
          <Route path="/approvals/:approvalId" element={<ApprovalDetailPage user={supervisorUser} connected={false} />} />
        </Routes>
      </MemoryRouter>,
    )

    await waitFor(() => {
      expect(screen.getByText('تذكير عبر واتساب')).toBeInTheDocument()
      expect(screen.getByRole('button', { name: /اعتماد وتوقيع/ })).toBeInTheDocument()
    })
    fireEvent.click(screen.getByRole('button', { name: /اعتماد وتوقيع/ }))
    expect(screen.getByRole('switch', { name: 'إظهار الاسم والتاريخ أسفل التوقيع' })).toHaveAttribute('aria-checked', 'false')
    expect(screen.queryByRole('switch', { name: 'إرفاق ختم الجمعية الرسمي مع التوقيع' })).not.toBeInTheDocument()
    unmount()

    // 2. CEO signer opens Sign Modal -> Official Stamp toggle MUST appear
    const ceoRender = render(
      <MemoryRouter initialEntries={['/approvals/demo-appr-1']}>
        <Routes>
          <Route path="/approvals/:approvalId" element={<ApprovalDetailPage user={ceoUser} connected={false} />} />
        </Routes>
      </MemoryRouter>,
    )
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /اعتماد وتوقيع/ })).toBeInTheDocument()
    })
    fireEvent.click(screen.getByRole('button', { name: /اعتماد وتوقيع/ }))
    expect(screen.getByRole('switch', { name: 'إرفاق ختم الجمعية الرسمي مع التوقيع' })).toBeInTheDocument()
    ceoRender.unmount()

    // 3. Locked approved request -> WhatsApp hidden & zero QR wording
    render(
      <MemoryRouter initialEntries={['/approvals/demo-appr-2']}>
        <Routes>
          <Route path="/approvals/:approvalId" element={<ApprovalDetailPage user={supervisorUser} connected={false} />} />
        </Routes>
      </MemoryRouter>,
    )

    await waitFor(() => {
      expect(screen.getByText('محضر استلام ابتدائي لأعمال الدهانات')).toBeInTheDocument()
    })
    expect(screen.queryByText('تذكير عبر واتساب')).not.toBeInTheDocument()
    expect(screen.getByText('معتمد ومقفول نهائيًا')).toBeInTheDocument()
    expect(document.body.textContent ?? '').not.toMatch(/QR|باركود/i)
  })

  it('renders «توقيعي المحفوظ» for all internal users and «ختم الجمعية الرسمي» only for CEO/Admin in ProfilePage', async () => {
    const supProfile = render(
      <MemoryRouter>
        <ProfilePage user={supervisorUser} projects={[]} connected={false} onLogout={() => {}} />
      </MemoryRouter>,
    )
    expect(screen.getByRole('heading', { name: 'توقيعي المحفوظ' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'ختم الجمعية الرسمي' })).not.toBeInTheDocument()
    supProfile.unmount()

    const ceoProfile = render(
      <MemoryRouter>
        <ProfilePage user={ceoUser} projects={[]} connected={false} onLogout={() => {}} />
      </MemoryRouter>,
    )
    expect(screen.getByRole('heading', { name: 'ختم الجمعية الرسمي' })).toBeInTheDocument()
    ceoProfile.unmount()

    render(
      <MemoryRouter>
        <AssociationPortalPage user={supervisorUser} projects={[]} connected={false} />
      </MemoryRouter>,
    )
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'بانتظار اعتمادي' })).toBeInTheDocument()
      expect(screen.getByText('اعتماد مستخلص أعمال التكييف رقم 3')).toBeInTheDocument()
    })
  })

  it('restores Active Projects list on Projects home while keeping the Approvals quick action card linking to /projects/approvals', async () => {
    render(
      <MemoryRouter initialEntries={['/']}>
        <ProjectsPage projects={demoProjects} supervisor={supervisorUser} connected={false} />
      </MemoryRouter>,
    )
    // Restored Active Projects section
    expect(screen.getByRole('heading', { level: 2, name: 'المشاريع النشطة' })).toBeInTheDocument()
    // Approvals Quick Action card linking directly to /projects/approvals
    const approvalsQuickLink = screen.getByRole('link', { name: /قسم الاعتمادات/ })
    expect(approvalsQuickLink).toHaveAttribute('href', '/projects/approvals')
    // Active projects cards rendered on home
    await waitFor(() => {
      expect(screen.getAllByText(demoProjects[0]!.mosqueName).length).toBeGreaterThan(0)
    })
  })
})
