import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import type { Project, Supervisor } from '../domain/project'
import {
  computePortalKpis,
  deriveProjectPortalSummary,
  filterPortalProjects,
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
import {
  DEMO_TRASH_CHANGED_EVENT,
  demoGetDeletedProjectIds,
  demoPushTrashItem,
  softDeleteEntity,
} from '../../../shared/lib/trashClient'

type DisplayMode = 'table' | 'cards'

function defaultDisplayMode(): DisplayMode {
  if (typeof window !== 'undefined' && window.innerWidth >= 1024) {
    return 'table'
  }
  return 'cards'
}

function parseStatusFilter(raw: string | null): PortalStatusFilter {
  if (raw === 'active' || raw === 'delayed' || raw === 'completed' || raw === 'planned') {
    return raw
  }
  return 'all'
}

export function ProjectsPage({
  projects,
  connected,
  onProjectsChanged,
}: {
  projects: readonly Project[]
  connected?: boolean
  supervisor: Supervisor
  onProjectsChanged?: () => void
}) {
  const [searchParams, setSearchParams] = useSearchParams()
  const statusFilter = parseStatusFilter(searchParams.get('status'))
  const query = searchParams.get('q') ?? ''
  const manualModeRef = useRef(false)
  const [displayMode, setDisplayMode] = useState<DisplayMode>(() => defaultDisplayMode())
  const [quickCardProject, setQuickCardProject] = useState<Project | null>(null)
  const [progressRevision, setProgressRevision] = useState(0)
  const [trashRevision, setTrashRevision] = useState(0)
  const [hiddenProjectIds, setHiddenProjectIds] = useState<string[]>([])
  const [deleteTarget, setDeleteTarget] = useState<Project | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [deleteError, setDeleteError] = useState('')

  useEffect(() => {
    document.title = 'المشاريع الميدانية | بوابة الجمعية — نظام مساجد'
  }, [])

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

  useEffect(() => {
    if (typeof window === 'undefined') return
    function onResize() {
      if (!manualModeRef.current) {
        setDisplayMode(window.innerWidth >= 1024 ? 'table' : 'cards')
      }
    }
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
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

  const kpis = useMemo(() => computePortalKpis(activeProjects, manualOverrides), [activeProjects, manualOverrides])
  const visibleProjects = useMemo(
    () => filterPortalProjects(activeProjects, statusFilter, query),
    [activeProjects, statusFilter, query],
  )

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

  function chooseDisplayMode(mode: DisplayMode) {
    manualModeRef.current = true
    setDisplayMode(mode)
  }

  function updateStatusFilter(nextStatus: PortalStatusFilter) {
    const next = new URLSearchParams(searchParams)
    if (nextStatus === 'all') next.delete('status')
    else next.set('status', nextStatus)
    setSearchParams(next, { replace: true })
  }

  function toggleStatusFilter(target: PortalProjectStatus) {
    updateStatusFilter(statusFilter === target ? 'all' : target)
  }

  function updateQuery(value: string) {
    const next = new URLSearchParams(searchParams)
    if (value) next.set('q', value)
    else next.delete('q')
    setSearchParams(next, { replace: true })
  }

  const statusOrder: PortalProjectStatus[] = kpis.hasPlanned
    ? ['active', 'delayed', 'completed', 'planned']
    : ['active', 'delayed', 'completed']

  const statusMeta: Record<PortalProjectStatus, { label: string; dotClass: string; segClass: string }> = {
    active: { label: 'نشط', dotClass: 'is-active', segClass: 'is-active' },
    delayed: { label: 'متأخر', dotClass: 'is-delayed', segClass: 'is-delayed' },
    completed: { label: 'مكتمل', dotClass: 'is-completed', segClass: 'is-completed' },
    planned: { label: 'مخطط', dotClass: 'is-planned', segClass: 'is-planned' },
  }

  // SVG ring geometry for average completion KPI card
  const ringRadius = 22
  const ringCircumference = 2 * Math.PI * ringRadius
  const ringDashOffset = ringCircumference * (1 - kpis.avgCompletionPercent / 100)

  return (
    <div className="portal-page">
      {/* 1. Compact Single-Row Page Header Strip matching Reference Image 1 */}
      <section className="portal-header-strip" aria-labelledby="portal-page-title">
        <div className="portal-header-inner">
          <div className="portal-header-titles">
            <p className="portal-breadcrumb">
              <span>نظام مساجد</span>
              <span aria-hidden="true">/</span>
              <span>بوابة الجمعية</span>
            </p>
            <h1 id="portal-page-title">المشاريع الميدانية</h1>
          </div>

          <div className="portal-header-actions">
            <Link className="portal-secondary-btn" to="/lessons">
              <span>📌 بنك الدروس المستفادة</span>
            </Link>
            <Link className="portal-secondary-btn" to="/notebook">
              <span>📝 الكشكول العام</span>
            </Link>
            <Link className="portal-secondary-btn" to="/trash">
              <span>🗑️ سلة المحذوفات</span>
            </Link>
            {connected && (
              <Link className="portal-new-project-btn" to="/projects/new">
                <Icon name="plus" />
                <span>مشروع جديد</span>
              </Link>
            )}
          </div>
        </div>
      </section>

      <div className="portal-body-container">
        {/* 2. Three Compact KPI Cards (Total, In Progress + SVG Ring, Overdue Notes Rose Card) */}
        <section className="portal-kpi-grid" aria-label="ملخص مؤشرات المشاريع">
          {/* KPI 1: Total Projects + Segmented Distribution Bar */}
          <article className="portal-kpi-card">
            <div className="portal-kpi-top">
              <div className="portal-kpi-text">
                <span className="portal-kpi-label">إجمالي المشاريع</span>
                <strong className="portal-kpi-value">{formatNumber(kpis.total)}</strong>
              </div>
              <span className="portal-kpi-icon portal-kpi-icon--emerald" aria-hidden="true">
                <Icon name="mosque" />
              </span>
            </div>

            <div className="portal-kpi-dist-bar" aria-hidden="true">
              {kpis.total === 0 ? (
                <span className="portal-dist-seg is-empty" style={{ flex: 1 }} />
              ) : (
                statusOrder
                  .filter((st) => kpis.counts[st] > 0)
                  .map((st) => (
                    <span
                      key={st}
                      className={`portal-dist-seg ${statusMeta[st].segClass}`}
                      style={{ flex: kpis.counts[st] }}
                    />
                  ))
              )}
            </div>
          </article>

          {/* KPI 2: In Progress + SVG Circular Completion Ring */}
          <article className="portal-kpi-card">
            <div className="portal-kpi-top">
              <div className="portal-kpi-text">
                <span className="portal-kpi-label">قيد التنفيذ</span>
                <strong className="portal-kpi-value">{formatNumber(kpis.inProgressCount)}</strong>
                <span className="portal-kpi-sub">متوسط الإنجاز</span>
              </div>

              <div
                className="portal-ring-wrap"
                role="img"
                aria-label={`متوسط الإنجاز ${formatNumber(kpis.avgCompletionPercent)} بالمئة`}
              >
                <svg viewBox="0 0 56 56" width="56" height="56" className="portal-ring-svg">
                  <circle
                    cx="28"
                    cy="28"
                    r={ringRadius}
                    className="portal-ring-track"
                  />
                  <circle
                    cx="28"
                    cy="28"
                    r={ringRadius}
                    className="portal-ring-fill"
                    strokeDasharray={ringCircumference}
                    strokeDashoffset={ringDashOffset}
                  />
                </svg>
                <span className="portal-ring-label">{formatNumber(kpis.avgCompletionPercent)}%</span>
              </div>
            </div>
          </article>

          {/* KPI 3: Overdue Notes (Soft Rose Alert Card) */}
          <article className="portal-kpi-card portal-kpi-card--alert">
            <div className="portal-kpi-top">
              <div className="portal-kpi-text">
                <span className="portal-kpi-label portal-kpi-label--alert">
                  <span className="portal-alert-dot" aria-hidden="true" />
                  <span>ملاحظات متأخرة</span>
                </span>
                <strong className="portal-kpi-value portal-kpi-value--alert">
                  {formatNumber(kpis.overdueNotesCount)}
                </strong>
                <span className="portal-kpi-sub portal-kpi-sub--alert">أولوية عاجلة</span>
              </div>
              <span className="portal-kpi-icon portal-kpi-icon--alert" aria-hidden="true">
                <Icon name="alert" />
              </span>
            </div>
          </article>
        </section>

        {/* 3. Interactive Project Health Status Strip */}
        <section className="portal-health-card" aria-label="نظرة فورية على حالة المشاريع">
          <div className="portal-health-head">
            <h2>نظرة فورية على حالة المشاريع (اضغط على أي لون للتصفية)</h2>
            <div className="portal-health-legend" role="group" aria-label="مفاتيح حالات المشاريع">
              {statusOrder.map((st) => {
                const isSelected = statusFilter === st
                return (
                  <button
                    key={st}
                    type="button"
                    className={`portal-legend-btn${isSelected ? ' is-selected' : ''}`}
                    aria-pressed={isSelected}
                    onClick={() => toggleStatusFilter(st)}
                  >
                    <span className={`portal-legend-dot ${statusMeta[st].dotClass}`} aria-hidden="true" />
                    <span>{statusMeta[st].label} ({formatNumber(kpis.counts[st])})</span>
                  </button>
                )
              })}
            </div>
          </div>

          <div className="portal-health-bar" role="group" aria-label="تصفية حسب شريط الحالة">
            {kpis.total === 0 ? (
              <span className="portal-health-seg is-empty" style={{ flex: 1 }} />
            ) : (
              statusOrder
                .filter((st) => kpis.counts[st] > 0)
                .map((st) => {
                  const isSelected = statusFilter === st
                  const isDimmed = statusFilter !== 'all' && !isSelected
                  return (
                    <button
                      key={st}
                      type="button"
                      className={`portal-health-seg ${statusMeta[st].segClass}${isSelected ? ' is-selected' : ''}${isDimmed ? ' is-dimmed' : ''}`}
                      style={{ flex: kpis.counts[st] }}
                      aria-label={`تصفية حسب ${statusMeta[st].label} (${formatNumber(kpis.counts[st])})`}
                      aria-pressed={isSelected}
                      onClick={() => toggleStatusFilter(st)}
                    />
                  )
                })
            )}
          </div>
        </section>

        {/* 4. Projects Table / Cards Panel */}
        <section className="portal-table-panel" aria-label="قائمة المشاريع الميدانية">
          <div className="portal-table-toolbar">
            {/* Status Filter Pills */}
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

            {/* Search + View Toggle */}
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
                  className={displayMode === 'table' ? 'is-active' : undefined}
                  aria-pressed={displayMode === 'table'}
                  onClick={() => chooseDisplayMode('table')}
                >
                  جدول
                </button>
                <button
                  type="button"
                  className={displayMode === 'cards' ? 'is-active' : undefined}
                  aria-pressed={displayMode === 'cards'}
                  onClick={() => chooseDisplayMode('cards')}
                >
                  بطاقات
                </button>
              </div>
            </div>
          </div>

          {visibleProjects.length > 0 ? (
            displayMode === 'table' ? (
              <div className="portal-table-scroll">
                <table className="portal-table">
                  <thead>
                    <tr>
                      <th>المسجد والحي</th>
                      <th>المرحلة الإنشائية</th>
                      <th>الإنجاز</th>
                      <th>مؤشرات سريعة</th>
                      <th>الحالة</th>
                      <th>إجراء</th>
                    </tr>
                  </thead>
                  <tbody>
                    {visibleProjects.map((project) => {
                      const summary = deriveProjectPortalSummary(project, manualOverrides.get(project.id) ?? null)
                      const mosqueTitle = project.mosqueName.trim() || project.name
                      const subtitleParts = [
                        project.area.trim(),
                        project.mosqueName.trim() ? project.name.trim() : '',
                      ].filter(Boolean)

                      return (
                        <tr key={project.id}>
                          {/* 1. Mosque & District */}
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
                                {subtitleParts.length > 0 && <span>{subtitleParts.join(' • ')}</span>}
                              </div>
                            </div>
                          </td>

                          {/* 2. Construction Stage (6 compact bars + short label) */}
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

                          {/* 3. Completion Percentage + Progress Bar */}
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

                          {/* 4. Quick Metrics (Photos, Open Notes/Defects, Completed Forms) */}
                          <td>
                            <div className="portal-table-metrics">
                              <span className="portal-metric-chip" title="الصور المرفقة">
                                <Icon name="camera" />
                                <span>{formatNumber(summary.photosCount)}</span>
                              </span>
                              <span
                                className={`portal-metric-chip${summary.openObservationsCount > 0 ? ' is-alert' : ''}`}
                                title="الملاحظات والعيوب المفتوحة"
                              >
                                <Icon name="alert" />
                                <span>{formatNumber(summary.openObservationsCount)}</span>
                              </span>
                              <span className="portal-metric-chip" title="الاستمارات المكتملة">
                                <Icon name="report" />
                                <span>{formatNumber(summary.completedFormsCount)}</span>
                              </span>
                            </div>
                          </td>

                          {/* 5. Status Pill */}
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

                          {/* 6. Actions (Quick Mosque Card Pill + Open) */}
                          <td>
                            <div className="portal-row-actions">
                              <button
                                type="button"
                                className="portal-quick-card-btn"
                                onClick={() => setQuickCardProject(project)}
                                aria-label={`بطاقة المسجد السريعة لمشروع ${mosqueTitle}`}
                              >
                                <Icon name="info" />
                                <span>بطاقة المسجد السريعة</span>
                              </button>

                              <button
                                type="button"
                                className="soft-delete-btn"
                                onClick={() => {
                                  setDeleteError('')
                                  setDeleteTarget(project)
                                }}
                                aria-label={`حذف مشروع ${project.name}`}
                                title="حذف المشروع"
                              >
                                🗑️
                              </button>

                              <Link
                                className="portal-open-btn"
                                aria-label={`فتح مشروع ${project.name}`}
                                to={{
                                  pathname: `/projects/${encodeURIComponent(project.id)}`,
                                  search: searchParams.toString() ? `?${searchParams.toString()}` : '',
                                }}
                              >
                                <span>فتح</span>
                                <span className="portal-open-arrow" aria-hidden="true">←</span>
                              </Link>
                            </div>
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="portal-cards-grid">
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
            <div className="portal-empty-wrap">
              <EmptyState title={query.trim() || statusFilter !== 'all' ? 'لا توجد مشاريع مطابقة للتصفية' : 'لا توجد مشاريع مسجلة بعد'}>
                <p>
                  {query.trim() || statusFilter !== 'all'
                    ? 'جرّب تعديل عبارة البحث أو إعادة ضبط حالة التصفية لعرض جميع المشاريع.'
                    : 'ابدأ بإضافة أول مشروع ميداني لمتابعة الزيارات والاستمارات والملاحظات من بوابة الجمعية.'}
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
                  connected && <Link className="portal-new-project-btn" to="/projects/new">+ مشروع جديد</Link>
                )}
              </EmptyState>
            </div>
          )}
        </section>

        {!connected && (
          <aside className="demo-note">
            <Icon name="info" />
            <p><strong>مساحة للتجربة.</strong> الأسماء والمشاريع افتراضية. تتيح هذه النسخة التصفّح فقط.</p>
          </aside>
        )}
      </div>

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
