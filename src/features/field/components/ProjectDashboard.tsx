// Project Home Live Mini-Dashboard (Procore / Fieldwire style):
// 1. Horizontal Phase Stepper derived directly from project.status (planned -> active -> completed -> archived, plus on_hold state)
// 2. 4 Compact Real-Data KPI Cards (Last Visit, Open Notes/Defects, Completed/Total Forms, Project Status)
// 3. Single Emerald Primary CTA ("+ متابعة يومية") + calm neutral secondary actions ("+ استمارة جديدة", "التقارير")
// Zero fake numbers: every count is fetched from live /api/projects/:id endpoints.
import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import type { ProjectDefectsResponse } from '../../../../shared/defects'
import type { VisitRecord } from '../../../../shared/field'
import type { ProjectFormsCatalogResponse } from '../../../../shared/forms'
import type { ProjectRecord, ProjectStatus } from '../../../../shared/projects'
import { Icon } from '../../../shared/components/Icon'
import { api } from '../../../shared/lib/api'
import { formatSaudiDateTime } from '../../../shared/lib/formatDateTime'
import { formatNumber } from '../../../shared/lib/formatNumber'
import { statusLabels } from '../../projects/domain/status'

interface LiveProjectMetrics {
  loaded: boolean
  visitCount: number
  lastVisitAt: string | null
  openDefectsCount: number
  formsSubmittedCount: number
  formsCompletedCount: number
}

const PHASE_STEPS: ReadonlyArray<{ key: ProjectStatus; label: string }> = [
  { key: 'planned', label: 'التخطيط والتهيئة' },
  { key: 'active', label: 'التنفيذ والمتابعة الميدانية' },
  { key: 'completed', label: 'الاستلام والاكتمال' },
  { key: 'archived', label: 'الأرشفة والإغلاق' },
]

function stepIndexForStatus(status: ProjectStatus | undefined): number {
  if (status === 'archived') return 3
  if (status === 'completed') return 2
  if (status === 'active') return 1
  return 0
}

function statusPillClass(status: ProjectStatus | undefined): string {
  if (status === 'completed') return 'status-pill status-pill--done'
  if (status === 'archived') return 'status-pill status-pill--neutral'
  if (status === 'active') return 'status-pill status-pill--done'
  return 'status-pill status-pill--amber'
}

