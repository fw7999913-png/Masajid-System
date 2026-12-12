import { Link } from 'react-router'
import type { ProjectRecord } from '../../../../shared/projects'
import { Icon } from '../../../shared/components/Icon'

export function FieldShortcuts({ project }: { project: ProjectRecord }) {
  const base = `/projects/${encodeURIComponent(project.id)}`
  return (
    <section className="detail-panel field-shortcuts-panel" aria-labelledby="field-shortcuts-title">
      <div className="field-shortcuts-head">
        <div>
          <p className="eyebrow">العمل الميداني</p>
          <h2 id="field-shortcuts-title">إجراءات المتابعة الميدانية</h2>
        </div>
        {!project.assigned && (
          <span className="status-pill status-pill--readonly">للقراءة فقط</span>
        )}
      </div>

      <div className="field-shortcuts-grid">
        <Link className="shortcut-card shortcut-card--primary" to={`${base}/daily-followup`}>
          <span className="shortcut-icon"><Icon name="clipboard" /></span>
          <span className="shortcut-body">
            <strong>المتابعة اليومية</strong>
            <span>{project.assigned ? 'بدء متابعة يومية أو استكمال زيارة سابقة' : 'استعراض المتابعات اليومية المسجلة'}</span>
          </span>
          <Icon name="arrow" />
        </Link>

        <Link className="shortcut-card" to={`${base}/visits`}>
          <span className="shortcut-icon"><Icon name="calendar" /></span>
          <span className="shortcut-body">
            <strong>سجل الزيارات</strong>
            <span>عرض الزيارات الميدانية بتوقيت السعودية</span>
          </span>
          <Icon name="arrow" />
        </Link>

        <Link className="shortcut-card" to={`${base}/observations?new=1`}>
          <span className="shortcut-icon"><Icon name="plus" /></span>
          <span className="shortcut-body">
            <strong>إضافة ملاحظة</strong>
            <span>{project.assigned ? 'تسجيل ملاحظة سريعة مع تصوير اختياري' : 'عرض الملاحظات الميدانية للمشروع'}</span>
          </span>
          <Icon name="arrow" />
        </Link>

        <Link className="shortcut-card" to={`${base}/observations`}>
          <span className="shortcut-icon"><Icon name="photo" /></span>
          <span className="shortcut-body">
            <strong>الملاحظات والصور</strong>
            <span>متابعة البنود والصور المرتبطة بكل بند</span>
          </span>
          <Icon name="arrow" />
        </Link>

        <Link className="shortcut-card" to={`${base}/forms`}>
          <span className="shortcut-icon"><Icon name="layers" /></span>
          <span className="shortcut-body">
            <strong>الاستمارات الهندسية</strong>
            <span>الـ 41 استمارة مع التكرار بالسياق والتصوير والتخصيص</span>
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
            <span>التكلفة التقديرية والفعلية والمقارنة بينهما</span>
          </span>
          <Icon name="arrow" />
        </Link>

        <Link className="shortcut-card" to={`${base}/defects`}>
          <span className="shortcut-icon"><Icon name="alert" /></span>
          <span className="shortcut-body">
            <strong>العيوب المفتوحة</strong>
            <span>الملاحظات وبنود «يحتاج معالجة» ومقارنة قبل / بعد وتقرير المقاول</span>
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

        <Link className="shortcut-card" to={`${base}/archive`}>
          <span className="shortcut-icon"><Icon name="archive" /></span>
          <span className="shortcut-body">
            <strong>الأرشفة والمزامنة</strong>
            <span>تنزيل أرشيف المشروع (ZIP) والمزامنة التلقائية مع الكمبيوتر</span>
          </span>
          <Icon name="arrow" />
        </Link>

        <Link className="shortcut-card" to={`/calculator?projectId=${encodeURIComponent(project.id)}`}>
          <span className="shortcut-icon"><Icon name="calculator" /></span>
          <span className="shortcut-body">
            <strong>الحاسبة الهندسية</strong>
            <span>حساب فوري مع خيار حفظ النتيجة في المشروع</span>
          </span>
          <Icon name="arrow" />
        </Link>
      </div>

      <p className="upcoming-note">
        <Icon name="info" />
        <span>
          <strong>أقسام قادمة (غير متاحة في هذه المرحلة):</strong> المهام المتقدمة، والدروس المستفادة.
        </span>
      </p>
    </section>
  )
}
