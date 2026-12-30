import { useEffect } from 'react'
import { Link } from 'react-router'
import type { Person, ProjectRecord } from '../../shared/projects'
import { Icon } from '../shared/components/Icon'
import { formatNumber } from '../shared/lib/formatNumber'
import { useNavigationGuard } from '../shared/lib/unsavedGuard'

function getUserInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return 'م'
  const isLatin = /^[A-Za-z]/.test(parts[0]!)
  if (parts.length === 1) return isLatin ? parts[0]!.slice(0, 2).toUpperCase() : parts[0]!.slice(0, 2)
  const meaningful = parts.length >= 3 && parts[0]!.length <= 2 ? parts.slice(1) : parts
  const raw = `${meaningful[0]![0] ?? ''}${meaningful[1]?.[0] ?? ''}`.trim() || parts[0]!.slice(0, 2)
  return isLatin ? raw.toUpperCase() : raw
}

function getUserRoleLabel(user: Person): string {
  if (user.isAdmin) return 'مدير النظام'
  if (user.roles?.includes('supervisor')) return 'مشرف ميداني'
  if (user.roles?.includes('employee')) return 'موظف'
  return 'مشرف ميداني'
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
    document.title = 'الملف الشخصي | نظام مساجد'
  }, [])

  const assignedCount = projects.filter((p) => p.assigned).length
  const totalVisits = projects.reduce((sum, p) => sum + (p.metrics?.visitsCount ?? 0), 0)
  const completedForms = projects.reduce((sum, p) => sum + (p.metrics?.completedFormsCount ?? 0), 0)

  function handleLogout() {
    guardNavigation(() => {
      onLogout()
    })
  }

  return (
    <div className="bento-page bento-profile-page">
      {/* User Summary Bento Card */}
      <section className="bento-card bento-profile-hero" aria-labelledby="profile-user-name">
        <div className="bento-profile-identity">
          <span className="bento-profile-avatar" aria-hidden="true">
            {getUserInitials(user.name)}
          </span>
          <div className="bento-profile-titles">
            <h1 id="profile-user-name">{user.name}</h1>
            <span className="bento-profile-role-pill">
              <Icon name="shield" />
              <span>{getUserRoleLabel(user)}</span>
            </span>
          </div>
        </div>

        <div className="bento-profile-stats" aria-label="ملخص النشاط">
          <div className="bento-profile-stat">
            <strong>{formatNumber(assignedCount)}</strong>
            <span>مشاريعي المكلّف بها</span>
          </div>
          <div className="bento-profile-stat">
            <strong>{formatNumber(totalVisits)}</strong>
            <span>إجمالي الزيارات</span>
          </div>
          <div className="bento-profile-stat">
            <strong>{formatNumber(completedForms)}</strong>
            <span>الاستمارات المنجزة</span>
          </div>
        </div>
      </section>

      {/* Account & Workspace Settings */}
      <section className="bento-card bento-profile-group" aria-label="الحساب والأدوات">
        <h2 className="bento-profile-group-title">الحساب والإعدادات</h2>
        <div className="bento-profile-list">
          <Link to="/account" className="bento-profile-row">
            <span className="bento-profile-row-icon bento-profile-row-icon--emerald" aria-hidden="true">
              <Icon name="settings" />
            </span>
            <span className="bento-profile-row-text">
              <strong>إعداداتي وتوقيعي الإلكتروني</strong>
              <span>تحديث التوقيع المعتمد وتفضيلات الحساب</span>
            </span>
            <Icon name="chevronLeft" className="bento-profile-row-caret" />
          </Link>

          <Link to="/portal" className="bento-profile-row">
            <span className="bento-profile-row-icon bento-profile-row-icon--sky" aria-hidden="true">
              <Icon name="grid" />
            </span>
            <span className="bento-profile-row-text">
              <strong>بوابة الجمعية والأقسام</strong>
              <span>التنقل بين إدارة المشاريع، المخزون، والإدارة</span>
            </span>
            <Icon name="chevronLeft" className="bento-profile-row-caret" />
          </Link>

          <Link to="/calculator" className="bento-profile-row">
            <span className="bento-profile-row-icon bento-profile-row-icon--sand" aria-hidden="true">
              <Icon name="calculator" />
            </span>
            <span className="bento-profile-row-text">
              <strong>الحاسبة الهندسية</strong>
              <span>حساب الكميات والأبعاد الميدانية</span>
            </span>
            <Icon name="chevronLeft" className="bento-profile-row-caret" />
          </Link>

          <Link to="/notebook" className="bento-profile-row">
            <span className="bento-profile-row-icon bento-profile-row-icon--emerald" aria-hidden="true">
              <Icon name="note" />
            </span>
            <span className="bento-profile-row-text">
              <strong>الكشكول العام وبنك الدروس</strong>
              <span>الملاحظات السريعة والخبرات الهندسية</span>
            </span>
            <Icon name="chevronLeft" className="bento-profile-row-caret" />
          </Link>
        </div>
      </section>

      {/* Administrative Secondary Tools (Trash + System Admin) */}
      <section className="bento-card bento-profile-group" aria-label="الإدارة والسجلات الثانوية">
        <h2 className="bento-profile-group-title">خيارات إدارية</h2>
        <div className="bento-profile-list">
          <Link to="/trash" className="bento-profile-row">
            <span className="bento-profile-row-icon bento-profile-row-icon--muted" aria-hidden="true">
              <Icon name="trash" />
            </span>
            <span className="bento-profile-row-text">
              <strong>سلة المحذوفات</strong>
              <span>استعادة العناصر المحذوفة مؤقتًا أو إدارتها</span>
            </span>
            <Icon name="chevronLeft" className="bento-profile-row-caret" />
          </Link>

          <Link to="/lessons" className="bento-profile-row">
            <span className="bento-profile-row-icon bento-profile-row-icon--sand" aria-hidden="true">
              <Icon name="alert" />
            </span>
            <span className="bento-profile-row-text">
              <strong>بنك الدروس المستفادة</strong>
              <span>تصفح الأخطاء التنفيذية وحلولها المعتمدة</span>
            </span>
            <Icon name="chevronLeft" className="bento-profile-row-caret" />
          </Link>

          {user.isAdmin && (
            <Link to="/admin" className="bento-profile-row">
              <span className="bento-profile-row-icon bento-profile-row-icon--emerald" aria-hidden="true">
                <Icon name="shield" />
              </span>
              <span className="bento-profile-row-text">
                <strong>إدارة النظام</strong>
                <span>المستخدمون والصلاحيات وسجل التدقيق</span>
              </span>
              <Icon name="chevronLeft" className="bento-profile-row-caret" />
            </Link>
          )}
        </div>
      </section>

      {/* Logout Card */}
      <section className="bento-profile-logout-wrap">
        <button
          type="button"
          className="bento-profile-logout-btn"
          onClick={handleLogout}
        >
          <Icon name="logout" />
          <span>تسجيل الخروج من الحساب</span>
        </button>
      </section>
    </div>
  )
}
