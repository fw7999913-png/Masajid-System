import { useCallback, useEffect, useState } from 'react'
import { Link, Navigate, Route, Routes, useLocation, useParams } from 'react-router'
import type { ProjectArchiveSummary } from '../../shared/archive'
import type { ProjectDefectsResponse } from '../../shared/defects'
import type { ObservationCategory, ObservationRecord, VisitRecord } from '../../shared/field'
import type { ProjectRecord, FileChoice, Person } from '../../shared/projects'
import type { FormSubmissionRecord, FormTemplateDetail, ProjectFormsCatalogResponse } from '../../shared/forms'
import type { MeasurementRecord, QuantityItemRecord } from '../../shared/quantities'
import { AdminPage } from '../features/admin/pages/AdminPage'
import { ArchivePage } from '../features/archive/pages/ArchivePage'
import { Login } from '../features/auth/Login'
import { DefectsPage } from '../features/defects/pages/DefectsPage'
import { ProjectDashboard } from '../features/field/components/ProjectDashboard'
import { DailyFollowUpPage } from '../features/field/pages/DailyFollowUpPage'
import { ObservationsPage } from '../features/field/pages/ObservationsPage'
import { VisitsPage } from '../features/field/pages/VisitsPage'
import { FormsCatalogPage } from '../features/forms/pages/FormsCatalogPage'
import { FormSubmissionPage } from '../features/forms/pages/FormSubmissionPage'
import { CalculatorPage } from '../features/quantities/pages/CalculatorPage'
import { QuantitiesPage } from '../features/quantities/pages/QuantitiesPage'
import { ReportsPage } from '../features/reports/pages/ReportsPage'
import { AccountSettingsPage } from '../features/signatures/pages/AccountSettingsPage'
import { ProjectsPage } from '../features/projects/pages/ProjectsPage'
import { EditProject } from '../features/projects/pages/EditProject'
import { CreateProject } from '../features/projects/pages/CreateProject'
import { NotebookPage } from '../features/workspace/pages/NotebookPage'
import { DocumentsVaultPage } from '../features/workspace/pages/DocumentsVaultPage'
import { ProjectIssuesPage } from '../features/workspace/pages/ProjectIssuesPage'
import { LessonsBankPage } from '../features/workspace/pages/LessonsBankPage'
import { TrashPage } from '../features/trash/pages/TrashPage'
import { ContentTopBar } from '../shared/components/ContentTopBar'
import { ReadOnlyBanner } from '../shared/components/ReadOnlyBanner'
import { RemoteData } from '../shared/components/RemoteData'
import { NotFoundPage } from '../shared/components/NotFoundPage'
import { api, ApiError, errorMessage } from '../shared/lib/api'
import { UnsavedChangesProvider } from '../shared/components/UnsavedChangesProvider'
import { AppShell } from './AppShell'
import { AssociationPortalPage } from './AssociationPortalPage'
import { ModuleComingSoonPage } from './ModuleComingSoonPage'
import { ProfilePage } from './ProfilePage'
import { Sidebar } from './Sidebar'

const SIDEBAR_STORAGE_KEY = 'masajid:sidebar-collapsed'

function ConnectedDetail({ onProjectsChanged }: { user: Person; onProjectsChanged: () => void }) {
  const { projectId } = useParams()
  const [revision, setRevision] = useState(0)
  return (
    <RemoteData<ProjectRecord> key={projectId + ':' + revision} path={'projects/' + encodeURIComponent(projectId ?? '')} missing={<NotFoundPage project connected />}>
      {(project) => (
        <ProjectDashboard
          project={project}
          managementSection={
            <EditProject
              project={project}
              saved={() => {
                setRevision((r) => r + 1)
                onProjectsChanged()
              }}
            />
          }
        />
      )}
    </RemoteData>
  )
}

