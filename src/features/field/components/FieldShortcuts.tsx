// Project screen tools & collapsible Records & Archive section.
// Works alongside ProjectDashboard (which holds the phase stepper, KPIs, and single green primary CTA)
// so this section displays calm neutral tool cards + collapsed-by-default Records & Archive.
import { useState } from 'react'
import { Link } from 'react-router'
import type { ProjectRecord } from '../../../../shared/projects'
import { Icon } from '../../../shared/components/Icon'

export function FieldShortcuts({ project }: { project: ProjectRecord }) {
  const base = `/projects/${encodeURIComponent(project.id)}`
  const [recordsOpen, setRecordsOpen] = useState(false)

  return (
    <section className="detail-panel field-shortcuts-panel" aria-labelledby="field-shortcuts-title">
      <div className="field-shortcuts-head">
        <div>
          <p className="eyebrow">أدوات المشروع</p>
          <h2 id="field-shortcuts-title">أدوات العمل الميداني</h2>
        </div>
      </div>

      {/* Calm neutral tool shortcuts (Single green primary CTA lives in ProjectDashboard above) */}
      <div className="field-tools-grid">
        <Link className="shortcut-card" to={`${base}/daily-followup`}>
          <span className="shortcut-icon"><Icon name="clipboard" /></span>
          <span className="shortcut-body">
            <strong>المتابعة اليومية</strong>
            <span>{project.assigned ? 'تسجيل أعمال الزيارة والتصوير الفوري' : 'استعراض المتابعات اليومية المسجلة'}</span>
          </span>
          <Icon name="arrow" />
        </Link>

        <Link className="shortcut-card" to={`${base}/forms`}>
          <span className="shortcut-icon"><Icon name="layers" /></span>
          <span className="shortcut-body">
            <strong>الاستمارات الهندسية</strong>
            <span>الـ 41 استمارة مصنّفة حسب المراحل الإنشائية</span>
          </span>
          <Icon name="arrow" />
        </Link>

        <Link className="shortcut-card" to={`${base}/quantities`}>
          <span className="shortcut-icon"><Icon name="ruler" /></span>
          <span className="shortcut-body">
            <strong>المقاسات والكميات</strong>
            <span>حساب الأبعاد وبنود الحصر وربطها بالملاحظات</span>
          </span>
          <Icon name="arrow" />
        </Link>

        <Link className="shortcut-card" to={`${base}/costs`}>
          <span className="shortcut-icon"><Icon name="coins" /></span>
          <span className="shortcut-body">
            <strong>التكاليف</strong>
            <span>التكلفة التقديرية والفعلية والمقارنة المالية</span>
          </span>
          <Icon name="arrow" />
        </Link>

        <Link className="shortcut-card" to={`/calculator?projectId=${encodeURIComponent(project.id)}`}>
          <span className="shortcut-icon"><Icon name="calculator" /></span>
          <span className="shortcut-body">
            <strong>الحاسبة الهندسية</strong>
            <span>حساب فوري للمساحات والأحجام مع الحفظ في المشروع</span>
          </span>
          <Icon name="arrow" />
        </Link>

        <Link className="shortcut-card" to={`${base}/reports`}>
          <span className="shortcut-icon"><Icon name="report" /></span>
          <span className="shortcut-body">
            <strong>التقارير</strong>
            <span>تصدير تقارير PDF وExcel رسمية بشعار الجمعية</span>
          </span>
          <Icon name="arrow" />
        </Link>
      </div>

      {/* Tier 2: Records & Archive (collapsed by default) */}
      <div className="records-accordion">
        <button
          type="button"
          className="records-accordion-toggle"
          aria-expanded={recordsOpen}
          aria-controls="project-records-panel"
          onClick={() => setRecordsOpen((open) => !open)}
        >
          <span>السجلات والأرشيف</span>
          <span className="records-accordion-meta">
            <span>سجل الزيارات · الملاحظات · العيوب · الأرشفة</span>
            <span aria-hidden="true">{recordsOpen ? '▴' : '▾'}</span>
          </span>
        </button>

        {recordsOpen && (
          <div id="project-records-panel" className="records-accordion-body">
            <div className="records-grid">
              <Link className="shortcut-card" to={`${base}/visits`}>
                <span className="shortcut-icon"><Icon name="calendar" /></span>
                <span className="shortcut-body">
                  <strong>سجل الزيارات</strong>
                  <span>استعراض جميع الزيارات الميدانية بتوقيت السعودية</span>
                </span>
                <Icon name="arrow" />
              </Link>

              <Link className="shortcut-card" to={`${base}/observations`}>
                <span className="shortcut-icon"><Icon name="photo" /></span>
                <span className="shortcut-body">
                  <strong>الملاحظات والصور</strong>
                  <span>متابعة البنود والصور أو إضافة ملاحظة سريعة</span>
                </span>
                <Icon name="arrow" />
              </Link>

              <Link className="shortcut-card" to={`${base}/defects`}>
                <span className="shortcut-icon"><Icon name="alert" /></span>
                <span className="shortcut-body">
                  <strong>العيوب المفتوحة</strong>
                  <span>متابعة المعالجة ومقارنة قبل / بعد وتقرير المقاول</span>
                </span>
                <Icon name="arrow" />
              </Link>

              <Link className="shortcut-card" to={`${base}/archive`}>
                <span className="shortcut-icon"><Icon name="archive" /></span>
                <span className="shortcut-body">
                  <strong>الأرشفة والمزامنة</strong>
                  <span>تنزيل أرشيف المشروع (ZIP) والمزامنة مع الكمبيوتر</span>
                </span>
                <Icon name="arrow" />
              </Link>
            </div>
          </div>
        )}
      </div>
    </section>
  )
}
