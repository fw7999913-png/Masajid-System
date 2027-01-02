// Phase 9 + Full UX Overhaul Admin Dashboard (/admin): strictly restricted to system_admin users.
// Clean 4-tab workspace synced with ?tab=users|projects|status|audit:
// 1. إدارة المستخدمين (create user, change role, toggle active, reset password)
// 2. ربط المشرفين بالمشاريع (assign active users as responsible/member to projects)
// 3. حالة النظام والنسخ الاحتياطي (DB status, KPIs, backup status, scheduling commands)
// 4. سجل التدقيق (read-only filtered audit trail)
import { useEffect, useState, type FormEvent } from 'react'
import { Link, useSearchParams } from 'react-router'
import type {
  AdminAuditEventRecord,
  AdminProjectSummary,
  AdminSystemStatus,
  AdminUserAccessInput,
  AdminUserRecord,
} from '../../../../shared/admin'
import type {
  AccountType,
  LandingModule,
  ModuleAccessLevel,
} from '../../../../shared/projects'
import { Icon } from '../../../shared/components/Icon'
import { SlideOverDrawer } from '../../../shared/components/SlideOverDrawer'
import { api, errorMessage } from '../../../shared/lib/api'
import { formatSaudiDateTime } from '../../../shared/lib/formatDateTime'
import {
  ACCOUNT_TYPE_LABELS,
  LANDING_MODULE_LABELS,
  MODULE_LEVEL_LABELS,
} from '../../../shared/lib/moduleAccess'

type AdminTab = 'users' | 'projects' | 'status' | 'audit'

const PROJECT_ROLE_LABELS: Record<string, string> = {
  responsible: 'مشرف مسؤول',
  member: 'مشرف مشارك',
}

const OP_LABELS: Record<string, string> = {
  INSERT: 'إنشاء',
  UPDATE: 'تعديل',
  DELETE: 'حذف',
  SOFT_DELETE: 'حذف ناعم',
  RESTORE: 'استعادة من السلة',
  PASSWORD_CHANGE: 'تغيير رمز الدخول',
  PASSWORD_RESET: 'إعادة تعيين رمز الدخول',
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} بايت`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} ك.ب`
  return `${(bytes / (1024 * 1024)).toFixed(2)} م.ب`
}

function parseTab(raw: string | null): AdminTab {
  if (raw === 'projects' || raw === 'status' || raw === 'audit') return raw
  return 'users'
}

function accessProfileFromUser(u: AdminUserRecord): AdminUserAccessInput {
  return {
    accountType: u.accountType ?? 'internal',
    isSystemAdmin: u.roles.includes('system_admin'),
    moduleAccess: {
      projects: u.moduleAccess?.projects ?? 'hidden',
      inventory: u.moduleAccess?.inventory ?? 'hidden',
      management: u.moduleAccess?.management ?? 'hidden',
    },
    defaultLandingModule: u.defaultLandingModule ?? 'projects',
    canApplyOfficialStamp: Boolean(u.canApplyOfficialStamp),
  }
}

function accessProfilesEqual(a: AdminUserAccessInput, b: AdminUserAccessInput): boolean {
  return (
    a.accountType === b.accountType &&
    a.isSystemAdmin === b.isSystemAdmin &&
    a.canApplyOfficialStamp === b.canApplyOfficialStamp &&
    a.moduleAccess.projects === b.moduleAccess.projects &&
    a.moduleAccess.inventory === b.moduleAccess.inventory &&
    a.moduleAccess.management === b.moduleAccess.management &&
    a.defaultLandingModule === b.defaultLandingModule
  )
}

