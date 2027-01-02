import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router'
import type { Project, Supervisor } from '../domain/project'
import {
  computePortalKpis,
  deriveProjectPortalSummary,
  filterPortalProjects,
  TOTAL_ENGINEERING_FORMS,
  type PortalProjectStatus,
  type PortalStatusFilter,
} from '../domain/projectPortal'
import { ProjectCard } from '../components/ProjectCard'
import { QuickMosqueCardModal } from '../components/QuickMosqueCardModal'
import { loadManualProgress, PROGRESS_CHANGED_EVENT } from '../data/projectProgressStore'
import { ConfirmDeleteModal } from '../../../shared/components/ConfirmDeleteModal'
import { Icon } from '../../../shared/components/Icon'
import { EmptyState } from '../../../shared/components/EmptyState'
import { errorMessage } from '../../../shared/lib/api'
import { formatNumber } from '../../../shared/lib/formatNumber'
import { listPendingMineApprovals } from '../../approvals/data/approvalsClient'
import {
  DEMO_TRASH_CHANGED_EVENT,
  demoGetDeletedProjectIds,
  demoPushTrashItem,
  softDeleteEntity,
} from '../../../shared/lib/trashClient'

type DisplayMode = 'table' | 'cards'
type QuickPickMode = null | 'daily-followup' | 'forms'

function parseStatusFilter(raw: string | null): PortalStatusFilter {
  if (raw === 'active' || raw === 'delayed' || raw === 'completed' || raw === 'planned') {
    return raw
  }
  return 'all'
}