function ConnectedDailyFollowUp({ user }: { user: Person }) {
  const { projectId, visitId } = useParams()
  const [revision, setRevision] = useState(0)
  const [focusedVisitState, setFocusedVisitState] = useState<{ projectId: string | undefined; id: string | undefined }>({
    projectId,
    id: undefined,
  })
  const focusedVisitId = focusedVisitState.projectId === projectId ? focusedVisitState.id : undefined
  const effectiveVisitId = visitId ?? focusedVisitId
  const encodedId = encodeURIComponent(projectId ?? '')
  return (
    <RemoteData<ProjectRecord> key={`proj:${projectId}`} path={`projects/${encodedId}`} missing={<NotFoundPage project connected />}>
      {(project) => (
        <>
          <ContentTopBar
            breadcrumbs={[
              { label: 'المشاريع', to: '/' },
              { label: project.name, to: `/projects/${encodedId}` },
              { label: 'المتابعة اليومية' },
            ]}
          />
          <ReadOnlyBanner project={project} />
          <RemoteData<ObservationCategory[]> path="observation-categories">
            {(categories) => (
              <RemoteData<VisitRecord[]> key={`visits:${projectId}:${revision}`} path={`projects/${encodedId}/visits`}>
                {(visits) => (
                  <DailyFollowUpPage
                    key={effectiveVisitId ?? 'new'}
                    project={project}
                    user={user}
                    visits={visits}
                    categories={categories}
                    activeVisitId={effectiveVisitId}
                    onRefresh={(nextVisitId) => {
                      if (nextVisitId) setFocusedVisitState({ projectId, id: nextVisitId })
                      setRevision((r) => r + 1)
                    }}
                  />
                )}
              </RemoteData>
            )}
          </RemoteData>
        </>
      )}
    </RemoteData>
  )
}

function ConnectedVisits() {
  const { projectId } = useParams()
  const encodedId = encodeURIComponent(projectId ?? '')
  return (
    <RemoteData<ProjectRecord> key={`proj:${projectId}`} path={`projects/${encodedId}`} missing={<NotFoundPage project connected />}>
      {(project) => (
        <>
          <ContentTopBar
            breadcrumbs={[
              { label: 'المشاريع', to: '/' },
              { label: project.name, to: `/projects/${encodedId}` },
              { label: 'سجل الزيارات' },
            ]}
          />
          <ReadOnlyBanner project={project} />
          <RemoteData<VisitRecord[]> key={`visits:${projectId}`} path={`projects/${encodedId}/visits`}>
            {(visits) => <VisitsPage project={project} visits={visits} />}
          </RemoteData>
        </>
      )}
    </RemoteData>
  )
}

function ConnectedObservations({ user }: { user: Person }) {
  const { projectId } = useParams()
  const [revision, setRevision] = useState(0)
  const encodedId = encodeURIComponent(projectId ?? '')
  return (
    <RemoteData<ProjectRecord> key={`proj:${projectId}`} path={`projects/${encodedId}`} missing={<NotFoundPage project connected />}>
      {(project) => (
        <>
          <ContentTopBar
            breadcrumbs={[
              { label: 'المشاريع', to: '/' },
              { label: project.name, to: `/projects/${encodedId}` },
              { label: 'الملاحظات والصور' },
            ]}
          />
          <ReadOnlyBanner project={project} />
          <RemoteData<ObservationCategory[]> path="observation-categories">
            {(categories) => (
              <RemoteData<VisitRecord[]> key={`visits:${projectId}:${revision}`} path={`projects/${encodedId}/visits`}>
                {(visits) => (
                  <RemoteData<ObservationRecord[]> key={`obs:${projectId}:${revision}`} path={`projects/${encodedId}/observations`}>
                    {(observations) => (
                      <ObservationsPage
                        project={project}
                        user={user}
                        visits={visits}
                        observations={observations}
                        categories={categories}
                        onRefresh={() => setRevision((r) => r + 1)}
                      />
                    )}
                  </RemoteData>
                )}
              </RemoteData>
            )}
          </RemoteData>
        </>
      )}
    </RemoteData>
  )
}

