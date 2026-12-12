// Account settings page: manage personal saved signature image + toggle automatic field-photo watermark.
import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router'
import type { SavedSignatureRecord, UserPreferencesRecord } from '../../../../shared/signatures'
import { Icon } from '../../../shared/components/Icon'
import { api, errorMessage, uploadBinaryEndpoint } from '../../../shared/lib/api'
import { formatSaudiDateTime } from '../../../shared/lib/formatDateTime'

export function AccountSettingsPage({ userName }: { userName: string }) {
  const fileRef = useRef<HTMLInputElement>(null)
  const [signature, setSignature] = useState<SavedSignatureRecord | null>(null)
  const [sigCacheBust, setSigCacheBust] = useState(0)
  const [prefs, setPrefs] = useState<UserPreferencesRecord>({ watermarkEnabled: true, updatedAt: null })
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')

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

  async function handleUploadSignature(file: File | undefined) {
    if (!file) return
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const res = await uploadBinaryEndpoint<{ signature: SavedSignatureRecord }>('me/signature', file, {
        'X-Filename': encodeURIComponent(file.name),
      })
      setSignature(res.signature)
      setSigCacheBust((n) => n + 1)
      setNotice('تم حفظ توقيعك بنجاح ويمكنك استخدامه بضغطة واحدة داخل الاستمارات الهندسية.')
    } catch (err) {
      setError(errorMessage(err))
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

  return (
    <div className="page-stack">
      <div className="subpage-header">
        <div>
          <p className="eyebrow">إعدادات المشرف — {userName}</p>
          <h1>توقيعي المحفوظ وإعدادات الصور</h1>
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
          <section className="detail-panel" aria-labelledby="saved-sig-title">
            <h2 id="saved-sig-title">توقيعي المحفوظ</h2>
            <p className="muted-line">
              ارفع صورة توقيعك مرة واحدة (PNG أو JPEG أو WebP بخلفية بيضاء أو شفافة، حتى 2 ميجابايت) ليُدرج تلقائيًا في تقارير PDF عند اختيار «اعتماد بتوقيعي المحفوظ».
            </p>

            <input
              ref={fileRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              className="visually-hidden"
              onChange={(e) => {
                void handleUploadSignature(e.target.files?.[0])
                e.target.value = ''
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
                    onClick={() => fileRef.current?.click()}
                  >
                    استبدال صورة التوقيع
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
                  onClick={() => fileRef.current?.click()}
                >
                  <Icon name="pen" />
                  <span>رفع صورة توقيعي</span>
                </button>
              </div>
            )}
          </section>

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
    </div>
  )
}
