// Interactive PDF (via locally bundled pdfjs-dist worker — zero CDN) and Image viewer
// with touch-friendly (touch-action: none) click/drag placement of signature boxes (x%, y%, page).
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
}

interface PdfJsLike {
  GlobalWorkerOptions: { workerSrc: string }
  getDocument: (src: string | { data: Uint8Array }) => {
    promise: Promise<{
      numPages: number
      getPage: (pageNumber: number) => Promise<{
        getViewport: (opts: { scale: number }) => { width: number; height: number }
        render: (opts: {
          canvasContext: CanvasRenderingContext2D
          viewport: { width: number; height: number }
        }) => { promise: Promise<void>; cancel?: () => void }
      }>
      destroy: () => Promise<void>
    }>
  }
}

let pdfJsPromise: Promise<PdfJsLike> | null = null

async function loadLocalPdfJs(): Promise<PdfJsLike> {
  if (!pdfJsPromise) {
    pdfJsPromise = import('pdfjs-dist').then((mod) => {
      const pdfjs = mod as unknown as PdfJsLike
      pdfjs.GlobalWorkerOptions.workerSrc = pdfWorkerUrl
      return pdfjs
    })
  }
  return pdfJsPromise
}

export function DocumentSignatureCanvas({
  sourceUrl,
  sourceMediaType,
  pageCount,
  currentPage,
  onPageChange,
  boxes,
  editable = false,
  selectedBoxKey = null,
  onSelectBox,
  onMoveBox,
}: {
  sourceUrl: string
  sourceMediaType: string
  pageCount: number
  currentPage: number
  onPageChange: (page: number) => void
  boxes: readonly SignatureBoxOverlay[]
  editable?: boolean
  selectedBoxKey?: string | null
  onSelectBox?: (key: string) => void
  onMoveBox?: (key: string, nextXPct: number, nextYPct: number, nextPage: number) => void
}) {
  const stageRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [pdfLoading, setPdfLoading] = useState(false)
  const [pdfError, setPdfError] = useState('')
  const [detectedPages, setDetectedPages] = useState(pageCount)
  const dragStateRef = useRef<{
    key: string
    offsetXPct: number
    offsetYPct: number
    boxWPct: number
    boxHPct: number
  } | null>(null)

  const isPdf = sourceMediaType === 'application/pdf'
  const effectivePages = Math.max(1, detectedPages, pageCount)

  useEffect(() => {
    if (!isPdf || !sourceUrl) return
    let cancelled = false
    let renderCancel: (() => void) | undefined
    let destroyDoc: (() => Promise<void>) | undefined

    async function renderPdfPage() {
      setPdfLoading(true)
      setPdfError('')
      try {
        const pdfjs = await loadLocalPdfJs()
        const response = await fetch(sourceUrl, { credentials: 'same-origin' })
        if (!response.ok) throw new Error('تعذّر تحميل ملف PDF.')
        const bytes = new Uint8Array(await response.arrayBuffer())
        if (cancelled) return

        const loadingTask = pdfjs.getDocument({ data: bytes })
        const pdfDoc = await loadingTask.promise
        destroyDoc = () => pdfDoc.destroy()
        if (cancelled) {
          await pdfDoc.destroy().catch(() => {})
          return
        }
        setDetectedPages(pdfDoc.numPages)
        const safePage = Math.max(1, Math.min(pdfDoc.numPages, currentPage))
        const page = await pdfDoc.getPage(safePage)
        if (cancelled) return

        const baseViewport = page.getViewport({ scale: 1 })
        const targetWidth = Math.min(820, Math.max(420, stageRef.current?.clientWidth || 720))
        const dpr = Math.min(2, typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1)
        const scale = (targetWidth / Math.max(1, baseViewport.width)) * dpr
        const viewport = page.getViewport({ scale })

        const canvas = canvasRef.current
        if (!canvas) return
        canvas.width = Math.floor(viewport.width)
        canvas.height = Math.floor(viewport.height)
        const ctx = canvas.getContext('2d')
        if (!ctx) return

        const renderTask = page.render({ canvasContext: ctx, viewport })
        renderCancel = () => renderTask.cancel?.()
        await renderTask.promise
      } catch (err) {
        if (!cancelled) {
          setPdfError(err instanceof Error ? err.message : 'تعذّر عرض صفحة PDF.')
        }
      } finally {
        if (!cancelled) setPdfLoading(false)
      }
    }

    void renderPdfPage()
    return () => {
      cancelled = true
      renderCancel?.()
      void destroyDoc?.().catch(() => {})
    }
  }, [isPdf, sourceUrl, currentPage])

  function clampPct(val: number, maxVal: number): number {
    return Math.round(Math.max(0, Math.min(maxVal, val)) * 100) / 100
  }

  function handleStagePointerDown(e: ReactPointerEvent<HTMLDivElement>) {
    if (!editable || !onMoveBox || !selectedBoxKey) return
    const target = e.target as HTMLElement
    if (target.closest('[data-sig-box="1"]')) return
    const stage = stageRef.current
    if (!stage) return
    const rect = stage.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) return

    const activeBox = boxes.find((b) => b.key === selectedBoxKey)
    const boxW = activeBox?.boxWPct ?? 24
    const boxH = activeBox?.boxHPct ?? 12
    const rawX = ((e.clientX - rect.left) / rect.width) * 100 - boxW / 2
    const rawY = ((e.clientY - rect.top) / rect.height) * 100 - boxH / 2
    onMoveBox(selectedBoxKey, clampPct(rawX, 100 - boxW), clampPct(rawY, 100 - boxH), currentPage)
  }

  function handleBoxPointerDown(e: ReactPointerEvent<HTMLDivElement>, box: SignatureBoxOverlay) {
    e.stopPropagation()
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

  const pageBoxes = boxes.filter((b) => b.coordPage === currentPage)

  return (
    <div className="appr-doc-viewer">
      {effectivePages > 1 && (
        <div className="appr-doc-pager" role="navigation" aria-label="التنقل بين صفحات الوثيقة">
          <button
            type="button"
            className="button-secondary compact-btn"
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
            className="button-secondary compact-btn"
            disabled={currentPage >= effectivePages}
            onClick={() => onPageChange(Math.min(effectivePages, currentPage + 1))}
          >
            <span>التالية</span>
            <Icon name="chevronLeft" />
          </button>
        </div>
      )}

      {editable && (
        <p className="appr-canvas-tip">
          انقر على أي مكان فوق الورقة لنقل مربع الموقّع المحدد، أو اسحب المربع مباشرة بالإصبع أو الفأرة.
        </p>
      )}

      <div
        ref={stageRef}
        className={`appr-doc-stage${editable ? ' is-editable' : ''}`}
        style={{ touchAction: editable ? 'none' : 'pan-y' }}
        onPointerDown={handleStagePointerDown}
      >
        {isPdf ? (
          <>
            <canvas ref={canvasRef} className="appr-doc-media" />
            {pdfLoading && <div className="appr-doc-overlay-msg">جارٍ عرض الصفحة...</div>}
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
              className={`appr-sig-box${statusClass}${isSelected ? ' is-selected' : ''}${editable ? ' is-draggable' : ''}`}
              style={{
                left: `${box.coordXPct}%`,
                top: `${box.coordYPct}%`,
                width: `${box.boxWPct}%`,
                height: `${box.boxHPct}%`,
                touchAction: 'none',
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
            </div>
          )
        })}
      </div>
    </div>
  )
}
