import { useEffect } from 'react'
import { Link } from 'react-router'
import type { Person, ProjectRecord } from '../../shared/projects'
import { Icon } from '../shared/components/Icon'
import { formatNumber } from '../shared/lib/formatNumber'
import { canAccessTrash } from '../shared/lib/moduleAccess'
import { useNavigationGuard } from '../shared/lib/unsavedGuard'

function getUserInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return 'م'
  const meaningful = parts.length >= 2 && parts[0]!.length <= 2 ? parts[1]! : parts[0]!
  return meaningful.charAt(0) || 'م'
}

function getUserRoleLabel(user: Person): string {
  if (user.isAdmin) return 'مدير النظام'
  if (user.roles?.includes('supervisor')) return 'مشرف مشاريع ميدانية'
  if (user.roles?.includes('employee')) return 'موظف الجمعية'
  return 'مشرف مشاريع ميدانية'
}

export function ProfilePage({
  user,
  projects,
  onLogout,
}: {
  user: Person
  projects: readonly ProjectRecord[]
  onLogout: () => void
}) {
  const { guardNavigation } = useNavigationGuard()

  useEffect(() => {
    document.title = 'البروفايل | نظام مساجد'
  }, [])

  const assignedCount = projects.filter((p) => p.assigned).length || projects.length
  const totalVisits = projects.reduce((sum, p) => sum + (p.metrics?.visitsCount ?? 0), 0)
  const completedForms = projects.reduce((sum, p) => sum + (p.metrics?.completedFormsCount ?? 0), 0)

  function handleLogout() {
    guardNavigation(() => {
      onLogout()
    })
  }

  return (
    <div className="bento-page bento-profile-page">
      {/* Top User Identity Card (matching reference image 4) */}
      <section className="bento-card bento-profile-hero" aria-labelledby="profile-user-name">
        <div className="bento-profile-identity">
          <span className="bento-profile-avatar" aria-hidden="true">
            {getUserInitials(user.name)}
          </span>
          <div className="bento-profile-titles">
            <h1 id="profile-user-name">{user.name}</h1>
            <span className="bento-profile-role-pill">{getUserRoleLabel(user)}</span>
            <span className="bento-profile-org">جمعية عمارة بيوت الله</span>
          </div>
        </div>
        <Link to="/account" className="bento-profile-edit-pill">
          تعديل
        </Link>
      </section>

      {/* 3 Independent Soft Bento Stat Cards */}
      <section className="bento-profile-stats" aria-label="ملخص النشاط">
        <article className="bento-card bento-profile-stat">
          <strong>{formatNumber(totalVisits)}</strong>
          <span>زيارة مسجّلة</span>
        </article>
        <article className="bento-card bento-profile-stat">
          <strong>{formatNumber(completedForms)}</strong>
          <span>استمارة معتمدة</span>
        </article>
        <article className="bento-card bento-profile-stat">
          <strong>{formatNumber(assignedCount)}</strong>
          <span>مشاريع مسندة</span>
        </article>
      </section>

      {/* Settings & Preferences Grouped List (matching reference images 4 & 5) */}
      <section className="bento-section" aria-label="الإعدادات والتفضيلات">
        <div className="bento-section-head">
          <h2>الإعدادات والتفضيلات</h2>
        </div>

        <div className="bento-card bento-profile-menu-card">
          <Link to="/account" className="bento-profile-menu-row">
            <span className="bento-profile-row-icon bento-profile-row-icon--emerald" aria-hidden="true">
              <Icon name="user" />
            </span>
            <span className="bento-profile-row-title">بيانات الحساب والتوقيع الإلكتروني</span>
            <span className="bento-profile-row-arrow" aria-hidden="true">←</span>
          </Link>

          <Link to="/portal" className="bento-profile-menu-row">
            <span className="bento-profile-row-icon bento-profile-row-icon--sky" aria-hidden="true">
              <Icon name="grid" />
            </span>
            <span className="bento-profile-row-title">بوابة الجمعية والأقسام</span>
            <span className="bento-profile-row-arrow" aria-hidden="true">←</span>
          </Link>

          <Link to="/calculator" className="bento-profile-menu-row">
            <span className="bento-profile-row-icon bento-profile-row-icon--sand" aria-hidden="true">
              <Icon name="calculator" />
            </span>
            <span className="bento-profile-row-title">الحاسبة الهندسية</span>
            <span className="bento-profile-row-arrow" aria-hidden="true">←</span>
          </Link>

          <Link to="/lessons" className="bento-profile-menu-row">
            <span className="bento-profile-row-icon bento-profile-row-icon--emerald" aria-hidden="true">
              <Icon name="note" />
            </span>
            <span className="bento-profile-row-title">بنك الدروس والكشكول العام</span>
            <span className="bento-profile-row-arrow" aria-hidden="true">←</span>
          </Link>

          {canAccessTrash(user) && (
            <Link to="/trash" className="bento-profile-menu-row">
              <span className="bento-profile-row-icon bento-profile-row-icon--muted" aria-hidden="true">
                <Icon name="trash" />
              </span>
              <span className="bento-profile-row-title">سلة المحذوفات</span>
              <span className="bento-profile-row-arrow" aria-hidden="true">←</span>
            </Link>
          )}

          {user.isAdmin && (
            <Link to="/admin" className="bento-profile-menu-row">
              <span className="bento-profile-row-icon bento-profile-row-icon--emerald" aria-hidden="true">
                <Icon name="shield" />
              </span>
              <span className="bento-profile-row-title">إدارة النظام</span>
              <span className="bento-profile-row-arrow" aria-hidden="true">←</span>
            </Link>
          )}
        </div>
      </section>

      {/* Soft Rose Logout Button */}
      <section className="bento-profile-logout-wrap">
        <button
          type="button"
          className="bento-profile-logout-btn"
          onClick={handleLogout}
        >
          <span>تسجيل الخروج</span>
        </button>
      </section>
    </div>
  )
}
