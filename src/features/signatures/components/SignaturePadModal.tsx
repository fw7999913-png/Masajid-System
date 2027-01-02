// High-DPI Smooth Bezier Signature Studio Modal:
// - Vector-smooth quadratic Bezier drawing at 1800x640 HiDPI (zero pixelation on PDF zoom)
// - 4 official ink colors (official blue, black, navy, emerald) + 3 pen thicknesses (thin, medium, thick)
// - In-browser "Upload Signature from Photos" mode with automatic white-background removal,
//   adjustable isolation sensitivity slider, and 4-color ink recoloring.
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import {
  SIGNATURE_INK_COLORS,
  signerRoleLabels,
  type SignatureSourceMode,
  type SignatureStrokeWidth,
  type SignerRole,
} from '../../../../shared/signatures'
import { Icon } from '../../../shared/components/Icon'
import {
  exportTrimmedTransparentPng,
  extractSignatureFromPhotoToCanvas,
  loadImageElement,
  renderSmoothStrokesToCanvas,
  SIG_CANVAS_HEIGHT,
  SIG_CANVAS_WIDTH,
  type SignatureStroke,
} from '../lib/signatureProcessing'

const ROLES: readonly SignerRole[] = ['supervisor', 'contractor', 'imam', 'project_manager', 'other']

const THICKNESS_OPTIONS: readonly { id: SignatureStrokeWidth; label: string; dotPx: number }[] = [
  { id: 'thin', label: 'رفيع', dotPx: 4 },
  { id: 'medium', label: 'متوسط', dotPx: 7 },
  { id: 'thick', label: 'عريض', dotPx: 11 },
]

