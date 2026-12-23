import { Link, useLocation } from 'react-router'
import type { Project } from '../domain/project'
import { deriveProjectPortalSummary } from '../domain/projectPortal'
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
  const subtitleParts = [project.area.trim(), project.mosqueName.trim() ? project.name.trim() : ''].filter(Boolean)

  return (
    <article className="portal-card" aria-labelledby={`card-title-${project.id}`}>
      <div className="portal-card-head">
        <div className="portal-mosque-cell">
          <span className={`portal-mosque-icon portal-mosque-icon--${summary.displayStatus}`} aria-hidden="true">
            <Icon name="mosque" />
          </span>
          <div className="portal-mosque-titles">
            <h3 id={`card-title-${project.id}`}>{mosqueTitle}</h3>
            {subtitleParts.length > 0 && <p>{subtitleParts.join(' • ')}</p>}
          </div>
        </div>

        <span className={`portal-status-badge portal-status-badge--${summary.displayStatus}`}>
          {summary.displayStatus === 'delayed' ? (
            <Icon name="alert" />
          ) : (
            <Icon name="check" />
          )}
          <span>{summary.statusLabel}</span>
        </span>
      </div>

      <div className="portal-card-progress-row">
        <div className="portal-stage-block">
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

        <div className="portal-progress-cell">
          <span className="portal-progress-pct">{formatNumber(summary.completionPercent)}%</span>
          <div className="portal-progress-track" aria-hidden="true">
            <span
              className={`portal-progress-fill${summary.displayStatus === 'delayed' ? ' is-delayed' : ''}`}
              style={{ width: `${summary.completionPercent}%` }}
            />
          </div>
        </div>
      </div>

      <div className="portal-card-metrics" aria-label="مؤشرات سريعة">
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

      <div className="portal-card-actions">
        {onOpenQuickCard && (
          <button
            type="button"
            className="portal-quick-card-btn"
            onClick={() => onOpenQuickCard(project)}
            aria-label={`بطاقة المسجد السريعة لمشروع ${mosqueTitle}`}
          >
            <Icon name="info" />
            <span>بطاقة المسجد السريعة</span>
          </button>
        )}
        {onDeleteProject && (
          <button
            type="button"
            className="soft-delete-btn"
            onClick={() => onDeleteProject(project)}
            aria-label={`حذف مشروع ${project.name}`}
            title="حذف المشروع"
          >
            🗑️
          </button>
        )}
        <Link
          className="portal-open-btn"
          to={{ pathname: `/projects/${encodeURIComponent(project.id)}`, search }}
          aria-label={`فتح مشروع ${project.name} في ${mosqueTitle}`}
        >
          <span>فتح</span>
          <span className="portal-open-arrow" aria-hidden="true">←</span>
        </Link>
      </div>
    </article>
  )
}
