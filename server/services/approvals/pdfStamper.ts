// Direct PDF & Image signature stamping engine using pdf-lib + local Chromium RTL renderer.
// Preserves the original document untouched while stamping 100% transparent frameless ink signatures
// (with automatic transparent margin trimming), BiDi-isolated Saudi dates, optional CEO official
// association stamp, and optional appended signature pages — with ZERO QR/barcode drawing and ZERO external CDNs.
import { degrees, PDFDocument } from 'pdf-lib'
import type { ApprovalSourceMediaType } from '../../../shared/approvals.ts'
import {
  escapeHtml,
  getEmbeddedPdfAssets,
  getPdfBrowser,
  renderHtmlToPdf,
} from '../reports/pdfRenderer.ts'

export interface PageGeometry {
  width: number
  height: number
  rotation: number
}

export interface DocumentInspectionResult {
  pageCount: number
  pages: PageGeometry[]
}

export interface SignatureStampEntry {
  stepOrder: number
  signerName: string
  signerRoleLabel: string
  signedAtIso: string
  signaturePngBuffer: Buffer
  signatureMediaType: string
  coordPage: number
  coordXPct: number
  coordYPct: number
  boxWPct: number
  boxHPct: number
  /** Default false = pure signature ink only; true = show signer name & BiDi-safe date below without box/border */
  showStampMeta?: boolean
  /** Exclusive to CEO when applyOfficialStamp=true: transparent association stamp PNG stamped beside signature */
  officialStampBuffer?: Buffer | null
  officialStampMediaType?: string | null
}

export interface StampDocumentInput {
  sourceBuffer: Buffer
  sourceMediaType: ApprovalSourceMediaType
  documentTitle: string
  stamps: readonly SignatureStampEntry[]
  appendSignaturePage: boolean
  lockedAtIso?: string | null
}

export interface PdfDrawPlacement {
  x: number
  y: number
  width: number
  height: number
  rotateDeg: number
}

/**
 * Formats an ISO timestamp in Saudi Arabia time (Asia/Riyadh) with explicit BiDi isolation
 * so YYYY/MM/DD and HH:MM digits never reverse inside RTL Arabic text.
 */
export function formatSaudiDateTimeBiDiHtml(iso: string | Date): string {
  const date = iso instanceof Date ? iso : new Date(iso)
  if (Number.isNaN(date.getTime())) {
    return `<span dir="ltr" style="unicode-bidi: isolate;">${escapeHtml(String(iso))}</span>`
  }

  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Riyadh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  }).formatToParts(date)

  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? ''
  const yyyy = get('year')
  const mm = get('month')
  const dd = get('day')
  const hh = get('hour')
  const min = get('minute')
  const rawPeriod = get('dayPeriod').toLowerCase()
  const periodAr = rawPeriod.includes('am') ? 'ص' : 'م'

  const dateIso = `${yyyy}/${mm}/${dd}`
  const timeIso = `${hh}:${min}`
  return `<span dir="ltr" style="unicode-bidi: isolate;">${escapeHtml(dateIso)}</span> · <span dir="ltr" style="unicode-bidi: isolate;">${escapeHtml(timeIso)}</span> ${periodAr}`
}

/**
 * Converts UI top-left percentage coordinates (0..100%) on the visually rendered page
 * into pdf-lib bottom-left point coordinates, accurately handling PDF page rotations (0/90/180/270).
 */
export function computePdfBoxPlacement(
  rawWidth: number,
  rawHeight: number,
  rotationAngle: number,
  coordXPct: number,
  coordYPct: number,
  boxWPct: number,
  boxHPct: number,
): PdfDrawPlacement {
  const rot = ((Math.round(rotationAngle / 90) * 90) % 360 + 360) % 360
  const swapped = rot === 90 || rot === 270
  const visW = swapped ? rawHeight : rawWidth
  const visH = swapped ? rawWidth : rawHeight

  const clampedW = Math.max(2, Math.min(100, boxWPct))
  const clampedH = Math.max(2, Math.min(100, boxHPct))
  const vw = (clampedW / 100) * visW
  const vh = (clampedH / 100) * visH
  const vx = Math.max(0, Math.min(visW - vw, (coordXPct / 100) * visW))
  const vy = Math.max(0, Math.min(visH - vh, (coordYPct / 100) * visH))

  if (rot === 90) {
    return { x: vy + vh, y: vx, width: vw, height: vh, rotateDeg: 90 }
  }
  if (rot === 180) {
    return { x: rawWidth - vx, y: vy + vh, width: vw, height: vh, rotateDeg: 180 }
  }
  if (rot === 270) {
    return { x: rawWidth - (vy + vh), y: rawHeight - vx, width: vw, height: vh, rotateDeg: 270 }
  }
  return { x: vx, y: rawHeight - vy - vh, width: vw, height: vh, rotateDeg: 0 }
}

