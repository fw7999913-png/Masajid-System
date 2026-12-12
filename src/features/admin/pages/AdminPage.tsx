// Phase 9 Admin Dashboard (/admin): strictly restricted to system_admin users.
// Shows system & backup health, read-only audit log with filters, and user account management.
import { useEffect, useState, type FormEvent } from 'react'
import { Link } from 'react-router'
import type {
  AdminAuditEventRecord,
  AdminSystemStatus,
  AdminUserRecord,
  AssignableUserRole,
} from '../../../../shared/admin'
import { api, errorMessage } from '../../../shared/lib/api'
import { formatSaudiDateTime } from '../../../shared/lib/formatDateTime'

const ROLE_LABELS: Record<string, string> = {
  system_admin: 'مدير النظام',
  supervisor: 'مشرف ميداني',
  employee: 'موظف',
  lesson_approver: 'معتمد دروس',
}

const OP_LABELS: Record<string, string> = {
  INSERT: 'إنشاء',
  UPDATE: 'تعديل',
  DELETE: 'حذف',
  PASSWORD_CHANGE: 'تغيير كلمة مرور',
  PASSWORD_RESET: 'إعادة تعيين كلمة مرور',
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} بايت`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} ك.ب`
  return `${(bytes / (1024 * 1024)).toFixed(2)} م.ب`
}