export function ProjectsPage({
  projects,
  connected,
  supervisor,
  initialFocus = 'home',
  onProjectsChanged,
}: {
  projects: readonly Project[]
  connected?: boolean
  supervisor: Supervisor
  initialFocus?: 'home' | 'directory'
  onProjectsChanged?: () => void
}) {
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const statusFilter = parseStatusFilter(searchParams.get('status'))
  const query = searchParams.get('q') ?? ''
  const [displayMode, setDisplayMode] = useState<DisplayMode>('cards')
  const [quickCardProject, setQuickCardProject] = useState<Project | null>(null)
  const [quickPickMode, setQuickPickMode] = useState<QuickPickMode>(null)
  const [progressRevision, setProgressRevision] = useState(0)
  const [trashRevision, setTrashRevision] = useState(0)
  const [hiddenProjectIds, setHiddenProjectIds] = useState<string[]>([])
  const [deleteTarget, setDeleteTarget] = useState<Project | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [deleteError, setDeleteError] = useState('')
  const [pendingApprovalsCount, setPendingApprovalsCount] = useState<number>(0)

  const isDirectoryView = initialFocus === 'directory'

  useEffect(() => {
    document.title = isDirectoryView
      ? 'جميع المشاريع | إدارة المشاريع — نظام مساجد'
      : 'إدارة المشاريع | نظام مساجد — جمعية عمارة بيوت الله'
  }, [isDirectoryView])

  useEffect(() => {
    if (isDirectoryView) return
    const controller = new AbortController()
    listPendingMineApprovals(Boolean(connected), controller.signal)
      .then((rows) => {
        if (!controller.signal.aborted) {
          setPendingApprovalsCount(Array.isArray(rows) ? rows.length : 0)
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) setPendingApprovalsCount(0)
      })
    return () => controller.abort()
  }, [connected, isDirectoryView])

  useEffect(() => {
    if (typeof window === 'undefined') return
    const onProgressChange = () => setProgressRevision((r) => r + 1)
    const onTrashChange = () => setTrashRevision((r) => r + 1)
    window.addEventListener(PROGRESS_CHANGED_EVENT, onProgressChange)
    window.addEventListener(DEMO_TRASH_CHANGED_EVENT, onTrashChange)
    return () => {
      window.removeEventListener(PROGRESS_CHANGED_EVENT, onProgressChange)
      window.removeEventListener(DEMO_TRASH_CHANGED_EVENT, onTrashChange)
    }
  }, [])

  const activeProjects = useMemo(() => {
    void trashRevision
    const demoDeleted = connected ? null : demoGetDeletedProjectIds()
    return projects.filter((p) => {
      if (hiddenProjectIds.includes(p.id)) return false
      if (demoDeleted && demoDeleted.has(p.id)) return false
      return true
    })
  }, [projects, connected, hiddenProjectIds, trashRevision])

  const manualOverrides = useMemo(() => {
    void progressRevision
    const map = new Map<string, number>()
    for (const p of activeProjects) {
      const saved = loadManualProgress(p.id)
      if (saved) map.set(p.id, saved.percent)
    }
    return map
  }, [activeProjects, progressRevision])

  const kpis = useMemo(
    () => computePortalKpis(activeProjects, manualOverrides),
    [activeProjects, manualOverrides],
  )
  const visibleProjects = useMemo(
    () => filterPortalProjects(activeProjects, statusFilter, query),
    [activeProjects, statusFilter, query],
  )
  const totalVisitsCount = useMemo(
    () => activeProjects.reduce((sum, p) => sum + (p.metrics?.visitsCount ?? 0), 0),
    [activeProjects],
  )
  const totalCompletedFormsCount = useMemo(
    () =>
      activeProjects.reduce(
        (sum, p) => sum + (p.metrics?.completedFormsCount ?? p.metrics?.completedTemplatesCount ?? 0),
        0,
      ),
    [activeProjects],
  )
  const todayArabicDate = useMemo(() => {
    try {
      return new Intl.DateTimeFormat('ar-SA-u-ca-gregory', {
        timeZone: 'Asia/Riyadh',
        weekday: 'long',
        day: 'numeric',
        month: 'long',
      }).format(new Date())
    } catch {
      return ''
    }
  }, [])

  async function handleConfirmDeleteProject() {
    if (!deleteTarget) return
    setDeleting(true)
    setDeleteError('')
    try {
      if (!connected) {
        demoPushTrashItem({
          entityType: 'project',
          entityId: deleteTarget.id,
          title: deleteTarget.name,
          subtitle: deleteTarget.mosqueName,
          projectId: deleteTarget.id,
          projectName: deleteTarget.name,
        })
        setDeleteTarget(null)
        setDeleting(false)
        return
      }
      await softDeleteEntity('project', deleteTarget.id)
      setHiddenProjectIds((prev) => [...prev, deleteTarget.id])
      setDeleteTarget(null)
      onProjectsChanged?.()
    } catch (err) {
      setDeleteError(errorMessage(err))
    } finally {
      setDeleting(false)
    }
  }

  function updateStatusFilter(nextStatus: PortalStatusFilter) {
    const next = new URLSearchParams(searchParams)
    if (nextStatus === 'all') next.delete('status')
    else next.set('status', nextStatus)
    setSearchParams(next, { replace: true })
  }

  function updateQuery(value: string) {
    const next = new URLSearchParams(searchParams)
    if (value) next.set('q', value)
    else next.delete('q')
    setSearchParams(next, { replace: true })
  }

  function handleQuickActionTarget(target: 'daily-followup' | 'forms') {
    if (activeProjects.length === 1) {
      navigate(`/projects/${encodeURIComponent(activeProjects[0]!.id)}/${target}`)
      return
    }
    setQuickPickMode(target)
  }

  const statusOrder: PortalProjectStatus[] = kpis.hasPlanned
    ? ['active', 'delayed', 'completed', 'planned']
    : ['active', 'delayed', 'completed']

  const statusMeta: Record<PortalProjectStatus, { label: string }> = {
    active: { label: 'نشط' },
    delayed: { label: 'متأخر' },
    completed: { label: 'مكتمل' },
    planned: { label: 'مخطط' },
  }

  return (
    <div className="bento-page bento-projects-home">
      <h1 id="portal-page-title" className="sr-only">
        المشاريع الميدانية
      </h1>

      {/* 0. Automatic Pending Approvals Alert Banner at Top of Home */}
      {!isDirectoryView && pendingApprovalsCount > 0 && (
        <section
          className="appr-home-alert-banner"
          role="region"
          aria-label="تنبيه طلبات اعتماد بانتظار توقيعك"
        >
          <div className="appr-home-alert-start">
            <span className="appr-home-alert-icon" aria-hidden="true">
              <Icon name="bell" />
            </span>
            <div className="appr-home-alert-text">
              <strong>
                لديك {formatNumber(pendingApprovalsCount)}{' '}
                {pendingApprovalsCount === 1 ? 'طلب اعتماد ينتظر توقيعك' : 'طلبات اعتماد تنتظر توقيعك'}
              </strong>
              <span>راجع الوثائق ووقّعها مباشرة من قسم الاعتمادات</span>
            </div>
          </div>
          <Link className="appr-home-alert-cta" to="/projects/approvals">
            <Icon name="pen" />
            <span>مراجعة وتوقيع</span>
          </Link>
        </section>
      )}

      {/* 1. Compact Warm-Cream Welcome Strip */}
      <section className="bento-welcome-compact" aria-labelledby="portal-page-title">
        <div className="bento-welcome-compact-start">
          <strong className="bento-welcome-greeting">مرحبًا {supervisor.name}</strong>
          {todayArabicDate && <span className="bento-welcome-date">{todayArabicDate}</span>}
        </div>

        <div className="bento-welcome-compact-end">
          <div className="bento-inline-counters" aria-label="ملخص سريع">
            <div className="bento-inline-counter">
              <strong>{formatNumber(kpis.total)}</strong>
              <span>مشاريع</span>
            </div>
            <div className="bento-inline-counter">
              <strong>{formatNumber(totalCompletedFormsCount)}</strong>
              <span>استمارة</span>
            </div>
            <div className="bento-inline-counter">
              <strong>{formatNumber(totalVisitsCount)}</strong>
              <span>زيارات</span>
            </div>
          </div>

          {connected && (
            <Link className="bento-new-project-btn" to="/projects/new">
              <Icon name="plus" />
              <span>مشروع جديد</span>
            </Link>
          )}
        </div>
      </section>

      {/* 2. Quick Actions Section (3 Pastel Soft Bento Cards — Approvals card with clear red counter badge) */}
      {!isDirectoryView && (
        <section className="bento-section" aria-label="الإجراءات السريعة">
          <div className="bento-section-head">
            <h2>الإجراءات السريعة</h2>
          </div>

          <div className="bento-quick-grid">
            <button
              type="button"
              className="bento-action-card bento-action-card--mint"
              onClick={() => handleQuickActionTarget('daily-followup')}
            >
              <div className="bento-action-top">
                <span className="bento-action-icon bento-action-icon--mint" aria-hidden="true">
                  <Icon name="camera" />
                </span>
                <span className="bento-action-arrow" aria-hidden="true">
                  <Icon name="arrowUpRight" />
                </span>
              </div>
              <div className="bento-action-body">
                <h3>زيارة ميدانية</h3>
                <p>توثيق الصور والأوسمة</p>
              </div>
            </button>

            <button
              type="button"
              className="bento-action-card bento-action-card--sand"
              onClick={() => handleQuickActionTarget('forms')}
            >
              <div className="bento-action-top">
                <span className="bento-action-icon bento-action-icon--sand" aria-hidden="true">
                  <Icon name="clipboard" />
                </span>
                <span className="bento-action-arrow" aria-hidden="true">
                  <Icon name="arrowUpRight" />
                </span>
              </div>
              <div className="bento-action-body">
                <h3>الاستمارات الـ 41</h3>
                <p>تعديل البنود والطباعة</p>
              </div>
            </button>

            <Link
              to="/projects/approvals"
              className="bento-action-card bento-action-card--sky bento-action-card--span-mobile appr-quick-entry-card"
            >
              <div className="bento-action-top">
                <span className="bento-action-icon bento-action-icon--sky" aria-hidden="true">
                  <Icon name="pen" />
                </span>
                <div className="appr-quick-top-end">
                  {pendingApprovalsCount > 0 && (
                    <span
                      className="appr-red-counter-badge appr-red-counter-badge--circle"
                      aria-label={`${formatNumber(pendingApprovalsCount)} بانتظار توقيعك`}
                    >
                      {formatNumber(pendingApprovalsCount)}
                    </span>
                  )}
                  <span className="bento-action-arrow" aria-hidden="true">
                    <Icon name="arrowUpRight" />
                  </span>
                </div>
              </div>
              <div className="bento-action-body">
                <div className="appr-quick-card-title-row">
                  <h3>قسم الاعتمادات</h3>
                  {pendingApprovalsCount > 0 && (
                    <span className="appr-red-counter-badge">
                      {formatNumber(pendingApprovalsCount)} بانتظار توقيعك
                    </span>
                  )}
                </div>
                <p>
                  {pendingApprovalsCount > 0
                    ? 'افتح قائمة الطلبات المعلّقة والتوقيع المباشر'
                    : 'التوقيع والاعتماد المباشر على الوثائق'}
                </p>
              </div>
            </Link>
          </div>
        </section>
      )}

      {/* 3. Active Projects List (Restored to Home View) & All Field Projects (/projects) */}
      <section
        id="active-projects-section"
        className="bento-section bento-projects-section"
        aria-label={isDirectoryView ? 'جميع المشاريع الميدانية' : 'المشاريع النشطة'}
      >
        <div className="bento-section-head">
          <h2>{isDirectoryView ? 'جميع المشاريع الميدانية' : 'المشاريع النشطة'}</h2>
          {isDirectoryView ? (
            <Link className="bento-view-all-link" to="/">
              <span>العودة للرئيسية</span>
            </Link>
          ) : (
            <Link className="bento-view-all-link" to="/projects">
              <span>عرض الكل</span>
              <span aria-hidden="true">←</span>
            </Link>
          )}
        </div>

        {/* Clean Filter, Search & View Toggle Toolbar */}
        <div className="bento-directory-toolbar">
          <div className="portal-filter-pills" role="group" aria-label="تصفية حسب حالة المشروع">
            <button
              type="button"
              className={`portal-filter-pill${statusFilter === 'all' ? ' is-active' : ''}`}
              aria-pressed={statusFilter === 'all'}
              onClick={() => updateStatusFilter('all')}
            >
              <span>الكل</span>
              <span className="portal-filter-count">{formatNumber(kpis.total)}</span>
            </button>

            {statusOrder.map((st) => (
              <button
                key={st}
                type="button"
                className={`portal-filter-pill${statusFilter === st ? ' is-active' : ''}`}
                aria-pressed={statusFilter === st}
                onClick={() => updateStatusFilter(st)}
              >
                <span>{statusMeta[st].label}</span>
                <span className="portal-filter-count">{formatNumber(kpis.counts[st])}</span>
              </button>
            ))}
          </div>

          <div className="portal-toolbar-controls">
            <div className="portal-search-box">
              <Icon name="search" />
              <input
                id="portal-project-search"
                type="search"
                aria-label="بحث سريع في المشاريع"
                placeholder="بحث سريع..."
                value={query}
                onChange={(event) => updateQuery(event.target.value)}
              />
            </div>

            <div className="portal-view-toggle" role="group" aria-label="طريقة عرض المشاريع">
              <button
                type="button"
                className={displayMode === 'cards' ? 'is-active' : undefined}
                aria-pressed={displayMode === 'cards'}
                onClick={() => setDisplayMode('cards')}
              >
                بطاقات
              </button>
              <button
                type="button"
                className={displayMode === 'table' ? 'is-active' : undefined}
                aria-pressed={displayMode === 'table'}
                onClick={() => setDisplayMode('table')}
              >
                جدول
              </button>
            </div>
          </div>
        </div>

        {visibleProjects.length > 0 ? (
          displayMode === 'table' ? (
            <div className="bento-table-wrap">
              <div className="portal-table-scroll">
                <table className="portal-table">
                  <thead>
                    <tr>
                      <th>المسجد والحي</th>
                      <th>المرحلة الإنشائية</th>
                      <th>الإنجاز</th>
                      <th>الاستمارات</th>
                      <th>الحالة</th>
                      <th>إجراء</th>
                    </tr>
                  </thead>
                  <tbody>
                    {visibleProjects.map((project) => {
                      const summary = deriveProjectPortalSummary(
                        project,
                        manualOverrides.get(project.id) ?? null,
                      )
                      const mosqueTitle = project.mosqueName.trim() || project.name
                      const trimmedArea = project.area.trim()
                      const distinctName =
                        project.mosqueName.trim() && project.name.trim() !== project.mosqueName.trim()
                          ? project.name.trim()
                          : ''
                      const completedForms = Math.min(
                        TOTAL_ENGINEERING_FORMS,
                        project.metrics?.completedTemplatesCount ?? summary.completedFormsCount,
                      )

                      return (
                        <tr key={project.id}>
                          <td>
                            <div className="portal-mosque-cell">
                              <span
                                className={`portal-mosque-icon portal-mosque-icon--${summary.displayStatus}`}
                                aria-hidden="true"
                              >
                                <Icon name="mosque" />
                              </span>
                              <div className="portal-mosque-titles">
                                <strong>{mosqueTitle}</strong>
                                {(trimmedArea || distinctName) && (
                                  <span>
                                    {trimmedArea && <span className="project-area">{trimmedArea}</span>}
                                    {trimmedArea && distinctName ? ' • ' : ''}
                                    {distinctName}
                                  </span>
                                )}
                              </div>
                            </div>
                          </td>
                          <td>
                            <div className="portal-stage-block" title={summary.stageLabel}>
                              <div className="portal-stage-bars portal-stage-bars--six" aria-hidden="true">
                                {[1, 2, 3, 4, 5, 6].map((step) => (
                                  <span
                                    key={step}
                                    className={`portal-stage-bar${step <= summary.stageBars ? ' is-filled' : ''}`}
                                  />
                                ))}
                              </div>
                              <span className="portal-stage-label">{summary.stageShortLabel}</span>
                            </div>
                          </td>
                          <td>
                            <div className="portal-progress-cell">
                              <span className="portal-progress-pct">
                                {formatNumber(summary.completionPercent)}%
                              </span>
                              <div className="portal-progress-track" aria-hidden="true">
                                <span
                                  className={`portal-progress-fill${summary.displayStatus === 'delayed' ? ' is-delayed' : ''}`}
                                  style={{ width: `${summary.completionPercent}%` }}
                                />
                              </div>
                            </div>
                          </td>
                          <td>
                            <span className="portal-metric-chip" dir="ltr">
                              {formatNumber(completedForms)} / {formatNumber(TOTAL_ENGINEERING_FORMS)}
                            </span>
                          </td>
                          <td>
                            <span className={`portal-status-badge portal-status-badge--${summary.displayStatus}`}>
                              {summary.displayStatus === 'delayed' ? (
                                <Icon name="alert" />
                              ) : (
                                <Icon name="check" />
                              )}
                              <span>{summary.statusLabel}</span>
                            </span>
                          </td>
                          <td>
                            <div className="portal-row-actions">
                              <button
                                type="button"
                                className="bento-icon-action-btn"
                                onClick={() => setQuickCardProject(project)}
                                aria-label={`بطاقة المسجد السريعة لمشروع ${mosqueTitle}`}
                                title="بطاقة المسجد السريعة"
                              >
                                <Icon name="info" />
                              </button>
                              <button
                                type="button"
                                className="bento-icon-action-btn bento-icon-action-btn--danger"
                                onClick={() => {
                                  setDeleteError('')
                                  setDeleteTarget(project)
                                }}
                                aria-label={`حذف مشروع ${project.name}`}
                                title="حذف المشروع"
                              >
                                <Icon name="trash" />
                              </button>
                              <Link
                                className="bento-open-pill"
                                aria-label={`فتح مشروع ${project.name}`}
                                to={{
                                  pathname: `/projects/${encodeURIComponent(project.id)}`,
                                  search: searchParams.toString() ? `?${searchParams.toString()}` : '',
                                }}
                              >
                                <span>فتح</span>
                                <span aria-hidden="true">←</span>
                              </Link>
                            </div>
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          ) : (
            <div
              className={`bento-mosques-grid${!isDirectoryView ? ' bento-mosques-grid--carousel-mobile' : ''}`}
            >
              {visibleProjects.map((project) => (
                <ProjectCard
                  key={project.id}
                  project={project}
                  manualPercent={manualOverrides.get(project.id) ?? null}
                  onOpenQuickCard={setQuickCardProject}
                  onDeleteProject={(p) => {
                    setDeleteError('')
                    setDeleteTarget(p)
                  }}
                />
              ))}
            </div>
          )
        ) : (
          <div className="bento-empty-wrap">
            <EmptyState
              title={
                query.trim() || statusFilter !== 'all'
                  ? 'لا توجد مشاريع مطابقة للتصفية'
                  : 'لا توجد مشاريع مسجلة بعد'
              }
            >
              <p>
                {query.trim() || statusFilter !== 'all'
                  ? 'جرّب تعديل عبارة البحث أو إعادة ضبط حالة التصفية لعرض جميع المشاريع.'
                  : 'ابدأ بإضافة أول مشروع ميداني لمتابعة الزيارات والاستمارات والملاحظات.'}
              </p>
              {query.trim() || statusFilter !== 'all' ? (
                <button
                  className="button-secondary"
                  type="button"
                  onClick={() => {
                    const next = new URLSearchParams(searchParams)
                    next.delete('q')
                    next.delete('status')
                    setSearchParams(next, { replace: true })
                  }}
                >
                  إعادة ضبط التصفية
                </button>
              ) : (
                connected && (
                  <Link className="bento-new-project-btn" to="/projects/new">
                    + مشروع جديد
                  </Link>
                )
              )}
            </EmptyState>
          </div>
        )}
      </section>

      {!connected && (
        <aside className="demo-note">
          <Icon name="info" />
          <p>
            <strong>مساحة للتجربة.</strong> الأسماء والمشاريع افتراضية. تتيح هذه النسخة التصفّح فقط.
          </p>
        </aside>
      )}

      {/* Lightweight Mosque Picker Modal for Quick Actions (Visit / Forms) */}
      {quickPickMode && (
        <div
          className="quick-action-sheet-backdrop no-print"
          role="dialog"
          aria-modal="true"
          aria-label="اختيار المسجد"
          onClick={() => setQuickPickMode(null)}
        >
          <div className="quick-action-sheet" onClick={(e) => e.stopPropagation()}>
            <div className="quick-action-sheet-handle" aria-hidden="true" />
            <div className="quick-action-sheet-head">
              <h2>
                {quickPickMode === 'daily-followup'
                  ? 'اختر المسجد لتسجيل الزيارة الميدانية'
                  : 'اختر المسجد لفتح الاستمارات الـ 41'}
              </h2>
              <button
                type="button"
                className="quick-action-sheet-close"
                aria-label="إغلاق"
                onClick={() => setQuickPickMode(null)}
              >
                <Icon name="close" />
              </button>
            </div>

            {activeProjects.length === 0 ? (
              <p className="quick-action-sheet-empty">
                لا توجد مشاريع مسجّلة حاليًا. يمكنك إضافة مشروع جديد أولًا.
              </p>
            ) : (
              <div className="quick-action-sheet-projects">
                {activeProjects.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    className="quick-action-sheet-project-btn"
                    onClick={() => {
                      const target = quickPickMode
                      setQuickPickMode(null)
                      navigate(`/projects/${encodeURIComponent(p.id)}/${target}`)
                    }}
                  >
                    <span className="bento-action-icon bento-action-icon--mint" aria-hidden="true">
                      <Icon name="mosque" />
                    </span>
                    <span className="quick-action-sheet-text">
                      <strong>{p.mosqueName || p.name}</strong>
                      <span>{p.area ? `${p.area} • ` : ''}{p.name}</span>
                    </span>
                    <Icon name="chevronLeft" className="quick-action-sheet-caret" />
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {quickCardProject && (
        <QuickMosqueCardModal
          project={quickCardProject}
          onClose={() => setQuickCardProject(null)}
        />
      )}

      <ConfirmDeleteModal
        open={deleteTarget !== null}
        itemName={deleteTarget?.name ?? ''}
        itemContext={deleteTarget?.mosqueName ? `المسجد: ${deleteTarget.mosqueName}` : undefined}
        requireCheckbox
        busy={deleting}
        error={deleteError}
        onConfirm={handleConfirmDeleteProject}
        onCancel={() => {
          setDeleteTarget(null)
          setDeleteError('')
        }}
      />
    </div>
  )
}
