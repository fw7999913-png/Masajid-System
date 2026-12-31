// Direct PDF & Image signature/QR stamping engine using pdf-lib + qrcode + local Chromium RTL renderer.
// Preserves the original document untouched while stamping transparent Arabic signature boxes,
// QR verification badges, and optional appended signature pages with zero external network calls.
import { degrees, PDFDocument } from 'pdf-lib'
import QRCode from 'qrcode'
import type { ApprovalSourceMediaType } from '../../../shared/approvals.ts'
import {
  escapeHtml,
  formatSaudiDateTimeServer,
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
}

export interface StampDocumentInput {
  sourceBuffer: Buffer
  sourceMediaType: ApprovalSourceMediaType
  documentTitle: string
  stamps: readonly SignatureStampEntry[]
  appendSignaturePage: boolean
  verificationCode?: string | null
  verificationUrl?: string | null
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

async function renderTransparentHtmlToPng(html: string, widthPx: number, heightPx: number): Promise<Buffer> {
  const browser = await getPdfBrowser()
  const context = await browser.newContext({
    viewport: { width: widthPx, height: heightPx },
    deviceScaleFactor: 3,
    offline: true,
  })
  const page = await context.newPage()
  try {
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
  const context = await browser.newContext({ offline: true })
  const page = await context.newPage()
  try {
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

async function renderSignatureStampPng(entry: SignatureStampEntry): Promise<Buffer> {
  const assets = getEmbeddedPdfAssets()
  const mime = entry.signatureMediaType.startsWith('image/') ? entry.signatureMediaType : 'image/png'
  const sigDataUri = `data:${mime};base64,${entry.signaturePngBuffer.toString('base64')}`
  const dateLabel = formatSaudiDateTimeServer(entry.signedAtIso).replace(' (توقيت السعودية)', '')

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
    width: 360px;
    height: 170px;
    background: transparent;
    font-family: 'IBM Plex Sans Arabic', sans-serif;
    color: #0b2e26;
    overflow: hidden;
  }
  .stamp {
    width: 100%;
    height: 100%;
    border: 1.5px solid rgba(15, 118, 110, 0.42);
    border-radius: 10px;
    background: rgba(255, 255, 255, 0.82);
    padding: 8px 12px;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
  }
  .sig-wrap {
    flex: 1;
    display: flex;
    align-items: center;
    justify-content: center;
    min-height: 0;
    padding: 2px 0;
  }
  .sig-wrap img {
    max-width: 100%;
    max-height: 82px;
    object-fit: contain;
    mix-blend-mode: multiply;
  }
  .meta {
    border-top: 1px dashed rgba(15, 118, 110, 0.28);
    padding-top: 4px;
    text-align: center;
    line-height: 1.3;
  }
  .name {
    font-size: 13px;
    font-weight: 700;
    color: #0b2e26;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .role {
    font-size: 11px;
    font-weight: 400;
    color: #335c54;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .date {
    font-size: 10px;
    color: #4f6b64;
    direction: ltr;
    unicode-bidi: isolate;
  }
</style>
</head>
<body>
  <div class="stamp">
    <div class="sig-wrap">
      <img src="${sigDataUri}" alt="توقيع" />
    </div>
    <div class="meta">
      <div class="name">${escapeHtml(entry.signerName)}</div>
      ${entry.signerRoleLabel ? `<div class="role">${escapeHtml(entry.signerRoleLabel)}</div>` : ''}
      <div class="date">${escapeHtml(dateLabel)}</div>
    </div>
  </div>
</body>
</html>`

  return renderTransparentHtmlToPng(html, 360, 170)
}

async function renderQrVerificationBadgePng(
  verificationCode: string,
  qrPayload: string,
  lockedAtIso: string,
): Promise<Buffer> {
  const assets = getEmbeddedPdfAssets()
  const qrDataUri = await QRCode.toDataURL(qrPayload, {
    type: 'image/png',
    width: 180,
    margin: 1,
    errorCorrectionLevel: 'M',
    color: { dark: '#0b2e26', light: '#ffffff' },
  })
  const dateLabel = formatSaudiDateTimeServer(lockedAtIso).replace(' (توقيت السعودية)', '')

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
    width: 340px;
    height: 112px;
    background: transparent;
    font-family: 'IBM Plex Sans Arabic', sans-serif;
    overflow: hidden;
  }
  .badge {
    width: 100%;
    height: 100%;
    border: 1.5px solid #0f766e;
    border-radius: 10px;
    background: rgba(255, 255, 255, 0.94);
    padding: 8px 10px;
    display: flex;
    align-items: center;
    gap: 10px;
  }
  .qr {
    width: 88px;
    height: 88px;
    flex-shrink: 0;
    border-radius: 6px;
    border: 1px solid #d1e7e2;
  }
  .info {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 3px;
  }
  .title {
    font-size: 13px;
    font-weight: 700;
    color: #0f766e;
  }
  .org {
    font-size: 11px;
    color: #1f3d36;
  }
  .code {
    font-size: 12px;
    font-weight: 700;
    color: #0b2e26;
    direction: ltr;
    text-align: right;
    letter-spacing: 0.4px;
  }
  .date {
    font-size: 10px;
    color: #4f6b64;
    direction: ltr;
    text-align: right;
  }
</style>
</head>
<body>
  <div class="badge">
    <img class="qr" src="${qrDataUri}" alt="QR" />
    <div class="info">
      <div class="title">معتمد ومقفول إلكترونيًا</div>
      <div class="org">جمعية عمارة بيوت الله</div>
      <div class="code">${escapeHtml(verificationCode)}</div>
      <div class="date">${escapeHtml(dateLabel)}</div>
    </div>
  </div>
</body>
</html>`

  return renderTransparentHtmlToPng(html, 340, 112)
}

async function renderAppendedSignaturePagePdf(
  documentTitle: string,
  stamps: readonly SignatureStampEntry[],
  verificationCode?: string | null,
  qrPayload?: string | null,
  lockedAtIso?: string | null,
): Promise<Buffer> {
  const assets = getEmbeddedPdfAssets()
  const qrDataUri = verificationCode && qrPayload
    ? await QRCode.toDataURL(qrPayload, {
        type: 'image/png',
        width: 180,
        margin: 1,
        errorCorrectionLevel: 'M',
        color: { dark: '#0b2e26', light: '#ffffff' },
      })
    : null

  const cardsHtml = stamps
    .map((entry) => {
      const mime = entry.signatureMediaType.startsWith('image/') ? entry.signatureMediaType : 'image/png'
      const sigDataUri = `data:${mime};base64,${entry.signaturePngBuffer.toString('base64')}`
      const dateLabel = formatSaudiDateTimeServer(entry.signedAtIso)
      return `
        <div class="sig-card">
          <div class="sig-step">الموقّع #${entry.stepOrder}</div>
          <div class="sig-img-box"><img src="${sigDataUri}" alt="توقيع" /></div>
          <div class="sig-name">${escapeHtml(entry.signerName)}</div>
          ${entry.signerRoleLabel ? `<div class="sig-role">${escapeHtml(entry.signerRoleLabel)}</div>` : ''}
          <div class="sig-date">${escapeHtml(dateLabel)}</div>
        </div>`
    })
    .join('')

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
    border-bottom: 2px solid #0f766e;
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
  .brand h1 { font-size: 18px; font-weight: 700; color: #0f766e; }
  .brand p { font-size: 12px; color: #47635c; margin-top: 2px; }
  .doc-title {
    background: #f4f9f7;
    border: 1px solid #d4e8e2;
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
    border: 1px solid #cde2dc;
    border-radius: 10px;
    padding: 12px;
    background: #fcfefd;
    text-align: center;
    break-inside: avoid;
  }
  .sig-step {
    font-size: 11px;
    font-weight: 700;
    color: #0f766e;
    margin-bottom: 6px;
  }
  .sig-img-box {
    height: 78px;
    display: flex;
    align-items: center;
    justify-content: center;
    border-bottom: 1px dashed #cde2dc;
    margin-bottom: 8px;
  }
  .sig-img-box img {
    max-width: 100%;
    max-height: 72px;
    object-fit: contain;
    mix-blend-mode: multiply;
  }
  .sig-name { font-size: 13px; font-weight: 700; }
  .sig-role { font-size: 11px; color: #44655d; margin-top: 2px; }
  .sig-date { font-size: 10px; color: #5c7770; margin-top: 4px; }
  .verify-box {
    margin-top: 22px;
    border: 1.5px solid #0f766e;
    border-radius: 12px;
    padding: 12px 16px;
    background: #f3faf8;
    display: flex;
    align-items: center;
    gap: 14px;
  }
  .verify-box img { width: 88px; height: 88px; border-radius: 6px; border: 1px solid #cde2dc; }
  .verify-meta h2 { font-size: 14px; color: #0f766e; margin-bottom: 4px; }
  .verify-meta p { font-size: 12px; color: #264840; margin-bottom: 2px; }
  .verify-code { font-weight: 700; direction: ltr; display: inline-block; }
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
    qrDataUri && verificationCode
      ? `<div class="verify-box">
           <img src="${qrDataUri}" alt="QR التحقق" />
           <div class="verify-meta">
             <h2>وثيقة معتمدة ومقفولة إلكترونيًا</h2>
             <p>رمز التحقق: <span class="verify-code">${escapeHtml(verificationCode)}</span></p>
             ${lockedAtIso ? `<p>تاريخ القفل النهائي: ${escapeHtml(formatSaudiDateTimeServer(lockedAtIso))}</p>` : ''}
           </div>
         </div>`
      : ''
  }
</body>
</html>`

  return renderHtmlToPdf(html)
}

/**
 * Stamps all approved signatures directly onto the original PDF (or image converted to PDF)
 * at their relative (x%, y%, page) coordinates, appends an optional dedicated signatures page,
 * and embeds the final QR verification badge when locked.
 */
export async function stampApprovalDocument(input: StampDocumentInput): Promise<Buffer> {
  const pdfDoc = await buildBasePdfDocument(input.sourceBuffer, input.sourceMediaType)
  const pages = pdfDoc.getPages()
  if (pages.length === 0) {
    throw new Error('Source document contains zero pages')
  }

  // 1. Stamp each approved signature directly onto the original pages
  for (const entry of input.stamps) {
    const pageIndex = Math.max(0, Math.min(pages.length - 1, entry.coordPage - 1))
    const page = pages[pageIndex]!
    const { width: rawW, height: rawH } = page.getSize()
    const rotation = page.getRotation().angle

    const stampPng = await renderSignatureStampPng(entry)
    const embeddedStamp = await pdfDoc.embedPng(stampPng)
    const placement = computePdfBoxPlacement(
      rawW,
      rawH,
      rotation,
      entry.coordXPct,
      entry.coordYPct,
      entry.boxWPct,
      entry.boxHPct,
    )

    page.drawImage(embeddedStamp, {
      x: placement.x,
      y: placement.y,
      width: placement.width,
      height: placement.height,
      rotate: degrees(placement.rotateDeg),
    })
  }

  const qrPayload = input.verificationCode
    ? (input.verificationUrl || `MASAJID-APPROVAL:${input.verificationCode}`)
    : null

  // 2. Optionally append an independent Arabic signatures summary page at the end
  if (input.appendSignaturePage) {
    const sigPageBuffer = await renderAppendedSignaturePagePdf(
      input.documentTitle,
      input.stamps,
      input.verificationCode,
      qrPayload,
      input.lockedAtIso,
    )
    const sigPageDoc = await PDFDocument.load(sigPageBuffer)
    const copiedPages = await pdfDoc.copyPages(sigPageDoc, sigPageDoc.getPageIndices())
    for (const p of copiedPages) {
      pdfDoc.addPage(p)
    }
  } else if (input.verificationCode && qrPayload) {
    // 3. When locked without an appended page, stamp the QR verification badge neatly on the bottom-left of the last page
    const lastPage = pages[pages.length - 1]!
    const { width: rawW, height: rawH } = lastPage.getSize()
    const rotation = lastPage.getRotation().angle
    const qrBadgePng = await renderQrVerificationBadgePng(
      input.verificationCode,
      qrPayload,
      input.lockedAtIso ?? new Date().toISOString(),
    )
    const embeddedBadge = await pdfDoc.embedPng(qrBadgePng)
    const placement = computePdfBoxPlacement(rawW, rawH, rotation, 2.5, 91, 29, 7.5)
    lastPage.drawImage(embeddedBadge, {
      x: placement.x,
      y: placement.y,
      width: placement.width,
      height: placement.height,
      rotate: degrees(placement.rotateDeg),
    })
  }

  const finalBytes = await pdfDoc.save()
  return Buffer.from(finalBytes)
}