export function SignaturePadModal({
  defaultName,
  personalMode = false,
  allowImageUpload,
  initialTab = 'draw',
  onCancel,
  onSave,
}: {
  defaultName: string
  personalMode?: boolean
  allowImageUpload?: boolean
  initialTab?: SignatureSourceMode
  onCancel: () => void
  onSave: (payload: {
    blob: Blob
    signerRole: SignerRole
    signerName: string
    signerTitle: string
    inkColor?: string
    strokeWidth?: SignatureStrokeWidth
    sourceMode?: SignatureSourceMode
  }) => Promise<void>
}) {
  const showUploadTab = allowImageUpload ?? personalMode
  const [activeTab, setActiveTab] = useState<SignatureSourceMode>(showUploadTab ? initialTab : 'draw')

  // Draw mode state
  const drawCanvasRef = useRef<HTMLCanvasElement>(null)
  const strokesRef = useRef<SignatureStroke[]>([])
  const activeStrokeRef = useRef<SignatureStroke | null>(null)
  const drawingRef = useRef(false)
  const [strokeCount, setStrokeCount] = useState(0)
  const [inkColor, setInkColor] = useState<string>(SIGNATURE_INK_COLORS[0].hex)
  const [strokeWidth, setStrokeWidth] = useState<SignatureStrokeWidth>('medium')

  // Upload photo extraction state
  const uploadCanvasRef = useRef<HTMLCanvasElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const loadedPhotoRef = useRef<HTMLImageElement | null>(null)
  const [photoLoaded, setPhotoLoaded] = useState(false)
  const [photoHasInk, setPhotoHasInk] = useState(false)
  const [photoFilename, setPhotoFilename] = useState('')
  const [sensitivity, setSensitivity] = useState(195)
  const [recolorHex, setRecolorHex] = useState<string | 'original'>(SIGNATURE_INK_COLORS[0].hex)

  // Non-personal form signer fields
  const [signerRole, setSignerRole] = useState<SignerRole>('supervisor')
  const [signerName, setSignerName] = useState(defaultName)
  const [signerTitle, setSignerTitle] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  // Re-render draw canvas when switching back to draw tab
  useEffect(() => {
    if (activeTab !== 'draw') return
    const canvas = drawCanvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    renderSmoothStrokesToCanvas(ctx, strokesRef.current)
  }, [activeTab])

  // Re-process uploaded photo whenever sensitivity or recolor changes
  useEffect(() => {
    if (activeTab !== 'upload' || !photoLoaded || !loadedPhotoRef.current) return
    const canvas = uploadCanvasRef.current
    if (!canvas) return
    const res = extractSignatureFromPhotoToCanvas(loadedPhotoRef.current, canvas, {
      sensitivity,
      recolorHex,
    })
    setPhotoHasInk(res.hasInk)
  }, [activeTab, photoLoaded, sensitivity, recolorHex])

  function getPoint(e: ReactPointerEvent<HTMLCanvasElement>) {
    const canvas = drawCanvasRef.current!
    const rect = canvas.getBoundingClientRect()
    return {
      x: ((e.clientX - rect.left) / Math.max(1, rect.width)) * SIG_CANVAS_WIDTH,
      y: ((e.clientY - rect.top) / Math.max(1, rect.height)) * SIG_CANVAS_HEIGHT,
      t: performance.now(),
    }
  }

  function redrawAll() {
    const ctx = drawCanvasRef.current?.getContext('2d')
    if (!ctx) return
    const all = activeStrokeRef.current
      ? [...strokesRef.current, activeStrokeRef.current]
      : strokesRef.current
    renderSmoothStrokesToCanvas(ctx, all)
  }

  function onPointerDown(e: ReactPointerEvent<HTMLCanvasElement>) {
    if (saving) return
    e.preventDefault()
    const canvas = drawCanvasRef.current!
    canvas.setPointerCapture(e.pointerId)
    drawingRef.current = true
    const pt = getPoint(e)
    activeStrokeRef.current = {
      color: inkColor,
      width: strokeWidth,
      points: [pt],
    }
    redrawAll()
    setError('')
  }

  function onPointerMove(e: ReactPointerEvent<HTMLCanvasElement>) {
    if (!drawingRef.current || !activeStrokeRef.current) return
    e.preventDefault()
    const pt = getPoint(e)
    const pts = activeStrokeRef.current.points
    const prev = pts[pts.length - 1]
    if (prev && Math.hypot(pt.x - prev.x, pt.y - prev.y) < 1.5) return
    pts.push(pt)
    redrawAll()
  }

  function onPointerUp() {
    if (!drawingRef.current) return
    drawingRef.current = false
    if (activeStrokeRef.current && activeStrokeRef.current.points.length > 0) {
      strokesRef.current = [...strokesRef.current, activeStrokeRef.current]
      setStrokeCount(strokesRef.current.length)
    }
    activeStrokeRef.current = null
    redrawAll()
  }

  function handleUndo() {
    if (strokesRef.current.length === 0) return
    strokesRef.current = strokesRef.current.slice(0, -1)
    setStrokeCount(strokesRef.current.length)
    redrawAll()
  }

  function clearPad() {
    strokesRef.current = []
    activeStrokeRef.current = null
    setStrokeCount(0)
    const ctx = drawCanvasRef.current?.getContext('2d')
    if (ctx) ctx.clearRect(0, 0, SIG_CANVAS_WIDTH, SIG_CANVAS_HEIGHT)
    setError('')
  }

  async function handlePhotoSelected(file: File | null) {
    if (!file) return
    setError('')
    try {
      const img = await loadImageElement(file)
      loadedPhotoRef.current = img
      setPhotoFilename(file.name)
      setPhotoLoaded(true)
      const canvas = uploadCanvasRef.current
      if (canvas) {
        const res = extractSignatureFromPhotoToCanvas(img, canvas, {
          sensitivity,
          recolorHex,
        })
        setPhotoHasInk(res.hasInk)
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذّر معالجة الصورة المختارة.')
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = ''
    }
  }

  async function handleSave() {
    if (saving) return
    const cleanName = personalMode ? defaultName : signerName.trim()
    if (!cleanName) {
      setError('أدخل اسم الموقّع.')
      return
    }

    if (activeTab === 'draw') {
      const canvas = drawCanvasRef.current
      if (!canvas || strokeCount === 0) {
        setError('ارسم التوقيع أولًا داخل اللوحة.')
        return
      }
      setSaving(true)
      setError('')
      try {
        const blob = await exportTrimmedTransparentPng(canvas, 28)
        await onSave({
          blob,
          signerRole,
          signerName: cleanName,
          signerTitle: personalMode ? '' : signerTitle.trim(),
          inkColor,
          strokeWidth,
          sourceMode: 'draw',
        })
      } catch {
        setError('تعذّر حفظ التوقيع. حاول مجددًا.')
        setSaving(false)
      }
      return
    }

    const uploadCanvas = uploadCanvasRef.current
    if (!uploadCanvas || !photoLoaded || !photoHasInk) {
      setError('اختر صورة توقيع واضحة على ورقة بيضاء أولًا واضبط الحساسية حتى يظهر التوقيع.')
      return
    }
    setSaving(true)
    setError('')
    try {
      const blob = await exportTrimmedTransparentPng(uploadCanvas, 24)
      await onSave({
        blob,
        signerRole,
        signerName: cleanName,
        signerTitle: personalMode ? '' : signerTitle.trim(),
        inkColor: recolorHex === 'original' ? undefined : recolorHex,
        sourceMode: 'upload',
      })
    } catch {
      setError('تعذّر حفظ التوقيع المستخرج. حاول مجددًا.')
      setSaving(false)
    }
  }

  const canSave = activeTab === 'draw' ? strokeCount > 0 : photoLoaded && photoHasInk

  return (
    <div
      className="photo-lightbox sig-studio-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={personalMode ? 'استوديو التوقيع الإلكتروني' : 'لوحة التوقيع بالإصبع'}
    >
      <div className="photo-lightbox-backdrop" onClick={() => !saving && onCancel()} />
      <div className="photo-lightbox-card signature-modal-card sig-studio-card">
        <div className="photo-lightbox-header">
          <div className="sig-studio-title-wrap">
            <strong>{personalMode ? 'استوديو التوقيع عالي الدقة' : 'التوقيع الإلكتروني عالي الدقة'}</strong>
            <span className="sig-studio-sub">حبر شفاف نقي عالي الوضوح للطباعة على ملفات PDF</span>
          </div>
          <button
            type="button"
            className="quick-action-sheet-close"
            aria-label="إغلاق"
            onClick={onCancel}
            disabled={saving}
          >
            <Icon name="close" />
          </button>
        </div>

        {/* Mode Switcher Tabs (Draw vs Upload from Photos) */}
        {showUploadTab && (
          <div className="sig-studio-tabs" role="tablist" aria-label="طريقة إعداد التوقيع">
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'draw'}
              className={`sig-studio-tab${activeTab === 'draw' ? ' is-active' : ''}`}
              onClick={() => {
                setError('')
                setActiveTab('draw')
              }}
            >
              <Icon name="pen" />
              <span>رسم التوقيع</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'upload'}
              className={`sig-studio-tab${activeTab === 'upload' ? ' is-active' : ''}`}
              onClick={() => {
                setError('')
                setActiveTab('upload')
              }}
            >
              <Icon name="upload" />
              <span>تحميل التوقيع من الصور</span>
            </button>
          </div>
        )}

        {!personalMode && (
          <div className="sig-studio-signer-fields">
            <div className="form-grid-two">
              <div className="field-group">
                <label htmlFor="sig-role">صفة الموقّع</label>
                <select
                  id="sig-role"
                  value={signerRole}
                  onChange={(e) => setSignerRole(e.target.value as SignerRole)}
                >
                  {ROLES.map((r) => (
                    <option key={r} value={r}>
                      {signerRoleLabels[r]}
                    </option>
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
          </div>
        )}

        {activeTab === 'draw' ? (
          <div className="sig-studio-body">
            {/* Ink Colors & Pen Thickness Toolbar */}
            <div className="sig-studio-controls-row">
              <div className="sig-studio-control-group">
                <span className="sig-studio-control-label">لون الحبر</span>
                <div className="sig-color-swatches" role="group" aria-label="اختيار لون الحبر">
                  {SIGNATURE_INK_COLORS.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      className={`sig-color-swatch${inkColor === c.hex ? ' is-active' : ''}`}
                      title={c.label}
                      aria-label={c.label}
                      aria-pressed={inkColor === c.hex}
                      onClick={() => setInkColor(c.hex)}
                    >
                      <span className="sig-color-dot" style={{ backgroundColor: c.hex }} />
                      <span className="sig-color-name">{c.label}</span>
                    </button>
                  ))}
                </div>
              </div>

              <div className="sig-studio-control-group">
                <span className="sig-studio-control-label">سماكة القلم</span>
                <div className="sig-thickness-pills" role="group" aria-label="اختيار سماكة القلم">
                  {THICKNESS_OPTIONS.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      className={`sig-thickness-pill${strokeWidth === opt.id ? ' is-active' : ''}`}
                      aria-pressed={strokeWidth === opt.id}
                      onClick={() => setStrokeWidth(opt.id)}
                    >
                      <span
                        className="sig-thickness-dot"
                        style={{
                          width: `${opt.dotPx}px`,
                          height: `${opt.dotPx}px`,
                          backgroundColor: inkColor,
                        }}
                      />
                      <span>{opt.label}</span>
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* High-DPI Vector Smooth Canvas */}
            <div className="signature-pad-wrap sig-studio-canvas-wrap">
              <canvas
                ref={drawCanvasRef}
                width={SIG_CANVAS_WIDTH}
                height={SIG_CANVAS_HEIGHT}
                className="signature-pad-canvas sig-studio-canvas"
                onPointerDown={onPointerDown}
                onPointerMove={onPointerMove}
                onPointerUp={onPointerUp}
                onPointerCancel={onPointerUp}
                aria-label="مساحة رسم التوقيع عالي الدقة"
              />
              {strokeCount === 0 && (
                <div className="sig-studio-placeholder" aria-hidden="true">
                  <span>وقّع هنا بالإصبع أو القلم أو الفأرة</span>
                </div>
              )}
              <div className="sig-studio-baseline" aria-hidden="true" />
            </div>

            <div className="sig-studio-canvas-tools">
              <button
                type="button"
                className="appr-soft-btn"
                onClick={handleUndo}
                disabled={saving || strokeCount === 0}
              >
                <Icon name="undo" />
                <span>تراجع</span>
              </button>
              <button
                type="button"
                className="appr-soft-btn"
                onClick={clearPad}
                disabled={saving || strokeCount === 0}
              >
                <Icon name="trash" />
                <span>مسح اللوحة</span>
              </button>
            </div>
          </div>
        ) : (
          <div className="sig-studio-body">
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              className="sr-only"
              aria-label="اختيار صورة التوقيع من الاستوديو"
              onChange={(e) => void handlePhotoSelected(e.target.files?.[0] ?? null)}
            />

            {!photoLoaded ? (
              <button
                type="button"
                className="appr-dropzone-trigger sig-upload-dropzone"
                onClick={() => fileInputRef.current?.click()}
              >
                <span className="appr-dropzone-icon" aria-hidden="true">
                  <Icon name="upload" />
                </span>
                <strong>اختر صورة توقيعك على ورقة بيضاء من الاستوديو</strong>
                <span>ستُزال الخلفية البيضاء تلقائيًا داخل جهازك وتحوّل التوقيع إلى حبر شفاف عالي الدقة</span>
              </button>
            ) : (
              <>
                <div className="sig-upload-preview-wrap">
                  <canvas
                    ref={uploadCanvasRef}
                    className="sig-upload-preview-canvas"
                    aria-label="معاينة التوقيع بعد إزالة الخلفية"
                  />
                  {!photoHasInk && (
                    <div className="sig-studio-placeholder">
                      <span>خفض حساسية عزل الخلفية لإظهار خطوط التوقيع</span>
                    </div>
                  )}
                </div>

                <div className="sig-upload-file-row">
                  <span className="sig-upload-filename" dir="auto">
                    {photoFilename}
                  </span>
                  <button
                    type="button"
                    className="appr-soft-btn"
                    onClick={() => fileInputRef.current?.click()}
                  >
                    <Icon name="photo" />
                    <span>تغيير الصورة</span>
                  </button>
                </div>

                <label className="sig-sensitivity-row">
                  <div className="sig-sensitivity-head">
                    <span>حساسية عزل الخلفية البيضاء</span>
                    <strong>{Math.round(((sensitivity - 110) / (245 - 110)) * 100)}%</strong>
                  </div>
                  <input
                    type="range"
                    min={110}
                    max={245}
                    step={1}
                    value={sensitivity}
                    onChange={(e) => setSensitivity(Number(e.target.value))}
                  />
                </label>

                <div className="sig-studio-control-group">
                  <span className="sig-studio-control-label">إعادة تلوين الحبر المستخرج</span>
                  <div className="sig-color-swatches" role="group" aria-label="إعادة تلوين التوقيع">
                    {SIGNATURE_INK_COLORS.map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        className={`sig-color-swatch${recolorHex === c.hex ? ' is-active' : ''}`}
                        aria-pressed={recolorHex === c.hex}
                        onClick={() => setRecolorHex(c.hex)}
                      >
                        <span className="sig-color-dot" style={{ backgroundColor: c.hex }} />
                        <span className="sig-color-name">{c.label}</span>
                      </button>
                    ))}
                    <button
                      type="button"
                      className={`sig-color-swatch${recolorHex === 'original' ? ' is-active' : ''}`}
                      aria-pressed={recolorHex === 'original'}
                      onClick={() => setRecolorHex('original')}
                    >
                      <span className="sig-color-name">الأصلي</span>
                    </button>
                  </div>
                </div>
              </>
            )}
          </div>
        )}

        {error && (
          <p className="field-error" role="alert">
            {error}
          </p>
        )}

        <div className="photo-lightbox-actions sig-studio-footer">
          <button
            type="button"
            className="appr-soft-btn"
            onClick={onCancel}
            disabled={saving}
          >
            إلغاء
          </button>
          <button
            type="button"
            className="appr-primary-pill"
            onClick={() => void handleSave()}
            disabled={saving || !canSave}
          >
            <Icon name="check" />
            <span>
              {saving
                ? 'جارٍ الحفظ عالي الدقة...'
                : personalMode
                  ? 'حفظ التوقيع عالي الدقة'
                  : 'اعتماد وحفظ التوقيع'}
            </span>
          </button>
        </div>
      </div>
    </div>
  )
}
