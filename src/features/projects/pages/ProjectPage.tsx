import { useEffect } from 'react'
import { Link, useLocation, useParams } from 'react-router'
import type { Supervisor } from '../domain/project'
import type { ProjectRepository } from '../domain/projectRepository'
import { isProjectSupervisor } from '../domain/projectMembership'
import { ProjectTypeBadge } from '../components/ProjectTypeBadge'
import { Icon } from '../../../shared/components/Icon'
import { NotFoundPage } from '../../../shared/components/NotFoundPage'

export function ProjectPage({ repository, supervisor }: {
  repository: ProjectRepository
  supervisor: Supervisor
}) {
  const { projectId } = useParams()
  const { search } = useLocation()
  const project = repository.findById(projectId ?? '')

  useEffect(() => {
    if (project) document.title = `${project.name} | مساجد`
  }, [project])

  if (!project) return <NotFoundPage project />

  return (
    <>
      <Link className="back-link" to={{ pathname: '/', search }}><Icon name="arrow" />العودة إلى المشاريع</Link>
      <header className="project-heading">
        <span className="detail-mosque-icon"><Icon name="mosque" /></span>
        <div><p className="eyebrow">{project.mosqueName}</p><h1>{project.name}</h1><p className="project-area"><Icon name="pin" />{project.area}</p></div>
        <ProjectTypeBadge type={project.type} />
      </header>
      <div className="project-detail-grid">
        <section className="detail-panel" aria-labelledby="project-about-title">
          <p className="eyebrow">نظرة عامة</p><h2 id="project-about-title">عن المشروع</h2>
          <p className="project-description">{project.description}</p>
          <dl className="project-facts">
            <div><dt>المسجد</dt><dd>{project.mosqueName}</dd></div>
            <div><dt>نوع المشروع</dt><dd>{project.type === 'shared' ? 'مشترك · سجل واحد لجميع المشرفين' : 'مستقل · بإشراف مشرف واحد'}</dd></div>
            <div><dt>وضع الاستعراض</dt><dd>{isProjectSupervisor(project, supervisor.id) ? 'أنت مشارك في الإشراف · تصفّح تجريبي فقط' : 'للقراءة فقط · لست مكلّفًا بهذا المشروع'}</dd></div>
          </dl>
        </section>
        <section className="detail-panel supervisors-panel" aria-labelledby="supervisors-title">
          <span className="summary-icon"><Icon name="people" /></span><h2 id="supervisors-title">الإشراف على المشروع</h2>
          <ul className="supervisor-list">{project.supervisors.map((person) => <li key={person.id}><Icon name="user" />
            <span><strong>{person.name}</strong><span className="field-label">مشرف مسؤول{person.id === supervisor.id ? ' · أنت' : ''}</span></span>
          </li>)}</ul>
          {project.type === 'shared' && <p className="shared-explanation">مشروع واحد يظهر للمشرفين المشاركين دون تكرار سجله.</p>}
        </section>
      </div>
      <aside className="demo-note"><Icon name="info" /><p><strong>صفحة مشروع تجريبية.</strong> الزيارات والملاحظات والمهام ليست ضمن هذه المرحلة.</p></aside>
    </>
  )
}
