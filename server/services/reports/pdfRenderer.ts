// Self-contained A4 Arabic RTL PDF renderer using local bundled IBM Plex Sans Arabic fonts,
// local جمعية عمارة بيوت الله logo, and headless Chromium/Edge printToPDF with zero external network calls.
import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import type { Browser } from 'playwright-core'

const serverLogoPath = fileURLToPath(new URL('../../assets/association-logo.png', import.meta.url))
const srcLogoPath = fileURLToPath(new URL('../../../src/assets/association-logo.png', import.meta.url))
const fontRegularPath = fileURLToPath(new URL('../../assets/fonts/IBMPlexSansArabic-Regular.ttf', import.meta.url))
const fontBoldPath = fileURLToPath(new URL('../../assets/fonts/IBMPlexSansArabic-Bold.ttf', import.meta.url))

let cachedAssets: { logoDataUri: string; fontRegularB64: string; fontBoldB64: string } | null = null
let cachedFontBoldB64: string | null = null

export function getEmbeddedFontBoldB64(): string {
  if (!cachedFontBoldB64) {
    cachedFontBoldB64 = readFileSync(fontBoldPath).toString('base64')
  }
  return cachedFontBoldB64
}

export function getEmbeddedPdfAssets() {
  if (!cachedAssets) {
    const resolvedLogoPath = existsSync(serverLogoPath) ? serverLogoPath : srcLogoPath
    cachedAssets = {
      logoDataUri: `data:image/png;base64,${readFileSync(resolvedLogoPath).toString('base64')}`,
      fontRegularB64: readFileSync(fontRegularPath).toString('base64'),
      fontBoldB64: getEmbeddedFontBoldB64(),
    }
  }
  return cachedAssets
}

export function escapeHtml(raw: string | number | null | undefined): string {
  if (raw === null || raw === undefined) return ''
  return String(raw)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

export function formatSaudiDateTimeServer(iso: string | Date): string {
  const date = iso instanceof Date ? iso : new Date(iso)
  if (Number.isNaN(date.getTime())) return String(iso)
  const formatted = new Intl.DateTimeFormat('ar-SA', {
    timeZone: 'Asia/Riyadh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
    numberingSystem: 'latn',
  }).format(date)
  return `${formatted} (توقيت السعودية)`
}

export function formatSaudiDateOnly(iso: string | Date): string {
  const date = iso instanceof Date ? iso : new Date(iso)
  if (Number.isNaN(date.getTime())) return String(iso)
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Riyadh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date)
}

export interface EmbeddedSignatureBox {
  signerRoleLabel: string
  signerName: string
  signerTitle?: string
  signedAtIso: string
  dataUri: string | null
}

export interface OfficialDocumentOptions {
  reportTitle: string
  reportSubtitle?: string
  mosqueName: string
  projectName: string
  projectId: string
  projectKindLabel: string
  projectStatusLabel: string
  supervisorsText: string
  generatedByName: string
  generatedAtIso: string
  extraMetaRows?: Array<{ label: string; value: string }>
  bodyHtml: string
  showSignature?: boolean
  signatureSupervisorName?: string
  embeddedSignatures?: readonly EmbeddedSignatureBox[]
}