/**
 * Automatically trims excess transparent whitespace around a signature or official stamp PNG
 * (also cleans pure-white legacy canvas backgrounds if opaque) so the ink scales sharply and proportionally.
 */
export async function autoTrimTransparentImage(
  imageBuffer: Buffer,
  mediaType = 'image/png',
): Promise<{ buffer: Buffer; width: number; height: number }> {
  const mime = mediaType.startsWith('image/') ? mediaType : 'image/png'
  const dataUri = `data:${mime};base64,${imageBuffer.toString('base64')}`
  const browser = await getPdfBrowser()
  const context = await browser.newContext({ locale: 'ar-SA', timezoneId: 'Asia/Riyadh' })
  const page = await context.newPage()
  try {
    await page.route('**/*', (route) => {
      const url = route.request().url()
      if (url.startsWith('data:') || url === 'about:blank') return route.continue()
      return route.abort()
    })
    await page.setContent(
      `<!doctype html><html><body style="margin:0;background:transparent;"><img id="src-img" src="${dataUri}" /></body></html>`,
      { waitUntil: 'load', timeout: 15_000 },
    )
    const result = await page.evaluate(() => {
      interface BrowserCanvas2D {
        clearRect(x: number, y: number, w: number, h: number): void
        drawImage(...args: unknown[]): void
        getImageData(x: number, y: number, w: number, h: number): { data: Uint8ClampedArray }
        putImageData(img: { data: Uint8ClampedArray }, x: number, y: number): void
      }
      interface BrowserCanvas {
        width: number
        height: number
        getContext(id: '2d', opts?: { willReadFrequently?: boolean }): BrowserCanvas2D | null
        toDataURL(type?: string): string
      }
      interface BrowserImage {
        src: string
        naturalWidth: number
        naturalHeight: number
        width: number
        height: number
      }
      const g = globalThis as unknown as {
        document: {
          getElementById(id: string): BrowserImage | null
          createElement(tag: 'canvas'): BrowserCanvas
        }
      }
      const img = g.document.getElementById('src-img')
      if (!img) return { dataUrl: '', width: 1, height: 1 }
      const w = img.naturalWidth || img.width
      const h = img.naturalHeight || img.height
      if (w <= 0 || h <= 0) {
        return { dataUrl: img.src, width: Math.max(1, w), height: Math.max(1, h) }
      }

      const canvas = g.document.createElement('canvas')
      canvas.width = w
      canvas.height = h
      const ctx = canvas.getContext('2d', { willReadFrequently: true })
      if (!ctx) return { dataUrl: img.src, width: w, height: h }
      ctx.clearRect(0, 0, w, h)
      ctx.drawImage(img, 0, 0)

      const imgData = ctx.getImageData(0, 0, w, h)
      const data = imgData.data

      // Detect whether image has any transparent pixels; if legacy opaque white background, knock out near-white
      let hasTransparency = false
      for (let i = 3; i < data.length; i += 4) {
        if (data[i]! < 250) {
          hasTransparency = true
          break
        }
      }
      if (!hasTransparency) {
        for (let i = 0; i < data.length; i += 4) {
          const r = data[i]!, gCh = data[i + 1]!, b = data[i + 2]!
          const lum = 0.299 * r + 0.587 * gCh + 0.114 * b
          if (lum >= 242) {
            data[i + 3] = 0
          } else if (lum >= 210) {
            data[i + 3] = Math.round(((242 - lum) / 32) * 255)
          }
        }
        ctx.putImageData(imgData, 0, 0)
      }

      let minX = w
      let minY = h
      let maxX = -1
      let maxY = -1
      for (let y = 0; y < h; y += 1) {
        for (let x = 0; x < w; x += 1) {
          const alpha = data[(y * w + x) * 4 + 3]!
          if (alpha > 10) {
            if (x < minX) minX = x
            if (y < minY) minY = y
            if (x > maxX) maxX = x
            if (y > maxY) maxY = y
          }
        }
      }

      if (maxX < minX || maxY < minY) {
        // Fully transparent image: return original untouched
        return { dataUrl: canvas.toDataURL('image/png'), width: w, height: h }
      }

      const pad = 4
      const tightW = maxX - minX + 1
      const tightH = maxY - minY + 1
      const outW = tightW + pad * 2
      const outH = tightH + pad * 2

      const out = g.document.createElement('canvas')
      out.width = outW
      out.height = outH
      const outCtx = out.getContext('2d')
      if (!outCtx) return { dataUrl: canvas.toDataURL('image/png'), width: w, height: h }
      outCtx.clearRect(0, 0, outW, outH)
      outCtx.drawImage(canvas, minX, minY, tightW, tightH, pad, pad, tightW, tightH)

      return { dataUrl: out.toDataURL('image/png'), width: outW, height: outH }
    })

    const b64 = result.dataUrl.split(',')[1] ?? ''
    return {
      buffer: b64 ? Buffer.from(b64, 'base64') : imageBuffer,
      width: result.width,
      height: result.height,
    }
  } finally {
    await context.close().catch(() => {})
  }
}

