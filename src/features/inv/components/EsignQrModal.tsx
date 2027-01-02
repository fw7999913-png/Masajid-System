import { useEffect, useState } from 'react'
import {
  fetchInventoryOperationEsign,
  generateInventoryEsignToken,
  getInventoryErrorMessage,
  revokeInventoryEsignToken,
} from '../api/inventoryApi'
import { formatInvDateTime, type InvOperationDto } from '../domain/contracts'
import type { InvEsignActiveTokenDto } from '../domain/esignSchema'
import { generateLocalQrSvg } from '../domain/localQr'
import { InvIcon } from './InvIcons'

export function EsignQrModal({
  operation,
  onClose,
}: {
  operation: InvOperationDto
  onClose: () => void
}) {
  const [activeToken, setActiveToken] = useState<InvEsignActiveTokenDto | null>(null)
  const [qrState, setQrState] = useState<{ url: string; svg: string }>({ url: '', svg: '' })
  const [loading, setLoading] = useState<boolean>(true)
  const [busyAction, setBusyAction] = useState<'generate' | 'revoke' | null>(null)
  const [error, setError] = useState<string>('')
  const [copied, setCopied] = useState<boolean>(false)
  const [statusMessage, setStatusMessage] = useState<string>('')

  const fullSignUrl = activeToken
    ? `${window.location.origin}${activeToken.signPath}`
    : ''
  const qrSvg = fullSignUrl && qrState.url === fullSignUrl ? qrState.svg : ''

  // Render local SVG QR whenever fullSignUrl changes (100% local, zero external APIs)
  useEffect(() => {
    if (!fullSignUrl) return
    let alive = true
    generateLocalQrSvg(fullSignUrl, {
      margin: 2,
      darkColor: '#064e3b',
      lightColor: '#ffffff',
    })
      .then((svg) => {
        if (alive) setQrState({ url: fullSignUrl, svg })
      })
      .catch(() => {
        if (alive) setQrState({ url: fullSignUrl, svg: '' })
      })
    return () => {
      alive = false
    }
  }, [fullSignUrl])

  useEffect(() => {
    const controller = new AbortController()
    let alive = true

    async function loadOrCreate() {
      try {
        const state = await fetchInventoryOperationEsign(operation.id, controller.signal)
        if (!alive || controller.signal.aborted) return
        if (state.activeToken) {
          setActiveToken(state.activeToken)
        } else {
          const created = await generateInventoryEsignToken(operation.id, 48)
          if (!alive || controller.signal.aborted) return
          setActiveToken(created)
        }
      } catch (err) {
        if (!alive || controller.signal.aborted) return
        setError(getInventoryErrorMessage(err))
      } finally {
        if (alive && !controller.signal.aborted) {
          setLoading(false)
        }
      }
    }

    void loadOrCreate()
    return () => {
      alive = false
      controller.abort()
    }
  }, [operation.id])

  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape' && !busyAction) {
        onClose()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [onClose, busyAction])

  async function handleRegenerate() {
    if (busyAction) return
    setBusyAction('generate')
    setError('')
    setStatusMessage('')
    setCopied(false)
    try {
      const created = await generateInventoryEsignToken(operation.id, 48)
      setActiveToken(created)
      setStatusMessage('تم إبطال الرابط السابق وتوليد رابط وباركود QR جديد صالح لمدة 48 ساعة.')
    } catch (err) {
      setError(getInventoryErrorMessage(err))
    } finally {
      setBusyAction(null)
    }
  }

  async function handleRevoke() {
    if (busyAction || !activeToken) return
    setBusyAction('revoke')
    setError('')
    setStatusMessage('')
    setCopied(false)
    try {
      await revokeInventoryEsignToken(operation.id)
      setActiveToken(null)
      setStatusMessage('تم إبطال الرابط المفتوح بنجاح ولم يعد صالحاً للاستخدام.')
    } catch (err) {
      setError(getInventoryErrorMessage(err))
    } finally {
      setBusyAction(null)
    }
  }

  async function handleCopyLink() {
    if (!fullSignUrl) return
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(fullSignUrl)
      } else {
        const area = document.createElement('textarea')
        area.value = fullSignUrl
        area.style.position = 'fixed'
        area.style.opacity = '0'
        document.body.appendChild(area)
        area.select()
        document.execCommand('copy')
        document.body.removeChild(area)
      }
      setCopied(true)
      window.setTimeout(() => setCopied(false), 2600)
    } catch {
      setError('تعذّر نسخ الرابط تلقائياً. يمكنك تحديده ونسخه يدوياً من المربع أدناه.')
    }
  }

  return (
    <div
      className="inv-modal-backdrop"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget && !busyAction) onClose()
      }}
    >
      <div
        className="inv-modal inv-qr-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="inv-qr-modal-title"
      >
        <div className="inv-modal-header">
          <div>
            <h2 id="inv-qr-modal-title">رابط وباركود QR لتوقيع الإمام</h2>
            <p className="inv-receipt-subtitle">
              العملية <strong className="inv-num">{operation.operationCode}</strong>
              {operation.mosqueName ? ` — ${operation.mosqueName}` : ''}
            </p>
          </div>
          <button
            type="button"
            className="inv-modal-close"
            aria-label="إغلاق"
            disabled={Boolean(busyAction)}
            onClick={onClose}
          >
            <InvIcon name="close" size={18} />
          </button>
        </div>

        <div className="inv-modal-body inv-qr-modal-body">
          {loading ? (
            <div className="inv-qr-loading" role="status">
              <div className="inv-skeleton-bar" style={{ inlineSize: '60%' }} />
              <div className="inv-qr-skeleton-box" />
              <p>جارٍ تجهيز رابط وباركود التوقيع الإلكتروني…</p>
            </div>
          ) : error && !activeToken ? (
            <div className="inv-form-error" role="alert">
              {error}
            </div>
          ) : activeToken ? (
            <>
              {/* Large crisp local SVG QR */}
              <div className="inv-qr-stage-card">
                <div
                  className="inv-qr-svg-frame"
                  aria-label="باركود QR لفتح صفحة توقيع الإمام"
                  dangerouslySetInnerHTML={{ __html: qrSvg }}
                />
                <div className="inv-qr-stage-meta">
                  <span className="inv-qr-scan-hint">
                    <InvIcon name="qrCode" size={15} />
                    <span>امسح الباركود بكاميرا جوال الإمام لفتح صفحة التوقيع مباشرة</span>
                  </span>
                  <span className="inv-qr-expiry-pill">
                    <InvIcon name="clock" size={14} />
                    <span>
                      ينتهي في:{' '}
                      <strong className="inv-num" dir="ltr">
                        {formatInvDateTime(activeToken.expiresAt)}
                      </strong>
                    </span>
                  </span>
                </div>
              </div>

              {/* Copyable full URL */}
              <div className="inv-qr-link-box">
                <label className="inv-qr-link-label" htmlFor={`inv-qr-url-${operation.id}`}>
                  الرابط المؤقت المباشر (بدون تسجيل دخول للموظفين):
                </label>
                <div className="inv-qr-link-row">
                  <input
                    id={`inv-qr-url-${operation.id}`}
                    type="text"
                    readOnly
                    dir="ltr"
                    className="inv-qr-url-input inv-num"
                    value={fullSignUrl}
                    onFocus={(e) => e.currentTarget.select()}
                  />
                  <button
                    type="button"
                    className={`inv-btn ${copied ? 'inv-btn--emerald' : 'inv-btn--primary'}`}
                    onClick={() => void handleCopyLink()}
                  >
                    <InvIcon name={copied ? 'check' : 'copy'} size={15} />
                    <span>{copied ? 'تم النسخ ✓' : 'نسخ الرابط'}</span>
                  </button>
                </div>
              </div>

              {/* Mandatory auto-close notice */}
              <div className="inv-qr-notice-box" role="note">
                <InvIcon name="shield" size={18} />
                <p>
                  يُغلق الرابط تلقائياً فور إرسال التوقيع ويُحدّث المخزون والاستبيان مباشرة.
                </p>
              </div>
            </>
          ) : (
            <div className="inv-qr-revoked-state">
              <InvIcon name="lock" size={28} />
              <h3>لا يوجد رابط توقيع نشط حالياً</h3>
              <p>تم إبطال الرابط السابق. يمكنك توليد رابط وباركود QR جديد في أي وقت.</p>
              <button
                type="button"
                className="inv-btn inv-btn--emerald"
                disabled={Boolean(busyAction)}
                onClick={() => void handleRegenerate()}
              >
                <InvIcon name="qrCode" size={16} />
                <span>{busyAction === 'generate' ? 'جارٍ التوليد…' : 'توليد رابط وباركود QR جديد'}</span>
              </button>
            </div>
          )}

          {statusMessage && (
            <div className="inv-toast inv-toast--ok" role="status">
              <span>{statusMessage}</span>
            </div>
          )}

          {error && activeToken && (
            <div className="inv-form-error" role="alert">
              {error}
            </div>
          )}
        </div>

        <div className="inv-modal-footer inv-qr-footer">
          {activeToken && (
            <div className="inv-qr-footer-manage">
              <button
                type="button"
                className="inv-btn inv-btn--outline"
                disabled={Boolean(busyAction)}
                onClick={() => void handleRegenerate()}
              >
                <InvIcon name="refresh" size={15} />
                <span>{busyAction === 'generate' ? 'جارٍ التوليد…' : 'توليد رابط جديد'}</span>
              </button>
              <button
                type="button"
                className="inv-btn inv-btn--danger"
                disabled={Boolean(busyAction)}
                onClick={() => void handleRevoke()}
              >
                <InvIcon name="xCircle" size={15} />
                <span>{busyAction === 'revoke' ? 'جارٍ الإبطال…' : 'إبطال الرابط'}</span>
              </button>
            </div>
          )}
          <button
            type="button"
            className="inv-btn inv-btn--outline"
            disabled={Boolean(busyAction)}
            onClick={onClose}
          >
            إغلاق
          </button>
        </div>
      </div>
    </div>
  )
}