export function AdminPage({ currentUserId }: { currentUserId: string }) {
  const [searchParams, setSearchParams] = useSearchParams()
  const activeTab = parseTab(searchParams.get('tab'))

  const [status, setStatus] = useState<AdminSystemStatus | null>(null)
  const [users, setUsers] = useState<AdminUserRecord[]>([])
  const [projects, setProjects] = useState<AdminProjectSummary[]>([])
  const [audits, setAudits] = useState<AdminAuditEventRecord[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  // Create user slide-over drawer
  const [createUserOpen, setCreateUserOpen] = useState(false)
  const [newLogin, setNewLogin] = useState('')
  const [newName, setNewName] = useState('')
  const [newAccountType, setNewAccountType] = useState<AccountType>('internal')
  const [newIsSystemAdmin, setNewIsSystemAdmin] = useState(false)
  const [newCanApplyOfficialStamp, setNewCanApplyOfficialStamp] = useState(false)
  const [newProjectsLevel, setNewProjectsLevel] = useState<ModuleAccessLevel>('supervisor')
  const [newInventoryLevel, setNewInventoryLevel] = useState<ModuleAccessLevel>('hidden')
  const [newManagementLevel, setNewManagementLevel] = useState<ModuleAccessLevel>('hidden')
  const [newDefaultLanding, setNewDefaultLanding] = useState<LandingModule>('projects')
  const [newPassword, setNewPassword] = useState('')
  const [userBusy, setUserBusy] = useState(false)

  // Unified access drafts per user
  const [accessDrafts, setAccessDrafts] = useState<Record<string, AdminUserAccessInput>>({})

  // Reset password slide-over drawer
  const [resetTarget, setResetTarget] = useState<AdminUserRecord | null>(null)
  const [resetPassword, setResetPassword] = useState('')

  // Project member assignment form
  const [assignProjectId, setAssignProjectId] = useState('')
  const [assignUserId, setAssignUserId] = useState('')
  const [assignRole, setAssignRole] = useState<'member' | 'responsible'>('member')
  const [assignBusy, setAssignBusy] = useState(false)

  // Audit filter
  const [opFilter, setOpFilter] = useState('')
  const [actorFilter, setActorFilter] = useState('')
  const [fromDate, setFromDate] = useState('')
  const [toDate, setToDate] = useState('')
  const [auditBusy, setAuditBusy] = useState(false)

  function syncAccessDrafts(userList: AdminUserRecord[]) {
    const next: Record<string, AdminUserAccessInput> = {}
    for (const u of userList) {
      next[u.id] = accessProfileFromUser(u)
    }
    setAccessDrafts(next)
  }

  async function refreshAll() {
    const [st, us, pr, au] = await Promise.all([
      api<AdminSystemStatus>('admin/status'),
      api<AdminUserRecord[]>('admin/users'),
      api<AdminProjectSummary[]>('admin/projects'),
      api<AdminAuditEventRecord[]>('admin/audit-logs?limit=50'),
    ])
    setStatus(st)
    setUsers(us)
    syncAccessDrafts(us)
    setProjects(pr)
    setAudits(au)
    if (!assignProjectId && pr[0]) setAssignProjectId(pr[0].id)
    const firstActive = us.find((u) => u.active)
    if (!assignUserId && firstActive) setAssignUserId(firstActive.id)
  }

  useEffect(() => {
    document.title = 'إدارة النظام | مساجد'
    let active = true
    Promise.all([
      api<AdminSystemStatus>('admin/status'),
      api<AdminUserRecord[]>('admin/users'),
      api<AdminProjectSummary[]>('admin/projects'),
      api<AdminAuditEventRecord[]>('admin/audit-logs?limit=50'),
    ])
      .then(([st, us, pr, au]) => {
        if (!active) return
        setStatus(st)
        setUsers(us)
        syncAccessDrafts(us)
        setProjects(pr)
        setAudits(au)
        if (pr[0]) setAssignProjectId(pr[0].id)
        const firstActive = us.find((u) => u.active)
        if (firstActive) setAssignUserId(firstActive.id)
      })
      .catch((err) => {
        if (active) setError(errorMessage(err))
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => { active = false }
  }, [])

  function selectTab(next: AdminTab) {
    setSearchParams({ tab: next }, { replace: true })
    setError('')
    setNotice('')
  }

  async function handleCreateUser(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setError('')
    setNotice('')
    setUserBusy(true)
    try {
      const isExternal = newAccountType !== 'internal'
      const created = await api<{ id: string; login: string; displayName: string }>('admin/users', 'POST', {
        login: newLogin.trim(),
        displayName: newName.trim(),
        password: newPassword,
        accountType: newAccountType,
        isSystemAdmin: isExternal ? false : newIsSystemAdmin,
        canApplyOfficialStamp: isExternal ? false : newCanApplyOfficialStamp,
        moduleAccess: isExternal
          ? { projects: 'hidden', inventory: 'hidden', management: 'hidden' }
          : {
              projects: newProjectsLevel,
              inventory: newInventoryLevel,
              management: newManagementLevel,
            },
        defaultLandingModule: isExternal ? 'portal' : newDefaultLanding,
      })
      setNewLogin('')
      setNewName('')
      setNewAccountType('internal')
      setNewIsSystemAdmin(false)
      setNewCanApplyOfficialStamp(false)
      setNewProjectsLevel('supervisor')
      setNewInventoryLevel('hidden')
      setNewManagementLevel('hidden')
      setNewDefaultLanding('projects')
      setNewPassword('')
      setCreateUserOpen(false)
      await refreshAll()
      setNotice(`تم إنشاء حساب «${created.displayName}» (${created.login}) بنجاح.`)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setUserBusy(false)
    }
  }

  function updateUserDraft(userId: string, updater: (prev: AdminUserAccessInput) => AdminUserAccessInput) {
    const user = users.find((x) => x.id === userId)
    if (!user) return
    setAccessDrafts((prev) => {
      const base = prev[userId] ?? accessProfileFromUser(user)
      return { ...prev, [userId]: updater(base) }
    })
  }

  async function handleSaveUserAccess(u: AdminUserRecord) {
    const draft = accessDrafts[u.id] ?? accessProfileFromUser(u)
    setError('')
    setNotice('')
    setUserBusy(true)
    try {
      const isExternal = draft.accountType !== 'internal'
      await api(`admin/users/${encodeURIComponent(u.id)}/access`, 'PATCH', {
        accountType: draft.accountType,
        isSystemAdmin: isExternal ? false : draft.isSystemAdmin,
        canApplyOfficialStamp: isExternal ? false : draft.canApplyOfficialStamp,
        moduleAccess: isExternal
          ? { projects: 'hidden', inventory: 'hidden', management: 'hidden' }
          : draft.moduleAccess,
        defaultLandingModule: isExternal ? 'portal' : draft.defaultLandingModule,
      })
      await refreshAll()
      setNotice(`تم حفظ صلاحيات «${u.displayName}» بنجاح.`)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setUserBusy(false)
    }
  }

  async function handleToggleActive(u: AdminUserRecord) {
    setError('')
    setNotice('')
    setUserBusy(true)
    try {
      await api(`admin/users/${encodeURIComponent(u.id)}/active`, 'PATCH', { active: !u.active })
      await refreshAll()
      setNotice(u.active ? `تم تعطيل حساب «${u.displayName}» وإلغاء جلساته النشطة.` : `تم إعادة تفعيل حساب «${u.displayName}».`)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setUserBusy(false)
    }
  }

  async function handleResetPassword(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (!resetTarget) return
    setError('')
    setNotice('')
    setUserBusy(true)
    try {
      await api(`admin/users/${encodeURIComponent(resetTarget.id)}/reset-password`, 'POST', { newPassword: resetPassword })
      const name = resetTarget.displayName
      setResetTarget(null)
      setResetPassword('')
      await refreshAll()
      setNotice(`تمت إعادة تعيين رمز الدخول للمستخدم «${name}» وإغلاق جميع جلساته السابقة.`)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setUserBusy(false)
    }
  }

  async function handleAssignMember(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (!assignProjectId || !assignUserId) return
    setError('')
    setNotice('')
    setAssignBusy(true)
    try {
      await api(`admin/projects/${encodeURIComponent(assignProjectId)}/members`, 'POST', {
        userId: assignUserId,
        role: assignRole,
      })
      const proj = projects.find((p) => p.id === assignProjectId)
      const usr = users.find((u) => u.id === assignUserId)
      await refreshAll()
      setNotice(
        `تم ربط «${usr?.displayName ?? 'المشرف'}» بمشروع «${proj?.name ?? ''}» بصلاحية «${PROJECT_ROLE_LABELS[assignRole]}».`,
      )
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setAssignBusy(false)
    }
  }

  async function handleFilterAudits(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setAuditBusy(true)
    setError('')
    try {
      const params = new URLSearchParams({ limit: '100' })
      if (opFilter) params.set('operation', opFilter)
      if (actorFilter) params.set('actorId', actorFilter)
      if (fromDate) params.set('fromDate', fromDate)
      if (toDate) params.set('toDate', toDate)
      const list = await api<AdminAuditEventRecord[]>(`admin/audit-logs?${params.toString()}`)
      setAudits(list)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setAuditBusy(false)
    }
  }

  const activeUsersList = users.filter((u) => u.active)

  return (
    <div className="page-stack">
      <div className="subpage-header">
        <div>
          <p className="eyebrow">إدارة النظام والأمان — للمدير فقط</p>
          <h1>إدارة النظام</h1>
        </div>
        <div className="form-actions">
          {activeTab === 'users' && !loading && status && (
            <button
              type="button"
              className="button-link"
              onClick={() => { setError(''); setCreateUserOpen(true) }}
            >
              <Icon name="plus" />
              إنشاء حساب جديد
            </button>
          )}
          <Link className="button-secondary compact-btn" to="/trash">
            🗑️ سلة المحذوفات
          </Link>
          <Link className="button-secondary compact-btn" to="/">
            العودة للمشاريع
          </Link>
        </div>
      </div>

      {notice && <p className="success-banner" role="status">{notice}</p>}
      {error && <p className="field-error" role="alert">{error}</p>}

      {loading ? (
        <section className="detail-panel"><p className="muted-line">جارٍ تحميل بيانات إدارة النظام…</p></section>
      ) : !status ? (
        <section className="detail-panel">
          <p className="muted-line">يتعذر عرض إدارة النظام. تأكد من امتلاك حسابك صلاحية مدير النظام.</p>
        </section>
      ) : (
        <>
          <div className="admin-tabs" role="tablist" aria-label="أقسام إدارة النظام">
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'users'}
              onClick={() => selectTab('users')}
            >
              إدارة المستخدمين ({users.length})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'projects'}
              onClick={() => selectTab('projects')}
            >
              ربط المشرفين بالمشاريع ({projects.length})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'status'}
              onClick={() => selectTab('status')}
            >
              حالة النظام والنسخ الاحتياطي
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'audit'}
              onClick={() => selectTab('audit')}
            >
              سجل التدقيق ({status.counts.auditEvents})
            </button>
          </div>

          {/* Tab 1: User Account & Role Management */}
          {activeTab === 'users' && (
            <section className="detail-panel" aria-labelledby="users-mgmt-title">
              <div className="field-item-head" style={{ marginBlockEnd: '14px' }}>
                <h2 id="users-mgmt-title">إدارة حسابات المستخدمين والصلاحيات ({users.length})</h2>
              </div>

              <div className="admin-users-list">
                {users.map((u) => {
                  const isSelf = u.id === currentUserId
                  const savedProfile = accessProfileFromUser(u)
                  const draft = accessDrafts[u.id] ?? savedProfile
                  const isExternal = draft.accountType !== 'internal'
                  const changed = !accessProfilesEqual(draft, savedProfile)
                  return (
                    <article key={u.id} className="admin-user-card" style={{ flexDirection: 'column', alignItems: 'stretch', gap: '12px' }}>
                      <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
                        <div className="admin-user-info">
                          <strong>{u.displayName}</strong>
                          <span className="muted-line" dir="ltr">{u.login ?? '—'}</span>
                          <div className="badge-row">
                            <span className={`status-pill ${u.active ? 'status-pill--done' : 'status-pill--fix'}`}>
                              {u.active ? 'نشط' : 'معطّل'}
                            </span>
                            <span className="role-chip">{ACCOUNT_TYPE_LABELS[savedProfile.accountType]}</span>
                            {savedProfile.isSystemAdmin && <span className="role-chip">مدير النظام</span>}
                            {savedProfile.canApplyOfficialStamp && <span className="role-chip">المدير التنفيذي (ختم الجمعية)</span>}
                            {savedProfile.accountType === 'internal' && (
                              <>
                                <span className="role-chip">المشاريع: {MODULE_LEVEL_LABELS[savedProfile.moduleAccess.projects]}</span>
                                <span className="role-chip">المخزون: {MODULE_LEVEL_LABELS[savedProfile.moduleAccess.inventory]}</span>
                                <span className="role-chip">الإدارة: {MODULE_LEVEL_LABELS[savedProfile.moduleAccess.management]}</span>
                              </>
                            )}
                          </div>
                        </div>
                        <div className="button-row">
                          <button
                            type="button"
                            className="button-secondary compact-btn"
                            disabled={userBusy || !u.login}
                            onClick={() => { setError(''); setResetTarget(u); setResetPassword('') }}
                          >
                            إعادة تعيين رمز الدخول
                          </button>
                          <button
                            type="button"
                            className="button-secondary compact-btn"
                            disabled={userBusy || (isSelf && u.active)}
                            onClick={() => void handleToggleActive(u)}
                          >
                            {u.active ? 'تعطيل الحساب' : 'تفعيل الحساب'}
                          </button>
                        </div>
                      </div>

                      <div
                        style={{
                          display: 'grid',
                          gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))',
                          gap: '10px',
                          alignItems: 'end',
                          paddingTop: '8px',
                          borderTop: '1px solid var(--border-subtle, #e2e8f0)',
                        }}
                      >
                        <label style={{ display: 'flex', flexDirection: 'column', gap: '4px', fontSize: '0.88rem' }}>
                          <span>نوع الحساب</span>
                          <select
                            aria-label={`نوع حساب ${u.displayName}`}
                            value={draft.accountType}
                            disabled={userBusy || isSelf}
                            onChange={(e) => {
                              const nextType = e.target.value as AccountType
                              updateUserDraft(u.id, (prev) =>
                                nextType === 'internal'
                                  ? { ...prev, accountType: nextType }
                                  : {
                                      accountType: nextType,
                                      isSystemAdmin: false,
                                      canApplyOfficialStamp: false,
                                      moduleAccess: { projects: 'hidden', inventory: 'hidden', management: 'hidden' },
                                      defaultLandingModule: 'portal',
                                    },
                              )
                            }}
                          >
                            <option value="internal">داخلي</option>
                            <option value="contractor">مقاول</option>
                            <option value="consultant">مكتب هندسي</option>
                          </select>
                        </label>

                        <label style={{ display: 'flex', flexDirection: 'column', gap: '4px', fontSize: '0.88rem' }}>
                          <span>قسم المشاريع</span>
                          <select
                            aria-label={`صلاحية المشاريع لـ ${u.displayName}`}
                            value={isExternal ? 'hidden' : draft.moduleAccess.projects}
                            disabled={userBusy || isExternal}
                            onChange={(e) =>
                              updateUserDraft(u.id, (prev) => ({
                                ...prev,
                                moduleAccess: { ...prev.moduleAccess, projects: e.target.value as ModuleAccessLevel },
                              }))
                            }
                          >
                            <option value="hidden">مخفي</option>
                            <option value="viewer">مطّلع</option>
                            <option value="supervisor">مشرف</option>
                            <option value="dept_manager">مدير قسم</option>
                          </select>
                        </label>

                        <label style={{ display: 'flex', flexDirection: 'column', gap: '4px', fontSize: '0.88rem' }}>
                          <span>قسم المخزون</span>
                          <select
                            aria-label={`صلاحية المخزون لـ ${u.displayName}`}
                            value={isExternal ? 'hidden' : draft.moduleAccess.inventory}
                            disabled={userBusy || isExternal}
                            onChange={(e) =>
                              updateUserDraft(u.id, (prev) => ({
                                ...prev,
                                moduleAccess: { ...prev.moduleAccess, inventory: e.target.value as ModuleAccessLevel },
                              }))
                            }
                          >
                            <option value="hidden">مخفي</option>
                            <option value="viewer">مطّلع</option>
                            <option value="supervisor">مشرف</option>
                            <option value="dept_manager">مدير قسم</option>
                          </select>
                        </label>

                        <label style={{ display: 'flex', flexDirection: 'column', gap: '4px', fontSize: '0.88rem' }}>
                          <span>قسم الإدارة</span>
                          <select
                            aria-label={`صلاحية الإدارة لـ ${u.displayName}`}
                            value={isExternal ? 'hidden' : draft.moduleAccess.management}
                            disabled={userBusy || isExternal}
                            onChange={(e) =>
                              updateUserDraft(u.id, (prev) => ({
                                ...prev,
                                moduleAccess: { ...prev.moduleAccess, management: e.target.value as ModuleAccessLevel },
                              }))
                            }
                          >
                            <option value="hidden">مخفي</option>
                            <option value="viewer">مطّلع</option>
                            <option value="supervisor">مشرف</option>
                            <option value="dept_manager">مدير قسم</option>
                          </select>
                        </label>

                        <label style={{ display: 'flex', flexDirection: 'column', gap: '4px', fontSize: '0.88rem' }}>
                          <span>القسم الافتراضي</span>
                          <select
                            aria-label={`القسم الافتراضي لـ ${u.displayName}`}
                            value={isExternal ? 'portal' : draft.defaultLandingModule}
                            disabled={userBusy || isExternal}
                            onChange={(e) =>
                              updateUserDraft(u.id, (prev) => ({
                                ...prev,
                                defaultLandingModule: e.target.value as LandingModule,
                              }))
                            }
                          >
                            <option value="projects">{LANDING_MODULE_LABELS.projects}</option>
                            <option value="inventory">{LANDING_MODULE_LABELS.inventory}</option>
                            <option value="management">{LANDING_MODULE_LABELS.management}</option>
                            <option value="portal">{LANDING_MODULE_LABELS.portal}</option>
                          </select>
                        </label>

                        <label style={{ display: 'flex', alignItems: 'center', gap: '8px', minHeight: '44px', fontSize: '0.9rem' }}>
                          <input
                            type="checkbox"
                            checked={!isExternal && draft.isSystemAdmin}
                            disabled={userBusy || isSelf || isExternal}
                            onChange={(e) =>
                              updateUserDraft(u.id, (prev) => ({
                                ...prev,
                                isSystemAdmin: e.target.checked,
                              }))
                            }
                          />
                          <span>مدير النظام</span>
                        </label>

                        <label style={{ display: 'flex', alignItems: 'center', gap: '8px', minHeight: '44px', fontSize: '0.9rem' }}>
                          <input
                            type="checkbox"
                            checked={!isExternal && draft.canApplyOfficialStamp}
                            disabled={userBusy || isExternal}
                            onChange={(e) =>
                              updateUserDraft(u.id, (prev) => ({
                                ...prev,
                                canApplyOfficialStamp: e.target.checked,
                              }))
                            }
                          />
                          <span>المدير التنفيذي (ختم الجمعية)</span>
                        </label>

                        <div>
                          <button
                            type="button"
                            className="button-link compact-btn"
                            disabled={userBusy || !changed}
                            onClick={() => void handleSaveUserAccess(u)}
                          >
                            حفظ الصلاحيات
                          </button>
                        </div>
                      </div>
                    </article>
                  )
                })}
              </div>

              {/* Slide-Over Drawer: Create User */}
              <SlideOverDrawer
                open={createUserOpen}
                title="إنشاء حساب جديد"
                subtitle="تحديد نوع الحساب ومستويات الأقسام الثلاثة والقسم الافتراضي"
                onClose={() => setCreateUserOpen(false)}
              >
                <form className="project-form inline-edit-form" onSubmit={(e) => void handleCreateUser(e)}>
                  <div className="field-group">
                    <label htmlFor="admin-new-login">اسم الدخول (إنجليزي وأرقام)</label>
                    <input
                      id="admin-new-login"
                      type="text"
                      dir="ltr"
                      required
                      minLength={3}
                      maxLength={64}
                      placeholder="supervisor.ahmed"
                      value={newLogin}
                      onChange={(e) => setNewLogin(e.target.value)}
                    />
                  </div>
                  <div className="field-group">
                    <label htmlFor="admin-new-name">الاسم الظاهر بالعربية</label>
                    <input
                      id="admin-new-name"
                      type="text"
                      required
                      maxLength={120}
                      placeholder="م. أحمد العتيبي"
                      value={newName}
                      onChange={(e) => setNewName(e.target.value)}
                    />
                  </div>
                  <div className="field-group">
                    <label htmlFor="admin-new-account-type">نوع الحساب</label>
                    <select
                      id="admin-new-account-type"
                      value={newAccountType}
                      onChange={(e) => {
                        const next = e.target.value as AccountType
                        setNewAccountType(next)
                        if (next !== 'internal') {
                          setNewIsSystemAdmin(false)
                          setNewCanApplyOfficialStamp(false)
                          setNewProjectsLevel('hidden')
                          setNewInventoryLevel('hidden')
                          setNewManagementLevel('hidden')
                          setNewDefaultLanding('portal')
                        }
                      }}
                    >
                      <option value="internal">داخلي (موظف / مشرف الجمعية)</option>
                      <option value="contractor">مقاول (معزول عن الأقسام الداخلية)</option>
                      <option value="consultant">مكتب هندسي (معزول عن الأقسام الداخلية)</option>
                    </select>
                  </div>

                  {newAccountType === 'internal' && (
                    <>
                      <div className="form-grid-two">
                        <div className="field-group">
                          <label htmlFor="admin-new-projects">قسم المشاريع</label>
                          <select
                            id="admin-new-projects"
                            value={newProjectsLevel}
                            onChange={(e) => setNewProjectsLevel(e.target.value as ModuleAccessLevel)}
                          >
                            <option value="hidden">مخفي</option>
                            <option value="viewer">مطّلع</option>
                            <option value="supervisor">مشرف</option>
                            <option value="dept_manager">مدير قسم</option>
                          </select>
                        </div>
                        <div className="field-group">
                          <label htmlFor="admin-new-inventory">قسم المخزون</label>
                          <select
                            id="admin-new-inventory"
                            value={newInventoryLevel}
                            onChange={(e) => setNewInventoryLevel(e.target.value as ModuleAccessLevel)}
                          >
                            <option value="hidden">مخفي</option>
                            <option value="viewer">مطّلع</option>
                            <option value="supervisor">مشرف</option>
                            <option value="dept_manager">مدير قسم</option>
                          </select>
                        </div>
                        <div className="field-group">
                          <label htmlFor="admin-new-management">قسم الإدارة</label>
                          <select
                            id="admin-new-management"
                            value={newManagementLevel}
                            onChange={(e) => setNewManagementLevel(e.target.value as ModuleAccessLevel)}
                          >
                            <option value="hidden">مخفي</option>
                            <option value="viewer">مطّلع</option>
                            <option value="supervisor">مشرف</option>
                            <option value="dept_manager">مدير قسم</option>
                          </select>
                        </div>
                        <div className="field-group">
                          <label htmlFor="admin-new-landing">القسم الافتراضي عند الدخول</label>
                          <select
                            id="admin-new-landing"
                            value={newDefaultLanding}
                            onChange={(e) => setNewDefaultLanding(e.target.value as LandingModule)}
                          >
                            <option value="projects">{LANDING_MODULE_LABELS.projects}</option>
                            <option value="inventory">{LANDING_MODULE_LABELS.inventory}</option>
                            <option value="management">{LANDING_MODULE_LABELS.management}</option>
                            <option value="portal">{LANDING_MODULE_LABELS.portal}</option>
                          </select>
                        </div>
                      </div>
                      <label style={{ display: 'flex', alignItems: 'center', gap: '8px', minHeight: '44px' }}>
                        <input
                          type="checkbox"
                          checked={newIsSystemAdmin}
                          onChange={(e) => setNewIsSystemAdmin(e.target.checked)}
                        />
                        <span>منح صلاحية «مدير النظام» (إدارة الحسابات وسجل التدقيق)</span>
                      </label>
                      <label style={{ display: 'flex', alignItems: 'center', gap: '8px', minHeight: '44px' }}>
                        <input
                          type="checkbox"
                          checked={newCanApplyOfficialStamp}
                          onChange={(e) => setNewCanApplyOfficialStamp(e.target.checked)}
                        />
                        <span>المدير التنفيذي — صلاحية إرفاق «ختم الجمعية الرسمي» في الاعتمادات</span>
                      </label>
                    </>
                  )}

                  <div className="field-group">
                    <label htmlFor="admin-new-pw">رمز الدخول (4 أرقام)</label>
                    <input
                      id="admin-new-pw"
                      type="password"
                      dir="ltr"
                      inputMode="numeric"
                      pattern="[0-9]{4}"
                      autoComplete="new-password"
                      placeholder="0000"
                      required
                      minLength={4}
                      maxLength={4}
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value.replace(/\D/g, '').slice(0, 4))}
                    />
                  </div>
                  {error && <p className="field-error" role="alert">{error}</p>}
                  <div className="form-actions">
                    <button type="submit" className="button-link" disabled={userBusy}>
                      {userBusy ? 'جارٍ الإنشاء…' : 'إنشاء الحساب'}
                    </button>
                    <button type="button" className="button-secondary" onClick={() => setCreateUserOpen(false)}>
                      إلغاء
                    </button>
                  </div>
                </form>
              </SlideOverDrawer>

              {/* Slide-Over Drawer: Reset User PIN */}
              <SlideOverDrawer
                open={Boolean(resetTarget)}
                title={resetTarget ? `إعادة تعيين رمز الدخول: ${resetTarget.displayName}` : 'إعادة تعيين رمز الدخول'}
                subtitle={resetTarget?.login ? `الحساب: ${resetTarget.login}` : undefined}
                onClose={() => { setResetTarget(null); setResetPassword('') }}
              >
                {resetTarget && (
                  <form className="project-form inline-edit-form" onSubmit={(e) => void handleResetPassword(e)}>
                    <div className="field-group">
                      <label htmlFor="admin-reset-pw">رمز الدخول الجديد (4 أرقام)</label>
                      <input
                        id="admin-reset-pw"
                        type="password"
                        dir="ltr"
                        inputMode="numeric"
                        pattern="[0-9]{4}"
                        autoComplete="new-password"
                        placeholder="0000"
                        required
                        minLength={4}
                        maxLength={4}
                        value={resetPassword}
                        onChange={(e) => setResetPassword(e.target.value.replace(/\D/g, '').slice(0, 4))}
                      />
                    </div>
                    {error && <p className="field-error" role="alert">{error}</p>}
                    <div className="form-actions">
                      <button type="submit" className="button-link" disabled={userBusy}>حفظ رمز الدخول الجديد</button>
                      <button type="button" className="button-secondary" onClick={() => { setResetTarget(null); setResetPassword('') }}>
                        إلغاء
                      </button>
                    </div>
                  </form>
                )}
              </SlideOverDrawer>
            </section>
          )}

          {/* Tab 2: Assign Supervisors & Members to Projects */}
          {activeTab === 'projects' && (
            <section className="detail-panel" aria-labelledby="projects-assign-title">
              <h2 id="projects-assign-title">ربط المشرفين بالمشاريع ({projects.length})</h2>
              <p className="muted-line">
                أضف مشرفًا أو عضوًا مشاركًا إلى أي مشروع قائم دون إنشاء نسخ مكررة. إضافة «مشرف مسؤول» إضافي متاحة للمشاريع المشتركة فقط.
              </p>

              <form className="project-form admin-subform" onSubmit={(e) => void handleAssignMember(e)}>
                <h3>ربط مشرف بمشروع</h3>
                <div className="form-grid-two">
                  <div className="field-group">
                    <label htmlFor="assign-project">المشروع</label>
                    <select
                      id="assign-project"
                      value={assignProjectId}
                      onChange={(e) => setAssignProjectId(e.target.value)}
                      required
                    >
                      {projects.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name} ({p.kind === 'shared' ? 'مشترك' : 'مستقل'})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="field-group">
                    <label htmlFor="assign-user">المستخدم النشط</label>
                    <select
                      id="assign-user"
                      value={assignUserId}
                      onChange={(e) => setAssignUserId(e.target.value)}
                      required
                    >
                      {activeUsersList.map((u) => (
                        <option key={u.id} value={u.id}>
                          {u.displayName} ({u.login ?? '—'})
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
                <div className="field-group">
                  <label htmlFor="assign-role">دور المشرف في المشروع</label>
                  <select
                    id="assign-role"
                    value={assignRole}
                    onChange={(e) => setAssignRole(e.target.value as 'member' | 'responsible')}
                  >
                    <option value="member">مشرف مشارك (member)</option>
                    <option value="responsible">مشرف مسؤول (responsible)</option>
                  </select>
                </div>
                <div className="button-row">
                  <button
                    type="submit"
                    className="button-link"
                    disabled={assignBusy || !assignProjectId || !assignUserId}
                  >
                    {assignBusy ? 'جارٍ الربط…' : 'ربط بالمشروع'}
                  </button>
                </div>
              </form>

              <div className="admin-users-list">
                {projects.map((p) => (
                  <article key={p.id} className="admin-user-card">
                    <div className="admin-user-info">
                      <strong>
                        <Link to={`/projects/${encodeURIComponent(p.id)}`}>{p.name}</Link>
                      </strong>
                      <div className="badge-row">
                        <span className={`badge ${p.kind === 'shared' ? 'badge-shared' : 'badge-independent'}`}>
                          {p.kind === 'shared' ? 'مشروع مشترك' : 'مشروع مستقل'}
                        </span>
                        {p.members.length === 0 ? (
                          <span className="muted-line">لا يوجد مشرفون مكلّفون</span>
                        ) : (
                          p.members.map((m) => (
                            <span key={m.userId} className="role-chip">
                              {m.displayName} — {PROJECT_ROLE_LABELS[m.role] ?? m.role}
                            </span>
                          ))
                        )}
                      </div>
                    </div>
                    <div className="button-row">
                      <Link className="button-secondary compact-btn" to={`/projects/${encodeURIComponent(p.id)}`}>
                        فتح المشروع
                      </Link>
                    </div>
                  </article>
                ))}
              </div>
            </section>
          )}

          {/* Tab 3: System Health & Backup Overview */}
          {activeTab === 'status' && (
            <section className="detail-panel" aria-labelledby="sys-status-title">
              <div className="section-title-row">
                <h2 id="sys-status-title">حالة النظام والنسخ الاحتياطي</h2>
                <span className="status-pill status-pill--done">
                  {status.databaseConnected ? 'قاعدة البيانات متصلة' : 'غير متصل'}
                </span>
              </div>

              <div className="admin-kpi-grid">
                <div className="admin-kpi-card">
                  <span className="muted-line">المشاريع</span>
                  <strong>{status.counts.projects}</strong>
                </div>
                <div className="admin-kpi-card">
                  <span className="muted-line">المستخدمون النشطون</span>
                  <strong>{status.counts.activeUsers} / {status.counts.users}</strong>
                </div>
                <div className="admin-kpi-card">
                  <span className="muted-line">الزيارات والاستمارات</span>
                  <strong>{status.counts.visits} · {status.counts.formSubmissions}</strong>
                </div>
                <div className="admin-kpi-card">
                  <span className="muted-line">ملفات التخزين</span>
                  <strong>{status.storage.fileCount} ({formatBytes(status.storage.totalBytes)})</strong>
                </div>
              </div>

              <div className="backup-status-box">
                <h3>حالة النسخ الاحتياطي</h3>
                {status.latestBackup ? (
                  <p>
                    <strong>آخر نسخة احتياطية:</strong>{' '}
                    <span dir="ltr">{status.latestBackup.name}</span> · {status.latestBackup.createdAtSaudi} ·{' '}
                    {formatBytes(status.latestBackup.totalBytes)} ({status.latestBackup.attachmentCount} مرفق) ·{' '}
                    {status.latestBackup.manifestValid ? 'فهرس التحقق سليم' : 'تحقق من سلامة الفهرس'} — إجمالي النسخ المحفوظة: {status.backupCount}
                  </p>
                ) : (
                  <p className="muted-line">
                    لم تُسجَّل نسخة احتياطية بعد في مجلد <code>backups/</code>. نفّذ الأمر <code>npm run backup</code> لأخذ أول نسخة احتياطية كاملة.
                  </p>
                )}
                <details className="ops-instructions">
                  <summary>إرشادات الجدولة التلقائية للنسخ الاحتياطي (Windows وLinux)</summary>
                  <div className="ops-instructions-body">
                    <p><strong>تشغيل يدوي فوري:</strong></p>
                    <pre className="code-block" dir="ltr">npm run backup</pre>
                    <p><strong>على Windows (مجدول المهام Task Scheduler — يوميًا الساعة 2 صباحًا):</strong></p>
                    <pre className="code-block" dir="ltr">powershell.exe -ExecutionPolicy Bypass -File scripts\windows\backup-masajid.ps1</pre>
                    <p><strong>على Linux (جدولة cron يومية الساعة 2 صباحًا):</strong></p>
                    <pre className="code-block" dir="ltr">0 2 * * * cd /opt/masajid-system &amp;&amp; npm run backup -- --keep 14 &gt;&gt; /var/log/masajid-backup.log 2&gt;&amp;1</pre>
                  </div>
                </details>
              </div>
            </section>
          )}

          {/* Tab 4: Read-Only Audit Log */}
          {activeTab === 'audit' && (
            <section className="detail-panel" aria-labelledby="audit-log-title">
              <h2 id="audit-log-title">سجل التدقيق (للقراءة فقط)</h2>
              <p className="muted-line">
                إجمالي الأحداث المسجّلة: {status.counts.auditEvents}. يعرض أحدث السجلات بتوقيت السعودية (`Asia/Riyadh`).
              </p>

              <form className="audit-filter-bar" onSubmit={(e) => void handleFilterAudits(e)}>
                <label>
                  <span>المستخدم</span>
                  <select value={actorFilter} onChange={(e) => setActorFilter(e.target.value)}>
                    <option value="">جميع المستخدمين</option>
                    {users.map((u) => (
                      <option key={u.id} value={u.id}>{u.displayName}</option>
                    ))}
                  </select>
                </label>
                <label>
                  <span>نوع العملية</span>
                  <select value={opFilter} onChange={(e) => setOpFilter(e.target.value)}>
                    <option value="">كل العمليات</option>
                    <option value="INSERT">إنشاء (INSERT)</option>
                    <option value="UPDATE">تعديل (UPDATE)</option>
                    <option value="PASSWORD_CHANGE">تغيير كلمة مرور</option>
                    <option value="PASSWORD_RESET">إعادة تعيين كلمة مرور</option>
                  </select>
                </label>
                <label>
                  <span>من تاريخ</span>
                  <input type="date" dir="ltr" value={fromDate} onChange={(e) => setFromDate(e.target.value)} />
                </label>
                <label>
                  <span>إلى تاريخ</span>
                  <input type="date" dir="ltr" value={toDate} onChange={(e) => setToDate(e.target.value)} />
                </label>
                <button type="submit" className="button-link compact-btn" disabled={auditBusy}>
                  {auditBusy ? 'جارٍ التصفية…' : 'تصفية'}
                </button>
              </form>

              {audits.length === 0 ? (
                <p className="muted-line">لا توجد أحداث تدقيق مطابقة للتصفية المحددة.</p>
              ) : (
                <div className="audit-table-wrap">
                  <table className="audit-table">
                    <thead>
                      <tr>
                        <th>الوقت (السعودية)</th>
                        <th>المستخدم</th>
                        <th>العملية</th>
                        <th>الجدول</th>
                        <th>معرّف السجل</th>
                      </tr>
                    </thead>
                    <tbody>
                      {audits.map((ev) => (
                        <tr key={ev.id}>
                          <td>{formatSaudiDateTime(ev.occurredAt)}</td>
                          <td>{ev.actorName}</td>
                          <td>{OP_LABELS[ev.operation] ?? ev.operation}</td>
                          <td dir="ltr">{ev.tableName}</td>
                          <td dir="ltr">{ev.recordId.slice(0, 14)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          )}
        </>
      )}
    </div>
  )
}