async function renderTransparentHtmlToPng(html: string, widthPx: number, heightPx: number): Promise<Buffer> {
  const browser = await getPdfBrowser()
  const context = await browser.newContext({
    viewport: { width: widthPx, height: heightPx },
    deviceScaleFactor: 4,
    locale: 'ar-SA',
    timezoneId: 'Asia/Riyadh',
  })
  const page = await context.newPage()
  try {
    await page.route('**/*', (route) => {
      const url = route.request().url()
      if (url.startsWith('data:') || url === 'about:blank') return route.continue()
      return route.abort()
    })
    await page.setContent(html, { waitUntil: 'load', timeout: 15_000 })
    const bytes = await page.screenshot({
      type: 'png',
      omitBackground: true,
    })
    return Buffer.from(bytes)
  } finally {
    await context.close().catch(() => {})
  }
}

async function convertWebpToPng(webpBuffer: Buffer): Promise<Buffer> {
  const dataUri = `data:image/webp;base64,${webpBuffer.toString('base64')}`
  const browser = await getPdfBrowser()
  const context = await browser.newContext({ locale: 'ar-SA', timezoneId: 'Asia/Riyadh' })
  const page = await context.newPage()
  try {
    await page.route('**/*', (route) => {
      const url = route.request().url()
      if (url.startsWith('data:') || url === 'about:blank') return route.continue()
      return route.abort()
    })
    await page.setContent(
      `<!DOCTYPE html><html><body style="margin:0;background:transparent;"><img id="img" src="${dataUri}" style="display:block;" /></body></html>`,
      { waitUntil: 'load', timeout: 15_000 },
    )
    const bytes = await page.locator('#img').screenshot({
      type: 'png',
      omitBackground: true,
    })
    return Buffer.from(bytes)
  } finally {
    await context.close().catch(() => {})
  }
}

async function buildBasePdfDocument(
  sourceBuffer: Buffer,
  sourceMediaType: ApprovalSourceMediaType,
): Promise<PDFDocument> {
  if (sourceMediaType === 'application/pdf') {
    return PDFDocument.load(sourceBuffer, { ignoreEncryption: true })
  }

  const pdfDoc = await PDFDocument.create()
  let embedded
  if (sourceMediaType === 'image/jpeg') {
    embedded = await pdfDoc.embedJpg(sourceBuffer)
  } else if (sourceMediaType === 'image/png') {
    embedded = await pdfDoc.embedPng(sourceBuffer)
  } else {
    const pngBuf = await convertWebpToPng(sourceBuffer)
    embedded = await pdfDoc.embedPng(pngBuf)
  }

  // Fit the image onto a PDF page matching its exact aspect ratio (normalized around A4 width 595.28pt)
  const targetWidth = 595.28
  const scale = embedded.width > 0 ? targetWidth / embedded.width : 1
  const pageWidth = targetWidth
  const pageHeight = Math.max(120, embedded.height * scale)
  const page = pdfDoc.addPage([pageWidth, pageHeight])
  page.drawImage(embedded, {
    x: 0,
    y: 0,
    width: pageWidth,
    height: pageHeight,
  })
  return pdfDoc
}

export async function inspectSourceDocument(
  sourceBuffer: Buffer,
  sourceMediaType: ApprovalSourceMediaType,
): Promise<DocumentInspectionResult> {
  const pdfDoc = await buildBasePdfDocument(sourceBuffer, sourceMediaType)
  const pages = pdfDoc.getPages().map((page) => {
    const size = page.getSize()
    return {
      width: Math.round(size.width * 100) / 100,
      height: Math.round(size.height * 100) / 100,
      rotation: page.getRotation().angle,
    }
  })
  return {
    pageCount: pages.length,
    pages,
  }
}

