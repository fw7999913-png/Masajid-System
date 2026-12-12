// Lightweight touch & mouse photo annotator (Circle, Arrow, Freehand in high-contrast red, Undo, Clear, Save).
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { Icon } from '../../../shared/components/Icon'

type ToolKind = 'arrow' | 'circle' | 'freehand'

interface Point {
  x: number
  y: number
}

interface Stroke {
  tool: ToolKind
  points: Point[]
}

function drawStroke(ctx: CanvasRenderingContext2D, stroke: Stroke, lineWidth: number) {
  if (stroke.points.length < 2) return
  ctx.save()
  ctx.strokeStyle = '#dc2626'
  ctx.fillStyle = '#dc2626'
  ctx.lineWidth = lineWidth
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'

  const first = stroke.points[0]!
  const last = stroke.points[stroke.points.length - 1]!

  if (stroke.tool === 'freehand') {
    ctx.beginPath()
    ctx.moveTo(first.x, first.y)
    for (let i = 1; i < stroke.points.length; i += 1) {
      ctx.lineTo(stroke.points[i]!.x, stroke.points[i]!.y)
    }
    ctx.stroke()
  } else if (stroke.tool === 'circle') {
    const cx = (first.x + last.x) / 2
    const cy = (first.y + last.y) / 2
    const rx = Math.max(4, Math.abs(last.x - first.x) / 2)
    const ry = Math.max(4, Math.abs(last.y - first.y) / 2)
    ctx.beginPath()
    ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2)
    ctx.stroke()
  } else if (stroke.tool === 'arrow') {
    ctx.beginPath()
    ctx.moveTo(first.x, first.y)
    ctx.lineTo(last.x, last.y)
    ctx.stroke()

    const angle = Math.atan2(last.y - first.y, last.x - first.x)
    const headLen = Math.max(14, lineWidth * 4)
    ctx.beginPath()
    ctx.moveTo(last.x, last.y)
    ctx.lineTo(last.x - headLen * Math.cos(angle - Math.PI / 6), last.y - headLen * Math.sin(angle - Math.PI / 6))
    ctx.lineTo(last.x - headLen * Math.cos(angle + Math.PI / 6), last.y - headLen * Math.sin(angle + Math.PI / 6))
    ctx.closePath()
    ctx.fill()
  }
  ctx.restore()
}