export function AdminPage({ currentUserId }: { currentUserId: string }) {
  const [status, setStatus] = useState<AdminSystemStatus | null>(null)
  const [users, setUsers] = useState<AdminUserRecord[]>([])
  const [audits, setAudits] = useState<AdminAuditEventRecord[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  // Create user form
  const [newLogin, setNewLogin] = useState('')
  const [newName, setNewName] = useState('')
  const [newRole, setNewRole] = useState<AssignableUserRole>('supervisor')
  const [newPassword, setNewPassword] = useState('')
  const [userBusy, setUserBusy] = useState(false)

  // Reset password inline modal/row
  const [resetTarget, setResetTarget] = useState<AdminUserRecord | null>(null)
  const [resetPassword, setResetPassword] = useState('')

  // Audit filter
  const [opFilter, setOpFilter] = useState('')
  const [actorFilter, setActorFilter] = useState('')
  const [fromDate, setFromDate] = useState('')
  const [toDate, setToDate] = useState('')
  const [auditBusy, setAuditBusy] = useState(false)

  async function refreshAll() {
    const [st, us, au] = await Promise.all([
      api<AdminSystemStatus>('admin/status'),
      api<AdminUserRecord[]>('admin/users'),
      api<AdminAuditEventRecord[]>('admin/audit-logs?limit=50'),
    ])
    setStatus(st)
    setUsers(us)
    setAudits(au)
  }

  useEffect(() => {
    document.title = 'لوحة المدير والأمان | مساجد'
    let active = true
    Promise.all([
      api<AdminSystemStatus>('admin/status'),
      api<AdminUserRecord[]>('admin/users'),
      api<AdminAuditEventRecord[]>('admin/audit-logs?limit=50'),
    ])
      .then(([st, us, au]) => {
        if (!active) return
        setStatus(st)
        setUsers(us)
        setAudits(au)
      })
      .catch((err) => {
        if (active) setError(errorMessage(err))
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => { active = false }
  }, [])

  async function handleCreateUser(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setError('')
    setNotice('')
    setUserBusy(true)
    try {
      const created = await api<{ id: string; login: string; displayName: string }>('admin/users', 'POST', {
        login: newLogin.trim(),
        displayName: newName.trim(),
        role: newRole,
        password: newPassword,
      })
      setNewLogin('')
      setNewName('')
      setNewPassword('')
      await refreshAll()
      setNotice(`تم إنشاء حساب «${created.displayName}» (${created.login}) بنجاح.`)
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
      setNotice(`تمت إعادة تعيين كلمة مرور «${name}» وإغلاق جميع جلساته السابقة.`)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setUserBusy(false)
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

  return (
    <div className="page-stack">
      <div className="subpage-header">
        <div>
          <p className="eyebrow">إدارة النظام والأمان — للمدير فقط</p>
          <h1>لوحة المدير وحالة النظام</h1>
        </div>
        <Link className="button-secondary compact-btn" to="/">
          العودة للمشاريع
        </Link>
      </div>

      {notice && <p className="success-banner" role="status">{notice}</p>}
      {error && <p className="field-error" role="alert">{error}</p>}

      {loading ? (
        <section className="detail-panel"><p className="muted-line">جارٍ تحميل حالة النظام وسجل التدقيق…</p></section>
      ) : !status ? (
        <section className="detail-panel">
          <p className="muted-line">يتعذر عرض لوحة المدير. تأكد من امتلاك حسابك صلاحية مدير النظام.</p>
        </section>
      ) : (
        <>
          {/* 1. System Health & Backup Overview */}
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

          {/* 2. User Account Management */}
          <section className="detail-panel" aria-labelledby="users-mgmt-title">
            <h2 id="users-mgmt-title">إدارة حسابات المستخدمين ({users.length})</h2>

            <form className="project-form admin-subform" onSubmit={(e) => void handleCreateUser(e)}>
              <h3>إنشاء حساب جديد</h3>
              <div className="form-grid-two">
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
              </div>
              <div className="form-grid-two">
                <div className="field-group">
                  <label htmlFor="admin-new-role">الصلاحية / الدور</label>
                  <select
                    id="admin-new-role"
                    value={newRole}
                    onChange={(e) => setNewRole(e.target.value as AssignableUserRole)}
                  >
                    <option value="supervisor">مشرف ميداني (supervisor)</option>
                    <option value="employee">موظف (employee)</option>
                    <option value="system_admin">مدير نظام (system_admin)</option>
                  </select>
                </div>
                <div className="field-group">
                  <label htmlFor="admin-new-pw">كلمة المرور المبدئية (10+ أحرف وأرقام)</label>
                  <input
                    id="admin-new-pw"
                    type="password"
                    dir="ltr"
                    required
                    minLength={10}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                  />
                </div>
              </div>
              <div className="button-row">
                <button type="submit" className="button-link" disabled={userBusy}>
                  {userBusy ? 'جارٍ الإنشاء…' : 'إنشاء الحساب'}
                </button>
              </div>
            </form>

            {resetTarget && (
              <form className="project-form admin-subform admin-reset-box" onSubmit={(e) => void handleResetPassword(e)}>
                <h3>إعادة تعيين كلمة مرور: {resetTarget.displayName}</h3>
                <div className="field-group">
                  <label htmlFor="admin-reset-pw">كلمة المرور الجديدة (10+ أحرف وأرقام)</label>
                  <input
                    id="admin-reset-pw"
                    type="password"
                    dir="ltr"
                    required
                    minLength={10}
                    value={resetPassword}
                    onChange={(e) => setResetPassword(e.target.value)}
                  />
                </div>
                <div className="button-row">
                  <button type="submit" className="button-link" disabled={userBusy}>حفظ كلمة المرور الجديدة</button>
                  <button type="button" className="button-secondary" onClick={() => { setResetTarget(null); setResetPassword('') }}>
                    إلغاء
                  </button>
                </div>
              </form>
            )}

            <div className="admin-users-list">
              {users.map((u) => {
                const isSelf = u.id === currentUserId
                return (
                  <article key={u.id} className="admin-user-card">
                    <div className="admin-user-info">
                      <strong>{u.displayName}</strong>
                      <span className="muted-line" dir="ltr">{u.login ?? '—'}</span>
                      <div className="badge-row">
                        <span className={`status-pill ${u.active ? 'status-pill--done' : 'status-pill--fix'}`}>
                          {u.active ? 'نشط' : 'معطّل'}
                        </span>
                        {u.roles.map((r) => (
                          <span key={r} className="role-chip">{ROLE_LABELS[r] ?? r}</span>
                        ))}
                      </div>
                    </div>
                    <div className="button-row">
                      <button
                        type="button"
                        className="button-secondary compact-btn"
                        disabled={userBusy || !u.login}
                        onClick={() => { setResetTarget(u); setResetPassword('') }}
                      >
                        إعادة تعيين كلمة المرور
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
                  </article>
                )
              })}
            </div>
          </section>

          {/* 3. Read-Only Audit Log */}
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
        </>
      )}
    </div>
  )
}
