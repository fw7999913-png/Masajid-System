import { Link, Navigate, Route, Routes, useLocation, useParams } from 'react-router'
import type { ProjectRepository } from '../features/projects/domain/projectRepository'
import { demoProjectRepository } from '../features/projects/data/demoProjectRepository'
import { demoSupervisor } from '../features/projects/data/demoProjects'
import { ProjectsPage } from '../features/projects/pages/ProjectsPage'
import { ProjectPage } from '../features/projects/pages/ProjectPage'
import { ProjectDashboard } from '../features/field/components/ProjectDashboard'
import { NotebookPage } from '../features/workspace/pages/NotebookPage'
import { DocumentsVaultPage } from '../features/workspace/pages/DocumentsVaultPage'
import { ProjectIssuesPage } from '../features/workspace/pages/ProjectIssuesPage'
import { LessonsBankPage } from '../features/workspace/pages/LessonsBankPage'
import { TrashPage } from '../features/trash/pages/TrashPage'
import { ApprovalsListPage } from '../features/approvals/pages/ApprovalsListPage'
import { ApprovalEditorPage } from '../features/approvals/pages/ApprovalEditorPage'
import { ApprovalDetailPage } from '../features/approvals/pages/ApprovalDetailPage'
import { AppShell } from './AppShell'
import { AssociationPortalPage } from './AssociationPortalPage'
import { ModuleComingSoonPage } from './ModuleComingSoonPage'
import { ProfilePage } from './ProfilePage'
import { ErrorBoundary } from '../shared/components/ErrorBoundary'
import { NotFoundPage } from '../shared/components/NotFoundPage'

function PreviewDetail({
  repository,
  previewDashboard,
}: {
  repository: ProjectRepository
  previewDashboard: boolean
}) {
  const { projectId } = useParams()
  const project = repository.findById(projectId ?? '')
  if (!project) return <NotFoundPage project />
  if (previewDashboard) {
    return <ProjectDashboard project={project} connected={false} />
  }
  return <ProjectPage project={project} supervisor={demoSupervisor} />
}

function PreviewProjectNotebook({ repository }: { repository: ProjectRepository }) {
  const { projectId } = useParams()
  const project = repository.findById(projectId ?? '')
  if (!project) return <NotFoundPage project />
  return <NotebookPage project={project} connected={false} />
}

function PreviewProjectDocuments({ repository }: { repository: ProjectRepository }) {
  const { projectId } = useParams()
  const project = repository.findById(projectId ?? '')
  if (!project) return <NotFoundPage project />
  return <DocumentsVaultPage project={project} connected={false} />
}

function PreviewProjectIssues({ repository }: { repository: ProjectRepository }) {
  const { projectId } = useParams()
  const project = repository.findById(projectId ?? '')
  if (!project) return <NotFoundPage project />
  return <ProjectIssuesPage project={project} connected={false} />
}

function PreviewConnectedOnlyModule({
  repository,
  moduleName,
}: {
  repository: ProjectRepository
  moduleName: string
}) {
  const { projectId } = useParams()
  const project = projectId ? repository.findById(projectId) : undefined
  const backTo = project ? `/projects/${encodeURIComponent(project.id)}` : '/'
  return (
    <div className="ws-page">
      <section className="ws-empty-card">
        <h1>{moduleName}</h1>
        <p className="ws-subtitle">
          هذه الشاشة تتصل بقاعدة البيانات المحلية في وضع التشغيل الكامل (`npm run dev`). في المعاينة المستقلة يمكنك تجربة
          «رئيسية المشروع المطوّرة»، و«الكشكول»، و«ملفات وعقود المشروع»، و«الأخطاء والدروس المستفادة»، و«بنك الدروس المستفادة»، و«سلة المحذوفات».
        </p>
        <Link className="ws-primary-btn" to={backTo}>
          العودة إلى {project ? (project.mosqueName || project.name) : 'بوابة الجمعية'}
        </Link>
      </section>
    </div>
  )
}

