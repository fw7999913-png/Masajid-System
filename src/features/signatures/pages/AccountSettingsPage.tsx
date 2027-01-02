// Account settings page: manage personal saved signature (upload image OR draw by finger),
// change current password safely, and toggle automatic field-photo watermark.
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Link } from 'react-router'
import type { SavedSignatureRecord, UserPreferencesRecord } from '../../../../shared/signatures'
import { Icon } from '../../../shared/components/Icon'
import { api, errorMessage, uploadBinaryEndpoint } from '../../../shared/lib/api'
import { formatSaudiDateTime } from '../../../shared/lib/formatDateTime'
import { SignaturePadModal } from '../components/SignaturePadModal'

export function AccountSettingsPage({ userName }: { userName: string }) {
  const fileRef = useRef<HTMLInputElement>(null)
  const [signature, setSignature] = useState<SavedSignatureRecord | null>(null)
  const [sigCacheBust, setSigCacheBust] = useState(0)
  const [showDrawPad, setShowDrawPad] = useState(false)
  const [prefs, setPrefs] = useState<UserPreferencesRecord>({ watermarkEnabled: true, updatedAt: null })
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')

  // Password change state
  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [pwBusy, setPwBusy] = useState(false)
  const [pwNotice, setPwNotice] = useState('')
  const [pwError, setPwError] = useState('')

  useEffect(() => {
    document.title = 'إعداداتي وتوقيعي | مساجد'
    let active = true
    Promise.all([
      api<{ signature: SavedSignatureRecord | null }>('me/signature'),
      api<UserPreferencesRecord>('me/preferences'),
    ])
      .then(([sigRes, prefRes]) => {
        if (!active) return
        setSignature(sigRes.signature)
        setPrefs(prefRes)
      })
      .catch((err) => {
        if (active) setError(errorMessage(err))
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => { active = false }
  }, [])

  async function handleUploadSignature(file: File | Blob | undefined, filename?: string) {
    if (!file) return
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const targetName = filename ?? (file instanceof File ? file.name : 'drawn-signature.png')
      const res = await uploadBinaryEndpoint<{ signature: SavedSignatureRecord }>('me/signature', file, {
        'X-Filename': encodeURIComponent(targetName),
      })
      setSignature(res.signature)
      setSigCacheBust((n) => n + 1)
      setNotice('تم حفظ توقيعك بنجاح ويمكنك استخدامه بضغطة واحدة داخل الاستمارات الهندسية.')
    } catch (err) {
      setError(errorMessage(err))
      throw err
    } finally {
      setBusy(false)
    }
  }

  async function handleRemoveSignature() {
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await api('me/signature/archive', 'POST', {})
      setSignature(null)
      setNotice('تمت أرشفة التوقيع المحفوظ (تبقى الاستمارات الموقّعة سابقًا محتفظة بنسختها التاريخية).')
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  async function handleToggleWatermark(enabled: boolean) {
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const updated = await api<UserPreferencesRecord>('me/preferences', 'PATCH', { watermarkEnabled: enabled })
      setPrefs(updated)
      setNotice(enabled ? 'تم تفعيل الختم التلقائي على الصور الميدانية.' : 'تم إيقاف الختم التلقائي مؤقتًا للصور الجديدة.')
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  async function handleChangePassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setPwError('')
    setPwNotice('')
    if (!/^[0-9]{4}$/.test(newPassword)) {
      setPwError('يجب أن يتكون رمز الدخول الجديد من 4 أرقام فقط (0-9).')
      return
    }
    if (newPassword !== confirmPassword) {
      setPwError('رمزا الدخول الجديدان غير متطابقين.')
      return
    }
    setPwBusy(true)
    try {
      await api('me/password', 'POST', { currentPassword, newPassword })
      setCurrentPassword('')
      setNewPassword('')
      setConfirmPassword('')
      setPwNotice('تم تغيير رمز الدخول (4 أرقام) بنجاح وإغلاق الجلسات الأخرى المفتوحة بحسابك تلقائيًا.')
    } catch (err) {
      setPwError(errorMessage(err))
    } finally {
      setPwBusy(false)
    }
  }

  return (
    <div className="page-stack">
      <div className="subpage-header">
        <div>
          <p className="eyebrow">إعدادات المشرف — {userName}</p>
          <h1>توقيعي المحفوظ وإعدادات الأمان والصور</h1>
        </div>
        <Link className="button-secondary compact-btn" to="/">
          العودة للمشاريع
        </Link>
      </div>

      {notice && <p className="success-banner" role="status">{notice}</p>}
      {error && <p className="field-error" role="alert">{error}</p>}

      {loading ? (
        <section className="detail-panel"><p className="muted-line">جارٍ تحميل الإعدادات…</p></section>
      ) : (
        <>
          <div className="desktop-two-col">
            <section className="detail-panel" aria-labelledby="saved-sig-title">
              <h2 id="saved-sig-title">توقيعي المحفوظ</h2>
              <p className="muted-line">
                يمكنك <strong>رسم توقيعك بالإصبع مباشرة</strong> أو <strong>رفع صورة توقيع جاهزة</strong> (PNG أو JPEG أو WebP حتى 2 ميجابايت) ليُدرج بضغطة واحدة في تقارير PDF الرسمية.
              </p>

              <input
                ref={fileRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                className="hidden"
                style={{ display: 'none' }}
                aria-hidden="true"
                tabIndex={-1}
                onChange={(e) => {
                  const file = e.target.files?.[0]
                  e.target.value = ''
                  if (file) void handleUploadSignature(file).catch(() => {})
                }}
              />

              {signature ? (
                <div className="saved-sig-preview">
                  <img
                    src={`/api/me/signature/content?v=${sigCacheBust}`}
                    alt="توقيعي المحفوظ"
                    className="signature-thumb signature-thumb--large"
                  />
                  <p className="muted-line">
                    {signature.originalFilename ?? 'توقيع محفوظ'} · أُضيف في {formatSaudiDateTime(signature.createdAt)}
                  </p>
                  <div className="button-row">
                    <button
                      type="button"
                      className="button-link"
                      disabled={busy}
                      onClick={() => setShowDrawPad(true)}
                    >
                      <Icon name="pen" />
                      <span>رسم التوقيع بالإصبع وحفظه</span>
                    </button>
                    <button
                      type="button"
                      className="button-secondary"
                      disabled={busy}
                      onClick={() => fileRef.current?.click()}
                    >
                      استبدال بصورة جاهزة
                    </button>
                    <button
                      type="button"
                      className="button-secondary"
                      disabled={busy}
                      onClick={() => void handleRemoveSignature()}
                    >
                      إزالة التوقيع المحفوظ
                    </button>
                  </div>
                </div>
              ) : (
                <div className="button-row">
                  <button
                    type="button"
                    className="button-link"
                    disabled={busy}
                    onClick={() => setShowDrawPad(true)}
                  >
                    <Icon name="pen" />
                    <span>رسم التوقيع بالإصبع وحفظه</span>
                  </button>
                  <button
                    type="button"
                    className="button-secondary"
                    disabled={busy}
                    onClick={() => fileRef.current?.click()}
                  >
                    <span>رفع صورة توقيع جاهزة</span>
                  </button>
                </div>
              )}
            </section>

            <section className="detail-panel" aria-labelledby="pw-change-title">
              <h2 id="pw-change-title">تغيير رمز الدخول (4 أرقام)</h2>
              <p className="muted-line">
                اختر رمز دخول سريع مكون من 4 أرقام فقط (0-9). عند التغيير تبقى جلستك الحالية فعالة وتُغلق أي جلسات أخرى على أجهزة ثانية.
              </p>
              {pwNotice && <p className="success-banner" role="status">{pwNotice}</p>}
              {pwError && <p className="field-error" role="alert">{pwError}</p>}
              <form className="project-form" onSubmit={(e) => void handleChangePassword(e)}>
                <div className="field-group">
                  <label htmlFor="cur-pw">رمز الدخول الحالي</label>
                  <input
                    id="cur-pw"
                    type="password"
                    dir="ltr"
                    inputMode="numeric"
                    pattern="[0-9]*"
                    autoComplete="current-password"
                    required
                    value={currentPassword}
                    onChange={(e) => setCurrentPassword(e.target.value)}
                  />
                </div>
                <div className="form-grid-two">
                  <div className="field-group">
                    <label htmlFor="new-pw">رمز الدخول الجديد (4 أرقام)</label>
                    <input
                      id="new-pw"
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
                  <div className="field-group">
                    <label htmlFor="confirm-pw">تأكيد رمز الدخول (4 أرقام)</label>
                    <input
                      id="confirm-pw"
                      type="password"
                      dir="ltr"
                      inputMode="numeric"
                      pattern="[0-9]{4}"
                      autoComplete="new-password"
                      placeholder="0000"
                      required
                      minLength={4}
                      maxLength={4}
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value.replace(/\D/g, '').slice(0, 4))}
                    />
                  </div>
                </div>
                <div className="button-row">
                  <button type="submit" className="button-link" disabled={pwBusy}>
                    {pwBusy ? 'جارٍ التحديث…' : 'تحديث رمز الدخول'}
                  </button>
                </div>
              </form>
            </section>
          </div>

          <section className="detail-panel" aria-labelledby="wm-pref-title">
            <h2 id="wm-pref-title">الختم التلقائي على الصور الميدانية (Watermark)</h2>
            <p className="muted-line">
              عند التفعيل (الوضع الافتراضي)، يطبع النظام تلقائيًا شريطًا سفليًا هادئًا على كل صورة ميدانية جديدة يعرض اسم المسجد والمشروع والتاريخ والوقت بتوقيت السعودية.
            </p>
            <label className="checkbox-inline watermark-toggle">
              <input
                type="checkbox"
                checked={prefs.watermarkEnabled}
                disabled={busy}
                onChange={(e) => void handleToggleWatermark(e.target.checked)}
              />
              <span>
                <strong>{prefs.watermarkEnabled ? 'مفعّل — يُطبع التوقيت واسم المسجد تلقائيًا' : 'متوقف مؤقتًا — تُحفظ الصور دون ختم'}</strong>
              </span>
            </label>
          </section>
        </>
      )}

      {showDrawPad && (
        <SignaturePadModal
          defaultName={userName}
          personalMode
          onCancel={() => setShowDrawPad(false)}
          onSave={async ({ blob }) => {
            await handleUploadSignature(blob, 'personal-drawn-signature.png')
            setShowDrawPad(false)
          }}
        />
      )}
    </div>
  )
}
