import { Link, useLocation } from 'react-router'
import type { Project } from '../domain/project'
import { deriveProjectPortalSummary, TOTAL_ENGINEERING_FORMS } from '../domain/projectPortal'
import { Icon } from '../../../shared/components/Icon'
import { formatNumber } from '../../../shared/lib/formatNumber'

export function ProjectCard({
  project,
  manualPercent,
  onOpenQuickCard,
  onDeleteProject,
}: {
  project: Project
  manualPercent?: number | null
  onOpenQuickCard?: (project: Project) => void
  onDeleteProject?: (project: Project) => void
}) {
  const { search } = useLocation()
  const summary = deriveProjectPortalSummary(project, manualPercent)
  const mosqueTitle = project.mosqueName.trim() || project.name
  const trimmedArea = project.area.trim()
  const distinctProjectName =
    project.mosqueName.trim() && project.name.trim() !== project.mosqueName.trim()
      ? project.name.trim()
      : ''

  const completedTemplates =
    project.metrics?.completedTemplatesCount ?? summary.completedFormsCount
  const clampedCompletedForms = Math.min(TOTAL_ENGINEERING_FORMS, Math.max(0, completedTemplates))
  const formsBarPercent =
    clampedCompletedForms > 0
      ? Math.min(100, Math.round((clampedCompletedForms / TOTAL_ENGINEERING_FORMS) * 100))
      : summary.completionPercent

  const supervisorsSummary =
    project.supervisors.length === 0
      ? 'غير مكلّف بعد'
      : project.supervisors.length === 1
        ? project.supervisors[0]!.name
        : `${project.supervisors[0]!.name} +${formatNumber(project.supervisors.length - 1)}`

  return (
    <article className="portal-card bento-mosque-card" aria-labelledby={`card-title-${project.id}`}>
      <div className="bento-mosque-top">
        <div className="bento-mosque-identity">
          <span
            className={`bento-mosque-avatar bento-mosque-avatar--${summary.displayStatus}`}
            aria-hidden="true"
          >
            <Icon name="mosque" />
          </span>
          <div className="bento-mosque-titles">
            <h3 id={`card-title-${project.id}`}>{mosqueTitle}</h3>
            <p className="bento-mosque-sub">
              {trimmedArea && <span className="project-area">{trimmedArea}</span>}
              {trimmedArea && <span aria-hidden="true"> · </span>}
              <span>{summary.stageLabel}</span>
            </p>
            {distinctProjectName && (
              <p className="bento-mosque-project-name">{distinctProjectName}</p>
            )}
          </div>
        </div>

        <span
          className={`bento-pct-badge bento-pct-badge--${summary.displayStatus}`}
          aria-label={`نسبة الإنجاز ${formatNumber(summary.completionPercent)} بالمئة`}
        >
          {formatNumber(summary.completionPercent)}%
        </span>
      </div>

      {/* Forms Progress Bar (N / 41) */}
      <div className="bento-forms-progress">
        <div className="bento-forms-progress-head">
          <span>الاستمارات المنجزة</span>
          <strong dir="ltr">
            {formatNumber(clampedCompletedForms)} / {formatNumber(TOTAL_ENGINEERING_FORMS)}
          </strong>
        </div>
        <div className="bento-progress-track" aria-hidden="true">
          <span
            className={`bento-progress-fill${summary.displayStatus === 'delayed' ? ' is-delayed' : ''}`}
            style={{ width: `${formsBarPercent}%` }}
          />
        </div>
      </div>

      {/* Footer Meta & Actions */}
      <div className="bento-mosque-foot">
        <div className="bento-mosque-meta">
          <span className="bento-mosque-supervisor" title={supervisorsSummary}>
            <Icon name="user" />
            <span>{supervisorsSummary}</span>
          </span>
        </div>

        <div className="bento-mosque-actions">
          {onOpenQuickCard && (
            <button
              type="button"
              className="bento-icon-action-btn"
              onClick={() => onOpenQuickCard(project)}
              aria-label={`بطاقة المسجد السريعة لمشروع ${mosqueTitle}`}
              title="بطاقة المسجد السريعة"
            >
              <Icon name="info" />
            </button>
          )}
          {onDeleteProject && (
            <button
              type="button"
              className="bento-icon-action-btn bento-icon-action-btn--danger"
              onClick={() => onDeleteProject(project)}
              aria-label={`حذف مشروع ${project.name}`}
              title="حذف المشروع"
            >
              <Icon name="trash" />
            </button>
          )}
          <Link
            className="bento-open-pill"
            to={{ pathname: `/projects/${encodeURIComponent(project.id)}`, search }}
            aria-label={`فتح مشروع ${project.name} في ${mosqueTitle}`}
          >
            <span>فتح</span>
            <span aria-hidden="true">←</span>
          </Link>
        </div>
      </div>
    </article>
  )
}
