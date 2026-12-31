import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router'
import type { OfficialStampInfo } from '../../shared/approvals'
import type { Person, ProjectRecord } from '../../shared/projects'
import type { SavedSignatureRecord } from '../../shared/signatures'
import {
  archiveOfficialStamp,
  getOfficialStampStatus,
  officialStampContentUrl,
  uploadOfficialStamp,
} from '../features/approvals/data/approvalsClient'
import { SignaturePadModal } from '../features/signatures/components/SignaturePadModal'
import { Icon } from '../shared/components/Icon'
import { api, errorMessage, uploadBinaryEndpoint } from '../shared/lib/api'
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
  if (user.canApplyOfficialStamp) return 'المدير التنفيذي'
  if (user.isAdmin) return 'مدير النظام'
  if (user.roles?.includes('supervisor')) return 'مشرف مشاريع ميدانية'
  if (user.roles?.includes('employee')) return 'موظف الجمعية'
  return 'مشرف مشاريع ميدانية'
}

export function ProfilePage({
  user,
  projects,
  connected = false,
  onLogout,
}: {
  user: Person
  projects: readonly ProjectRecord[]
  connected?: boolean
  onLogout: () => void
}) {
  const { guardNavigation } = useNavigationGuard()
  const [savedSignature, setSavedSignature] = useState<SavedSignatureRecord | null>(null)
  const [sigRevision, setSigRevision] = useState(0)
  const [demoSigDataUrl, setDemoSigDataUrl] = useState<string | null>(null)
  const [sigLoading, setSigLoading] = useState(connected)
  const [sigPadOpen, setSigPadOpen] = useState(false)
  const [sigNotice, setSigNotice] = useState('')
  const [sigError, setSigError] = useState('')

  const canManageOfficialStamp =
    user.accountType !== 'contractor' &&
    user.accountType !== 'consultant' &&
    (user.canApplyOfficialStamp === true || user.isAdmin === true)

  const [officialStamp, setOfficialStamp] = useState<OfficialStampInfo | null>(null)
  const [officialStampRev, setOfficialStampRev] = useState(0)
  const [demoOfficialStampUrl, setDemoOfficialStampUrl] = useState<string | null>(null)
  const [officialStampLoading, setOfficialStampLoading] = useState(connected && canManageOfficialStamp)
  const [officialStampBusy, setOfficialStampBusy] = useState(false)
  const [officialStampNotice, setOfficialStampNotice] = useState('')
  const [officialStampError, setOfficialStampError] = useState('')
  const officialStampInputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    document.title = 'البروفايل | نظام مساجد'
  }, [])

  useEffect(() => {
    if (!connected) return
    let active = true
    api<{ signature: SavedSignatureRecord | null }>('me/signature')
      .then((res) => {
        if (active) {
          setSavedSignature(res.signature ?? null)
          setSigLoading(false)
        }
      })
      .catch(() => {
        if (active) {
          setSavedSignature(null)
          setSigLoading(false)
        }
      })
    if (canManageOfficialStamp) {
      getOfficialStampStatus(connected)
        .then((res) => {
          if (active) {
            setOfficialStamp(res.stamp ?? null)
            setOfficialStampLoading(false)
          }
        })
        .catch(() => {
          if (active) {
            setOfficialStamp(null)
            setOfficialStampLoading(false)
          }
        })
    }
    return () => {
      active = false
    }
  }, [connected, canManageOfficialStamp])

  async function handleUploadOfficialStamp(file: File | null) {
    if (!file) return
    setOfficialStampError('')
    setOfficialStampNotice('')
    setOfficialStampBusy(true)
    try {
      if (!connected) {
        const reader = new FileReader()
        const dataUrl = await new Promise<string>((resolve, reject) => {
          reader.onload = () => resolve(String(reader.result ?? ''))
          reader.onerror = () => reject(new Error('تعذّر قراءة ملف الختم.'))
          reader.readAsDataURL(file)
        })
        setDemoOfficialStampUrl(dataUrl)
        setOfficialStampNotice('تم حفظ صورة ختم الجمعية الرسمي في جلسة المعاينة.')
        return
      }
      const res = await uploadOfficialStamp(file, file.name)
      setOfficialStamp(res.stamp)
      setOfficialStampRev((r) => r + 1)
      setOfficialStampNotice('تم حفظ ختم الجمعية الرسمي الشفاف بنجاح، وأصبح متاحًا للمدير التنفيذي عند التوقيع.')
    } catch (err) {
      setOfficialStampError(errorMessage(err))
    } finally {
      setOfficialStampBusy(false)
      if (officialStampInputRef.current) officialStampInputRef.current.value = ''
    }
  }

  async function handleArchiveOfficialStamp() {
    setOfficialStampError('')
    setOfficialStampNotice('')
    setOfficialStampBusy(true)
    try {
      if (!connected) {
        setDemoOfficialStampUrl(null)
        setOfficialStampNotice('تم حذف الختم من جلسة المعاينة.')
        return
      }
      await archiveOfficialStamp()
      setOfficialStamp(null)
      setOfficialStampNotice('تم إزالة صورة ختم الجمعية الرسمي.')
    } catch (err) {
      setOfficialStampError(errorMessage(err))
    } finally {
      setOfficialStampBusy(false)
    }
  }

  async function handleSavePersonalSignature(payload: { blob: Blob }) {
    setSigError('')
    setSigNotice('')
    if (!connected) {
      const reader = new FileReader()
      const dataUrl = await new Promise<string>((resolve, reject) => {
        reader.onload = () => resolve(String(reader.result ?? ''))
        reader.onerror = () => reject(new Error('read failed'))
        reader.readAsDataURL(payload.blob)
      })
      setDemoSigDataUrl(dataUrl)
      setSigPadOpen(false)
      setSigNotice('تم حفظ التوقيع الشفاف في جلسة المعاينة.')
      return
    }
    const res = await uploadBinaryEndpoint<{ signature: SavedSignatureRecord }>(
      'me/signature',
      payload.blob,
      { 'X-Filename': encodeURIComponent('personal-signature.png') },
    )
    setSavedSignature(res.signature)
    setSigRevision((r) => r + 1)
    setSigPadOpen(false)
    setSigNotice('تم حفظ توقيعك الشخصي الشفاف بنجاح وسيكون جاهزًا في الاعتمادات.')
  }

  async function handleArchiveSignature() {
    setSigError('')
    setSigNotice('')
    if (!connected) {
      setDemoSigDataUrl(null)
      setSigNotice('تم مسح التوقيع من جلسة المعاينة.')
      return
    }
    try {
      await api('me/signature/archive', 'POST', {})
      setSavedSignature(null)
      setSigNotice('تم حذف التوقيع المحفوظ.')
    } catch (err) {
      setSigError(errorMessage(err))
    }
  }

  const assignedCount = projects.filter((p) => p.assigned).length || projects.length
  const totalVisits = projects.reduce((sum, p) => sum + (p.metrics?.visitsCount ?? 0), 0)
  const completedForms = projects.reduce((sum, p) => sum + (p.metrics?.completedFormsCount ?? 0), 0)
  const hasSavedSig = connected ? Boolean(savedSignature) : Boolean(demoSigDataUrl)
  const hasOfficialStamp = connected ? Boolean(officialStamp) : Boolean(demoOfficialStampUrl)

  function handleLogout() {
    guardNavigation(() => {
      onLogout()
    })
  }

  return (
    <div className="bento-page bento-profile-page">
      {/* Top User Identity Card */}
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

      {/* Saved Personal Signature Card («توقيعي المحفوظ») */}
      <section className="bento-section" aria-labelledby="profile-saved-sig-title">
        <div className="bento-section-head">
          <h2 id="profile-saved-sig-title">توقيعي المحفوظ</h2>
          <span className="bento-status-pill bento-status-pill--live">
            {hasSavedSig ? 'جاهز للاعتمادات' : 'غير محفوظ بعد'}
          </span>
        </div>

        <div className="bento-card appr-profile-sig-card">
          <p className="appr-profile-sig-hint">
            ارسم توقيعك مرة واحدة بخلفية شفافة لاستخدامه مباشرة بضغطة زر عند اعتماد الوثائق والملفات الرسمية.
          </p>

          {sigLoading ? (
            <div className="appr-profile-sig-preview appr-profile-sig-preview--empty">
              <span>جارٍ تحميل التوقيع المحفوظ...</span>
            </div>
          ) : hasSavedSig ? (
            <div className="appr-profile-sig-preview">
              <img
                src={connected ? `/api/me/signature/content?v=${sigRevision}` : (demoSigDataUrl ?? '')}
                alt={`التوقيع الشخصي المحفوظ لـ ${user.name}`}
              />
            </div>
          ) : (
            <div className="appr-profile-sig-preview appr-profile-sig-preview--empty">
              <Icon name="pen" />
              <span>لم يتم حفظ توقيع شخصي بعد</span>
            </div>
          )}

          {sigNotice && (
            <p className="appr-inline-notice" role="status">
              {sigNotice}
            </p>
          )}
          {sigError && (
            <p className="appr-inline-error" role="alert">
              {sigError}
            </p>
          )}

          <div className="appr-profile-sig-actions">
            <button
              type="button"
              className="bento-new-project-btn"
              onClick={() => setSigPadOpen(true)}
            >
              <Icon name="pen" />
              <span>{hasSavedSig ? 'تحديث التوقيع' : 'رسم وحفظ توقيعي'}</span>
            </button>
            {hasSavedSig && (
              <button
                type="button"
                className="button-secondary"
                onClick={handleArchiveSignature}
              >
                <Icon name="trash" />
                <span>حذف التوقيع</span>
              </button>
            )}
          </div>
        </div>
      </section>

      {/* Official Association Stamp Card (Strictly visible to CEO or System Admin only) */}
      {canManageOfficialStamp && (
        <section className="bento-section" aria-labelledby="profile-official-stamp-title">
          <div className="bento-section-head">
            <h2 id="profile-official-stamp-title">ختم الجمعية الرسمي</h2>
            <span className="bento-status-pill bento-status-pill--live">
              {hasOfficialStamp ? 'مرفوع وجاهز للمدير التنفيذي' : 'غير مرفوع بعد'}
            </span>
          </div>

          <div className="bento-card appr-profile-sig-card">
            <p className="appr-profile-sig-hint">
              ارفع صورة ختم الجمعية الرسمي الشفاف (PNG بخلفية شفافة) مرة واحدة؛ ويقتصر إرفاقه عند التوقيع على حساب المدير التنفيذي فقط.
            </p>

            <input
              ref={officialStampInputRef}
              type="file"
              accept="image/png,image/webp"
              className="sr-only"
              aria-label="رفع صورة ختم الجمعية الرسمي الشفاف PNG"
              onChange={(e) => void handleUploadOfficialStamp(e.target.files?.[0] ?? null)}
            />

            {officialStampLoading ? (
              <div className="appr-profile-sig-preview appr-profile-sig-preview--empty">
                <span>جارٍ تحميل ختم الجمعية...</span>
              </div>
            ) : hasOfficialStamp ? (
              <div className="appr-profile-sig-preview">
                <img
                  src={connected ? officialStampContentUrl(officialStampRev) : (demoOfficialStampUrl ?? '')}
                  alt="ختم جمعية عمارة بيوت الله الرسمي"
                />
              </div>
            ) : (
              <div className="appr-profile-sig-preview appr-profile-sig-preview--empty">
                <Icon name="shield" />
                <span>لم يتم رفع صورة ختم الجمعية الشفاف (PNG) بعد</span>
              </div>
            )}

            {officialStampNotice && (
              <p className="appr-inline-notice" role="status">
                {officialStampNotice}
              </p>
            )}
            {officialStampError && (
              <p className="appr-inline-error" role="alert">
                {officialStampError}
              </p>
            )}

            <div className="appr-profile-sig-actions">
              <button
                type="button"
                className="bento-new-project-btn"
                disabled={officialStampBusy}
                onClick={() => officialStampInputRef.current?.click()}
              >
                <Icon name="shield" />
                <span>
                  {officialStampBusy
                    ? 'جارٍ الرفع...'
                    : hasOfficialStamp
                      ? 'تحديث صورة الختم الرسمي (PNG)'
                      : 'رفع ختم الجمعية الشفاف (PNG)'}
                </span>
              </button>
              {hasOfficialStamp && (
                <button
                  type="button"
                  className="button-secondary"
                  disabled={officialStampBusy}
                  onClick={() => void handleArchiveOfficialStamp()}
                >
                  <Icon name="trash" />
                  <span>حذف الختم</span>
                </button>
              )}
            </div>
          </div>
        </section>
      )}

      {/* Settings & Preferences Grouped List */}
      <section className="bento-section" aria-label="الإعدادات والتفضيلات">
        <div className="bento-section-head">
          <h2>الإعدادات والتفضيلات</h2>
        </div>

        <div className="bento-card bento-profile-menu-card">
          <Link to="/account" className="bento-profile-menu-row">
            <span className="bento-profile-row-icon bento-profile-row-icon--emerald" aria-hidden="true">
              <Icon name="user" />
            </span>
            <span className="bento-profile-row-title">بيانات الحساب وكلمة المرور</span>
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

      {sigPadOpen && (
        <SignaturePadModal
          defaultName={user.name}
          personalMode
          onCancel={() => setSigPadOpen(false)}
          onSave={handleSavePersonalSignature}
        />
      )}
    </div>
  )
}