export function PhotoAnnotatorModal({
  imageSrc,
  filename,
  onCancel,
  onSave,
}: {
  imageSrc: string
  filename: string
  onCancel: () => void
  onSave: (blob: Blob) => Promise<void>
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const imageRef = useRef<HTMLImageElement | null>(null)
  const [tool, setTool] = useState<ToolKind>('arrow')
  const [strokes, setStrokes] = useState<Stroke[]>([])
  const [activeStroke, setActiveStroke] = useState<Stroke | null>(null)
  const [loaded, setLoaded] = useState(false)
  const [loadError, setLoadError] = useState('')
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !saving) onCancel()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onCancel, saving])

  useEffect(() => {
    let active = true
    const img = new Image()
    img.crossOrigin = 'anonymous'
    img.onload = () => {
      if (!active) return
      imageRef.current = img
      const canvas = canvasRef.current
      if (canvas) {
        const maxDim = 1600
        const scale = Math.min(1, maxDim / Math.max(img.naturalWidth || 600, img.naturalHeight || 400))
        canvas.width = Math.max(200, Math.round((img.naturalWidth || 600) * scale))
        canvas.height = Math.max(150, Math.round((img.naturalHeight || 400) * scale))
      }
      setLoaded(true)
    }
    img.onerror = () => {
      if (active) setLoadError('تعذّر تحميل الصورة للتأشير.')
    }
    img.src = imageSrc
    return () => { active = false }
  }, [imageSrc])

  useEffect(() => {
    const canvas = canvasRef.current
    const img = imageRef.current
    if (!canvas || !img || !loaded) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    ctx.clearRect(0, 0, canvas.width, canvas.height)
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
    const lineWidth = Math.max(4, Math.round(Math.min(canvas.width, canvas.height) * 0.01))
    for (const s of strokes) drawStroke(ctx, s, lineWidth)
    if (activeStroke) drawStroke(ctx, activeStroke, lineWidth)
  }, [loaded, strokes, activeStroke])

  function getPoint(e: ReactPointerEvent<HTMLCanvasElement>): Point {
    const canvas = canvasRef.current!
    const rect = canvas.getBoundingClientRect()
    return {
      x: ((e.clientX - rect.left) / Math.max(1, rect.width)) * canvas.width,
      y: ((e.clientY - rect.top) / Math.max(1, rect.height)) * canvas.height,
    }
  }

  function onPointerDown(e: ReactPointerEvent<HTMLCanvasElement>) {
    if (!loaded || saving) return
    e.currentTarget.setPointerCapture(e.pointerId)
    const pt = getPoint(e)
    setActiveStroke({ tool, points: [pt, pt] })
  }

  function onPointerMove(e: ReactPointerEvent<HTMLCanvasElement>) {
    if (!activeStroke) return
    const pt = getPoint(e)
    setActiveStroke((prev) => {
      if (!prev) return null
      if (prev.tool === 'freehand') return { ...prev, points: [...prev.points, pt] }
      return { ...prev, points: [prev.points[0]!, pt] }
    })
  }

  function onPointerUp() {
    if (!activeStroke) return
    setStrokes((prev) => [...prev, activeStroke])
    setActiveStroke(null)
  }

  async function handleSave() {
    const canvas = canvasRef.current
    if (!canvas || saving) return
    setSaving(true)
    setLoadError('')
    try {
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
      if (!blob) throw new Error('Failed to encode annotated image')
      await onSave(blob)
    } catch {
      setLoadError('تعذّر حفظ الصورة المؤشّرة. أعد المحاولة.')
      setSaving(false)
    }
  }

  return (
    <div className="photo-lightbox" role="dialog" aria-modal="true" aria-label={`تأشير على الصورة — ${filename}`}>
      <div className="photo-lightbox-backdrop" onClick={() => !saving && onCancel()} />
      <div className="photo-lightbox-card annotator-card">
        <div className="photo-lightbox-header">
          <strong>تأشير سريع على الصورة</strong>
          <button type="button" className="button-secondary compact-btn" onClick={onCancel} disabled={saving}>
            <Icon name="close" />
            <span>إلغاء</span>
          </button>
        </div>

        <div className="annotator-toolbar" role="toolbar" aria-label="أدوات التأشير">
          <button
            type="button"
            className={tool === 'arrow' ? 'button-link compact-btn' : 'button-secondary compact-btn'}
            aria-pressed={tool === 'arrow'}
            onClick={() => setTool('arrow')}
          >
            سهم
          </button>
          <button
            type="button"
            className={tool === 'circle' ? 'button-link compact-btn' : 'button-secondary compact-btn'}
            aria-pressed={tool === 'circle'}
            onClick={() => setTool('circle')}
          >
            دائرة
          </button>
          <button
            type="button"
            className={tool === 'freehand' ? 'button-link compact-btn' : 'button-secondary compact-btn'}
            aria-pressed={tool === 'freehand'}
            onClick={() => setTool('freehand')}
          >
            خط حر
          </button>
          <button
            type="button"
            className="button-secondary compact-btn"
            disabled={strokes.length === 0 || saving}
            onClick={() => setStrokes((prev) => prev.slice(0, -1))}
          >
            تراجع
          </button>
          <button
            type="button"
            className="button-secondary compact-btn"
            disabled={strokes.length === 0 || saving}
            onClick={() => setStrokes([])}
          >
            مسح
          </button>
        </div>

        {loadError && <p className="field-error" role="alert">{loadError}</p>}

        <div className="annotator-stage">
          <canvas
            ref={canvasRef}
            className="annotator-canvas"
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
            aria-label="مساحة الرسم والتأشير"
          />
        </div>

        <div className="photo-lightbox-actions">
          <button
            type="button"
            className="button-link"
            disabled={!loaded || saving}
            onClick={() => void handleSave()}
          >
            <Icon name="check" />
            <span>{saving ? 'جارٍ حفظ التأشير…' : 'حفظ التأشير'}</span>
          </button>
        </div>
      </div>
    </div>
  )
}
