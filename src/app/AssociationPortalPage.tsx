import { useEffect, useState } from 'react'
import { Link, Navigate } from 'react-router'
import type { ApprovalRequestSummary } from '../../shared/approvals'
import type { Person, ProjectRecord } from '../../shared/projects'
import { listPendingMineApprovals } from '../features/approvals/data/approvalsClient'
import { Icon } from '../shared/components/Icon'
import { formatSaudiDate } from '../shared/lib/formatDateTime'
import { formatNumber } from '../shared/lib/formatNumber'
import {
  getVisibleModules,
  hasVisibleModule,
  isExternalAccountUser,
  MODULE_SHORT_LABELS,
  moduleHomePath,
} from '../shared/lib/moduleAccess'

export function AssociationPortalPage({
  user,
  projects,
  connected = false,
}: {
  user: Person
  projects: readonly ProjectRecord[]
  connected?: boolean
}) {
  const isExternal = isExternalAccountUser(user)
  const visibleModules = getVisibleModules(user)
  const [pendingMine, setPendingMine] = useState<ApprovalRequestSummary[]>([])
  const [pendingLoading, setPendingLoading] = useState(!isExternal)

  useEffect(() => {
    document.title = 'بوابة الجمعية | نظام مساجد — جمعية عمارة بيوت الله'
  }, [])

  useEffect(() => {
    if (isExternal) return
    const controller = new AbortController()
    listPendingMineApprovals(connected, controller.signal)
      .then((rows) => {
        if (!controller.signal.aborted) {
          setPendingMine(rows)
          setPendingLoading(false)
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setPendingMine([])
          setPendingLoading(false)
        }
      })
    return () => controller.abort()
  }, [connected, isExternal])

  // If the employee has access to only one module and no cross-module pending approvals, go straight to it.
  if (!isExternal && visibleModules.length === 1 && !pendingLoading && pendingMine.length === 0) {
    return <Navigate to={moduleHomePath(visibleModules[0]!)} replace />
  }

  const showProjects = hasVisibleModule(user, 'projects')
  const showInventory = hasVisibleModule(user, 'inventory')
  const showManagement = hasVisibleModule(user, 'management')

  const activeProjectsCount = projects.filter(
    (p) => p.status !== 'completed' && p.status !== 'archived',
  ).length

  if (isExternal || (visibleModules.length === 0 && pendingMine.length === 0 && !pendingLoading)) {
    return (
      <div className="bento-page bento-portal-page">
        <section className="detail-panel" role="alert" aria-labelledby="assoc-portal-restricted">
          <h1 id="assoc-portal-restricted">لا توجد أقسام داخلية متاحة لهذا الحساب</h1>
          <p className="muted-line">
            {isExternal
              ? 'حسابات المقاولين والمكاتب الهندسية معزولة عن الأقسام الداخلية للجمعية.'
              : 'لم يتم تفعيل أي قسم لهذا الحساب حاليًا. تواصل مع مدير النظام لمنحك الصلاحية المناسبة.'}
          </p>
        </section>
      </div>
    )
  }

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
            <strong>{formatNumber(visibleModules.length)}</strong>
            <span>{visibleModules.length === 2 ? 'قسمان متاحان' : 'أقسام متاحة'}</span>
          </span>
          {showProjects && (
            <span className="bento-stat-pill bento-stat-pill--emerald">
              <strong>{formatNumber(projects.length)}</strong>
              <span>مشاريع مسجّلة</span>
            </span>
          )}
          <span className="bento-stat-pill">
            <strong>{formatNumber(pendingMine.length)}</strong>
            <span>بانتظار اعتمادي</span>
          </span>
        </div>
      </section>

      {/* Unified «بانتظار اعتمادي» Card across authorized modules */}
      <section className="bento-section" aria-labelledby="portal-pending-approvals-title">
        <div className="bento-section-head">
          <div className="appr-page-title-row">
            <h2 id="portal-pending-approvals-title">بانتظار اعتمادي</h2>
            {pendingMine.length > 0 && (
              <span className="appr-red-counter-badge">
                {formatNumber(pendingMine.length)}
              </span>
            )}
          </div>
          <Link className="bento-view-all-link" to="/approvals">
            <span>قسم الاعتمادات</span>
            <span aria-hidden="true">←</span>
          </Link>
        </div>

        <div className="bento-card appr-portal-pending-card">
          {pendingLoading ? (
            <p className="muted-line">جارٍ التحقق من الطلبات المعلّقة لاعتمادك...</p>
          ) : pendingMine.length === 0 ? (
            <div className="appr-portal-empty">
              <Icon name="check" />
              <span>لا توجد طلبات معلّقة بانتظار توقيعك حاليًا.</span>
            </div>
          ) : (
            <ul className="appr-portal-pending-list">
              {pendingMine.slice(0, 5).map((item) => (
                <li key={item.id} className="appr-portal-pending-row">
                  <div className="appr-portal-pending-info">
                    <div className="appr-portal-pending-badges">
                      <span className="bento-status-pill bento-status-pill--live">
                        {MODULE_SHORT_LABELS[item.moduleKey]}
                      </span>
                      <span className="appr-card-date">{formatSaudiDate(item.updatedAt)}</span>
                    </div>
                    <strong>{item.title}</strong>
                    <span className="muted-line">
                      بواسطة {item.createdByName} • التوقيعات {formatNumber(item.approvedSteps)} / {formatNumber(item.totalSteps)}
                    </span>
                  </div>
                  <Link
                    className="bento-open-pill"
                    to={`/approvals/${encodeURIComponent(item.id)}`}
                  >
                    <span>اعتماد وتوقيع</span>
                    <span aria-hidden="true">←</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>

      <section className="bento-section" aria-label="أقسام منصة الجمعية">
        <div className="bento-section-head">
          <h2>أقسام المنصة</h2>
        </div>

        <div className="bento-portal-grid">
          {showProjects && (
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
          )}

          {showInventory && (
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
          )}

          {showManagement && (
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
          )}
        </div>
      </section>
    </div>
  )
}

