// High-DPI Smooth Bezier Signature Vector Renderer & In-Browser Photo Background Extractor.
// Produces ultra-crisp, auto-trimmed, 100% transparent PNG signatures ready for lossless PDF stamping.
import type { SignatureStrokeWidth } from '../../../../shared/signatures'

export const SIG_CANVAS_WIDTH = 1800
export const SIG_CANVAS_HEIGHT = 640

export interface SignaturePoint {
  x: number
  y: number
  t: number
}

export interface SignatureStroke {
  color: string
  width: SignatureStrokeWidth
  points: SignaturePoint[]
}

const STROKE_BASE_PX: Record<SignatureStrokeWidth, number> = {
  thin: 4.5,
  medium: 7.5,
  thick: 11.5,
}

function parseHexColor(hex: string): { r: number; g: number; b: number } {
  const clean = hex.replace('#', '').trim()
  if (clean.length !== 6) return { r: 20, g: 61, b: 138 }
  const num = Number.parseInt(clean, 16)
  if (!Number.isFinite(num)) return { r: 20, g: 61, b: 138 }
  return {
    r: (num >> 16) & 255,
    g: (num >> 8) & 255,
    b: num & 255,
  }
}

/**
 * Renders an array of strokes onto a Canvas 2D context using smooth quadratic Bezier
 * midpoint curves with gentle speed-responsive width for an authentic fountain-pen look.
 */
export function renderSmoothStrokesToCanvas(
  ctx: CanvasRenderingContext2D,
  strokes: readonly SignatureStroke[],
  width = SIG_CANVAS_WIDTH,
  height = SIG_CANVAS_HEIGHT,
): void {
  ctx.clearRect(0, 0, width, height)
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'

  for (const stroke of strokes) {
    const pts = stroke.points
    if (pts.length === 0) continue
    const baseW = STROKE_BASE_PX[stroke.width] ?? STROKE_BASE_PX.medium

    ctx.strokeStyle = stroke.color
    ctx.fillStyle = stroke.color

    if (pts.length === 1) {
      ctx.beginPath()
      ctx.arc(pts[0]!.x, pts[0]!.y, baseW * 0.52, 0, Math.PI * 2)
      ctx.fill()
      continue
    }

    if (pts.length === 2) {
      ctx.lineWidth = baseW
      ctx.beginPath()
      ctx.moveTo(pts[0]!.x, pts[0]!.y)
      ctx.lineTo(pts[1]!.x, pts[1]!.y)
      ctx.stroke()
      continue
    }

    // Smooth quadratic Bezier segments through consecutive midpoints with subtle velocity taper
    let lastWidth = baseW
    for (let i = 1; i < pts.length - 1; i += 1) {
      const prev = pts[i - 1]!
      const curr = pts[i]!
      const next = pts[i + 1]!

      const mid1X = (prev.x + curr.x) / 2
      const mid1Y = (prev.y + curr.y) / 2
      const mid2X = (curr.x + next.x) / 2
      const mid2Y = (curr.y + next.y) / 2

      const dist = Math.hypot(curr.x - prev.x, curr.y - prev.y)
      const dt = Math.max(1, curr.t - prev.t)
      const velocity = dist / dt // px per ms on 1800px canvas
      const targetW = baseW * Math.max(0.72, Math.min(1.16, 1.12 - velocity * 0.08))
      const segW = lastWidth * 0.65 + targetW * 0.35
      lastWidth = segW

      ctx.lineWidth = segW
      ctx.beginPath()
      ctx.moveTo(i === 1 ? prev.x : mid1X, i === 1 ? prev.y : mid1Y)
      ctx.quadraticCurveTo(curr.x, curr.y, mid2X, mid2Y)
      ctx.stroke()
    }

    // Final tail segment
    const secondLast = pts[pts.length - 2]!
    const last = pts[pts.length - 1]!
    const tailMidX = (secondLast.x + last.x) / 2
    const tailMidY = (secondLast.y + last.y) / 2
    ctx.lineWidth = lastWidth * 0.88
    ctx.beginPath()
    ctx.moveTo(tailMidX, tailMidY)
    ctx.lineTo(last.x, last.y)
    ctx.stroke()
  }
}

/**
 * Tightly crops a transparent canvas around non-transparent ink pixels with clean padding,
 * returning a high-DPI PNG Blob ready for direct lossless embedding into PDFs.
 */