export function wrapOfficialHtmlDocument(opts: OfficialDocumentOptions): string {
  const assets = getEmbeddedPdfAssets()
  const metaItems: Array<{ label: string; value: string }> = [
    { label: 'اسم المسجد', value: opts.mosqueName },
    { label: 'اسم المشروع', value: opts.projectName },
    { label: 'معرّف المشروع', value: opts.projectId.slice(0, 8).toUpperCase() },
    { label: 'نوع وحالة المشروع', value: `${opts.projectKindLabel} · ${opts.projectStatusLabel}` },
    { label: 'المشرفون المسؤولون', value: opts.supervisorsText },
    { label: 'تاريخ إصدار التقرير', value: formatSaudiDateTimeServer(opts.generatedAtIso) },
    ...(opts.extraMetaRows ?? []),
  ]

  const metaHtml = metaItems
    .map(
      (item) =>
        `<div class="meta-cell"><span class="meta-lbl">${escapeHtml(item.label)}</span><span class="meta-val">${escapeHtml(item.value)}</span></div>`,
    )
    .join('')

  const sigList = opts.embeddedSignatures ?? []
  let signatureHtml = ''
  if (opts.showSignature || sigList.length > 0) {
    const sigBoxesHtml =
      sigList.length > 0
        ? sigList
            .map(
              (sig) => `<div class="sig-box">
                <div class="sig-role">${escapeHtml(sig.signerRoleLabel)}${sig.signerTitle ? ` — ${escapeHtml(sig.signerTitle)}` : ''}</div>
                <div class="sig-name">${escapeHtml(sig.signerName)}</div>
                ${sig.dataUri ? `<img class="sig-image" src="${sig.dataUri}" alt="توقيع ${escapeHtml(sig.signerName)}" />` : '<div class="sig-line">التوقيع: (تم الاعتماد)</div>'}
                <div class="sig-line">تاريخ التوقيع: ${escapeHtml(formatSaudiDateTimeServer(sig.signedAtIso))}</div>
              </div>`,
            )
            .join('')
          + (sigList.length === 1
            ? `<div class="sig-box">
                <div class="sig-role">مدير المشاريع / الاعتماد</div>
                <div class="sig-name">جمعية عمارة بيوت الله</div>
                <div class="sig-line">التوقيع: ...........................................</div>
                <div class="sig-line">التاريخ: ........ / ........ / 2026 م</div>
              </div>`
            : '')
        : `<div class="sig-box">
            <div class="sig-role">المشرف الميداني</div>
            <div class="sig-name">${escapeHtml(opts.signatureSupervisorName ?? opts.generatedByName)}</div>
            <div class="sig-line">التوقيع: ...........................................</div>
            <div class="sig-line">التاريخ: ........ / ........ / 2026 م</div>
          </div>
          <div class="sig-box">
            <div class="sig-role">مدير المشاريع / الاعتماد</div>
            <div class="sig-name">جمعية عمارة بيوت الله</div>
            <div class="sig-line">التوقيع: ...........................................</div>
            <div class="sig-line">التاريخ: ........ / ........ / 2026 م</div>
          </div>`

    signatureHtml = `<section class="signature-section">
        <h3 class="section-title">الاعتماد والتوقيع</h3>
        <div class="sig-grid">${sigBoxesHtml}</div>
      </section>`
  }

  return `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
<meta charset="UTF-8" />
<title>${escapeHtml(opts.reportTitle)} — جمعية عمارة بيوت الله</title>
<style>
  @font-face {
    font-family: 'MasajidArabic';
    src: url('data:font/ttf;base64,${assets.fontRegularB64}') format('truetype');
    font-weight: 400;
    font-style: normal;
  }
  @font-face {
    font-family: 'MasajidArabic';
    src: url('data:font/ttf;base64,${assets.fontBoldB64}') format('truetype');
    font-weight: 700;
    font-style: normal;
  }
  @page {
    size: A4 portrait;
    margin: 12mm 11mm 14mm 11mm;
  }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    padding: 0;
    font-family: 'MasajidArabic', sans-serif;
    font-size: 10pt;
    line-height: 1.6;
    color: #122b26;
    background: #ffffff;
    direction: rtl;
  }
  .ornament-strip {
    height: 7px;
    background-color: #0a564a;
    background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='36' height='7' viewBox='0 0 36 7'%3E%3Cpath d='M0 3.5L4.5 0L9 3.5L4.5 7Z M18 3.5L22.5 0L27 3.5L22.5 7Z' fill='%230fa48c'/%3E%3Ccircle cx='13.5' cy='3.5' r='1.3' fill='%23d8f4ee'/%3E%3Ccircle cx='31.5' cy='3.5' r='1.3' fill='%23d8f4ee'/%3E%3C/svg%3E");
    background-repeat: repeat-x;
    border-radius: 4px 4px 0 0;
  }
  .doc-header {
    border: 1.5px solid #0a564a;
    border-radius: 8px;
    overflow: hidden;
    margin-bottom: 12px;
    background: #ffffff;
  }
  .header-main {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 14px;
    padding: 12px 16px;
    background: linear-gradient(135deg, #f5fbf9 0%, #ffffff 65%);
    border-bottom: 2px solid #0fa48c;
  }
  .header-brand {
    display: flex;
    align-items: center;
    gap: 12px;
  }
  .header-logo {
    width: 68px;
    height: 68px;
    object-fit: contain;
    border-radius: 8px;
    border: 1px solid #cbe2db;
    background: #ffffff;
    padding: 3px;
  }
  .assoc-name {
    font-size: 13pt;
    font-weight: 700;
    color: #0a564a;
    margin: 0;
  }
  .system-tag {
    font-size: 8.5pt;
    color: #465d56;
    margin: 2px 0 0;
  }
  .header-title-box {
    text-align: left;
  }
  .report-title {
    font-size: 13.5pt;
    font-weight: 700;
    color: #0a564a;
    margin: 0;
  }
  .report-subtitle {
    font-size: 9pt;
    color: #0d7a69;
    font-weight: 700;
    margin: 2px 0 0;
  }
  .meta-grid {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 6px 10px;
    padding: 10px 14px;
    background: #f9fcfb;
  }
  .meta-cell {
    display: flex;
    flex-direction: column;
    gap: 1px;
    padding: 4px 6px;
    border-right: 2.5px solid #0fa48c;
    background: #ffffff;
  }
  .meta-lbl {
    font-size: 7.8pt;
    color: #465d56;
  }
  .meta-val {
    font-size: 9pt;
    font-weight: 700;
    color: #122b26;
    word-break: break-word;
  }
  .section-block {
    margin-bottom: 14px;
  }
  .section-title {
    margin: 0 0 8px;
    padding: 6px 12px;
    font-size: 11pt;
    font-weight: 700;
    color: #ffffff;
    background: #0a564a;
    border-right: 5px solid #0fa48c;
    border-radius: 5px;
    page-break-inside: avoid;
    break-inside: avoid;
    page-break-after: avoid;
    break-after: avoid;
  }
  .sub-title {
    margin: 8px 0 6px;
    padding: 4px 10px;
    font-size: 9.8pt;
    font-weight: 700;
    color: #0a564a;
    background: #e6f6f3;
    border-right: 4px solid #0fa48c;
    border-radius: 4px;
    page-break-inside: avoid;
    break-inside: avoid;
    page-break-after: avoid;
    break-after: avoid;
  }
  .nowrap { white-space: nowrap; }
  .photo-group {
    page-break-inside: avoid;
    break-inside: avoid;
    margin-bottom: 10px;
  }
  table {
    width: 100%;
    border-collapse: collapse;
    margin-bottom: 10px;
    font-size: 8.8pt;
  }
  thead { display: table-header-group; }
  tr { page-break-inside: avoid; }
  th {
    background: #0a564a;
    color: #ffffff;
    font-weight: 700;
    text-align: right;
    padding: 6px 8px;
    border: 1px solid #08443b;
  }
  td {
    padding: 5px 8px;
    border: 1px solid #c9ddd6;
    vertical-align: top;
    word-break: break-word;
  }
  tbody tr:nth-child(even) td {
    background: #f5f9f7;
  }
  .kpi-grid {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 8px;
    margin-bottom: 12px;
  }
  .kpi-card {
    border: 1px solid #b5d5cb;
    border-top: 3px solid #0fa48c;
    border-radius: 6px;
    padding: 8px 10px;
    background: #f8fcfa;
    page-break-inside: avoid;
  }
  .kpi-label { font-size: 8pt; color: #465d56; }
  .kpi-val { font-size: 12.5pt; font-weight: 700; color: #0a564a; margin-top: 2px; }
  .badge {
    display: inline-block;
    padding: 2px 7px;
    border-radius: 10px;
    font-size: 8pt;
    font-weight: 700;
    border: 1px solid transparent;
    white-space: nowrap;
  }
  .badge-done { background: #dff0e5; color: #134a2d; border-color: #79b892; }
  .badge-fix { background: #fce8e2; color: #7d2912; border-color: #de9b88; }
  .badge-na { background: #edf0ee; color: #36453e; border-color: #aebcb5; }
  .badge-unchecked { background: #fff4dd; color: #6b4704; border-color: #d7b269; }
  .badge-unknown { background: #fcf6e8; color: #6b4704; border-color: #c9a66b; }
  .note-box {
    padding: 8px 12px;
    border-radius: 6px;
    border: 1px solid #b8d8ce;
    border-right: 4px solid #0fa48c;
    background: #f5fbf9;
    margin-bottom: 10px;
    font-size: 9pt;
  }
  .photo-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 10px;
    margin: 8px 0 12px;
  }
  .photo-card {
    border: 1px solid #c9ddd6;
    border-radius: 6px;
    padding: 6px;
    background: #ffffff;
    page-break-inside: avoid;
    break-inside: avoid;
  }
  .photo-card img {
    width: 100%;
    max-height: 170px;
    object-fit: contain;
    border-radius: 4px;
    background: #f5f9f7;
    display: block;
    margin-bottom: 5px;
  }
  .photo-caption {
    font-size: 8pt;
    color: #122b26;
    font-weight: 700;
  }
  .photo-meta {
    font-size: 7.4pt;
    color: #465d56;
  }
  .pdf-photo-links {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
    margin-top: 2px;
  }
  .pdf-photo-link {
    display: inline-block;
    padding: 1px 7px;
    border-radius: 999px;
    background: #e6f6f3;
    color: #0a564a;
    border: 1px solid #0fa48c;
    text-decoration: none;
    font-size: 7.6pt;
    font-weight: 700;
    white-space: nowrap;
  }
  .photo-anchor-badge {
    display: inline-block;
    margin-left: 5px;
    padding: 1px 6px;
    border-radius: 999px;
    background: #0a564a;
    color: #ffffff;
    font-size: 7.2pt;
    font-weight: 700;
  }
  .signature-section {
    margin-top: 16px;
    page-break-inside: avoid;
    break-inside: avoid;
  }
  .sig-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 12px;
  }
  .sig-box {
    border: 1px solid #b5d5cb;
    border-radius: 6px;
    padding: 10px 12px;
    background: #fafdfb;
  }
  .sig-role { font-size: 8.5pt; color: #0d7a69; font-weight: 700; }
  .sig-name { font-size: 10pt; font-weight: 700; color: #0a564a; margin: 2px 0 8px; }
  .sig-image {
    max-width: 100%;
    max-height: 76px;
    object-fit: contain;
    display: block;
    margin: 4px 0 6px;
    background: #ffffff;
    border: 1px dashed #cbe2db;
    border-radius: 4px;
    padding: 3px;
  }
  .sig-line { font-size: 8.5pt; color: #465d56; margin-top: 6px; }
  .before-after-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 10px;
    margin: 8px 0 12px;
    page-break-inside: avoid;
    break-inside: avoid;
  }
  .before-after-col {
    border: 1px solid #c9ddd6;
    border-radius: 6px;
    padding: 7px;
    background: #ffffff;
  }
  .before-after-tag {
    display: inline-block;
    padding: 2px 8px;
    border-radius: 10px;
    font-size: 8pt;
    font-weight: 700;
    margin-bottom: 6px;
  }
  .before-after-tag--before { background: #fce8e2; color: #7d2912; border: 1px solid #de9b88; }
  .before-after-tag--after { background: #dff0e5; color: #134a2d; border: 1px solid #79b892; }
  .doc-footer {
    margin-top: 12px;
    padding-top: 6px;
    border-top: 1px solid #c9ddd6;
    display: flex;
    justify-content: space-between;
    font-size: 7.8pt;
    color: #465d56;
  }
  .ltr { direction: ltr; unicode-bidi: embed; }
</style>
</head>
<body>
  <header class="doc-header">
    <div class="ornament-strip"></div>
    <div class="header-main">
      <div class="header-brand">
        <img class="header-logo" src="${assets.logoDataUri}" alt="شعار جمعية عمارة بيوت الله" />
        <div>
          <p class="assoc-name">جمعية عمارة بيوت الله</p>
          <p class="system-tag">نظام مساجد — إدارة المشاريع الميدانية</p>
        </div>
      </div>
      <div class="header-title-box">
        <h1 class="report-title">${escapeHtml(opts.reportTitle)}</h1>
        ${opts.reportSubtitle ? `<p class="report-subtitle">${escapeHtml(opts.reportSubtitle)}</p>` : ''}
      </div>
    </div>
    <div class="meta-grid">${metaHtml}</div>
  </header>

  ${opts.bodyHtml}
  ${signatureHtml}

  <footer class="doc-footer">
    <span>جمعية عمارة بيوت الله — تقرير رسمي صادر من نظام مساجد</span>
    <span>أُصدر بواسطة: ${escapeHtml(opts.generatedByName)}</span>
  </footer>
</body>
</html>`
}

