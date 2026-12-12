import { useEffect, type ReactNode } from 'react'
import { Link, useLocation } from 'react-router'
import type { Project, Supervisor } from '../domain/project'
import { statusLabels } from '../domain/status'
import { isProjectSupervisor } from '../domain/projectMembership'
import { ProjectTypeBadge } from '../components/ProjectTypeBadge'
import { Icon } from '../../../shared/components/Icon'
import { NotFoundPage } from '../../../shared/components/NotFoundPage'

export function ProjectPage({ project, supervisor, children }: {
  project: Project | undefined
  children?: ReactNode
  supervisor: Supervisor
}) {
  const { search } = useLocation()

  useEffect(() => {
    if (project) document.title = `${project.name} | مساجد`
  }, [project])

  if (!project) return <NotFoundPage project />

  let accessLabel = 'للقراءة فقط · لست مكلّفًا بهذا المشروع'
  if (project.canManage) accessLabel = 'يمكنك إدارة هذا المشروع'
  else if (project.assigned) accessLabel = 'للقراءة فقط · عضو مكلّف بالمشروع'
  else if (project.canManage === undefined && isProjectSupervisor(project, supervisor.id)) {
    accessLabel = 'أنت مشارك في الإشراف · تصفّح تجريبي فقط'
  }

  return (
    <>
      <Link className="back-link" to={{ pathname: '/', search }}><Icon name="arrow" />العودة إلى المشاريع</Link>
      <header className="project-heading">
        <span className="detail-mosque-icon"><Icon name="mosque" /></span>
        <div><p className="eyebrow">{project.mosqueName}</p><h1>{project.name}</h1>{project.area.trim() && <p className="project-area"><Icon name="pin" />{project.area}</p>}</div>
        <ProjectTypeBadge type={project.type} />
      </header>
      <div className="project-detail-grid">
        <section className="detail-panel" aria-labelledby="project-about-title">
          <p className="eyebrow">نظرة عامة</p><h2 id="project-about-title">عن المشروع</h2>
          {project.description && <p className="project-description">{project.description}</p>}
          <dl className="project-facts">
            <div><dt>المسجد</dt><dd>{project.mosqueName}</dd></div>
            <div><dt>نوع المشروع</dt><dd>{project.type === 'shared' ? 'مشترك · سجل واحد لجميع المشرفين' : 'مستقل · بإشراف مشرف واحد'}</dd></div>
            {project.status && <div><dt>حالة المشروع</dt><dd>{statusLabels[project.status]}</dd></div>}
            <div><dt>وضع الاستعراض</dt><dd>{accessLabel}</dd></div>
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
      {children}
      {!project.status && <aside className="demo-note"><Icon name="info" /><p><strong>صفحة مشروع تجريبية.</strong> الزيارات والملاحظات والمهام ليست ضمن هذه المرحلة.</p></aside>}
    </>
  )
}