function ConnectedQuantities() {
  const { projectId } = useParams()
  const [revision, setRevision] = useState(0)
  const encodedId = encodeURIComponent(projectId ?? '')
  return (
    <RemoteData<ProjectRecord> key={`proj:${projectId}`} path={`projects/${encodedId}`} missing={<NotFoundPage project connected />}>
      {(project) => (
        <>
          <ContentTopBar
            breadcrumbs={[
              { label: 'المشاريع', to: '/' },
              { label: project.name, to: `/projects/${encodedId}` },
              { label: 'المقاسات والكميات' },
            ]}
          />
          <ReadOnlyBanner project={project} />
          <RemoteData<MeasurementRecord[]> key={`meas:${projectId}:${revision}`} path={`projects/${encodedId}/measurements`}>
            {(measurements) => (
              <RemoteData<QuantityItemRecord[]> key={`qty:${projectId}:${revision}`} path={`projects/${encodedId}/quantities`}>
                {(quantities) => (
                  <RemoteData<ObservationRecord[]> key={`obs:${projectId}`} path={`projects/${encodedId}/observations`}>
                    {(observations) => (
                      <QuantitiesPage
                        project={project}
                        measurements={measurements}
                        quantities={quantities}
                        observations={observations}
                        onRefresh={() => setRevision((r) => r + 1)}
                      />
                    )}
                  </RemoteData>
                )}
              </RemoteData>
            )}
          </RemoteData>
        </>
      )}
    </RemoteData>
  )
}

function ConnectedCostsRedirect() {
  const { projectId } = useParams()
  const target = projectId ? `/projects/${encodeURIComponent(projectId)}` : '/'
  return <Navigate to={target} replace />
}

function ConnectedFormsCatalog() {
  const { projectId } = useParams()
  const [revision, setRevision] = useState(0)
  const encodedId = encodeURIComponent(projectId ?? '')
  return (
    <RemoteData<ProjectRecord> key={`proj:${projectId}`} path={`projects/${encodedId}`} missing={<NotFoundPage project connected />}>
      {(project) => (
        <>
          <ContentTopBar
            breadcrumbs={[
              { label: 'المشاريع', to: '/' },
              { label: project.name, to: `/projects/${encodedId}` },
              { label: 'الاستمارات الهندسية' },
            ]}
          />
          <ReadOnlyBanner project={project} />
          <RemoteData<ProjectFormsCatalogResponse> key={`forms:${projectId}:${revision}`} path={`projects/${encodedId}/forms`}>
            {(catalog) => (
              <FormsCatalogPage
                project={project}
                catalog={catalog}
                onRefresh={() => setRevision((r) => r + 1)}
              />
            )}
          </RemoteData>
        </>
      )}
    </RemoteData>
  )
}

function ConnectedNewFormSubmission({ user }: { user: Person }) {
  const { projectId, templateId } = useParams()
  const [revision, setRevision] = useState(0)
  const encodedId = encodeURIComponent(projectId ?? '')
  const encodedTid = encodeURIComponent(templateId ?? '')
  return (
    <RemoteData<ProjectRecord> key={`proj:${projectId}`} path={`projects/${encodedId}`} missing={<NotFoundPage project connected />}>
      {(project) => (
        <RemoteData<FormTemplateDetail>
          key={`tmpl:${projectId}:${templateId}:${revision}`}
          path={`projects/${encodedId}/forms/templates/${encodedTid}`}
          missing={<NotFoundPage connected />}
        >
          {(templateDetail) => (
            <>
              <ContentTopBar
                breadcrumbs={[
                  { label: 'المشاريع', to: '/' },
                  { label: project.name, to: `/projects/${encodedId}` },
                  { label: 'الاستمارات الهندسية', to: `/projects/${encodedId}/forms` },
                  { label: `${templateDetail.code} — تعبئة جديدة` },
                ]}
              />
              <ReadOnlyBanner project={project} />
              <RemoteData<VisitRecord[]> key={`visits:${projectId}`} path={`projects/${encodedId}/visits`}>
                {(visits) => (
                  <FormSubmissionPage
                    key={`new:${templateDetail.id}:${revision}`}
                    project={project}
                    user={user}
                    templateDetail={templateDetail}
                    submission={null}
                    visits={visits}
                    onRefresh={() => setRevision((r) => r + 1)}
                  />
                )}
              </RemoteData>
            </>
          )}
        </RemoteData>
      )}
    </RemoteData>
  )
}