function findBrowserExecutable(): string | undefined {
  const candidates = [
    process.env.CHROMIUM_PATH,
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  ].filter((p): p is string => Boolean(p))
  return candidates.find((p) => existsSync(p))
}

let sharedBrowserPromise: Promise<Browser> | null = null
let shutdownRegistered = false

export async function getPdfBrowser(): Promise<Browser> {
  if (!sharedBrowserPromise) {
    sharedBrowserPromise = (async () => {
      const { chromium } = await import('playwright-core')
      const executablePath = findBrowserExecutable()
      const browser = await chromium.launch({
        executablePath,
        headless: true,
        args: ['--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage'],
      })
      browser.on('disconnected', () => {
        sharedBrowserPromise = null
      })
      if (!shutdownRegistered) {
        shutdownRegistered = true
        const cleanup = () => {
          void closePdfRenderer()
        }
        process.once('beforeExit', cleanup)
      }
      return browser
    })().catch((err) => {
      sharedBrowserPromise = null
      throw err
    })
  }
  return sharedBrowserPromise
}

export async function closePdfRenderer(): Promise<void> {
  const current = sharedBrowserPromise
  sharedBrowserPromise = null
  if (!current) return
  try {
    const browser = await current
    await browser.close()
  } catch {
    // Ignore close errors during shutdown.
  }
}

export async function renderHtmlToPdf(html: string): Promise<Buffer> {
  const browser = await getPdfBrowser()
  const context = await browser.newContext({ locale: 'ar-SA', timezoneId: 'Asia/Riyadh' })
  try {
    const page = await context.newPage()
    // Block all external network traffic: PDF rendering must rely 100% on local bundled assets/data URIs.
    await page.route('**/*', (route) => {
      const url = route.request().url()
      if (url.startsWith('data:') || url === 'about:blank') return route.continue()
      return route.abort()
    })
    await page.setContent(html, { waitUntil: 'load' })
    await page.evaluate('document.fonts.ready')
    const pdfBytes = await page.pdf({
      format: 'A4',
      printBackground: true,
      preferCSSPageSize: true,
      displayHeaderFooter: true,
      headerTemplate: '<div></div>',
      footerTemplate:
        '<div style="width:100%;font-size:8px;color:#465d56;text-align:center;font-family:sans-serif;direction:rtl;">صفحة <span class="pageNumber"></span> من <span class="totalPages"></span></div>',
      margin: { top: '10mm', bottom: '14mm', left: '10mm', right: '10mm' },
    })
    return Buffer.from(pdfBytes)
  } finally {
    await context.close()
  }
}
