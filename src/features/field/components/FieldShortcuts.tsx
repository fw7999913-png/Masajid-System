// Redesigned Project Home bottom 4 tool cards (zero Costs) + collapsed-by-default Records & Archive.
import { useState } from 'react'
import { Link } from 'react-router'
import type { ProjectRecord } from '../../../../shared/projects'
import { TOTAL_ENGINEERING_FORMS } from '../../projects/domain/projectPortal'
import { Icon } from '../../../shared/components/Icon'
import { formatNumber } from '../../../shared/lib/formatNumber'

export function FieldShortcuts({
  project,
  completedFormsCount,
}: {
  project: ProjectRecord
  completedFormsCount?: number
}) {
  const base = `/projects/${encodeURIComponent(project.id)}`
  const [recordsOpen, setRecordsOpen] = useState(false)
  const completedCount = completedFormsCount ?? project.metrics?.completedTemplatesCount ?? 0

  return (
    <section className="ph-tools-section" aria-label="أدوات المشروع والسجلات">
      {/* 4 Compact Tool Cards (strictly without Costs) */}
      <div className="ph-tools-grid">
        <Link className="ph-tool-card" to={`${base}/forms`}>
          <span className="ph-tool-icon ph-tool-icon--emerald" aria-hidden="true">
            <Icon name="layers" />
          </span>
          <span className="ph-tool-body">
            <strong>الاستمارات الـ {formatNumber(TOTAL_ENGINEERING_FORMS)}</strong>
            <span>{formatNumber(completedCount)} من {formatNumber(TOTAL_ENGINEERING_FORMS)} مكتملة</span>
          </span>
          <span className="ph-tool-arrow" aria-hidden="true">←</span>
        </Link>

        <Link className="ph-tool-card" to={`${base}/quantities`}>
          <span className="ph-tool-icon ph-tool-icon--slate" aria-hidden="true">
            <Icon name="ruler" />
          </span>
          <span className="ph-tool-body">
            <strong>المقاسات والكميات</strong>
            <span>حصر البنود</span>
          </span>
          <span className="ph-tool-arrow" aria-hidden="true">←</span>
        </Link>

        <Link className="ph-tool-card" to={`/calculator?projectId=${encodeURIComponent(project.id)}`}>
          <span className="ph-tool-icon ph-tool-icon--slate" aria-hidden="true">
            <Icon name="calculator" />
          </span>
          <span className="ph-tool-body">
            <strong>الحاسبة الهندسية</strong>
            <span>خرسانة وسجاد</span>
          </span>
          <span className="ph-tool-arrow" aria-hidden="true">←</span>
        </Link>

        <Link className="ph-tool-card" to={`${base}/reports`}>
          <span className="ph-tool-icon ph-tool-icon--slate" aria-hidden="true">
            <Icon name="report" />
          </span>
          <span className="ph-tool-body">
            <strong>التقارير وPDF</strong>
            <span>روابط صور مباشرة</span>
          </span>
          <span className="ph-tool-arrow" aria-hidden="true">←</span>
        </Link>
      </div>

      {/* Collapsed-by-default Records & Archive */}
      <div className="ph-records-accordion">
        <button
          type="button"
          className="ph-accordion-toggle"
          aria-expanded={recordsOpen}
          aria-controls="project-records-panel"
          onClick={() => setRecordsOpen((open) => !open)}
        >
          <span className="ph-accordion-title">
            <Icon name="archive" />
            <span>السجلات والأرشيف</span>
          </span>
          <span className="ph-accordion-meta">
            <span>سجل الزيارات · الملاحظات · العيوب · الأرشفة</span>
            <Icon name="chevronDown" className={`ph-accordion-caret${recordsOpen ? ' is-open' : ''}`} />
          </span>
        </button>

        {recordsOpen && (
          <div id="project-records-panel" className="ph-accordion-body">
            <div className="ph-records-grid">
              <Link className="ph-tool-card ph-tool-card--compact" to={`${base}/visits`}>
                <span className="ph-tool-icon ph-tool-icon--slate" aria-hidden="true">
                  <Icon name="calendar" />
                </span>
                <span className="ph-tool-body">
                  <strong>سجل الزيارات</strong>
                  <span>الزيارات الميدانية بتوقيت السعودية</span>
                </span>
                <span className="ph-tool-arrow" aria-hidden="true">←</span>
              </Link>

              <Link className="ph-tool-card ph-tool-card--compact" to={`${base}/observations`}>
                <span className="ph-tool-icon ph-tool-icon--slate" aria-hidden="true">
                  <Icon name="photo" />
                </span>
                <span className="ph-tool-body">
                  <strong>الملاحظات والصور</strong>
                  <span>استعراض البنود والصور المرفقة</span>
                </span>
                <span className="ph-tool-arrow" aria-hidden="true">←</span>
              </Link>

              <Link className="ph-tool-card ph-tool-card--compact" to={`${base}/defects`}>
                <span className="ph-tool-icon ph-tool-icon--rose" aria-hidden="true">
                  <Icon name="alert" />
                </span>
                <span className="ph-tool-body">
                  <strong>العيوب المفتوحة</strong>
                  <span>متابعة المعالجة ومقارنة قبل / بعد</span>
                </span>
                <span className="ph-tool-arrow" aria-hidden="true">←</span>
              </Link>

              <Link className="ph-tool-card ph-tool-card--compact" to={`${base}/archive`}>
                <span className="ph-tool-icon ph-tool-icon--slate" aria-hidden="true">
                  <Icon name="download" />
                </span>
                <span className="ph-tool-body">
                  <strong>الأرشفة والمزامنة</strong>
                  <span>أرشيف ZIP والمزامنة مع الكمبيوتر</span>
                </span>
                <span className="ph-tool-arrow" aria-hidden="true">←</span>
              </Link>
            </div>
          </div>
        )}
      </div>
    </section>
  )
}