function ConnectedEditFormSubmission({ user }: { user: Person }) {
  const { projectId, submissionId } = useParams()
  const [revision, setRevision] = useState(0)
  const encodedId = encodeURIComponent(projectId ?? '')
  const encodedSid = encodeURIComponent(submissionId ?? '')
  return (
    <RemoteData<ProjectRecord> key={`proj:${projectId}`} path={`projects/${encodedId}`} missing={<NotFoundPage project connected />}>
      {(project) => (
        <RemoteData<FormSubmissionRecord>
          key={`sub:${projectId}:${submissionId}:${revision}`}
          path={`projects/${encodedId}/forms/submissions/${encodedSid}`}
          missing={<NotFoundPage connected />}
        >
          {(submission) => (
            <>
              <ContentTopBar
                breadcrumbs={[
                  { label: 'المشاريع', to: '/' },
                  { label: project.name, to: `/projects/${encodedId}` },
                  { label: 'الاستمارات الهندسية', to: `/projects/${encodedId}/forms` },
                  { label: `${submission.templateCode} — ${submission.title || submission.templateTitle}` },
                ]}
              />
              <ReadOnlyBanner project={project} />
              <RemoteData<FormTemplateDetail>
                key={`tmpl:${projectId}:${submission.templateId}:${revision}`}
                path={`projects/${encodedId}/forms/templates/${encodeURIComponent(submission.templateId)}`}
              >
                {(templateDetail) => (
                  <RemoteData<VisitRecord[]> key={`visits:${projectId}`} path={`projects/${encodedId}/visits`}>
                    {(visits) => (
                      <FormSubmissionPage
                        key={`sub:${submission.id}:${revision}`}
                        project={project}
                        user={user}
                        templateDetail={templateDetail}
                        submission={submission}
                        visits={visits}
                        onRefresh={() => setRevision((r) => r + 1)}
                      />
                    )}
                  </RemoteData>
                )}
              </RemoteData>
            </>
          )}
        </RemoteData>
      )}
    </RemoteData>
  )
}

function ConnectedReports() {
  const { projectId } = useParams()
  const encodedId = encodeURIComponent(projectId ?? '')
  return (
    <RemoteData<ProjectRecord> key={`proj:${projectId}`} path={`projects/${encodedId}`} missing={<NotFoundPage project connected />}>
      {(project) => (
        <>
          <ContentTopBar
            breadcrumbs={[
              { label: 'المشاريع', to: '/' },
              { label: project.name, to: `/projects/${encodedId}` },
              { label: 'التقارير الرسمية' },
            ]}
          />
          <ReadOnlyBanner project={project} />
          <RemoteData<VisitRecord[]> key={`visits:${projectId}`} path={`projects/${encodedId}/visits`}>
            {(visits) => (
              <RemoteData<ProjectFormsCatalogResponse> key={`forms:${projectId}`} path={`projects/${encodedId}/forms`}>
                {(formsCatalog) => (
                  <ReportsPage project={project} visits={visits} formsCatalog={formsCatalog} />
                )}
              </RemoteData>
            )}
          </RemoteData>
        </>
      )}
    </RemoteData>
  )
}

function ConnectedDefects() {
  const { projectId } = useParams()
  const encodedId = encodeURIComponent(projectId ?? '')
  return (
    <RemoteData<ProjectRecord> key={`proj:${projectId}`} path={`projects/${encodedId}`} missing={<NotFoundPage project connected />}>
      {(project) => (
        <>
          <ContentTopBar
            breadcrumbs={[
              { label: 'المشاريع', to: '/' },
              { label: project.name, to: `/projects/${encodedId}` },
              { label: 'العيوب المفتوحة' },
            ]}
          />
          <ReadOnlyBanner project={project} />
          <RemoteData<ProjectDefectsResponse> key={`defects:${projectId}`} path={`projects/${encodedId}/defects`}>
            {(data) => <DefectsPage project={project} initialData={data} />}
          </RemoteData>
        </>
      )}
    </RemoteData>
  )
}

