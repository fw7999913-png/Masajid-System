import { Route, Routes } from 'react-router'
import type { ProjectRepository } from '../features/projects/domain/projectRepository'
import { demoProjectRepository } from '../features/projects/data/demoProjectRepository'
import { demoSupervisor } from '../features/projects/data/demoProjects'
import { ProjectsPage } from '../features/projects/pages/ProjectsPage'
import { ProjectPage } from '../features/projects/pages/ProjectPage'
import { AppShell } from './AppShell'
import { NotFoundPage } from '../shared/components/NotFoundPage'

export function App({ repository = demoProjectRepository }: { repository?: ProjectRepository }) {
  return (
    <AppShell>
      <Routes>
        <Route path="/" element={<ProjectsPage repository={repository} supervisor={demoSupervisor} />} />
        <Route path="/projects/:projectId" element={<ProjectPage repository={repository} supervisor={demoSupervisor} />} />
        <Route path="*" element={<NotFoundPage />} />
      </Routes>
    </AppShell>
  )
}
