// Interactive HiDPI PDF (locally bundled pdfjs-dist worker + local cmaps & standard_fonts — zero CDN)
// and Image viewer supporting two clean modes:
// - placementMode='tap': Completely separates free scrolling/pinch-zoom from tap-to-place signatures (ideal for mobile full-screen overlay)
// - placementMode='drag': Supports click-to-place, drag, and corner resize (desktop inline)
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import type { ApprovalStepStatus } from '../../../../shared/approvals'
import { Icon } from '../../../shared/components/Icon'
import { formatNumber } from '../../../shared/lib/formatNumber'

export interface SignatureBoxOverlay {
  key: string
  stepOrder: number
  signerName: string
  signerRoleLabel?: string
  status?: ApprovalStepStatus
  coordPage: number
  coordXPct: number
  coordYPct: number
  boxWPct: number
  boxHPct: number
  placed?: boolean
}

interface PdfRenderTaskLike {
  promise: Promise<void>
  cancel?: () => void
}

interface PdfPageLike {
  getViewport: (opts: { scale: number }) => { width: number; height: number }
  render: (opts: {
    canvasContext: CanvasRenderingContext2D
    viewport: { width: number; height: number }
    transform?: number[]
  }) => PdfRenderTaskLike
}

interface PdfLoadingTaskLike {
  promise: Promise<PdfDocLike>
  destroy?: () => Promise<void>
}

interface PdfDocLike {
  numPages: number
  getPage: (pageNumber: number) => Promise<PdfPageLike>
  cleanup?: (keepLoadedFonts?: boolean) => Promise<unknown>
  destroy?: () => Promise<void>
  loadingTask?: PdfLoadingTaskLike
}

interface PdfJsLike {
  GlobalWorkerOptions: { workerSrc: string }
  getDocument: (src: {
    data: Uint8Array
    useSystemFonts?: boolean
    disableFontFace?: boolean
    isEvalSupported?: boolean
    disableWorkerRendering?: boolean
    cMapUrl?: string
    cMapPacked?: boolean
    standardFontDataUrl?: string
  }) => PdfLoadingTaskLike
}

async function safeDestroyPdf(
  loadingTask: PdfLoadingTaskLike | null,
  doc: PdfDocLike | null,
): Promise<void> {
  try {
    if (doc && typeof doc.cleanup === 'function') {
      await Promise.resolve(doc.cleanup(false)).catch(() => {})
    }
    if (doc && typeof doc.destroy === 'function') {
      await Promise.resolve(doc.destroy()).catch(() => {})
    } else if (doc?.loadingTask && typeof doc.loadingTask.destroy === 'function') {
      await Promise.resolve(doc.loadingTask.destroy()).catch(() => {})
    } else if (loadingTask && typeof loadingTask.destroy === 'function') {
      await Promise.resolve(loadingTask.destroy()).catch(() => {})
    }
  } catch {
    // Never propagate teardown errors during route transitions or unmount
  }
}

let pdfJsPromise: Promise<PdfJsLike> | null = null
let cachedBlobWorkerUrl: string | null = null

function resolveLocalWorkerSrc(): string {
  if (pdfWorkerUrl.startsWith('data:')) {
    if (!cachedBlobWorkerUrl && typeof Blob !== 'undefined' && typeof URL !== 'undefined') {
      const commaIdx = pdfWorkerUrl.indexOf(',')
      const meta = pdfWorkerUrl.slice(0, commaIdx)
      const payload = pdfWorkerUrl.slice(commaIdx + 1)
      const decoded = meta.includes(';base64') ? atob(payload) : decodeURIComponent(payload)
      cachedBlobWorkerUrl = URL.createObjectURL(
        new Blob([decoded], { type: 'application/javascript' }),
      )
    }
    return cachedBlobWorkerUrl ?? pdfWorkerUrl
  }
  return pdfWorkerUrl
}

function isHttpOrigin(): boolean {
  if (typeof window === 'undefined') return false
  return window.location.protocol === 'http:' || window.location.protocol === 'https:'
}

async function loadLocalPdfJs(): Promise<PdfJsLike> {
  if (!pdfJsPromise) {
    pdfJsPromise = import('pdfjs-dist').then((mod) => {
      const pdfjs = mod as unknown as PdfJsLike
      pdfjs.GlobalWorkerOptions.workerSrc = resolveLocalWorkerSrc()
      return pdfjs
    })
  }
  return pdfJsPromise
}