/**
 * Renders a 100% transparent, frameless ink stamp (zero border, zero white background, zero dashed line).
 * - Auto-trims excess transparent padding around the signature (and CEO official stamp when enabled).
 * - Default (showStampMeta=false): pure ink signature only (plus official CEO stamp beside it if enabled).
 * - Optional (showStampMeta=true): adds compact dark-ink signer name & BiDi-safe date underneath with zero border.
 */
export async function renderSignatureStampPng(entry: SignatureStampEntry): Promise<Buffer> {
  const assets = getEmbeddedPdfAssets()
  const trimmedSig = await autoTrimTransparentImage(entry.signaturePngBuffer, entry.signatureMediaType)
  const sigDataUri = `data:image/png;base64,${trimmedSig.buffer.toString('base64')}`

  let officialStampDataUri: string | null = null
  if (entry.officialStampBuffer && entry.officialStampBuffer.length > 0) {
    const trimmedStamp = await autoTrimTransparentImage(
      entry.officialStampBuffer,
      entry.officialStampMediaType || 'image/png',
    )
    officialStampDataUri = `data:image/png;base64,${trimmedStamp.buffer.toString('base64')}`
  }

  const showMeta = entry.showStampMeta === true
  const dateHtml = showMeta ? formatSaudiDateTimeBiDiHtml(entry.signedAtIso) : ''
  const widthPx = officialStampDataUri ? 440 : 360
  const heightPx = showMeta ? 184 : 150

  const html = `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8" />
<style>
  @font-face {
    font-family: 'IBM Plex Sans Arabic';
    src: url('data:font/ttf;base64,${assets.fontRegularB64}') format('truetype');
    font-weight: 400;
  }
  @font-face {
    font-family: 'IBM Plex Sans Arabic';
    src: url('data:font/ttf;base64,${assets.fontBoldB64}') format('truetype');
    font-weight: 700;
  }
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body {
    width: ${widthPx}px;
    height: ${heightPx}px;
    background: transparent !important;
    font-family: 'IBM Plex Sans Arabic', sans-serif;
    color: #0b2e26;
    overflow: hidden;
  }
  .stamp {
    width: 100%;
    height: 100%;
    background: transparent;
    border: none;
    padding: 4px 6px;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 4px;
  }
  .ink-row {
    width: 100%;
    flex: 1;
    min-height: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 10px;
  }
  .sig-img {
    max-width: ${officialStampDataUri ? '60%' : '96%'};
    max-height: ${showMeta ? '108px' : '136px'};
    object-fit: contain;
    display: block;
  }
  .official-stamp-img {
    max-width: 38%;
    max-height: ${showMeta ? '112px' : '138px'};
    object-fit: contain;
    display: block;
  }
  .meta {
    text-align: center;
    line-height: 1.25;
    background: transparent;
    border: none;
  }
  .name {
    font-size: 12px;
    font-weight: 700;
    color: #0f172a;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .role {
    font-size: 10px;
    font-weight: 400;
    color: #334155;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .date {
    font-size: 9.5px;
    color: #475569;
  }
</style>
</head>
<body>
  <div class="stamp">
    <div class="ink-row">
      <img class="sig-img" src="${sigDataUri}" alt="توقيع" />
      ${officialStampDataUri ? `<img class="official-stamp-img" src="${officialStampDataUri}" alt="ختم الجمعية الرسمي" />` : ''}
    </div>
    ${
      showMeta
        ? `<div class="meta">
             <div class="name">${escapeHtml(entry.signerName)}</div>
             ${entry.signerRoleLabel ? `<div class="role">${escapeHtml(entry.signerRoleLabel)}</div>` : ''}
             <div class="date">${dateHtml}</div>
           </div>`
        : ''
    }
  </div>
</body>
</html>`

  return renderTransparentHtmlToPng(html, widthPx, heightPx)
}

