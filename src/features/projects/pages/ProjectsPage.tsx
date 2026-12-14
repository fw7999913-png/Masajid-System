import { useEffect, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import type { Project, ProjectView, Supervisor } from '../domain/project'
import { selectProjects } from '../domain/selectProjects'
import { statusLabels } from '../domain/status'
import { ProjectCard } from '../components/ProjectCard'
import { ProjectTypeBadge } from '../components/ProjectTypeBadge'
import { ProjectsTabs } from '../components/ProjectsTabs'
import { ProjectsSummary } from '../components/ProjectsSummary'
import { Icon } from '../../../shared/components/Icon'
import { EmptyState } from '../../../shared/components/EmptyState'
import { formatNumber } from '../../../shared/lib/formatNumber'

type DisplayMode = 'cards' | 'table'

function defaultDisplayMode(connected?: boolean): DisplayMode {
  if (connected && typeof window !== 'undefined' && window.innerWidth >= 1024) {
    return 'table'
  }
  return 'cards'
}

export function ProjectsPage({ projects, supervisor, connected }: {
  projects: readonly Project[]
  connected?: boolean
  supervisor: Supervisor
}) {
  const [searchParams, setSearchParams] = useSearchParams()
  const requestedView = searchParams.get('view')
  const view: ProjectView = requestedView === 'all' || requestedView === 'shared' ? requestedView : 'mine'
  const query = searchParams.get('q') ?? ''
  const manualModeRef = useRef(false)
  const [displayMode, setDisplayMode] = useState<DisplayMode>(() => defaultDisplayMode(connected))

  useEffect(() => {
    if (!connected || typeof window === 'undefined') return
    function onResize() {
      if (!manualModeRef.current) {
        setDisplayMode(window.innerWidth >= 1024 ? 'table' : 'cards')
      }
    }
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [connected])

  function chooseDisplayMode(mode: DisplayMode) {
    manualModeRef.current = true
    setDisplayMode(mode)
  }

  const counts = {
    all: projects.length,
    mine: selectProjects(projects, 'mine', supervisor.id).length,
    shared: selectProjects(projects, 'shared', supervisor.id).length,
  }
  const visibleProjects = selectProjects(projects, view, supervisor.id, query)

  useEffect(() => { document.title = 'المشاريع | مساجد' }, [])

  function updateQuery(value: string) {
    const next = new URLSearchParams(searchParams)
    if (value) next.set('q', value)
    else next.delete('q')
    setSearchParams(next, { replace: true })
  }

  function updateView(value: ProjectView) {
    const next = new URLSearchParams(searchParams)
    next.set('view', value)
    setSearchParams(next)
  }

  return (
    <>
      <section className="page-heading" aria-labelledby="page-title">
        <div>
          <p className="eyebrow"><span />مساحة العمل الميدانية</p>
          <h1 id="page-title">كل مشروع، <span>خطوة نحو العناية.</span></h1>
          <p className="page-intro">تصفّح مشاريع الصيانة والترميم، واطّلع على فريق كل مشروع من مكان واحد.</p>
        </div>
        <div className="persona">
          <span className="persona-icon"><Icon name="user" /></span>
          <span>
            <span className="field-label">تستعرض بصفتك</span>
            <strong>{supervisor.name} {!connected && <small>· معاينة</small>}</strong>
          </span>
        </div>
      </section>

      <ProjectsSummary counts={counts} connected={connected} />

      <section className="projects-section" aria-labelledby="projects-title">
        <div className="section-heading">
          <div>
            <p className="eyebrow">المشاريع</p>
            <h2 id="projects-title">المشاريع الميدانية</h2>
          </div>
          {connected ? (
            <Link className="button-link" to="/projects/new">إنشاء مشروع</Link>
          ) : (
            <span className="section-caption">سجل واحد لكل مشروع مشترك</span>
          )}
        </div>

        <div className="projects-toolbar">
          <ProjectsTabs value={view} counts={counts} onChange={updateView} />
          <div className="projects-toolbar-end">
            <div className="project-search">
              <label htmlFor="project-search">البحث في المشاريع</label>
              <div className="search-input">
                <Icon name="search" />
                <input
                  id="project-search"
                  type="search"
                  placeholder="اسم المسجد، المشروع أو المشرف…"
                  value={query}
                  onChange={(event) => updateQuery(event.target.value)}
                />
              </div>
            </div>

            <div className="view-mode-toggle" role="group" aria-label="طريقة عرض المشاريع">
              <button
                type="button"
                aria-pressed={displayMode === 'cards'}
                onClick={() => chooseDisplayMode('cards')}
              >
                بطاقات
              </button>
              <button
                type="button"
                aria-pressed={displayMode === 'table'}
                onClick={() => chooseDisplayMode('table')}
              >
                جدول مضغوط
              </button>
            </div>
          </div>
        </div>

        <p className="view-description">
          {view === 'mine' && 'المشاريع المستقلة والمشتركة التي تشارك في الإشراف عليها.'}
          {view === 'shared' && 'المشاريع التي تشرف عليها مع مشرفين آخرين.'}
          {view === 'all' && 'جميع المشاريع؛ مشاريع المشرفين الآخرين متاحة للاطلاع فقط.'}
        </p>

        <div role="tabpanel" id="projects-panel" aria-labelledby={`tab-${view}`} tabIndex={0}>
          <p className="results-count" role="status">عدد المشاريع المعروضة: {formatNumber(visibleProjects.length)}</p>
          {visibleProjects.length > 0 ? (
            displayMode === 'cards' ? (
              <div className="projects-grid">
                {visibleProjects.map((project) => <ProjectCard key={project.id} project={project} />)}
              </div>
            ) : (
              <div className="projects-table-wrap">
                <table className="projects-table">
                  <thead>
                    <tr>
                      <th>اسم المشروع</th>
                      <th>المسجد</th>
                      <th>النوع</th>
                      <th>الحالة</th>
                      <th>المشرفون</th>
                      <th>الإجراء</th>
                    </tr>
                  </thead>
                  <tbody>
                    {visibleProjects.map((project) => (
                      <tr key={project.id}>
                        <td><strong>{project.name}</strong></td>
                        <td>{project.mosqueName}</td>
                        <td><ProjectTypeBadge type={project.type} /></td>
                        <td>{project.status ? statusLabels[project.status] : 'تجريبي'}</td>
                        <td>{project.supervisors.map((s) => s.name).join('، ')}</td>
                        <td>
                          <Link
                            className="button-secondary compact-btn"
                            aria-label={`فتح مشروع ${project.name}`}
                            to={{ pathname: `/projects/${encodeURIComponent(project.id)}`, search: searchParams.toString() ? `?${searchParams.toString()}` : '' }}
                          >
                            فتح المشروع
                          </Link>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )
          ) : (
            <EmptyState title={query.trim() ? 'لا توجد مشاريع تطابق بحثك' : 'لا توجد مشاريع في هذا العرض'}>
              <p>
                {query.trim()
                  ? 'جرّب اسم مسجد أو مشروع أو مشرف آخر، أو امسح مربع البحث.'
                  : 'تجمع هذه القائمة مشاريع الصيانة والترميم لمتابعة الزيارات والاستمارات والتكاليف من مكان واحد.'}
              </p>
              {query ? (
                <button className="button-secondary" type="button" onClick={() => updateQuery('')}>مسح البحث</button>
              ) : (
                connected && <Link className="button-link" to="/projects/new">إنشاء مشروع جديد</Link>
              )}
            </EmptyState>
          )}
        </div>
      </section>
      {!connected && <aside className="demo-note"><Icon name="info" /><p><strong>مساحة للتجربة.</strong> الأسماء والمشاريع افتراضية. تتيح هذه النسخة التصفّح فقط.</p></aside>}
    </>
  )
}
