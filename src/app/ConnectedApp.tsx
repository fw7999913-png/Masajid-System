import { useEffect, useState } from 'react'
import { Route, Routes, useParams } from 'react-router'
import type { ProjectRecord, FileChoice, Person } from '../../shared/projects'
import { Login } from '../features/auth/Login'
import { ProjectsPage } from '../features/projects/pages/ProjectsPage'
import { ProjectPage } from '../features/projects/pages/ProjectPage'
import { EditProject } from '../features/projects/pages/EditProject'
import { CreateProject } from '../features/projects/pages/CreateProject'
import { RemoteData } from '../shared/components/RemoteData'
import { NotFoundPage } from '../shared/components/NotFoundPage'
import { api, ApiError, errorMessage } from '../shared/lib/api'
import { AppShell } from './AppShell'

function ConnectedDetail({ user }: { user: Person }) {
  const { projectId } = useParams()
  const [revision, setRevision] = useState(0)
  return <RemoteData<ProjectRecord> key={projectId + ':' + revision} path={'projects/' + encodeURIComponent(projectId ?? '')} missing={<NotFoundPage project connected />}>
    {project => <ProjectPage project={project} supervisor={user}>
      {project.canManage && <EditProject project={project} saved={() => setRevision(revision + 1)} />}
    </ProjectPage>}
  </RemoteData>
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
      person => { if (!controller.signal.aborted) setUser(person) },
      err => { if (!controller.signal.aborted && !(err instanceof ApiError && err.status === 401)) setError(errorMessage(err)) },
    )
    return () => { window.removeEventListener('masajid-session-ended', end); controller.abort() }
  }, [attempt])
  async function logout() {
    try { await api('logout', 'POST', {}); setError(''); setUser(null) }
    catch (err) { if (!(err instanceof ApiError && err.status === 401)) setError(errorMessage(err)) }
  }
  return <AppShell connected actions={user && <button className="button-link" onClick={logout}>تسجيل الخروج</button>}>
    {error && <section className="error-banner" role="alert"><p>{error}</p>
      <button className="button-link" type="button" onClick={() => { setError(''); setAttempt(attempt + 1) }}>إعادة المحاولة</button>
    </section>}
    {user === undefined && !error && <p role="status">جارٍ التحقق من الجلسة…</p>}
    {user === null && <Login onLogin={setUser} />}
    {user && <Routes key={user.id}>
      <Route path="/" element={<RemoteData<ProjectRecord[]> path="projects">{projects =>
        <ProjectsPage projects={projects} supervisor={user} connected />}</RemoteData>} />
      <Route path="/projects/new" element={<RemoteData<FileChoice[]> path="project-files">{files =>
        <CreateProject user={user} files={files} />}</RemoteData>} />
      <Route path="/projects/:projectId" element={<ConnectedDetail user={user} />} />
      <Route path="*" element={<NotFoundPage connected />} />
    </Routes>}
  </AppShell>
}
