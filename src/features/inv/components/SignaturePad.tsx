import { useCallback, useEffect, useRef, useState } from 'react'
import { InvIcon } from './InvIcons'

interface Point {
  x: number
  y: number
}

type Stroke = Point[]

const INK_COLOR = '#0f172a'
const LINE_WIDTH = 2.6

/**
 * High-DPI touch & mouse electronic signature pad.
 * - Uses Pointer Events with `touch-action: none` so mobile pages never scroll while signing.
 * - Stores normalized relative stroke points so resizing / rotating preserves the drawn signature.
 * - Exports clean transparent PNG (`data:image/png;base64,...`) ready for cards and Batch 8 PDFs.
 */
export function SignaturePad({
  disabled = false,
  height = 190,
  onChange,
  label = 'التوقيع الإلكتروني باللمس أو القلم',
}: {
  disabled?: boolean
  height?: number
  onChange: (dataUrl: string | null) => void
  label?: string
}) {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const strokesRef = useRef<Stroke[]>([])
  const activeStrokeRef = useRef<Stroke | null>(null)
  const drawingPointerIdRef = useRef<number | null>(null)

  const [strokeCount, setStrokeCount] = useState<number>(0)

  const redrawCanvas = useCallback(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const dpr = Math.max(window.devicePixelRatio || 1, 1)
    const cssWidth = canvas.clientWidth || 320
    const cssHeight = canvas.clientHeight || height
    const targetW = Math.round(cssWidth * dpr)
    const targetH = Math.round(cssHeight * dpr)

    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW
      canvas.height = targetH
    }

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, cssWidth, cssHeight)

    ctx.strokeStyle = INK_COLOR
    ctx.fillStyle = INK_COLOR
    ctx.lineWidth = LINE_WIDTH
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'

    const allStrokes = activeStrokeRef.current
      ? [...strokesRef.current, activeStrokeRef.current]
      : strokesRef.current

    for (const stroke of allStrokes) {
      if (stroke.length === 0) continue
      if (stroke.length === 1) {
        const pt = stroke[0]!
        ctx.beginPath()
        ctx.arc(pt.x * cssWidth, pt.y * cssHeight, LINE_WIDTH * 0.65, 0, Math.PI * 2)
        ctx.fill()
        continue
      }

      ctx.beginPath()
      const first = stroke[0]!
      ctx.moveTo(first.x * cssWidth, first.y * cssHeight)

      for (let i = 1; i < stroke.length - 1; i += 1) {
        const curr = stroke[i]!
        const next = stroke[i + 1]!
        const midX = ((curr.x + next.x) / 2) * cssWidth
        const midY = ((curr.y + next.y) / 2) * cssHeight
        ctx.quadraticCurveTo(curr.x * cssWidth, curr.y * cssHeight, midX, midY)
      }

      const last = stroke[stroke.length - 1]!
      ctx.lineTo(last.x * cssWidth, last.y * cssHeight)
      ctx.stroke()
    }
  }, [height])

  const emitExport = useCallback(() => {
    const canvas = canvasRef.current
    if (!canvas || strokesRef.current.length === 0) {
      onChange(null)
      return
    }
    redrawCanvas()
    try {
      const dataUrl = canvas.toDataURL('image/png')
      onChange(dataUrl)
    } catch {
      onChange(null)
    }
  }, [onChange, redrawCanvas])

  useEffect(() => {
    redrawCanvas()
    const container = containerRef.current
    if (!container || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(() => {
      redrawCanvas()
    })
    observer.observe(container)
    return () => observer.disconnect()
  }, [redrawCanvas])

  function getNormalizedPoint(e: React.PointerEvent<HTMLCanvasElement>): Point | null {
    const canvas = canvasRef.current
    if (!canvas) return null
    const rect = canvas.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) return null
    const x = Math.min(Math.max((e.clientX - rect.left) / rect.width, 0), 1)
    const y = Math.min(Math.max((e.clientY - rect.top) / rect.height, 0), 1)
    return { x, y }
  }

  function handlePointerDown(e: React.PointerEvent<HTMLCanvasElement>) {
    if (disabled) return
    if (e.button !== 0 && e.pointerType === 'mouse') return
    const pt = getNormalizedPoint(e)
    if (!pt) return

    e.preventDefault()
    e.currentTarget.setPointerCapture(e.pointerId)
    drawingPointerIdRef.current = e.pointerId
    activeStrokeRef.current = [pt]
    redrawCanvas()
  }

  function handlePointerMove(e: React.PointerEvent<HTMLCanvasElement>) {
    if (disabled || drawingPointerIdRef.current !== e.pointerId || !activeStrokeRef.current) return
    const pt = getNormalizedPoint(e)
    if (!pt) return
    e.preventDefault()

    const stroke = activeStrokeRef.current
    const prev = stroke[stroke.length - 1]
    if (prev && Math.hypot(pt.x - prev.x, pt.y - prev.y) < 0.002) {
      return
    }
    stroke.push(pt)
    redrawCanvas()
  }

  function finishStroke(e: React.PointerEvent<HTMLCanvasElement>) {
    if (drawingPointerIdRef.current !== e.pointerId) return
    drawingPointerIdRef.current = null
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId)
    }

    const completed = activeStrokeRef.current
    activeStrokeRef.current = null
    if (completed && completed.length > 0) {
      strokesRef.current = [...strokesRef.current, completed]
      setStrokeCount(strokesRef.current.length)
      emitExport()
    }
  }

  function handleUndo() {
    if (disabled || strokesRef.current.length === 0) return
    strokesRef.current = strokesRef.current.slice(0, -1)
    setStrokeCount(strokesRef.current.length)
    redrawCanvas()
    emitExport()
  }

  function handleClear() {
    if (disabled || strokesRef.current.length === 0) return
    strokesRef.current = []
    activeStrokeRef.current = null
    setStrokeCount(0)
    redrawCanvas()
    onChange(null)
  }

  const hasSignature = strokeCount > 0

  return (
    <div className={`inv-sigpad-wrap${hasSignature ? ' is-signed' : ''}${disabled ? ' is-disabled' : ''}`}>
      <div className="inv-sigpad-toolbar">
        <div className="inv-sigpad-label">
          <InvIcon name="penTool" size={15} />
          <span>{label}</span>
        </div>
        <div className="inv-sigpad-actions">
          <span className={`inv-sigpad-status ${hasSignature ? 'is-ready' : 'is-empty'}`}>
            {hasSignature ? 'تم التوقيع ✓' : 'بانتظار التوقيع'}
          </span>
          <button
            type="button"
            className="inv-sigpad-btn"
            disabled={disabled || !hasSignature}
            onClick={handleUndo}
            title="تراجع عن آخر حركة"
          >
            <InvIcon name="undo" size={14} />
            <span>تراجع</span>
          </button>
          <button
            type="button"
            className="inv-sigpad-btn inv-sigpad-btn--danger"
            disabled={disabled || !hasSignature}
            onClick={handleClear}
            title="مسح التوقيع بالكامل"
          >
            <InvIcon name="trash" size={14} />
            <span>مسح التوقيع</span>
          </button>
        </div>
      </div>

      <div
        ref={containerRef}
        className="inv-sigpad-stage"
        style={{ blockSize: `${height}px` }}
      >
        <canvas
          ref={canvasRef}
          className="inv-sigpad-canvas"
          aria-label="لوحة التوقيع الإلكتروني"
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={finishStroke}
          onPointerCancel={finishStroke}
        />
        <div className="inv-sigpad-baseline" aria-hidden="true" />
        {!hasSignature && (
          <div className="inv-sigpad-placeholder" aria-hidden="true">
            <InvIcon name="penTool" size={22} />
            <span>وقّع هنا بإصبعك أو القلم داخل الإطار</span>
          </div>
        )}
      </div>
    </div>
  )
}
