import { useEffect } from 'react'
import { Link } from 'react-router'
import type { VisitRecord } from '../../../../shared/field'
import type { ProjectRecord } from '../../../../shared/projects'
import { EmptyState } from '../../../shared/components/EmptyState'
import { Icon } from '../../../shared/components/Icon'
import { formatSaudiDateTime } from '../../../shared/lib/formatDateTime'
import { formatNumber } from '../../../shared/lib/formatNumber'

export function VisitsPage({ project, visits }: { project: ProjectRecord; visits: readonly VisitRecord[] }) {
  useEffect(() => {
    document.title = `سجل الزيارات — ${project.name} | مساجد`
  }, [project.name])

  const base = `/projects/${encodeURIComponent(project.id)}`

  return (
    <div className="field-stack">
      <Link className="back-link" to={base}>
        <Icon name="arrow" />
        العودة إلى المشروع
      </Link>

      <header className="field-page-header">
        <div>
          <p className="eyebrow">{project.mosqueName} · {project.name}</p>
          <h1>سجل الزيارات الميدانية ({formatNumber(visits.length)})</h1>
        </div>
        {project.assigned && (
          <Link className="button-link" to={`${base}/daily-followup`}>
            بدء متابعة يومية جديدة
          </Link>
        )}
      </header>

      <nav className="field-subnav" aria-label="أقسام المتابعة الميدانية">
        <Link className="button-secondary compact-btn" to={`${base}/daily-followup`}>المتابعة اليومية</Link>
        <Link className="button-secondary compact-btn" to={`${base}/observations`}>الملاحظات والصور</Link>
      </nav>

      {visits.length > 0 ? (
        <div className="field-stack">
          {visits.map((visit) => {
            const totalPhotos = visit.attachments.length + visit.observations.reduce((sum, o) => sum + o.attachments.length, 0)
            return (
              <article key={visit.id} className="visit-card">
                <div className="visit-card-head">
                  <div>
                    <h2>{formatSaudiDateTime(visit.occurredAt)}</h2>
                    <p className="field-label">
                      المشرف: <strong>{visit.createdByName}</strong> · وقت التسجيل: {formatSaudiDateTime(visit.createdAt)}
                    </p>
                  </div>
                  <div className="visit-counts">
                    <span className="meta-chip">{formatNumber(visit.observations.length)} ملاحظات وبنود</span>
                    <span className="meta-chip">{formatNumber(totalPhotos)} صور</span>
                  </div>
                </div>
                {visit.followUpActions && <p><strong>الأعمال المطلوبة للمتابعة القادمة:</strong> {visit.followUpActions}</p>}
                {visit.notes && <p className="field-item-notes">{visit.notes}</p>}
                <div className="form-actions">
                  <Link className="button-secondary compact-btn" to={`${base}/daily-followup/${encodeURIComponent(visit.id)}`}>
                    {visit.canEdit ? 'فتح واستكمال الزيارة' : 'استعراض تفاصيل الزيارة'}
                  </Link>
                </div>
              </article>
            )
          })}
        </div>
      ) : (
        <EmptyState title="لا توجد زيارات ميدانية مسجلة بعد">
          <p>{project.assigned ? 'ابدأ بتسجيل أول زيارة عبر المتابعة اليومية.' : 'لم يُسجّل المشرفون زيارات لهذا المشروع بعد.'}</p>
          {project.assigned && (
            <Link className="button-link" to={`${base}/daily-followup`}>بدء متابعة يومية</Link>
          )}
        </EmptyState>
      )}
    </div>
  )
}