export async function exportTrimmedTransparentPng(sourceCanvas: HTMLCanvasElement, padding = 24): Promise<Blob> {
  const w = sourceCanvas.width
  const h = sourceCanvas.height
  const ctx = sourceCanvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) throw new Error('Canvas context unavailable')

  const imgData = ctx.getImageData(0, 0, w, h)
  const data = imgData.data

  let minX = w
  let minY = h
  let maxX = -1
  let maxY = -1

  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const a = data[(y * w + x) * 4 + 3]!
      if (a > 8) {
        if (x < minX) minX = x
        if (y < minY) minY = y
        if (x > maxX) maxX = x
        if (y > maxY) maxY = y
      }
    }
  }

  let outCanvas: HTMLCanvasElement = sourceCanvas
  if (maxX >= minX && maxY >= minY) {
    const tightW = maxX - minX + 1
    const tightH = maxY - minY + 1
    const trimmed = document.createElement('canvas')
    trimmed.width = tightW + padding * 2
    trimmed.height = tightH + padding * 2
    const tCtx = trimmed.getContext('2d')
    if (tCtx) {
      tCtx.clearRect(0, 0, trimmed.width, trimmed.height)
      tCtx.drawImage(sourceCanvas, minX, minY, tightW, tightH, padding, padding, tightW, tightH)
      outCanvas = trimmed
    }
  }

  const blob = await new Promise<Blob | null>((resolve) => outCanvas.toBlob(resolve, 'image/png'))
  if (!blob) throw new Error('تعذّر تصدير صورة التوقيع.')
  return blob
}

/**
 * Loads an image File/Blob into an HTMLImageElement cleanly.
 */
export function loadImageElement(file: File | Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file)
    const img = new Image()
    img.onload = () => {
      URL.revokeObjectURL(url)
      resolve(img)
    }
    img.onerror = () => {
      URL.revokeObjectURL(url)
      reject(new Error('تعذّر قراءة الصورة المختارة.'))
    }
    img.src = url
  })
}

/**
 * Processes a photo of a handwritten signature on white/light paper entirely in-browser:
 * - Removes white/light paper background cleanly with smooth anti-aliased feathering
 * - Adjustable sensitivity (110..248, higher removes more light-gray paper shadows)
 * - Optional ink recoloring to any official hex ink color (or 'original' to preserve ink hue)
 */
export function extractSignatureFromPhotoToCanvas(
  img: HTMLImageElement,
  targetCanvas: HTMLCanvasElement,
  options: {
    sensitivity: number
    recolorHex: string | 'original'
  },
): { hasInk: boolean } {
  const maxDim = 1800
  const natW = img.naturalWidth || img.width || 1
  const natH = img.naturalHeight || img.height || 1
  const scale = Math.min(1, maxDim / Math.max(natW, natH))
  const w = Math.max(1, Math.round(natW * scale))
  const h = Math.max(1, Math.round(natH * scale))

  targetCanvas.width = w
  targetCanvas.height = h
  const ctx = targetCanvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) return { hasInk: false }

  ctx.clearRect(0, 0, w, h)
  ctx.drawImage(img, 0, 0, w, h)

  const imgData = ctx.getImageData(0, 0, w, h)
  const data = imgData.data

  // Higher sensitivity -> lower luminance cutoff (removes darker paper shadows too)
  // sensitivity in [110, 245]: cutoff = 355 - sensitivity -> ranges [110..245]
  const clampedSens = Math.max(110, Math.min(245, options.sensitivity))
  const whiteCutoff = Math.max(95, Math.min(248, 360 - clampedSens))
  const featherBand = 38
  const solidInkThreshold = Math.max(20, whiteCutoff - featherBand)
  const targetColor = options.recolorHex !== 'original' ? parseHexColor(options.recolorHex) : null

  let inkPixels = 0
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i]!
    const g = data[i + 1]!
    const b = data[i + 2]!
    const origAlpha = data[i + 3]!
    if (origAlpha < 12) {
      data[i + 3] = 0
      continue
    }

    const lum = 0.299 * r + 0.587 * g + 0.114 * b
    if (lum >= whiteCutoff) {
      data[i + 3] = 0
      continue
    }

    let nextAlpha: number
    if (lum <= solidInkThreshold) {
      nextAlpha = origAlpha
    } else {
      const ratio = (whiteCutoff - lum) / Math.max(1, whiteCutoff - solidInkThreshold)
      // Smooth S-curve for crisp anti-aliased edges without gray halo
      const smooth = ratio * ratio * (3 - 2 * ratio)
      nextAlpha = Math.round(origAlpha * smooth)
    }

    if (nextAlpha < 14) {
      data[i + 3] = 0
      continue
    }

    inkPixels += 1
    data[i + 3] = nextAlpha
    if (targetColor) {
      // Preserve subtle dark shading of natural pen strokes when recoloring
      const darkness = Math.min(1, Math.max(0.75, 1 - (lum / Math.max(1, whiteCutoff)) * 0.22))
      data[i] = Math.round(targetColor.r * darkness)
      data[i + 1] = Math.round(targetColor.g * darkness)
      data[i + 2] = Math.round(targetColor.b * darkness)
    }
  }

  ctx.putImageData(imgData, 0, 0)
  return { hasInk: inkPixels > 20 }
}