async function renderAppendedSignaturePagePdf(
  documentTitle: string,
  stamps: readonly SignatureStampEntry[],
  lockedAtIso?: string | null,
): Promise<Buffer> {
  const assets = getEmbeddedPdfAssets()

  const cardsHtmlParts: string[] = []
  for (const entry of stamps) {
    const trimmedSig = await autoTrimTransparentImage(entry.signaturePngBuffer, entry.signatureMediaType)
    const sigDataUri = `data:image/png;base64,${trimmedSig.buffer.toString('base64')}`

    let officialStampUri: string | null = null
    if (entry.officialStampBuffer && entry.officialStampBuffer.length > 0) {
      const trimmedStamp = await autoTrimTransparentImage(
        entry.officialStampBuffer,
        entry.officialStampMediaType || 'image/png',
      )
      officialStampUri = `data:image/png;base64,${trimmedStamp.buffer.toString('base64')}`
    }

    const dateHtml = formatSaudiDateTimeBiDiHtml(entry.signedAtIso)
    cardsHtmlParts.push(`
      <div class="sig-card">
        <div class="sig-step">الموقّع #${entry.stepOrder}</div>
        <div class="sig-img-box">
          <img class="sig-ink" src="${sigDataUri}" alt="توقيع" />
          ${officialStampUri ? `<img class="sig-seal" src="${officialStampUri}" alt="ختم الجمعية الرسمي" />` : ''}
        </div>
        <div class="sig-name">${escapeHtml(entry.signerName)}</div>
        ${entry.signerRoleLabel ? `<div class="sig-role">${escapeHtml(entry.signerRoleLabel)}</div>` : ''}
        <div class="sig-date">${dateHtml}</div>
      </div>`)
  }
  const cardsHtml = cardsHtmlParts.join('')

  const html = `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8" />
<style>
  @font-face {
    font-family: 'IBM Plex Sans Arabic';
    src: url('data:font/ttf;base64,${assets.fontRegularB64}') format('truetype');
    font-weight: 400;
  }
  @font-face {
    font-family: 'IBM Plex Sans Arabic';
    src: url('data:font/ttf;base64,${assets.fontBoldB64}') format('truetype');
    font-weight: 700;
  }
  @page { size: A4; margin: 14mm; }
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body {
    font-family: 'IBM Plex Sans Arabic', sans-serif;
    color: #0b2e26;
    background: #ffffff;
  }
  .header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    border-bottom: 2px solid #134e3a;
    padding-bottom: 12px;
    margin-bottom: 18px;
  }
  .brand {
    display: flex;
    align-items: center;
    gap: 12px;
  }
  .brand img {
    width: 52px;
    height: 52px;
    object-fit: contain;
  }
  .brand h1 { font-size: 18px; font-weight: 700; color: #134e3a; }
  .brand p { font-size: 12px; color: #47635c; margin-top: 2px; }
  .doc-title {
    background: #f2faf6;
    border: 1px solid #cde4da;
    border-radius: 10px;
    padding: 12px 14px;
    margin-bottom: 18px;
  }
  .doc-title small { font-size: 11px; color: #4b6b63; display: block; margin-bottom: 4px; }
  .doc-title strong { font-size: 15px; color: #0b2e26; }
  .grid {
    display: grid;
    grid-template-columns: repeat(2, 1fr);
    gap: 14px;
  }
  .sig-card {
    border: 1px solid #d5e6df;
    border-radius: 12px;
    padding: 12px;
    background: #fcfefd;
    text-align: center;
    break-inside: avoid;
  }
  .sig-step {
    font-size: 11px;
    font-weight: 700;
    color: #134e3a;
    margin-bottom: 6px;
  }
  .sig-img-box {
    height: 86px;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 10px;
    margin-bottom: 8px;
  }
  .sig-img-box img.sig-ink {
    max-width: 65%;
    max-height: 78px;
    object-fit: contain;
  }
  .sig-img-box img.sig-seal {
    max-width: 34%;
    max-height: 78px;
    object-fit: contain;
  }
  .sig-name { font-size: 13px; font-weight: 700; }
  .sig-role { font-size: 11px; color: #44655d; margin-top: 2px; }
  .sig-date { font-size: 10.5px; color: #5c7770; margin-top: 4px; }
  .lock-footer {
    margin-top: 22px;
    border: 1px solid #cde4da;
    border-radius: 10px;
    padding: 10px 14px;
    background: #f2faf6;
    font-size: 12px;
    color: #134e3a;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
  }
</style>
</head>
<body>
  <div class="header">
    <div class="brand">
      <img src="${assets.logoDataUri}" alt="شعار الجمعية" />
      <div>
        <h1>صفحة الاعتمادات والتوقيعات الإلكترونية</h1>
        <p>جمعية عمارة بيوت الله — سجل الاعتماد الرسمي</p>
      </div>
    </div>
  </div>
  <div class="doc-title">
    <small>عنوان الوثيقة المعتمدة</small>
    <strong>${escapeHtml(documentTitle)}</strong>
  </div>
  <div class="grid">${cardsHtml}</div>
  ${
    lockedAtIso
      ? `<div class="lock-footer">
           <strong>وثيقة معتمدة ومقفولة إلكترونيًا — جمعية عمارة بيوت الله</strong>
           <span>تاريخ الاعتماد النهائي: ${formatSaudiDateTimeBiDiHtml(lockedAtIso)}</span>
         </div>`
      : ''
  }
</body>
</html>`

  return renderHtmlToPdf(html)
}