function ConnectedArchive() {
  const { projectId } = useParams()
  const encodedId = encodeURIComponent(projectId ?? '')
  return (
    <RemoteData<ProjectRecord> key={`proj:${projectId}`} path={`projects/${encodedId}`} missing={<NotFoundPage project connected />}>
      {(project) => (
        <>
          <ContentTopBar
            breadcrumbs={[
              { label: 'المشاريع', to: '/' },
              { label: project.name, to: `/projects/${encodedId}` },
              { label: 'الأرشفة والمزامنة' },
            ]}
          />
          <ReadOnlyBanner project={project} />
          <RemoteData<ProjectArchiveSummary> key={`archive:${projectId}`} path={`projects/${encodedId}/archive/summary`}>
            {(summary) => <ArchivePage project={project} summary={summary} />}
          </RemoteData>
        </>
      )}
    </RemoteData>
  )
}

function ConnectedProjectNotebook() {
  const { projectId } = useParams()
  const encodedId = encodeURIComponent(projectId ?? '')
  return (
    <RemoteData<ProjectRecord> key={`proj:${projectId}`} path={`projects/${encodedId}`} missing={<NotFoundPage project connected />}>
      {(project) => (
        <>
          <ReadOnlyBanner project={project} />
          <NotebookPage project={project} connected />
        </>
      )}
    </RemoteData>
  )
}

function ConnectedProjectDocuments() {
  const { projectId } = useParams()
  const encodedId = encodeURIComponent(projectId ?? '')
  return (
    <RemoteData<ProjectRecord> key={`proj:${projectId}`} path={`projects/${encodedId}`} missing={<NotFoundPage project connected />}>
      {(project) => (
        <>
          <ReadOnlyBanner project={project} />
          <DocumentsVaultPage project={project} connected />
        </>
      )}
    </RemoteData>
  )
}

function ConnectedProjectIssues() {
  const { projectId } = useParams()
  const encodedId = encodeURIComponent(projectId ?? '')
  return (
    <RemoteData<ProjectRecord> key={`proj:${projectId}`} path={`projects/${encodedId}`} missing={<NotFoundPage project connected />}>
      {(project) => (
        <>
          <ReadOnlyBanner project={project} />
          <ProjectIssuesPage project={project} connected />
        </>
      )}
    </RemoteData>
  )
}

