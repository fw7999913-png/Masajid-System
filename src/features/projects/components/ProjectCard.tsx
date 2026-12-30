import { Link, useLocation } from 'react-router'
import type { Project } from '../domain/project'
import { deriveProjectPortalSummary, TOTAL_ENGINEERING_FORMS } from '../domain/projectPortal'
import { Icon } from '../../../shared/components/Icon'
import { formatNumber } from '../../../shared/lib/formatNumber'

function initialOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return 'م'
  const meaningful = parts.length >= 2 && parts[0]!.length <= 2 ? parts[1]! : parts[0]!
  return meaningful.charAt(0) || 'م'
}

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

  const visibleSupervisors = project.supervisors.slice(0, 2)
  const extraSupervisors = Math.max(0, project.supervisors.length - visibleSupervisors.length)
  const supervisorsTitle = project.supervisors.map((s) => s.name).join('، ') || 'غير مكلّف بعد'

  return (
    <article className="portal-card bento-mosque-card" aria-labelledby={`card-title-${project.id}`}>
      {/* Top Row: Mosque Title + Area/Stage on Right, Soft Mint % Badge on Left (no extra icon box) */}
      <div className="bento-mosque-top">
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

      {/* Footer: Overlapping Supervisor Initials + Quiet Open/Action Controls */}
      <div className="bento-mosque-foot">
        <div className="bento-supervisor-stack" title={supervisorsTitle}>
          {visibleSupervisors.length > 0 ? (
            <>
              {visibleSupervisors.map((sup, idx) => (
                <span
                  key={sup.id}
                  className={`bento-sup-circle${idx === 1 ? ' bento-sup-circle--alt' : ''}`}
                  aria-hidden="true"
                >
                  {initialOf(sup.name)}
                </span>
              ))}
              {extraSupervisors > 0 && (
                <span className="bento-sup-circle bento-sup-circle--extra" aria-hidden="true">
                  +{formatNumber(extraSupervisors)}
                </span>
              )}
            </>
          ) : (
            <span className="bento-sup-empty">بلا مشرف</span>
          )}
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