export function App({
  repository = demoProjectRepository,
  previewDashboard = false,
}: {
  repository?: ProjectRepository
  previewDashboard?: boolean
}) {
  const { pathname } = useLocation()
  return (
    <AppShell>
      <ErrorBoundary resetKey={pathname} homePath="/">
      <Routes>
        <Route path="/" element={<ProjectsPage projects={repository.list()} supervisor={demoSupervisor} />} />
        <Route path="/projects" element={<ProjectsPage projects={repository.list()} supervisor={demoSupervisor} initialFocus="directory" />} />
        <Route path="/portal" element={<AssociationPortalPage user={demoSupervisor} projects={[]} />} />
        <Route path="/profile" element={<ProfilePage user={demoSupervisor} projects={[]} onLogout={() => {}} />} />
        <Route path="/approvals" element={<ApprovalsListPage user={demoSupervisor} connected={false} />} />
        <Route path="/projects/approvals" element={<ApprovalsListPage user={demoSupervisor} connected={false} />} />
        <Route path="/approvals/new" element={<ApprovalEditorPage user={demoSupervisor} connected={false} />} />
        <Route path="/approvals/:approvalId" element={<ApprovalDetailPage user={demoSupervisor} connected={false} />} />
        <Route path="/approvals/:approvalId/edit" element={<ApprovalEditorPage user={demoSupervisor} connected={false} />} />
        <Route path="/approvals/*" element={<Navigate to="/approvals" replace />} />
        <Route
          path="/inv"
          element={
            <ModuleComingSoonPage
              title="قسم المخزون"
              description="إدارة المستودع والجرد السنوي والتدوير وسلة الصرف وتنبيهات الانخفاض."
              icon="box"
              tone="sand"
            />
          }
        />
        <Route
          path="/mgmt"
          element={
            <ModuleComingSoonPage
              title="قسم الإدارة"
              description="إدارة العمليات الإدارية العامة للجمعية والمراسلات والملفات التشغيلية."
              icon="briefcase"
              tone="sky"
            />
          }
        />
        <Route path="/notebook" element={<NotebookPage project={null} connected={false} />} />
        <Route path="/lessons" element={<LessonsBankPage connected={false} />} />
        <Route path="/trash" element={<TrashPage connected={false} />} />
        <Route
          path="/calculator"
          element={<PreviewConnectedOnlyModule repository={repository} moduleName="الحاسبة الهندسية" />}
        />
        <Route
          path="/projects/:projectId"
          element={<PreviewDetail repository={repository} previewDashboard={previewDashboard} />}
        />
        <Route
          path="/projects/:projectId/notebook"
          element={<PreviewProjectNotebook repository={repository} />}
        />
        <Route
          path="/projects/:projectId/documents"
          element={<PreviewProjectDocuments repository={repository} />}
        />
        <Route
          path="/projects/:projectId/issues"
          element={<PreviewProjectIssues repository={repository} />}
        />
        <Route
          path="/projects/:projectId/daily-followup"
          element={<PreviewConnectedOnlyModule repository={repository} moduleName="المتابعة اليومية وتجهيز رافد" />}
        />
        <Route
          path="/projects/:projectId/forms"
          element={<PreviewConnectedOnlyModule repository={repository} moduleName="الاستمارات الهندسية الـ 41" />}
        />
        <Route
          path="/projects/:projectId/quantities"
          element={<PreviewConnectedOnlyModule repository={repository} moduleName="المقاسات والكميات" />}
        />
        <Route
          path="/projects/:projectId/reports"
          element={<PreviewConnectedOnlyModule repository={repository} moduleName="التقارير وPDF" />}
        />
        <Route
          path="/projects/:projectId/visits"
          element={<PreviewConnectedOnlyModule repository={repository} moduleName="سجل الزيارات" />}
        />
        <Route
          path="/projects/:projectId/observations"
          element={<PreviewConnectedOnlyModule repository={repository} moduleName="الملاحظات والصور" />}
        />
        <Route
          path="/projects/:projectId/defects"
          element={<PreviewConnectedOnlyModule repository={repository} moduleName="العيوب المفتوحة" />}
        />
        <Route
          path="/projects/:projectId/archive"
          element={<PreviewConnectedOnlyModule repository={repository} moduleName="الأرشفة والمزامنة" />}
        />
        <Route path="*" element={<NotFoundPage />} />
      </Routes>
      </ErrorBoundary>
    </AppShell>
  )
}