function ConnectedWorkspace({
  user,
  onLogout,
}: {
  user: Person
  onLogout: () => void
}) {
  const { pathname } = useLocation()
  const [sidebarProjects, setSidebarProjects] = useState<ProjectRecord[]>([])
  const [projectsTick, setProjectsTick] = useState(0)
  const [pageRefreshTick, setPageRefreshTick] = useState(0)
  const [refreshing, setRefreshing] = useState(false)
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem(SIDEBAR_STORAGE_KEY) === '1'
    } catch {
      return false
    }
  })
  const [mobileNavOpen, setMobileNavOpen] = useState(false)

  // Keep Quick Project Switcher synchronized with the user's real projects list
  useEffect(() => {
    const controller = new AbortController()
    api<ProjectRecord[]>('projects', 'GET', undefined, controller.signal)
      .then((list) => {
        if (!controller.signal.aborted) setSidebarProjects(list)
      })
      .catch(() => {})
    return () => controller.abort()
  }, [user.id, projectsTick, pathname])

  const handleToggleCollapse = useCallback(() => {
    setSidebarCollapsed((prev) => {
      const next = !prev
      try {
        localStorage.setItem(SIDEBAR_STORAGE_KEY, next ? '1' : '0')
      } catch {
        // Ignore storage restrictions
      }
      return next
    })
  }, [])

  const handleCloseMobile = useCallback(() => {
    setMobileNavOpen(false)
  }, [])

  const bumpProjects = useCallback(() => {
    setProjectsTick((t) => t + 1)
  }, [])

  const handleRefreshCurrentPage = useCallback(() => {
    setRefreshing(true)
    setProjectsTick((t) => t + 1)
    setPageRefreshTick((t) => t + 1)
    window.setTimeout(() => setRefreshing(false), 650)
  }, [])

  return (
    <AppShell
      connected
      projects={sidebarProjects}
      sidebarCollapsed={sidebarCollapsed}
      mobileNavOpen={mobileNavOpen}
      onOpenMobileNav={() => setMobileNavOpen(true)}
      onRefresh={handleRefreshCurrentPage}
      refreshing={refreshing}
      sidebar={
        <Sidebar
          user={user}
          projects={sidebarProjects}
          collapsed={sidebarCollapsed}
          mobileOpen={mobileNavOpen}
          onToggleCollapse={handleToggleCollapse}
          onCloseMobile={handleCloseMobile}
          onLogout={onLogout}
        />
      }
    >
      <Routes key={`${user.id}:${pageRefreshTick}`}>
        <Route
          path="/"
          element={
            <RemoteData<ProjectRecord[]> key={`projects-home:${projectsTick}`} path="projects">
              {(projects) => (
                <ProjectsPage
                  projects={projects}
                  supervisor={user}
                  connected
                  onProjectsChanged={bumpProjects}
                />
              )}
            </RemoteData>
          }
        />
        <Route
          path="/projects"
          element={
            <RemoteData<ProjectRecord[]> key={`projects-all:${projectsTick}`} path="projects">
              {(projects) => (
                <ProjectsPage
                  projects={projects}
                  supervisor={user}
                  connected
                  initialFocus="directory"
                  onProjectsChanged={bumpProjects}
                />
              )}
            </RemoteData>
          }
        />
        <Route
          path="/portal"
          element={<AssociationPortalPage user={user} projects={sidebarProjects} />}
        />
        <Route
          path="/profile"
          element={<ProfilePage user={user} projects={sidebarProjects} onLogout={onLogout} />}
        />
        <Route
          path="/inv"
          element={
            <ModuleComingSoonPage
              title="قسم المخزون"
              description="إدارة المستودع والجرد السنوي والتدوير السنوي والعجز والزيادة وسلة الصرف وتنبيهات الانخفاض."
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
              description="إدارة العمليات الإدارية العامة للجمعية والمراسلات والملفات والتقارير التشغيلية."
              icon="briefcase"
              tone="sky"
            />
          }
        />
        <Route path="/notebook" element={<NotebookPage project={null} connected />} />
        <Route path="/lessons" element={<LessonsBankPage connected />} />
        <Route
          path="/trash"
          element={
            <>
              <ContentTopBar breadcrumbs={[{ label: 'المشاريع', to: '/' }, { label: 'سلة المحذوفات' }]} />
              <TrashPage connected isAdmin={user.isAdmin} onProjectsChanged={bumpProjects} />
            </>
          }
        />
        <Route
          path="/calculator"
          element={
            <RemoteData<ProjectRecord[]> path="projects">
              {(projects) => (
                <>
                  <ContentTopBar breadcrumbs={[{ label: 'المشاريع', to: '/' }, { label: 'الحاسبة الهندسية' }]} />
                  <CalculatorPage projects={projects} />
                </>
              )}
            </RemoteData>
          }
        />
        <Route
          path="/account"
          element={
            <>
              <ContentTopBar breadcrumbs={[{ label: 'المشاريع', to: '/' }, { label: 'إعداداتي وتوقيعي' }]} />
              <AccountSettingsPage userName={user.name} />
            </>
          }
        />
        <Route
          path="/admin"
          element={
            <>
              <ContentTopBar breadcrumbs={[{ label: 'المشاريع', to: '/' }, { label: 'إدارة النظام' }]} />
              {user.isAdmin ? (
                <AdminPage currentUserId={user.id} />
              ) : (
                <section className="detail-panel" role="alert">
                  <h1>صلاحية غير متاحة</h1>
                  <p className="muted-line">إدارة النظام وسجل التدقيق مخصصة لمدير النظام فقط.</p>
                  <Link className="button-link" to="/">العودة إلى المشاريع</Link>
                </section>
              )}
            </>
          }
        />
        <Route
          path="/projects/new"
          element={
            <RemoteData<FileChoice[]> path="project-files">
              {(files) => (
                <>
                  <ContentTopBar breadcrumbs={[{ label: 'المشاريع', to: '/' }, { label: 'إنشاء مشروع جديد' }]} />
                  <CreateProject user={user} files={files} />
                </>
              )}
            </RemoteData>
          }
        />
        <Route path="/projects/:projectId" element={<ConnectedDetail user={user} onProjectsChanged={bumpProjects} />} />
        <Route path="/projects/:projectId/daily-followup" element={<ConnectedDailyFollowUp user={user} />} />
        <Route path="/projects/:projectId/daily-followup/:visitId" element={<ConnectedDailyFollowUp user={user} />} />
        <Route path="/projects/:projectId/notebook" element={<ConnectedProjectNotebook />} />
        <Route path="/projects/:projectId/documents" element={<ConnectedProjectDocuments />} />
        <Route path="/projects/:projectId/issues" element={<ConnectedProjectIssues />} />
        <Route path="/projects/:projectId/visits" element={<ConnectedVisits />} />
        <Route path="/projects/:projectId/observations" element={<ConnectedObservations user={user} />} />
        <Route path="/projects/:projectId/forms" element={<ConnectedFormsCatalog />} />
        <Route path="/projects/:projectId/forms/templates/:templateId/new" element={<ConnectedNewFormSubmission user={user} />} />
        <Route path="/projects/:projectId/forms/submissions/:submissionId" element={<ConnectedEditFormSubmission user={user} />} />
        <Route path="/projects/:projectId/quantities" element={<ConnectedQuantities />} />
        <Route path="/projects/:projectId/costs" element={<ConnectedCostsRedirect />} />
        <Route path="/projects/:projectId/defects" element={<ConnectedDefects />} />
        <Route path="/projects/:projectId/reports" element={<ConnectedReports />} />
        <Route path="/projects/:projectId/archive" element={<ConnectedArchive />} />
        <Route path="*" element={<NotFoundPage connected />} />
      </Routes>
    </AppShell>
  )
}