function isCancelledError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false
  const name = 'name' in err ? String(err.name) : ''
  const msg = 'message' in err ? String(err.message) : ''
  return (
    name === 'RenderingCancelledException' ||
    name === 'AbortError' ||
    msg.includes('Rendering cancelled') ||
    msg.includes('Worker was destroyed') ||
    msg.includes('Transport destroyed')
  )
}

export function DocumentSignatureCanvas({
  sourceData = null,
  sourceUrl = '',
  sourceMediaType,
  pageCount,
  currentPage,
  onPageChange,
  onDetectedPageCount,
  boxes,
  editable = false,
  placementMode = 'drag',
  zoomScale = 1,
  hidePager = false,
  hideTip = false,
  selectedBoxKey = null,
  onSelectBox,
  onTapPlace,
  onMoveBox,
  onResizeBox,
}: {
  sourceData?: Uint8Array | null
  sourceUrl?: string
  sourceMediaType: string
  pageCount: number
  currentPage: number
  onPageChange: (page: number) => void
  onDetectedPageCount?: (pages: number) => void
  boxes: readonly SignatureBoxOverlay[]
  editable?: boolean
  placementMode?: 'tap' | 'drag'
  zoomScale?: number
  hidePager?: boolean
  hideTip?: boolean
  selectedBoxKey?: string | null
  onSelectBox?: (key: string) => void
  onTapPlace?: (centerXPct: number, centerYPct: number, page: number) => void
  onMoveBox?: (key: string, nextXPct: number, nextYPct: number, nextPage: number) => void
  onResizeBox?: (key: string, nextWPct: number, nextHPct: number) => void
}) {
  const stageRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const mountedRef = useRef(true)
  const activeRenderTaskRef = useRef<PdfRenderTaskLike | null>(null)
  const activeRenderPromiseRef = useRef<Promise<void> | null>(null)
  const onDetectedPageCountRef = useRef(onDetectedPageCount)

  const [pdfDoc, setPdfDoc] = useState<PdfDocLike | null>(null)
  const [pdfLoading, setPdfLoading] = useState(false)
  const [pdfError, setPdfError] = useState('')
  const [detectedPages, setDetectedPages] = useState(pageCount)

  // Clean tap detector for scroll-safe placementMode='tap'
  const tapCandidateRef = useRef<{
    pointerId: number
    startX: number
    startY: number
    startTime: number
    activePointers: number
  } | null>(null)

  const dragStateRef = useRef<{
    key: string
    offsetXPct: number
    offsetYPct: number
    boxWPct: number
    boxHPct: number
  } | null>(null)
  const resizeStateRef = useRef<{
    key: string
    startXPct: number
    startYPct: number
    startWPct: number
    startHPct: number
    originXPct: number
    originYPct: number
  } | null>(null)

  const isPdf = sourceMediaType === 'application/pdf'
  const isTapMode = editable && placementMode === 'tap'
  const effectivePages = Math.max(1, detectedPages, pageCount)

  useEffect(() => {
    onDetectedPageCountRef.current = onDetectedPageCount
  }, [onDetectedPageCount])

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  async function cancelActiveRender(): Promise<void> {
    const task = activeRenderTaskRef.current
    const promise = activeRenderPromiseRef.current
    activeRenderTaskRef.current = null
    activeRenderPromiseRef.current = null
    if (task) {
      try {
        task.cancel?.()
      } catch {
        // ignore cancel races
      }
    }
    if (promise) {
      await promise.catch(() => {})
    }
  }

  // Step 1: Load PDFDocument once per binary buffer or server URL
  useEffect(() => {
    if (!isPdf || (!sourceData && !sourceUrl)) return
    let cancelled = false
    let loadedDoc: PdfDocLike | null = null
    let activeLoadingTask: PdfLoadingTaskLike | null = null
    const abortController = new AbortController()

    async function loadPdfDocument() {
      await cancelActiveRender()
      if (cancelled || !mountedRef.current) return
      setPdfLoading(true)
      setPdfError('')
      setPdfDoc(null)
      try {
        let bytes: Uint8Array
        if (sourceData && sourceData.byteLength > 0) {
          bytes = sourceData.slice()
        } else {
          const response = await fetch(sourceUrl, {
            credentials: 'include',
            cache: 'no-store',
            signal: abortController.signal,
          })
          if (!response.ok) {
            throw new Error(`تعذّر تحميل ملف PDF (${response.status}).`)
          }
          bytes = new Uint8Array(await response.arrayBuffer())
        }
        if (cancelled || !mountedRef.current) return

        const pdfjs = await loadLocalPdfJs()
        if (cancelled || !mountedRef.current) return

        const useLocalHttpAssets = isHttpOrigin()
        const loadingTask = pdfjs.getDocument({
          data: bytes,
          useSystemFonts: false,
          disableFontFace: false,
          isEvalSupported: false,
          disableWorkerRendering: true,
          ...(useLocalHttpAssets
            ? {
                cMapUrl: '/pdfjs/cmaps/',
                cMapPacked: true,
                standardFontDataUrl: '/pdfjs/standard_fonts/',
              }
            : {}),
        })
        activeLoadingTask = loadingTask
        const doc = await loadingTask.promise
        if (cancelled || !mountedRef.current) {
          await safeDestroyPdf(loadingTask, doc)
          return
        }
        loadedDoc = doc
        setDetectedPages(doc.numPages)
        onDetectedPageCountRef.current?.(doc.numPages)
        setPdfDoc(doc)
      } catch (err) {
        if (!cancelled && mountedRef.current && !isCancelledError(err)) {
          const msg = err instanceof Error ? err.message : 'تعذّر عرض ملف PDF.'
          setPdfError(
            msg === 'Failed to fetch' ? 'تعذّر تحميل ملف PDF. تحقق من الاتصال وأعد المحاولة.' : msg,
          )
          setPdfLoading(false)
        }
      }
    }

    void loadPdfDocument()
    return () => {
      cancelled = true
      abortController.abort()
      const docToClose = loadedDoc
      const taskToClose = activeLoadingTask
      loadedDoc = null
      activeLoadingTask = null
      void cancelActiveRender().finally(() => {
        if (docToClose || taskToClose) {
          void safeDestroyPdf(taskToClose, docToClose)
        }
      })
    }
  }, [isPdf, sourceData, sourceUrl])

  // Step 2: Render the active page at HiDPI (2x–3x)
  useEffect(() => {
    if (!isPdf || !pdfDoc) return
    let cancelled = false

    async function renderActivePage() {
      await cancelActiveRender()
      if (cancelled || !mountedRef.current) return
      setPdfLoading(true)
      setPdfError('')
      try {
        const safePage = Math.max(1, Math.min(pdfDoc!.numPages, currentPage))
        const page = await pdfDoc!.getPage(safePage)
        if (cancelled || !mountedRef.current) return

        const baseViewport = page.getViewport({ scale: 1 })
        const stageWidth = stageRef.current?.clientWidth || 720
        const cssWidth = Math.min(1400, Math.max(320, stageWidth))
        const cssScale = cssWidth / Math.max(1, baseViewport.width)
        const cssViewport = page.getViewport({ scale: cssScale })
        const dpr = Math.min(
          Math.max(typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 2, 2),
          3,
        )

        const canvas = canvasRef.current
        if (!canvas || cancelled || !mountedRef.current) return
        canvas.width = Math.floor(cssViewport.width * dpr)
        canvas.height = Math.floor(cssViewport.height * dpr)
        canvas.style.width = '100%'
        canvas.style.height = 'auto'

        const ctx = canvas.getContext('2d')
        if (!ctx) return

        ctx.setTransform(1, 0, 0, 1, 0, 0)
        ctx.direction = 'ltr'
        ctx.textAlign = 'left'
        ctx.clearRect(0, 0, canvas.width, canvas.height)

        const renderTask = page.render({
          canvasContext: ctx,
          viewport: cssViewport,
          transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined,
        })
        activeRenderTaskRef.current = renderTask
        activeRenderPromiseRef.current = renderTask.promise

        await renderTask.promise
        if (activeRenderTaskRef.current === renderTask) {
          activeRenderTaskRef.current = null
          activeRenderPromiseRef.current = null
        }
      } catch (err) {
        if (!cancelled && mountedRef.current && !isCancelledError(err)) {
          setPdfError(err instanceof Error ? err.message : 'تعذّر عرض صفحة PDF.')
        }
      } finally {
        if (!cancelled && mountedRef.current) {
          setPdfLoading(false)
        }
      }
    }

    void renderActivePage()
    return () => {
      cancelled = true
      void cancelActiveRender()
    }
  }, [isPdf, pdfDoc, currentPage])

  function clampPct(val: number, maxVal: number): number {
    return Math.round(Math.max(0, Math.min(maxVal, val)) * 100) / 100
  }

  function handleStagePointerDown(e: ReactPointerEvent<HTMLDivElement>) {
    if (!editable) return

    if (isTapMode) {
      if (tapCandidateRef.current) {
        // Multi-touch (pinch-zoom) detected -> cancel tap completely
        tapCandidateRef.current = null
        return
      }
      tapCandidateRef.current = {
        pointerId: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        startTime: performance.now(),
        activePointers: 1,
      }
      return
    }

    // Drag mode click-to-place
    if (!onMoveBox && !onTapPlace) return
    const target = e.target as HTMLElement
    if (target.closest('[data-sig-box="1"]')) return
    const stage = stageRef.current
    if (!stage) return
    const rect = stage.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) return

    const centerXPct = ((e.clientX - rect.left) / rect.width) * 100
    const centerYPct = ((e.clientY - rect.top) / rect.height) * 100

    if (onTapPlace) {
      onTapPlace(clampPct(centerXPct, 100), clampPct(centerYPct, 100), currentPage)
      return
    }
    if (selectedBoxKey && onMoveBox) {
      const activeBox = boxes.find((b) => b.key === selectedBoxKey)
      const boxW = activeBox?.boxWPct ?? 24
      const boxH = activeBox?.boxHPct ?? 12
      onMoveBox(
        selectedBoxKey,
        clampPct(centerXPct - boxW / 2, 100 - boxW),
        clampPct(centerYPct - boxH / 2, 100 - boxH),
        currentPage,
      )
    }
  }

  function handleStagePointerMove(e: ReactPointerEvent<HTMLDivElement>) {
    if (!isTapMode || !tapCandidateRef.current) return
    if (tapCandidateRef.current.pointerId !== e.pointerId) return
    const moved = Math.hypot(
      e.clientX - tapCandidateRef.current.startX,
      e.clientY - tapCandidateRef.current.startY,
    )
    if (moved > 10) {
      // User is scrolling/panning -> cancel tap candidate
      tapCandidateRef.current = null
    }
  }

  function handleStagePointerUp(e: ReactPointerEvent<HTMLDivElement>) {
    if (!isTapMode) return
    const cand = tapCandidateRef.current
    tapCandidateRef.current = null
    if (!cand || cand.pointerId !== e.pointerId) return

    const moved = Math.hypot(e.clientX - cand.startX, e.clientY - cand.startY)
    const elapsed = performance.now() - cand.startTime
    if (moved > 10 || elapsed > 450) return

    const target = e.target as HTMLElement
    const boxEl = target.closest('[data-sig-box="1"]') as HTMLElement | null
    if (boxEl) {
      const boxKey = boxEl.getAttribute('data-sig-key')
      if (boxKey) {
        onSelectBox?.(boxKey)
        return
      }
    }

    const stage = stageRef.current
    if (!stage) return
    const rect = stage.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) return

    const centerXPct = clampPct(((e.clientX - rect.left) / rect.width) * 100, 100)
    const centerYPct = clampPct(((e.clientY - rect.top) / rect.height) * 100, 100)
    if (onTapPlace) {
      onTapPlace(centerXPct, centerYPct, currentPage)
    } else if (selectedBoxKey && onMoveBox) {
      const activeBox = boxes.find((b) => b.key === selectedBoxKey)
      const boxW = activeBox?.boxWPct ?? 24
      const boxH = activeBox?.boxHPct ?? 12
      onMoveBox(
        selectedBoxKey,
        clampPct(centerXPct - boxW / 2, 100 - boxW),
        clampPct(centerYPct - boxH / 2, 100 - boxH),
        currentPage,
      )
    }
  }

  function handleStagePointerCancel() {
    tapCandidateRef.current = null
  }

  function handleBoxPointerDown(e: ReactPointerEvent<HTMLDivElement>, box: SignatureBoxOverlay) {
    if (isTapMode) {
      // Allow free scrolling over boxes; selection happens cleanly on pointerUp tap
      return
    }
    e.stopPropagation()
    const target = e.target as HTMLElement
    if (target.closest('[data-sig-resize="1"]')) return
    onSelectBox?.(box.key)
    if (!editable || !onMoveBox) return
    const stage = stageRef.current
    if (!stage) return
    const rect = stage.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) return

    const pointerXPct = ((e.clientX - rect.left) / rect.width) * 100
    const pointerYPct = ((e.clientY - rect.top) / rect.height) * 100
    dragStateRef.current = {
      key: box.key,
      offsetXPct: pointerXPct - box.coordXPct,
      offsetYPct: pointerYPct - box.coordYPct,
      boxWPct: box.boxWPct,
      boxHPct: box.boxHPct,
    }
    e.currentTarget.setPointerCapture(e.pointerId)
  }

  function handleBoxPointerMove(e: ReactPointerEvent<HTMLDivElement>) {
    if (isTapMode) return
    const drag = dragStateRef.current
    if (!drag || !editable || !onMoveBox) return
    const stage = stageRef.current
    if (!stage) return
    const rect = stage.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) return

    const pointerXPct = ((e.clientX - rect.left) / rect.width) * 100
    const pointerYPct = ((e.clientY - rect.top) / rect.height) * 100
    const nextX = clampPct(pointerXPct - drag.offsetXPct, 100 - drag.boxWPct)
    const nextY = clampPct(pointerYPct - drag.offsetYPct, 100 - drag.boxHPct)
    onMoveBox(drag.key, nextX, nextY, currentPage)
  }

  function handleBoxPointerUp() {
    dragStateRef.current = null
  }

  function handleResizePointerDown(e: ReactPointerEvent<HTMLButtonElement>, box: SignatureBoxOverlay) {
    if (isTapMode) return
    e.stopPropagation()
    onSelectBox?.(box.key)
    if (!editable || !onResizeBox) return
    const stage = stageRef.current
    if (!stage) return
    const rect = stage.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) return

    resizeStateRef.current = {
      key: box.key,
      startXPct: ((e.clientX - rect.left) / rect.width) * 100,
      startYPct: ((e.clientY - rect.top) / rect.height) * 100,
      startWPct: box.boxWPct,
      startHPct: box.boxHPct,
      originXPct: box.coordXPct,
      originYPct: box.coordYPct,
    }
    e.currentTarget.setPointerCapture(e.pointerId)
  }

  function handleResizePointerMove(e: ReactPointerEvent<HTMLButtonElement>) {
    if (isTapMode) return
    const rz = resizeStateRef.current
    if (!rz || !editable || !onResizeBox) return
    const stage = stageRef.current
    if (!stage) return
    const rect = stage.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) return

    const curXPct = ((e.clientX - rect.left) / rect.width) * 100
    const curYPct = ((e.clientY - rect.top) / rect.height) * 100
    const maxW = Math.min(80, Math.max(10, 100 - rz.originXPct))
    const maxH = Math.min(45, Math.max(5, 100 - rz.originYPct))
    const nextW = Math.round(Math.max(10, Math.min(maxW, rz.startWPct + (curXPct - rz.startXPct))) * 100) / 100
    const nextH = Math.round(Math.max(5, Math.min(maxH, rz.startHPct + (curYPct - rz.startYPct))) * 100) / 100
    onResizeBox(rz.key, nextW, nextH)
  }

  function handleResizePointerUp(e: ReactPointerEvent<HTMLButtonElement>) {
    e.stopPropagation()
    resizeStateRef.current = null
  }

  const pageBoxes = boxes.filter((b) => b.coordPage === currentPage && b.placed !== false)
  const stageWidthPct = Math.round(Math.max(1, Math.min(2.5, zoomScale)) * 100)

  return (
    <div className="appr-doc-viewer">
      {!hidePager && effectivePages > 1 && (
        <div className="appr-doc-pager" role="navigation" aria-label="التنقل بين صفحات الوثيقة">
          <button
            type="button"
            className="appr-pager-btn"
            disabled={currentPage <= 1}
            onClick={() => onPageChange(Math.max(1, currentPage - 1))}
          >
            <Icon name="chevronRight" />
            <span>السابقة</span>
          </button>
          <span className="appr-doc-page-indicator">
            صفحة <strong>{formatNumber(currentPage)}</strong> من <strong>{formatNumber(effectivePages)}</strong>
          </span>
          <button
            type="button"
            className="appr-pager-btn"
            disabled={currentPage >= effectivePages}
            onClick={() => onPageChange(Math.min(effectivePages, currentPage + 1))}
          >
            <span>التالية</span>
            <Icon name="chevronLeft" />
          </button>
        </div>
      )}

      {editable && !hideTip && (
        <p className="appr-canvas-tip">
          {isTapMode
            ? 'مرّر وكبّر الورقة بحرية، ثم اضغط مباشرة على المكان المطلوب لوضع توقيع الموقّع النشط.'
            : 'انقر على الورقة لوضع توقيع الموقّع النشط، واسحب المربع للتحريك أو الزاوية السفلية لتغيير الحجم.'}
        </p>
      )}

      <div
        ref={stageRef}
        className={`appr-doc-stage${editable ? ' is-editable' : ''}${isTapMode ? ' is-tap-mode' : ''}`}
        style={{
          touchAction: isTapMode ? 'pan-x pan-y pinch-zoom' : editable ? 'none' : 'pan-y',
          width: `${stageWidthPct}%`,
        }}
        onPointerDown={handleStagePointerDown}
        onPointerMove={handleStagePointerMove}
        onPointerUp={handleStagePointerUp}
        onPointerCancel={handleStagePointerCancel}
      >
        {isPdf ? (
          <>
            <canvas ref={canvasRef} dir="ltr" className="appr-doc-media" />
            {pdfLoading && !pdfError && (
              <div className="appr-doc-overlay-msg" role="status">
                جارٍ عرض الصفحة...
              </div>
            )}
            {pdfError && (
              <div className="appr-doc-overlay-msg appr-doc-overlay-msg--error" role="alert">
                {pdfError}
              </div>
            )}
          </>
        ) : (
          <img src={sourceUrl} alt="الوثيقة الأصلية" className="appr-doc-media" draggable={false} />
        )}

        {pageBoxes.map((box) => {
          const isSelected = selectedBoxKey === box.key
          const statusClass = box.status ? ` appr-sig-box--${box.status}` : ''
          return (
            <div
              key={box.key}
              data-sig-box="1"
              data-sig-key={box.key}
              className={`appr-sig-box${statusClass}${isSelected ? ' is-selected' : ''}${editable && !isTapMode ? ' is-draggable' : ''}`}
              style={{
                left: `${box.coordXPct}%`,
                top: `${box.coordYPct}%`,
                width: `${box.boxWPct}%`,
                height: `${box.boxHPct}%`,
                touchAction: isTapMode ? 'pan-x pan-y pinch-zoom' : 'none',
              }}
              onPointerDown={(e) => handleBoxPointerDown(e, box)}
              onPointerMove={handleBoxPointerMove}
              onPointerUp={handleBoxPointerUp}
              onPointerCancel={handleBoxPointerUp}
              title={`${box.stepOrder}. ${box.signerName}`}
            >
              <span className="appr-sig-box-badge">{formatNumber(box.stepOrder)}</span>
              <strong className="appr-sig-box-name">{box.signerName}</strong>
              {box.signerRoleLabel && <span className="appr-sig-box-role">{box.signerRoleLabel}</span>}
              {editable && !isTapMode && onResizeBox && (
                <button
                  type="button"
                  data-sig-resize="1"
                  className="appr-sig-box-resize-handle"
                  aria-label={`تغيير حجم مربع توقيع ${box.signerName}`}
                  title="اسحب لتغيير الحجم"
                  onPointerDown={(e) => handleResizePointerDown(e, box)}
                  onPointerMove={handleResizePointerMove}
                  onPointerUp={handleResizePointerUp}
                  onPointerCancel={handleResizePointerUp}
                />
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}
