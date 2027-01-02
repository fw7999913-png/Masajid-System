import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { Link } from 'react-router'
import {
  signerRoleLabels,
  type FormSignatureRecord,
  type SavedSignatureRecord,
  type SignerRole,
} from '../../../../shared/signatures'
import { Icon } from '../../../shared/components/Icon'

const ROLES: readonly SignerRole[] = ['supervisor', 'contractor', 'imam', 'project_manager', 'other']

export function QuickBatchSignModal({
  open,
  batchName,
  batchScope,
  userName,
  userRoleLabel,
  savedSignature,
  existingSignatures,
  busy,
  error,
  onClose,
  onConfirmSaved,
  onConfirmDrawn,
  onApproveWithoutNewSignature,
}: {
  open: boolean
  batchName: string
  batchScope: string
  userName: string
  userRoleLabel: string
  savedSignature: SavedSignatureRecord | null
  existingSignatures: readonly FormSignatureRecord[]
  busy: boolean
  error: string
  onClose: () => void
  onConfirmSaved: () => Promise<void>
  onConfirmDrawn: (payload: {
    blob: Blob
    signerRole: SignerRole
    signerName: string
    signerTitle: string
  }) => Promise<void>
  onApproveWithoutNewSignature: () => Promise<void>
}) {
  const [mode, setMode] = useState<'saved' | 'draw'>(() => (savedSignature ? 'saved' : 'draw'))
  const [signerRole, setSignerRole] = useState<SignerRole>('supervisor')
  const [signerName, setSignerName] = useState(userName)
  const [signerTitle, setSignerTitle] = useState('')
  const [hasInk, setHasInk] = useState(false)
  const [localError, setLocalError] = useState('')
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const drawingRef = useRef(false)

  useEffect(() => {
    if (open) {
      setMode(savedSignature ? 'saved' : 'draw')
      setSignerName(userName)
      setLocalError('')
      setHasInk(false)
    }
  }, [open, savedSignature, userName])

  useEffect(() => {
    if (!open || mode !== 'draw') return
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.clearRect(0, 0, canvas.width, canvas.height)
    setHasInk(false)
  }, [open, mode])

  if (!open) return null

  function getPoint(e: ReactPointerEvent<HTMLCanvasElement>) {
    const canvas = canvasRef.current!
    const rect = canvas.getBoundingClientRect()
    return {
      x: ((e.clientX - rect.left) / Math.max(1, rect.width)) * canvas.width,
      y: ((e.clientY - rect.top) / Math.max(1, rect.height)) * canvas.height,
    }
  }

  function onPointerDown(e: ReactPointerEvent<HTMLCanvasElement>) {
    if (busy) return
    const canvas = canvasRef.current!
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    canvas.setPointerCapture(e.pointerId)
    drawingRef.current = true
    const pt = getPoint(e)
    ctx.strokeStyle = '#0a2b25'
    ctx.lineWidth = 3.2
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    ctx.beginPath()
    ctx.moveTo(pt.x, pt.y)
    ctx.lineTo(pt.x + 0.1, pt.y + 0.1)
    ctx.stroke()
    setHasInk(true)
    setLocalError('')
  }

  function onPointerMove(e: ReactPointerEvent<HTMLCanvasElement>) {
    if (!drawingRef.current) return
    const ctx = canvasRef.current?.getContext('2d')
    if (!ctx) return
    const pt = getPoint(e)
    ctx.lineTo(pt.x, pt.y)
    ctx.stroke()
  }

  function onPointerUp() {
    drawingRef.current = false
  }

  function clearPad() {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.clearRect(0, 0, canvas.width, canvas.height)
    setHasInk(false)
  }

  async function handleConfirm() {
    setLocalError('')
    if (mode === 'saved') {
      if (!savedSignature) {
        setLocalError('لا يوجد توقيع محفوظ في حسابك بعد. استخدم «توقيع بالإصبع الآن» أو ارفع توقيعك من البروفايل.')
        return
      }
      await onConfirmSaved()
      return
    }
    const canvas = canvasRef.current
    if (!canvas || !hasInk) {
      setLocalError('ارسم التوقيع أولًا داخل اللوحة.')
      return
    }
    const cleanName = signerName.trim()
    if (!cleanName) {
      setLocalError('أدخل اسم الموقّع.')
      return
    }
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
    if (!blob) {
      setLocalError('تعذّر تجهيز صورة التوقيع. حاول مرة أخرى.')
      return
    }
    await onConfirmDrawn({
      blob,
      signerRole,
      signerName: cleanName,
      signerTitle: signerTitle.trim(),
    })
  }

  return (
    <div
      className="fe-modal-backdrop no-print"
      role="dialog"
      aria-modal="true"
      aria-labelledby="quick-sign-title"
      onClick={() => !busy && onClose()}
    >
      <div className="fe-modal-card fe-sheet-mobile fe-quick-sign-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="fe-modal-head">
          <div>
            <h2 id="quick-sign-title">اعتماد وتوقيع {batchName}</h2>
            {batchScope && <p className="fe-modal-sub">{batchScope}</p>}
          </div>
          <button
            type="button"
            className="fe-modal-close"
            aria-label="إغلاق"
            disabled={busy}
            onClick={onClose}
          >
            <Icon name="close" />
          </button>
        </div>

        {/* Mode Toggle: Saved Signature vs Finger Draw */}
        <div className="fe-quick-sign-tabs" role="tablist" aria-label="طريقة التوقيع">
          <button
            type="button"
            role="tab"
            className={`fe-quick-sign-tab${mode === 'saved' ? ' is-active' : ''}`}
            aria-selected={mode === 'saved'}
            onClick={() => {
              setMode('saved')
              setLocalError('')
            }}
          >
            توقيعي المحفوظ
          </button>
          <button
            type="button"
            role="tab"
            className={`fe-quick-sign-tab${mode === 'draw' ? ' is-active' : ''}`}
            aria-selected={mode === 'draw'}
            onClick={() => {
              setMode('draw')
              setLocalError('')
            }}
          >
            توقيع بالإصبع الآن
          </button>
        </div>

        {mode === 'saved' ? (
          <div className="fe-saved-sig-preview">
            {savedSignature ? (
              <>
                <img
                  src="/api/me/signature/content"
                  alt={`التوقيع المحفوظ — ${userName}`}
                  className="fe-saved-sig-img"
                />
                <p className="fe-saved-sig-name">
                  {userName} {userRoleLabel ? `(${userRoleLabel})` : ''}
                </p>
              </>
            ) : (
              <div className="fe-saved-sig-empty">
                <p>لم تحفظ توقيعًا شخصيًا في حسابك بعد.</p>
                <div className="fe-saved-sig-empty-actions">
                  <button
                    type="button"
                    className="fe-btn fe-btn--outline"
                    onClick={() => setMode('draw')}
                  >
                    التوقيع بالإصبع الآن
                  </button>
                  <Link className="fe-btn fe-btn--subtle" to="/profile">
                    حفظ توقيعي في البروفايل
                  </Link>
                </div>
              </div>
            )}
          </div>
        ) : (
          <div className="fe-draw-sig-box">
            <div className="fe-draw-sig-fields">
              <label className="fe-field">
                <span>صفة الموقّع</span>
                <select
                  value={signerRole}
                  onChange={(e) => setSignerRole(e.target.value as SignerRole)}
                >
                  {ROLES.map((r) => (
                    <option key={r} value={r}>
                      {signerRoleLabels[r]}
                    </option>
                  ))}
                </select>
              </label>
              <label className="fe-field">
                <span>اسم الموقّع</span>
                <input
                  type="text"
                  value={signerName}
                  maxLength={120}
                  onChange={(e) => setSignerName(e.target.value)}
                  placeholder="الاسم الكامل"
                />
              </label>
              <label className="fe-field fe-field--full">
                <span>صفة إضافية (اختياري)</span>
                <input
                  type="text"
                  value={signerTitle}
                  maxLength={120}
                  onChange={(e) => setSignerTitle(e.target.value)}
                  placeholder="مثال: مقاول العظم أو إمام المسجد"
                />
              </label>
            </div>
            <div className="fe-draw-canvas-wrap">
              <canvas
                ref={canvasRef}
                width={520}
                height={170}
                className="fe-draw-canvas"
                onPointerDown={onPointerDown}
                onPointerMove={onPointerMove}
                onPointerUp={onPointerUp}
                onPointerCancel={onPointerUp}
                aria-label="مساحة رسم التوقيع بالإصبع"
              />
              <button
                type="button"
                className="fe-draw-clear-btn"
                onClick={clearPad}
                disabled={busy}
              >
                مسح
              </button>
            </div>
          </div>
        )}

        {(localError || error) && (
          <p className="field-error" role="alert">
            {localError || error}
          </p>
        )}

        <div className="fe-quick-sign-actions">
          <button
            type="button"
            className="fe-btn fe-btn--primary fe-btn--lg-full"
            disabled={busy || (mode === 'saved' && !savedSignature)}
            onClick={() => void handleConfirm()}
          >
            <Icon name="check" />
            <span>{busy ? 'جارٍ الاعتماد والتوقيع…' : 'تأكيد الاعتماد وإدراج التوقيع'}</span>
          </button>

          {existingSignatures.length > 0 && (
            <button
              type="button"
              className="fe-btn fe-btn--subtle fe-btn--lg-full"
              disabled={busy}
              onClick={() => void onApproveWithoutNewSignature()}
            >
              اعتماد الدفعة فقط (التوقيع مُدرج مسبقًا: {existingSignatures.length})
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