export function ConnectedApp() {
  const [user, setUser] = useState<Person | null>()
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    const end = () => { setError(''); setUser(null) }
    window.addEventListener('masajid-session-ended', end)
    api<Person>('session', 'GET', undefined, controller.signal).then(
      (person) => { if (!controller.signal.aborted) setUser(person) },
      (err) => { if (!controller.signal.aborted && !(err instanceof ApiError && err.status === 401)) setError(errorMessage(err)) },
    )
    return () => { window.removeEventListener('masajid-session-ended', end); controller.abort() }
  }, [attempt])

  async function logout() {
    try { await api('logout', 'POST', {}); setError(''); setUser(null) }
    catch (err) { if (!(err instanceof ApiError && err.status === 401)) setError(errorMessage(err)) }
  }

  if (user) {
    return (
      <UnsavedChangesProvider>
        <ConnectedWorkspace user={user} onLogout={() => void logout()} />
      </UnsavedChangesProvider>
    )
  }

  return (
    <AppShell connected actions={null}>
      {error && (
        <section className="error-banner" role="alert">
          <p>{error}</p>
          <button className="button-link" type="button" onClick={() => { setError(''); setAttempt(attempt + 1) }}>
            إعادة المحاولة
          </button>
        </section>
      )}
      {user === undefined && !error && <p role="status">جارٍ التحقق من الجلسة…</p>}
      {user === null && <Login onLogin={setUser} />}
    </AppShell>
  )
}
