import { render, screen, waitFor } from '@testing-library/react'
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
}

const viewerUser: Person = {
  id: 'viewer-demo-1',
  name: 'أ. سالم المطّلع',
  accountType: 'internal',
  roles: ['employee'],
  moduleAccess: { projects: 'viewer', inventory: 'hidden', management: 'hidden' },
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

  it('renders ApprovalEditorPage with mint Dropzone and accessible Toggle Switch instead of raw checkbox', () => {
    render(
      <MemoryRouter initialEntries={['/approvals/new?module=projects']}>
        <ApprovalEditorPage user={supervisorUser} connected={false} />
      </MemoryRouter>,
    )
    expect(screen.getByRole('heading', { name: 'طلب اعتماد جديد' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /رفع ورقة PDF أو صورة من جهازك/ })).toBeInTheDocument()
    const toggle = screen.getByRole('switch', { name: 'إضافة صفحة توقيعات مستقلة' })
    expect(toggle).toHaveAttribute('aria-checked', 'false')
  })

  it('blocks viewer from ApprovalEditorPage', () => {
    render(
      <MemoryRouter initialEntries={['/approvals/new?module=projects']}>
        <ApprovalEditorPage user={viewerUser} connected={false} />
      </MemoryRouter>,
    )
    expect(screen.getByRole('alert')).toHaveTextContent('صلاحية غير متاحة')
  })

  it('shows WhatsApp reminder in top bar when pending and hides it when approved/locked', async () => {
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
    unmount()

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
  })

  it('renders «توقيعي المحفوظ» in ProfilePage and «بانتظار اعتمادي» in AssociationPortalPage', async () => {
    const { unmount } = render(
      <MemoryRouter>
        <ProfilePage user={supervisorUser} projects={[]} connected={false} onLogout={() => {}} />
      </MemoryRouter>,
    )
    expect(screen.getByRole('heading', { name: 'توقيعي المحفوظ' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /رسم وحفظ توقيعي/ })).toBeInTheDocument()
    unmount()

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

  it('replaces Active Projects section in Projects home with Approvals while keeping Welcome card clean', async () => {
    render(
      <MemoryRouter initialEntries={['/']}>
        <ProjectsPage projects={demoProjects} supervisor={supervisorUser} connected={false} />
      </MemoryRouter>,
    )
    expect(screen.getByRole('heading', { level: 2, name: 'قسم الاعتمادات' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { level: 2, name: 'المشاريع النشطة' })).not.toBeInTheDocument()
    await waitFor(() => {
      expect(screen.getByText('اعتماد مستخلص أعمال التكييف رقم 3')).toBeInTheDocument()
    })
  })
})
