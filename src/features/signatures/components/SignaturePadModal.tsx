// Lightweight finger/mouse signature pad modal for forms (supervisor, contractor, imam, or manager).
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { signerRoleLabels, type SignerRole } from '../../../../shared/signatures'
import { Icon } from '../../../shared/components/Icon'

const ROLES: readonly SignerRole[] = ['supervisor', 'contractor', 'imam', 'project_manager', 'other']

export function SignaturePadModal({
  defaultName,
  personalMode = false,
  onCancel,
  onSave,
}: {
  defaultName: string
  personalMode?: boolean
  onCancel: () => void
  onSave: (payload: { blob: Blob; signerRole: SignerRole; signerName: string; signerTitle: string }) => Promise<void>
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const drawingRef = useRef(false)
  const [hasInk, setHasInk] = useState(false)
  const [signerRole, setSignerRole] = useState<SignerRole>('supervisor')
  const [signerName, setSignerName] = useState(defaultName)
  const [signerTitle, setSignerTitle] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    // Keep transparent alpha channel so exported PNG stamps cleanly over original PDFs
    ctx.clearRect(0, 0, canvas.width, canvas.height)
  }, [])

  function getPoint(e: ReactPointerEvent<HTMLCanvasElement>) {
    const canvas = canvasRef.current!
    const rect = canvas.getBoundingClientRect()
    return {
      x: ((e.clientX - rect.left) / Math.max(1, rect.width)) * canvas.width,
      y: ((e.clientY - rect.top) / Math.max(1, rect.height)) * canvas.height,
    }
  }

  function onPointerDown(e: ReactPointerEvent<HTMLCanvasElement>) {
    if (saving) return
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
    setError('')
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

  async function handleSave() {
    const canvas = canvasRef.current
    if (!canvas || !hasInk || saving) {
      if (!hasInk) setError('ارسم التوقيع أولًا داخل اللوحة.')
      return
    }
    const cleanName = personalMode ? defaultName : signerName.trim()
    if (!cleanName) {
      setError('أدخل اسم الموقّع.')
      return
    }
    setSaving(true)
    setError('')
    try {
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
      if (!blob) throw new Error('Failed to encode signature')
      await onSave({ blob, signerRole, signerName: cleanName, signerTitle: personalMode ? '' : signerTitle.trim() })
    } catch {
      setError('تعذّر حفظ التوقيع. حاول مجددًا.')
      setSaving(false)
    }
  }

  return (
    <div className="photo-lightbox" role="dialog" aria-modal="true" aria-label={personalMode ? 'رسم التوقيع الشخصي' : 'لوحة التوقيع بالإصبع'}>
      <div className="photo-lightbox-backdrop" onClick={() => !saving && onCancel()} />
      <div className="photo-lightbox-card signature-modal-card">
        <div className="photo-lightbox-header">
          <strong>{personalMode ? 'رسم توقيعي الشخصي بالإصبع' : 'التوقيع بالإصبع / الفأرة'}</strong>
          <button type="button" className="button-secondary compact-btn" onClick={onCancel} disabled={saving}>
            <Icon name="close" />
            <span>إلغاء</span>
          </button>
        </div>

        {!personalMode && (
          <>
            <div className="form-grid-two">
              <div className="field-group">
                <label htmlFor="sig-role">صفة الموقّع</label>
                <select
                  id="sig-role"
                  value={signerRole}
                  onChange={(e) => setSignerRole(e.target.value as SignerRole)}
                >
                  {ROLES.map((r) => (
                    <option key={r} value={r}>{signerRoleLabels[r]}</option>
                  ))}
                </select>
              </div>
              <div className="field-group">
                <label htmlFor="sig-name">اسم الموقّع</label>
                <input
                  id="sig-name"
                  type="text"
                  value={signerName}
                  onChange={(e) => setSignerName(e.target.value)}
                  placeholder="الاسم الكامل"
                  maxLength={120}
                />
              </div>
            </div>

            <div className="field-group">
              <label htmlFor="sig-title">وصف / مسمى إضافي (اختياري)</label>
              <input
                id="sig-title"
                type="text"
                value={signerTitle}
                onChange={(e) => setSignerTitle(e.target.value)}
                placeholder="مثال: مقاول السباكة أو إمام المسجد"
                maxLength={120}
              />
            </div>
          </>
        )}

        <div className="signature-pad-wrap">
          <canvas
            ref={canvasRef}
            width={560}
            height={190}
            className="signature-pad-canvas"
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
            aria-label="مساحة رسم التوقيع"
          />
        </div>

        {error && <p className="field-error" role="alert">{error}</p>}

        <div className="photo-lightbox-actions">
          <button type="button" className="button-secondary compact-btn" onClick={clearPad} disabled={saving}>
            مسح التوقيع
          </button>
          <button type="button" className="button-link" onClick={() => void handleSave()} disabled={saving}>
            <Icon name="check" />
            <span>{saving ? 'جارٍ حفظ التوقيع…' : personalMode ? 'حفظ توقيعي الشخصي' : 'اعتماد وحفظ التوقيع'}</span>
          </button>
        </div>
      </div>
    </div>
  )
}