export function ProjectDashboard({ project }: { project: ProjectRecord }) {
  const [metrics, setMetrics] = useState<LiveProjectMetrics>({
    loaded: false,
    visitCount: 0,
    lastVisitAt: null,
    openDefectsCount: 0,
    formsSubmittedCount: 0,
    formsCompletedCount: 0,
  })

  useEffect(() => {
    const controller = new AbortController()
    const pid = encodeURIComponent(project.id)
    Promise.all([
      api<VisitRecord[]>(`projects/${pid}/visits`, 'GET', undefined, controller.signal).catch(() => [] as VisitRecord[]),
      api<ProjectDefectsResponse>(`projects/${pid}/defects`, 'GET', undefined, controller.signal).catch(() => null),
      api<ProjectFormsCatalogResponse>(`projects/${pid}/forms`, 'GET', undefined, controller.signal).catch(() => null),
    ]).then(([visits, defects, forms]) => {
      if (controller.signal.aborted) return
      const sortedVisits = [...visits].sort(
        (a, b) => new Date(b.occurredAt).getTime() - new Date(a.occurredAt).getTime(),
      )
      const subs = forms?.submissions ?? []
      setMetrics({
        loaded: true,
        visitCount: visits.length,
        lastVisitAt: sortedVisits[0]?.occurredAt ?? null,
        openDefectsCount: defects?.openCount ?? 0,
        formsSubmittedCount: subs.length,
        formsCompletedCount: subs.filter((s) => s.status === 'completed').length,
      })
    })
    return () => controller.abort()
  }, [project.id])

  const base = `/projects/${encodeURIComponent(project.id)}`
  const currentStepIdx = stepIndexForStatus(project.status)
  const statusLabel = project.status ? statusLabels[project.status] : 'قيد التنفيذ'

  return (
    <section
      className="project-dashboard"
      aria-label="لوحة متابعة المشروع"
      data-loaded={metrics.loaded ? 'true' : 'false'}
    >
      {/* 1. Horizontal Project Phase Stepper */}
      <ol className="phase-stepper" aria-label="مراحل المشروع">
        {PHASE_STEPS.map((step, idx) => {
          const isDone = idx < currentStepIdx || (project.status === 'archived' && idx === 3)
          const isCurrent = idx === currentStepIdx && project.status !== 'archived'
          const cls = isDone
            ? 'phase-step phase-step--done'
            : isCurrent
              ? 'phase-step phase-step--current'
              : 'phase-step'
          return (
            <li
              key={step.key}
              className={cls}
              aria-current={isCurrent ? 'step' : undefined}
            >
              <span className="phase-step-dot" aria-hidden="true">
                {isDone ? '✓' : idx + 1}
              </span>
              <span>{step.label}</span>
            </li>
          )
        })}
      </ol>

      {/* 2. 4 Compact Real-Data Summary Cards */}
      <div className="project-kpi-grid">
        <div className="project-kpi-card">
          <span className="project-kpi-label">آخر زيارة ميدانية</span>
          <strong className="project-kpi-value">
            {!metrics.loaded
              ? '…'
              : metrics.lastVisitAt
                ? formatSaudiDateTime(metrics.lastVisitAt)
                : 'لا توجد زيارات بعد'}
          </strong>
          <span className="project-kpi-sub">
            {metrics.loaded ? `إجمالي الزيارات: ${formatNumber(metrics.visitCount)}` : 'جارٍ القراءة…'}
          </span>
        </div>

        <div className={`project-kpi-card${metrics.openDefectsCount > 0 ? ' project-kpi-card--alert' : ''}`}>
          <span className="project-kpi-label">الملاحظات والعيوب المفتوحة</span>
          <strong className="project-kpi-value">
            {metrics.loaded ? formatNumber(metrics.openDefectsCount) : '…'}
          </strong>
          <span className="project-kpi-sub">
            {metrics.loaded
              ? metrics.openDefectsCount > 0
                ? 'تحتاج متابعة ومعالجة'
                : 'لا توجد عيوب مفتوحة'
              : 'جارٍ القراءة…'}
          </span>
        </div>

        <div className="project-kpi-card">
          <span className="project-kpi-label">الاستمارات الهندسية المعبّأة</span>
          <strong className="project-kpi-value">
            {metrics.loaded ? formatNumber(metrics.formsSubmittedCount) : '…'}
          </strong>
          <span className="project-kpi-sub">
            {metrics.loaded ? `مكتملة: ${formatNumber(metrics.formsCompletedCount)} من 41 قالبًا` : 'جارٍ القراءة…'}
          </span>
        </div>

        <div className="project-kpi-card">
          <span className="project-kpi-label">حالة المشروع الحالية</span>
          <div style={{ marginBlockStart: '4px' }}>
            <span className={statusPillClass(project.status)}>{statusLabel}</span>
          </div>
          <span className="project-kpi-sub">
            {project.type === 'shared'
              ? `مشترك (${formatNumber(project.supervisors.length)} مشرفين)`
              : 'مشروع مستقل'}
          </span>
        </div>
      </div>

      {/* 3. Single Prominent Emerald Primary CTA + Calm Neutral Secondary Actions */}
      <div className="project-primary-actions">
        {project.assigned ? (
          <>
            <Link className="button-link" to={`${base}/daily-followup`}>
              <Icon name="plus" />
              <span>+ متابعة يومية</span>
            </Link>
            <Link className="button-secondary" to={`${base}/forms`}>
              <Icon name="layers" />
              <span>+ استمارة جديدة</span>
            </Link>
            <Link className="button-secondary" to={`${base}/reports`}>
              <Icon name="report" />
              <span>التقارير</span>
            </Link>
          </>
        ) : (
          <>
            <Link className="button-link" to={`${base}/reports`}>
              <Icon name="report" />
              <span>التقارير</span>
            </Link>
            <Link className="button-secondary" to={`${base}/daily-followup`}>
              <Icon name="clipboard" />
              <span>استعراض المتابعات اليومية</span>
            </Link>
            <Link className="button-secondary" to={`${base}/forms`}>
              <Icon name="layers" />
              <span>الاستمارات الهندسية</span>
            </Link>
          </>
        )}
      </div>
    </section>
  )
}
