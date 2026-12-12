import { Link, useLocation } from 'react-router'
import type { Project } from '../domain/project'
import { ProjectTypeBadge } from './ProjectTypeBadge'
import { Icon } from '../../../shared/components/Icon'

export function ProjectCard({ project }: { project: Project }) {
  const { search } = useLocation()
  return (
    <article className="project-card" aria-labelledby={`title-${project.id}`}>
      <div className="card-topline">
        <span className="card-mosque-icon"><Icon name="mosque" /></span>
        <ProjectTypeBadge type={project.type} />
      </div>
      <p className="mosque-name">{project.mosqueName}</p>
      <h3 id={`title-${project.id}`}>{project.name}</h3>
      {project.area.trim() && <p className="project-area"><Icon name="pin" />{project.area}</p>}
      <div className="card-supervisors">
        <span className="field-label">{project.supervisors.length > 1 ? 'المشرفون المسؤولون' : 'المشرف المسؤول'}</span>
        <p><Icon name="user" />{project.supervisors.map((supervisor) => supervisor.name).join('، ')}</p>
      </div>
      <Link className="project-link" to={{ pathname: `/projects/${project.id}`, search }}
        aria-label={`فتح مشروع ${project.name} في ${project.mosqueName}`}>
        فتح المشروع <Icon name="arrow" />
      </Link>
    </article>
  )
}