/**
 * Stamps all approved signatures as pure transparent ink directly onto the original PDF
 * (or image converted to PDF) at their relative (x%, y%, page) coordinates, with optional
 * CEO official association stamp and optional appended signatures summary page.
 * Strictly draws ZERO QR codes or verification badges anywhere in the PDF.
 */
export async function stampApprovalDocument(input: StampDocumentInput): Promise<Buffer> {
  const pdfDoc = await buildBasePdfDocument(input.sourceBuffer, input.sourceMediaType)
  const pages = pdfDoc.getPages()
  if (pages.length === 0) {
    throw new Error('Source document contains zero pages')
  }

  // 1. Stamp each approved signature directly onto the original pages as pure transparent ink
  for (const entry of input.stamps) {
    const pageIndex = Math.max(0, Math.min(pages.length - 1, entry.coordPage - 1))
    const page = pages[pageIndex]!
    const { width: rawW, height: rawH } = page.getSize()
    const rotation = page.getRotation().angle

    const placement = computePdfBoxPlacement(
      rawW,
      rawH,
      rotation,
      entry.coordXPct,
      entry.coordYPct,
      entry.boxWPct,
      entry.boxHPct,
    )

    const hasOfficialStamp = Boolean(entry.officialStampBuffer && entry.officialStampBuffer.length > 0)
    if (!entry.showStampMeta && !hasOfficialStamp) {
      // Lossless direct high-DPI PNG embed (zero intermediate viewport downscaling -> razor sharp at any zoom)
      const trimmedSig = await autoTrimTransparentImage(entry.signaturePngBuffer, entry.signatureMediaType)
      const embeddedSig = await pdfDoc.embedPng(trimmedSig.buffer)
      const imgW = Math.max(1, trimmedSig.width)
      const imgH = Math.max(1, trimmedSig.height)
      const scale = Math.min(placement.width / imgW, placement.height / imgH)
      const drawW = imgW * scale
      const drawH = imgH * scale
      const dx = (placement.width - drawW) / 2
      const dy = (placement.height - drawH) / 2

      // Map centered (dx, dy) offset cleanly across PDF page rotations (0/90/180/270)
      let drawX = placement.x + dx
      let drawY = placement.y + dy
      if (placement.rotateDeg === 90) {
        drawX = placement.x - dy
        drawY = placement.y + dx
      } else if (placement.rotateDeg === 180) {
        drawX = placement.x - dx
        drawY = placement.y - dy
      } else if (placement.rotateDeg === 270) {
        drawX = placement.x + dy
        drawY = placement.y - dx
      }

      page.drawImage(embeddedSig, {
        x: drawX,
        y: drawY,
        width: drawW,
        height: drawH,
        rotate: degrees(placement.rotateDeg),
      })
    } else {
      const stampPng = await renderSignatureStampPng(entry)
      const embeddedStamp = await pdfDoc.embedPng(stampPng)
      page.drawImage(embeddedStamp, {
        x: placement.x,
        y: placement.y,
        width: placement.width,
        height: placement.height,
        rotate: degrees(placement.rotateDeg),
      })
    }
  }

  // 2. Optionally append an independent Arabic signatures summary page at the end (no QR)
  if (input.appendSignaturePage) {
    const sigPageBuffer = await renderAppendedSignaturePagePdf(
      input.documentTitle,
      input.stamps,
      input.lockedAtIso,
    )
    const sigPageDoc = await PDFDocument.load(sigPageBuffer)
    const copiedPages = await pdfDoc.copyPages(sigPageDoc, sigPageDoc.getPageIndices())
    for (const p of copiedPages) {
      pdfDoc.addPage(p)
    }
  }

  const finalBytes = await pdfDoc.save()
  return Buffer.from(finalBytes)
}
