import { useEffect } from 'react'
import { Link } from 'react-router'
import type { Person, ProjectRecord } from '../../shared/projects'
import { Icon } from '../shared/components/Icon'
import { formatNumber } from '../shared/lib/formatNumber'

export function AssociationPortalPage({
  user,
  projects,
}: {
  user: Person
  projects: readonly ProjectRecord[]
}) {
  useEffect(() => {
    document.title = 'بوابة الجمعية | نظام مساجد — جمعية عمارة بيوت الله'
  }, [])

  const activeProjectsCount = projects.filter(
    (p) => p.status !== 'completed' && p.status !== 'archived',
  ).length

  return (
    <div className="bento-page bento-portal-page">
      <section className="bento-welcome-bar" aria-labelledby="assoc-portal-title">
        <div className="bento-welcome-main">
          <p className="bento-welcome-eyebrow">جمعية عمارة بيوت الله</p>
          <h1 id="assoc-portal-title" className="bento-welcome-title">
            بوابة الجمعية الموحدة
          </h1>
          <p className="bento-welcome-sub">مرحبًا {user.name} — اختر القسم للانتقال المباشر</p>
        </div>
        <div className="bento-welcome-stats" aria-label="ملخص البوابة">
          <span className="bento-stat-pill">
            <strong>3</strong>
            <span>أقسام رئيسية</span>
          </span>
          <span className="bento-stat-pill bento-stat-pill--emerald">
            <strong>{formatNumber(projects.length)}</strong>
            <span>مشاريع مسجّلة</span>
          </span>
        </div>
      </section>

      <section className="bento-section" aria-label="أقسام منصة الجمعية">
        <div className="bento-section-head">
          <h2>أقسام المنصة</h2>
        </div>

        <div className="bento-portal-grid">
          <Link to="/" className="bento-action-card bento-action-card--mint bento-portal-card">
            <div className="bento-action-top">
              <span className="bento-action-icon bento-action-icon--mint" aria-hidden="true">
                <Icon name="mosque" />
              </span>
              <span className="bento-action-arrow" aria-hidden="true">
                <Icon name="arrowUpRight" />
              </span>
            </div>
            <div className="bento-action-body">
              <div className="bento-portal-title-row">
                <h3>إدارة المشاريع</h3>
                <span className="bento-status-pill bento-status-pill--live">نشط الآن</span>
              </div>
              <p>
                متابعة المساجد والزيارات الميدانية والاستمارات الـ 41 ({formatNumber(activeProjectsCount)} قيد المتابعة)
              </p>
            </div>
          </Link>

          <Link to="/inv" className="bento-action-card bento-action-card--sand bento-portal-card">
            <div className="bento-action-top">
              <span className="bento-action-icon bento-action-icon--sand" aria-hidden="true">
                <Icon name="box" />
              </span>
              <span className="bento-action-arrow" aria-hidden="true">
                <Icon name="arrowUpRight" />
              </span>
            </div>
            <div className="bento-action-body">
              <div className="bento-portal-title-row">
                <h3>قسم المخزون</h3>
                <span className="bento-status-pill bento-status-pill--soon">قيد التجهيز</span>
              </div>
              <p>إدارة المستودع والجرد السنوي والتدوير وسلة الصرف وتنبيهات الانخفاض</p>
            </div>
          </Link>

          <Link to="/mgmt" className="bento-action-card bento-action-card--sky bento-portal-card">
            <div className="bento-action-top">
              <span className="bento-action-icon bento-action-icon--sky" aria-hidden="true">
                <Icon name="briefcase" />
              </span>
              <span className="bento-action-arrow" aria-hidden="true">
                <Icon name="arrowUpRight" />
              </span>
            </div>
            <div className="bento-action-body">
              <div className="bento-portal-title-row">
                <h3>قسم الإدارة</h3>
                <span className="bento-status-pill bento-status-pill--soon">قيد التجهيز</span>
              </div>
              <p>العمليات الإدارية العامة للجمعية والمراسلات والملفات التشغيلية</p>
            </div>
          </Link>
        </div>
      </section>
    </div>
  )
}
