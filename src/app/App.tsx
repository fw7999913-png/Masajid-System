import { Route, Routes, useParams } from 'react-router'
import type { ProjectRepository } from '../features/projects/domain/projectRepository'
import { demoProjectRepository } from '../features/projects/data/demoProjectRepository'
import { demoSupervisor } from '../features/projects/data/demoProjects'
import { ProjectsPage } from '../features/projects/pages/ProjectsPage'
import { ProjectPage } from '../features/projects/pages/ProjectPage'
import { AppShell } from './AppShell'
import { NotFoundPage } from '../shared/components/NotFoundPage'

function PreviewDetail({ repository }: { repository: ProjectRepository }) {
  const { projectId } = useParams()
  return <ProjectPage project={repository.findById(projectId ?? '')} supervisor={demoSupervisor} />
}

export function App({ repository = demoProjectRepository }: { repository?: ProjectRepository }) {
  return (
    <AppShell>
      <Routes>
        <Route path="/" element={<ProjectsPage projects={repository.list()} supervisor={demoSupervisor} />} />
        <Route path="/projects/:projectId" element={<PreviewDetail repository={repository} />} />
        <Route path="*" element={<NotFoundPage />} />
      </Routes>
    </AppShell>
  )
}
