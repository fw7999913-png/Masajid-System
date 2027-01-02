// Deterministic server & PDF/QR stamping tests for Migration 021 (Unified Core Approvals Engine):
// - Real pdf-lib + qrcode + Chromium RTL stamping (original PDF preserved, QR badge, appended signature page, image->PDF, rotation math)
// - Sequential signing workflow, non-current signer rejection (409), return-for-revision invalidation & resubmission
// - Blocking contractor/consultant (403) and viewer creation (403)
// - Full PostgreSQL 17 + RLS + audit_events integration when DATABASE_URL / MASAJID_TEST_DATABASE_URL is available
import { randomBytes, randomUUID } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import pg, { type Pool } from 'pg'
import { PDFDocument, PDFName, degrees } from 'pdf-lib'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { hashPassword } from '../../server/auth/password.ts'
import { ForbiddenError } from '../../server/domain/authorization.ts'
import { createApi, PERMISSIONS_POLICY, SECURITY_CSP } from '../../server/http/api.ts'
import { MIME_TYPES, serveStaticFile } from '../../server/http/productionServer.ts'
import { ApprovalConflictError, ApprovalsService } from '../../server/services/approvals/approvalsService.ts'
import {
  autoTrimTransparentImage,
  computePdfBoxPlacement,
  formatSaudiDateTimeBiDiHtml,
  inspectSourceDocument,
  renderSignatureStampPng,
  stampApprovalDocument,
} from '../../server/services/approvals/pdfStamper.ts'
import { getPdfBrowser } from '../../server/services/reports/pdfRenderer.ts'
import { LocalDiskStorageAdapter } from '../../server/storage/localStorage.ts'

// Valid 1x1 transparent PNG signature fixture
const TRANSPARENT_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
const TRANSPARENT_PNG_BUF = Buffer.from(TRANSPARENT_PNG_BASE64, 'base64')

async function makeSamplePdf(pageCount = 2, rotationDeg = 0): Promise<Buffer> {
  const doc = await PDFDocument.create()
  for (let i = 0; i < pageCount; i += 1) {
    const page = doc.addPage([595.28, 841.89])
    if (rotationDeg !== 0) page.setRotation(degrees(rotationDeg))
  }
  return Buffer.from(await doc.save())
}

async function makePaddedInkPng(width = 200, height = 100): Promise<Buffer> {
  const browser = await getPdfBrowser()
  const context = await browser.newContext({ locale: 'ar-SA' })
  const page = await context.newPage()
  try {
    await page.setContent('<!doctype html><html><body></body></html>', { waitUntil: 'load' })
    const dataUrl = await page.evaluate(
      ({ w, h }: { w: number; h: number }) => {
        const g = globalThis as unknown as {
          document: {
            createElement(tag: 'canvas'): {
              width: number
              height: number
              getContext(id: '2d'): {
                clearRect(x: number, y: number, w: number, h: number): void
                strokeStyle: string
                lineWidth: number
                beginPath(): void
                moveTo(x: number, y: number): void
                lineTo(x: number, y: number): void
                stroke(): void
              } | null
              toDataURL(type?: string): string
            }
          }
        }
        const c = g.document.createElement('canvas')
        c.width = w
        c.height = h
        const ctx = c.getContext('2d')!
        ctx.clearRect(0, 0, w, h)
        ctx.strokeStyle = '#0b2e26'
        ctx.lineWidth = 4
        ctx.beginPath()
        ctx.moveTo(70, 50)
        ctx.lineTo(130, 42)
        ctx.lineTo(120, 62)
        ctx.stroke()
        return c.toDataURL('image/png')
      },
      { w: width, h: height },
    )
    return Buffer.from(dataUrl.split(',')[1]!, 'base64')
  } finally {
    await context.close().catch(() => {})
  }
}

async function inspectPngCornerAlpha(pngBuf: Buffer): Promise<number[]> {
  const browser = await getPdfBrowser()
  const context = await browser.newContext({ locale: 'ar-SA' })
  const page = await context.newPage()
  try {
    const dataUri = `data:image/png;base64,${pngBuf.toString('base64')}`
    await page.setContent(`<!doctype html><html><body><img id="p" src="${dataUri}" /></body></html>`, {
      waitUntil: 'load',
    })
    return await page.evaluate(() => {
      const g = globalThis as unknown as {
        document: {
          getElementById(id: string): { naturalWidth: number; naturalHeight: number } | null
          createElement(tag: 'canvas'): {
            width: number
            height: number
            getContext(id: '2d'): {
              drawImage(img: unknown, x: number, y: number): void
              getImageData(x: number, y: number, w: number, h: number): { data: Uint8ClampedArray }
            } | null
          }
        }
      }
      const img = g.document.getElementById('p')!
      const c = g.document.createElement('canvas')
      c.width = img.naturalWidth
      c.height = img.naturalHeight
      const ctx = c.getContext('2d')!
      ctx.drawImage(img, 0, 0)
      const pts = [
        [0, 0],
        [c.width - 1, 0],
        [0, c.height - 1],
        [c.width - 1, c.height - 1],
      ]
      return pts.map(([x, y]) => ctx.getImageData(x!, y!, 1, 1).data[3]!)
    })
  } finally {
    await context.close().catch(() => {})
  }
}

describe('pdfStamper: zero-QR, frameless transparent ink, auto-trim, BiDi date & official CEO stamp', () => {
  it('formats Saudi date & time with BiDi isolation spans so digits never reverse in RTL', () => {
    // 2026-12-30T10:15:00.000Z => Asia/Riyadh (UTC+3) => 2026/12/30 01:15 م
    const htmlPm = formatSaudiDateTimeBiDiHtml('2026-12-30T10:15:00.000Z')
    expect(htmlPm).toContain('<span dir="ltr" style="unicode-bidi: isolate;">2026/12/30</span>')
    expect(htmlPm).toContain('<span dir="ltr" style="unicode-bidi: isolate;">01:15</span> م')

    // 2026-12-30T05:05:00.000Z => Asia/Riyadh (UTC+3) => 2026/12/30 08:05 ص
    const htmlAm = formatSaudiDateTimeBiDiHtml('2026-12-30T05:05:00.000Z')
    expect(htmlAm).toContain('<span dir="ltr" style="unicode-bidi: isolate;">2026/12/30</span>')
    expect(htmlAm).toContain('<span dir="ltr" style="unicode-bidi: isolate;">08:05</span> ص')
  })

  it('auto-trims excess transparent margins around signature ink and produces a 100% frameless transparent stamp PNG', async () => {
    const padded = await makePaddedInkPng(200, 100)
    const trimmed = await autoTrimTransparentImage(padded, 'image/png')
    expect(trimmed.width).toBeLessThan(120)
    expect(trimmed.height).toBeLessThan(60)

    const stampPng = await renderSignatureStampPng({
      stepOrder: 1,
      signerName: 'م. أحمد المشرف',
      signerRoleLabel: 'مشرف المشروع',
      signedAtIso: '2026-12-30T10:15:00.000Z',
      signaturePngBuffer: padded,
      signatureMediaType: 'image/png',
      coordPage: 1,
      coordXPct: 12,
      coordYPct: 72,
      boxWPct: 26,
      boxHPct: 12,
      showStampMeta: false,
    })
    // Every corner pixel must have alpha === 0 (zero white background & zero rectangular border)
    const cornerAlphas = await inspectPngCornerAlpha(stampPng)
    expect(cornerAlphas).toEqual([0, 0, 0, 0])
  }, 30_000)

  it('accurately maps UI top-left percentages to pdf-lib coordinates across 0/90/180/270 rotations', () => {
    const p0 = computePdfBoxPlacement(600, 800, 0, 10, 20, 25, 10)
    expect(p0.rotateDeg).toBe(0)
    expect(p0.x).toBeCloseTo(60, 2)
    expect(p0.width).toBeCloseTo(150, 2)
    expect(p0.height).toBeCloseTo(80, 2)
    expect(p0.y).toBeCloseTo(800 - 160 - 80, 2)

    const p90 = computePdfBoxPlacement(600, 800, 90, 10, 20, 25, 10)
    expect(p90.rotateDeg).toBe(90)
    expect(p90.x).toBeCloseTo(180, 2)
    expect(p90.y).toBeCloseTo(80, 2)
    expect(p90.width).toBeCloseTo(200, 2)
    expect(p90.height).toBeCloseTo(60, 2)

    const p180 = computePdfBoxPlacement(600, 800, 180, 10, 20, 25, 10)
    expect(p180.rotateDeg).toBe(180)
    expect(p180.x).toBeCloseTo(540, 2)
    expect(p180.y).toBeCloseTo(240, 2)

    const p270 = computePdfBoxPlacement(600, 800, 270, 10, 20, 25, 10)
    expect(p270.rotateDeg).toBe(270)
    expect(p270.x).toBeCloseTo(420, 2)
    expect(p270.y).toBeCloseTo(720, 2)
  })

  it('stamps frameless signatures directly onto PDF with ZERO QR badge drawn and supports appended signature page', async () => {
    const sourcePdf = await makeSamplePdf(2)
    const inspection = await inspectSourceDocument(sourcePdf, 'application/pdf')
    expect(inspection.pageCount).toBe(2)

    const paddedInk = await makePaddedInkPng(160, 80)

    const stampedNoAppend = await stampApprovalDocument({
      sourceBuffer: sourcePdf,
      sourceMediaType: 'application/pdf',
      documentTitle: 'محضر استلام مستخلص رقم 1',
      stamps: [
        {
          stepOrder: 1,
          signerName: 'م. أحمد المشرف',
          signerRoleLabel: 'مشرف المشروع',
          signedAtIso: '2026-12-30T10:15:00.000Z',
          signaturePngBuffer: paddedInk,
          signatureMediaType: 'image/png',
          coordPage: 2,
          coordXPct: 12,
          coordYPct: 72,
          boxWPct: 26,
          boxHPct: 12,
          showStampMeta: true,
        },
      ],
      appendSignaturePage: false,
      lockedAtIso: '2026-12-30T10:15:00.000Z',
    })

    expect(stampedNoAppend.subarray(0, 5).toString('latin1')).toBe('%PDF-')
    const loadedNoAppend = await PDFDocument.load(stampedNoAppend)
    expect(loadedNoAppend.getPageCount()).toBe(2)

    // Verify ZERO QR badge was drawn: page 2 should have EXACTLY 1 image XObject (the single signature stamp), NOT 2!
    const page2Resources = loadedNoAppend.getPage(1).node.Resources()
    const xObjects = page2Resources?.lookup(PDFName.of('XObject'))
    const xObjectCount = xObjects && 'entries' in xObjects ? Array.from((xObjects as { entries: () => Iterable<unknown> }).entries()).length : 0
    expect(xObjectCount).toBe(1)

    const stampedWithAppendedPage = await stampApprovalDocument({
      sourceBuffer: sourcePdf,
      sourceMediaType: 'application/pdf',
      documentTitle: 'محضر استلام مستخلص رقم 1',
      stamps: [
        {
          stepOrder: 1,
          signerName: 'د. عبدالله المدير التنفيذي',
          signerRoleLabel: 'المدير التنفيذي',
          signedAtIso: '2026-12-30T10:15:00.000Z',
          signaturePngBuffer: paddedInk,
          signatureMediaType: 'image/png',
          officialStampBuffer: paddedInk,
          officialStampMediaType: 'image/png',
          coordPage: 1,
          coordXPct: 15,
          coordYPct: 70,
          boxWPct: 25,
          boxHPct: 12,
          showStampMeta: false,
        },
      ],
      appendSignaturePage: true,
      lockedAtIso: '2026-12-30T10:15:00.000Z',
    })

    const loadedAppended = await PDFDocument.load(stampedWithAppendedPage)
    expect(loadedAppended.getPageCount()).toBe(3)
  }, 30_000)

  it('converts an uploaded PNG image into a PDF page and stamps it cleanly without QR', async () => {
    const inspection = await inspectSourceDocument(TRANSPARENT_PNG_BUF, 'image/png')
    expect(inspection.pageCount).toBe(1)

    const stampedFromImg = await stampApprovalDocument({
      sourceBuffer: TRANSPARENT_PNG_BUF,
      sourceMediaType: 'image/png',
      documentTitle: 'فاتورة مشتريات',
      stamps: [
        {
          stepOrder: 1,
          signerName: 'المدير المالي',
          signerRoleLabel: 'اعتماد مالي',
          signedAtIso: '2026-12-30T11:00:00.000Z',
          signaturePngBuffer: TRANSPARENT_PNG_BUF,
          signatureMediaType: 'image/png',
          coordPage: 1,
          coordXPct: 20,
          coordYPct: 65,
          boxWPct: 24,
          boxHPct: 12,
        },
      ],
      appendSignaturePage: false,
      lockedAtIso: '2026-12-30T11:00:00.000Z',
    })

    const loaded = await PDFDocument.load(stampedFromImg)
    expect(loaded.getPageCount()).toBe(1)
  })
})

describe('Static server PDF.js worker (.mjs) & local cmaps/standard_fonts MIME types & CSP policy', () => {
  it('serves .mjs workers and /pdfjs/ assets with valid MIME types and CSP allowing font-src/worker-src/connect-src blob:', async () => {
    expect(MIME_TYPES['.mjs']).toBe('application/javascript; charset=utf-8')
    expect(MIME_TYPES['.bcmap']).toBe('application/octet-stream')
    expect(MIME_TYPES['.pfb']).toBe('application/x-font-type1')
    expect(SECURITY_CSP).toContain("font-src 'self' data: blob:")
    expect(SECURITY_CSP).toContain("worker-src 'self' blob:")
    expect(SECURITY_CSP).toContain("connect-src 'self' blob:")
    expect(SECURITY_CSP).toContain("img-src 'self' data: blob:")

    const tmpDist = mkdtempSync(path.join(tmpdir(), 'masajid-mjs-test-'))
    const assetsDir = path.join(tmpDist, 'assets')
    const cmapsDir = path.join(tmpDist, 'pdfjs', 'cmaps')
    const fontsDir = path.join(tmpDist, 'pdfjs', 'standard_fonts')
    mkdirSync(assetsDir, { recursive: true })
    mkdirSync(cmapsDir, { recursive: true })
    mkdirSync(fontsDir, { recursive: true })
    writeFileSync(path.join(assetsDir, 'pdf.worker.min-test.mjs'), 'export default {};\n', 'utf8')
    writeFileSync(path.join(cmapsDir, 'Adobe-Identity-UCS2.bcmap'), Buffer.from([1, 2, 3, 4]))
    writeFileSync(path.join(fontsDir, 'LiberationSans-Regular.pfb'), Buffer.from([0x80, 0x01, 0x00]))

    const server = createServer((req, res) => serveStaticFile(tmpDist, req, res, true))
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`

    try {
      const res = await fetch(`${origin}/assets/pdf.worker.min-test.mjs`)
      expect(res.status).toBe(200)
      expect(res.headers.get('content-type')).toBe('application/javascript; charset=utf-8')
      const csp = res.headers.get('content-security-policy') ?? ''
      expect(csp).toContain("font-src 'self' data: blob:")
      expect(csp).toContain("worker-src 'self' blob:")
      expect(csp).toContain("connect-src 'self' blob:")
      expect(csp).toContain("img-src 'self' data: blob:")
      expect(PERMISSIONS_POLICY).toBe('camera=(self), microphone=(self), geolocation=()')
      const permissionsPolicy = res.headers.get('permissions-policy') ?? ''
      expect(permissionsPolicy).toContain('camera=(self)')
      expect(permissionsPolicy).toContain('microphone=(self)')
      expect(permissionsPolicy).not.toContain('microphone=()')

      const cmapRes = await fetch(`${origin}/pdfjs/cmaps/Adobe-Identity-UCS2.bcmap`)
      expect(cmapRes.status).toBe(200)
      expect(cmapRes.headers.get('content-type')).toBe('application/octet-stream')

      const fontRes = await fetch(`${origin}/pdfjs/standard_fonts/LiberationSans-Regular.pfb`)
      expect(fontRes.status).toBe(200)
      expect(fontRes.headers.get('content-type')).toBe('application/x-font-type1')

      // Missing /pdfjs/ files must return 404 (not SPA index.html fallback)
      const missingRes = await fetch(`${origin}/pdfjs/cmaps/nonexistent.bcmap`)
      expect(missingRes.status).toBe(404)
    } finally {
      server.close()
      rmSync(tmpDist, { recursive: true, force: true })
    }
  })
})

// Stateful deterministic in-memory PostgreSQL stub for fast unit verification of ApprovalsService & HTTP guards
interface MemReq {
  id: string
  moduleKey: 'projects' | 'inventory' | 'management'
  projectId: string | null
  title: string
  description: string
  status: 'draft' | 'pending' | 'approved' | 'returned' | 'rejected'
  routingMode: 'parallel' | 'sequential'
  sourceStorageKey: string
  sourceMediaType: 'application/pdf' | 'image/png' | 'image/jpeg' | 'image/webp'
  sourceFilename: string
  sourceByteSize: number
  pageCount: number
  stampedStorageKey: string | null
  appendSignaturePage: boolean
  verificationCode: string | null
  lockedAt: string | null
  returnReason: string | null
  rejectionReason: string | null
  cycleNumber: number
  createdBy: string
  createdAt: string
  updatedAt: string
  archivedAt: string | null
}

interface MemStep {
  id: string
  requestId: string
  cycleNumber: number
  stepOrder: number
  signerUserId: string
  signerRoleLabel: string
  status: 'waiting' | 'active' | 'approved' | 'returned' | 'rejected' | 'invalidated'
  coordPage: number
  coordXPct: number
  coordYPct: number
  boxWPct: number
  boxHPct: number
  signatureStorageKey: string | null
  signatureSource: 'saved' | 'live' | null
  actionNote: string | null
  actedAt: string | null
  showStampMeta?: boolean
  applyOfficialStamp?: boolean
}

function createInMemoryApprovalsPool(users: Record<string, { name: string; savedSigKey?: string }>) {
  const requests = new Map<string, MemReq>()
  const steps: MemStep[] = []
  let officialStamp: {
    storageKey: string
    mediaType: string
    originalFilename: string
    byteSize: number
    updatedAt: string
    archivedAt: string | null
  } | null = null

  const makeClient = () => {
    let currentActor = ''
    return {
      query: async (sql: string, params: unknown[] = []) => {
        const s = sql.trim()
        if (s.startsWith('SELECT r.rolsuper')) return { rows: [{ unsafe: false }], rowCount: 1 }
        if (s === 'BEGIN' || s === 'COMMIT' || s === 'ROLLBACK') return { rows: [], rowCount: 0 }
        if (s.startsWith("SELECT set_config('masajid.actor_id'")) {
          currentActor = String(params[0] ?? '')
          return { rows: [], rowCount: 1 }
        }
        if (s.includes('internal.is_internal_active_user()')) {
          return { rows: [{ ok: true }], rowCount: 1 }
        }
        if (s.startsWith('INSERT INTO app.approval_requests')) {
          const id = randomUUID()
          const now = new Date().toISOString()
          const hasRouting = s.includes('routing_mode')
          requests.set(id, {
            id,
            moduleKey: params[0] as MemReq['moduleKey'],
            projectId: (params[1] as string | null) ?? null,
            title: String(params[2]),
            description: String(params[3]),
            status: params[4] as MemReq['status'],
            routingMode: hasRouting ? (params[5] as MemReq['routingMode']) : 'sequential',
            sourceStorageKey: String(params[hasRouting ? 6 : 5]),
            sourceMediaType: params[hasRouting ? 7 : 6] as MemReq['sourceMediaType'],
            sourceFilename: String(params[hasRouting ? 8 : 7]),
            sourceByteSize: Number(params[hasRouting ? 9 : 8]),
            pageCount: Number(params[hasRouting ? 10 : 9]),
            stampedStorageKey: null,
            appendSignaturePage: Boolean(params[hasRouting ? 11 : 10]),
            verificationCode: null,
            lockedAt: null,
            returnReason: null,
            rejectionReason: null,
            cycleNumber: 1,
            createdBy: currentActor,
            createdAt: now,
            updatedAt: now,
            archivedAt: null,
          })
          return { rows: [{ id }], rowCount: 1 }
        }
        if (s.startsWith('INSERT INTO app.approval_steps')) {
          const hasExplicitCycle = s.includes('VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)')
          const hasWaitingCycle = s.includes("'waiting'")
          if (hasExplicitCycle) {
            steps.push({
              id: randomUUID(),
              requestId: String(params[0]),
              cycleNumber: Number(params[1]),
              stepOrder: Number(params[2]),
              signerUserId: String(params[3]),
              signerRoleLabel: String(params[4]),
              status: params[5] as MemStep['status'],
              coordPage: Number(params[6]),
              coordXPct: Number(params[7]),
              coordYPct: Number(params[8]),
              boxWPct: Number(params[9]),
              boxHPct: Number(params[10]),
              signatureStorageKey: null,
              signatureSource: null,
              actionNote: null,
              actedAt: null,
            })
          } else if (hasWaitingCycle) {
            steps.push({
              id: randomUUID(),
              requestId: String(params[0]),
              cycleNumber: Number(params[1]),
              stepOrder: Number(params[2]),
              signerUserId: String(params[3]),
              signerRoleLabel: String(params[4]),
              status: 'waiting',
              coordPage: Number(params[5]),
              coordXPct: Number(params[6]),
              coordYPct: Number(params[7]),
              boxWPct: Number(params[8]),
              boxHPct: Number(params[9]),
              signatureStorageKey: null,
              signatureSource: null,
              actionNote: null,
              actedAt: null,
            })
          } else {
            steps.push({
              id: randomUUID(),
              requestId: String(params[0]),
              cycleNumber: 1,
              stepOrder: Number(params[1]),
              signerUserId: String(params[2]),
              signerRoleLabel: String(params[3]),
              status: params[4] as MemStep['status'],
              coordPage: Number(params[5]),
              coordXPct: Number(params[6]),
              coordYPct: Number(params[7]),
              boxWPct: Number(params[8]),
              boxHPct: Number(params[9]),
              signatureStorageKey: null,
              signatureSource: null,
              actionNote: null,
              actedAt: null,
            })
          }
          return { rows: [], rowCount: 1 }
        }
        if (s.includes('FROM app.approval_requests r') && s.includes('WHERE r.id = $1 AND r.archived_at IS NULL')) {
          const req = requests.get(String(params[0]))
          if (!req || req.archivedAt) return { rows: [], rowCount: 0 }
          if (s.includes('LEFT JOIN app.approval_steps s')) {
            const active = steps.find(
              (st) =>
                st.requestId === req.id &&
                st.cycleNumber === req.cycleNumber &&
                st.status === 'active' &&
                st.signerUserId === currentActor,
            )
            return {
              rows: [{ id: active?.id ?? null, lockedAt: req.lockedAt, status: req.status }],
              rowCount: 1,
            }
          }
          return {
            rows: [
              {
                ...req,
                projectName: null,
                createdByName: users[req.createdBy]?.name ?? 'مستخدم',
              },
            ],
            rowCount: 1,
          }
        }
        if (s.includes('FROM app.approval_requests') && s.includes('FOR UPDATE')) {
          const req = requests.get(String(params[0]))
          if (!req || req.archivedAt) return { rows: [], rowCount: 0 }
          return { rows: [req], rowCount: 1 }
        }
        if (s.includes('FROM app.approval_steps s') && s.includes('ANY($1::uuid[])')) {
          const ids = params[0] as string[]
          const rows = steps
            .filter((st) => ids.includes(st.requestId))
            .sort((a, b) => a.cycleNumber - b.cycleNumber || a.stepOrder - b.stepOrder)
            .map((st) => ({ ...st, signerName: users[st.signerUserId]?.name ?? 'موقّع' }))
          return { rows, rowCount: rows.length }
        }
        if (s.includes('FROM app.approval_steps') && s.includes('WHERE s.request_id = $1 AND s.cycle_number = $2')) {
          const rows = steps
            .filter((st) => st.requestId === String(params[0]) && st.cycleNumber === Number(params[1]))
            .sort((a, b) => a.stepOrder - b.stepOrder)
            .map((st) => ({ ...st, signerName: users[st.signerUserId]?.name ?? 'موقّع' }))
          return { rows, rowCount: rows.length }
        }
        if (s.includes('FROM app.approval_steps') && s.includes('WHERE request_id = $1 AND cycle_number = $2')) {
          const rows = steps
            .filter((st) => st.requestId === String(params[0]) && st.cycleNumber === Number(params[1]))
            .sort((a, b) => a.stepOrder - b.stepOrder)
            .map((st) => ({ ...st, signerName: '' }))
          return { rows, rowCount: rows.length }
        }
        if (s.includes('FROM app.user_signatures')) {
          const key = users[currentActor]?.savedSigKey
          return key ? { rows: [{ storageKey: key, mediaType: 'image/png' }], rowCount: 1 } : { rows: [], rowCount: 0 }
        }
        if (s.includes('INSERT INTO app.organization_stamps')) {
          officialStamp = {
            storageKey: String(params[0]),
            mediaType: String(params[1]),
            originalFilename: String(params[2]),
            byteSize: Number(params[3]),
            updatedAt: new Date().toISOString(),
            archivedAt: null,
          }
          return { rows: [officialStamp], rowCount: 1 }
        }
        if (s.includes('FROM app.organization_stamps')) {
          return officialStamp && !officialStamp.archivedAt
            ? { rows: [officialStamp], rowCount: 1 }
            : { rows: [], rowCount: 0 }
        }
        if (s.includes('UPDATE app.organization_stamps')) {
          if (officialStamp) officialStamp.archivedAt = new Date().toISOString()
          return { rows: [], rowCount: 1 }
        }
        // Final sign CTE
        if (s.includes('WITH step_upd AS') && s.includes("SET status = 'approved'") && s.includes('locked_at = clock_timestamp()')) {
          const [stepId, reqId, sigKey, sigSrc, note, stampedKey, verifyCode, showMeta, applyOfficial] = params
          const step = steps.find(
            (st) => st.id === stepId && st.requestId === reqId && st.signerUserId === currentActor && st.status === 'active',
          )
          const req = requests.get(String(reqId))
          if (!step || !req || req.lockedAt) return { rows: [], rowCount: 0 }
          step.status = 'approved'
          step.signatureStorageKey = String(sigKey)
          step.signatureSource = sigSrc as MemStep['signatureSource']
          step.actionNote = (note as string | null) ?? null
          step.showStampMeta = Boolean(showMeta)
          step.applyOfficialStamp = Boolean(applyOfficial)
          step.actedAt = new Date().toISOString()
          req.status = 'approved'
          req.stampedStorageKey = String(stampedKey)
          req.verificationCode = String(verifyCode)
          req.lockedAt = new Date().toISOString()
          return { rows: [{ id: req.id }], rowCount: 1 }
        }
        // Intermediate sign CTE
        if (s.includes('WITH step_upd AS') && s.includes('next_upd AS')) {
          const [stepId, reqId, sigKey, sigSrc, note, nextStepId, stampedKey, showMeta, applyOfficial] = params
          const step = steps.find(
            (st) => st.id === stepId && st.requestId === reqId && st.signerUserId === currentActor && st.status === 'active',
          )
          const nextStep = steps.find((st) => st.id === nextStepId && st.requestId === reqId && st.status === 'waiting')
          const req = requests.get(String(reqId))
          if (!step || !req || req.lockedAt) return { rows: [], rowCount: 0 }
          step.status = 'approved'
          step.signatureStorageKey = String(sigKey)
          step.signatureSource = sigSrc as MemStep['signatureSource']
          step.actionNote = (note as string | null) ?? null
          step.showStampMeta = Boolean(showMeta)
          step.applyOfficialStamp = Boolean(applyOfficial)
          step.actedAt = new Date().toISOString()
          if (nextStep) nextStep.status = 'active'
          req.stampedStorageKey = String(stampedKey)
          return { rows: [{ id: req.id }], rowCount: 1 }
        }
        // Return-for-revision CTE
        if (s.includes('WITH act_step AS') && s.includes("SET status = 'returned'")) {
          const [stepId, reqId, reason] = params
          const step = steps.find(
            (st) => st.id === stepId && st.requestId === reqId && st.signerUserId === currentActor && st.status === 'active',
          )
          const req = requests.get(String(reqId))
          if (!step || !req || req.lockedAt) return { rows: [], rowCount: 0 }
          step.status = 'returned'
          step.actionNote = String(reason)
          step.actedAt = new Date().toISOString()
          for (const st of steps) {
            if (st.requestId === req.id && st.cycleNumber === step.cycleNumber && st.id !== step.id && (st.status === 'approved' || st.status === 'waiting')) {
              st.status = 'invalidated'
            }
          }
          req.status = 'returned'
          req.returnReason = String(reason)
          req.stampedStorageKey = null
          return { rows: [{ id: req.id }], rowCount: 1 }
        }
        // Invalidate previous cycle steps on resubmit
        if (s.startsWith('UPDATE app.approval_steps') && s.includes("SET status = 'invalidated'")) {
          const [reqId, cycle] = params
          for (const st of steps) {
            if (st.requestId === reqId && st.cycleNumber === Number(cycle) && st.status !== 'invalidated') {
              st.status = 'invalidated'
            }
          }
          return { rows: [], rowCount: 1 }
        }
        // Update request on resubmit
        if (s.startsWith('UPDATE app.approval_requests') && s.includes("SET status = 'pending'")) {
          const req = requests.get(String(params[0]))
          if (req) {
            req.status = 'pending'
            req.cycleNumber = Number(params[1])
            req.stampedStorageKey = null
            req.returnReason = null
            req.rejectionReason = null
          }
          return { rows: [], rowCount: 1 }
        }
        // Update title / metadata on edit
        if (s.startsWith('UPDATE app.approval_requests SET title = $1')) {
          const req = requests.get(String(params[params.length - 1]))
          if (req) req.title = String(params[0])
          return { rows: [], rowCount: 1 }
        }
        throw new Error(`Unhandled SQL in stub: ${s}`)
      },
      release: () => {},
    }
  }

  return {
    pool: { connect: async () => makeClient() } as unknown as Pool,
    requests,
    steps,
  }
}

describe('ApprovalsService sequential workflow, return-invalidation & authorization guards (unit)', () => {
  const tmpDir = mkdtempSync(path.join(tmpdir(), 'masajid-approvals-unit-'))
  const storage = new LocalDiskStorageAdapter(tmpDir)

  const creatorId = '11111111-1111-4111-8111-111111111111'
  const signer1Id = '22222222-2222-4222-8222-222222222222'
  const signer2Id = '33333333-3333-4333-8333-333333333333'
  const viewerId = '44444444-4444-4444-8444-444444444444'
  const contractorId = '55555555-5555-4555-8555-555555555555'

  const creatorActor = { accountType: 'internal' as const, moduleAccess: { projects: 'supervisor' as const, inventory: 'hidden' as const, management: 'hidden' as const } }
  const signer1Actor = { accountType: 'internal' as const, moduleAccess: { projects: 'supervisor' as const, inventory: 'hidden' as const, management: 'hidden' as const }, canApplyOfficialStamp: false }
  const signer2Actor = { accountType: 'internal' as const, moduleAccess: { projects: 'hidden' as const, inventory: 'hidden' as const, management: 'dept_manager' as const }, canApplyOfficialStamp: true }
  const nonCeoAdminActor = { accountType: 'internal' as const, isAdmin: true, moduleAccess: { projects: 'dept_manager' as const, inventory: 'dept_manager' as const, management: 'dept_manager' as const }, canApplyOfficialStamp: false }
  const viewerActor = { accountType: 'internal' as const, moduleAccess: { projects: 'viewer' as const, inventory: 'hidden' as const, management: 'hidden' as const } }
  const contractorActor = { accountType: 'contractor' as const, moduleAccess: { projects: 'dept_manager' as const, inventory: 'dept_manager' as const, management: 'dept_manager' as const } }

  afterAll(() => {
    rmSync(tmpDir, { recursive: true, force: true })
  })

  it('blocks contractor/consultant and viewer from uploading or creating approval requests', async () => {
    const { pool } = createInMemoryApprovalsPool({})
    const svc = new ApprovalsService(pool, storage, 'https://masajid.example')
    const pdfBuf = await makeSamplePdf(1)

    await expect(
      svc.uploadSourceDocument({ userId: contractorId }, contractorActor, 'projects', pdfBuf, 'application/pdf', 'doc.pdf'),
    ).rejects.toThrow()

    await expect(
      svc.uploadSourceDocument({ userId: viewerId }, viewerActor, 'projects', pdfBuf, 'application/pdf', 'doc.pdf'),
    ).rejects.toThrow()

    await expect(
      svc.createRequest({ userId: viewerId }, viewerActor, {
        moduleKey: 'projects',
        title: 'طلب غير مصرح',
        sourceStorageKey: 'aa/11111111-1111-4111-8111-111111111111.pdf',
        sourceMediaType: 'application/pdf',
        sourceFilename: 'doc.pdf',
        sourceByteSize: 100,
        pageCount: 1,
        steps: [{ stepOrder: 1, signerUserId: signer1Id, coordPage: 1, coordXPct: 10, coordYPct: 80 }],
      }),
    ).rejects.toThrow()
  })

  it('enforces CEO-only official association stamp (200 for CEO, 403 Forbidden for any non-CEO)', async () => {
    const sig1Key = 'cc/33333333-3333-4333-8333-333333333333.png'
    const sig2Key = 'dd/44444444-4444-4444-8444-444444444444.png'
    const paddedInk = await makePaddedInkPng(160, 80)
    await storage.put(sig1Key, paddedInk)
    await storage.put(sig2Key, paddedInk)

    const { pool } = createInMemoryApprovalsPool({
      [creatorId]: { name: 'منشئ الطلب' },
      [signer1Id]: { name: 'المشرف الميداني', savedSigKey: sig1Key },
      [signer2Id]: { name: 'د. عبدالله (المدير التنفيذي)', savedSigKey: sig2Key },
    })
    const svc = new ApprovalsService(pool, storage)

    // Non-CEO supervisor cannot upload official stamp -> 403 Forbidden
    await expect(
      svc.uploadOfficialStamp({ userId: signer1Id }, signer1Actor, paddedInk, 'image/png', 'seal.png'),
    ).rejects.toBeInstanceOf(ForbiddenError)

    // CEO uploads official transparent PNG stamp -> succeeds
    const stampStatus = await svc.uploadOfficialStamp({ userId: signer2Id }, signer2Actor, paddedInk, 'image/png', 'official-seal.png')
    expect(stampStatus.stamp?.originalFilename).toBe('official-seal.png')
    expect(stampStatus.canApply).toBe(true)

    const pdfBuf = await makeSamplePdf(1)
    const uploaded = await svc.uploadSourceDocument(
      { userId: creatorId },
      creatorActor,
      'projects',
      pdfBuf,
      'application/pdf',
      'official-letter.pdf',
    )
    const created = await svc.createRequest({ userId: creatorId }, creatorActor, {
      moduleKey: 'projects',
      title: 'خطاب رسمي بختم المدير التنفيذي',
      sourceStorageKey: uploaded.storageKey,
      sourceMediaType: uploaded.mediaType,
      sourceFilename: uploaded.filename,
      sourceByteSize: uploaded.byteSize,
      pageCount: uploaded.pageCount,
      appendSignaturePage: false,
      steps: [
        { stepOrder: 1, signerUserId: signer1Id, signerRoleLabel: 'مشرف', coordPage: 1, coordXPct: 15, coordYPct: 75 },
        { stepOrder: 2, signerUserId: signer2Id, signerRoleLabel: 'المدير التنفيذي', coordPage: 1, coordXPct: 55, coordYPct: 75 },
      ],
    })

    // Non-CEO supervisor attempting applyOfficialStamp: true -> 403 Forbidden
    await expect(
      svc.signCurrentStep({ userId: signer1Id }, signer1Actor, created.id, {
        useSavedSignature: true,
        applyOfficialStamp: true,
      }),
    ).rejects.toBeInstanceOf(ForbiddenError)

    // Even system_admin without CEO flag attempting applyOfficialStamp: true -> 403 Forbidden
    await expect(
      svc.signCurrentStep({ userId: signer1Id }, nonCeoAdminActor, created.id, {
        useSavedSignature: true,
        applyOfficialStamp: true,
      }),
    ).rejects.toBeInstanceOf(ForbiddenError)

    // Signer 1 signs normally (without official stamp) -> succeeds
    await svc.signCurrentStep({ userId: signer1Id }, signer1Actor, created.id, {
      useSavedSignature: true,
      showStampMeta: false,
    })

    // CEO signs with applyOfficialStamp: true -> succeeds and locks document
    const ceoSigned = await svc.signCurrentStep({ userId: signer2Id }, signer2Actor, created.id, {
      useSavedSignature: true,
      showStampMeta: true,
      applyOfficialStamp: true,
    })
    expect(ceoSigned.status).toBe('approved')
    expect(ceoSigned.steps[1]?.applyOfficialStamp).toBe(true)
    expect(ceoSigned.steps[1]?.showStampMeta).toBe(true)
    expect(ceoSigned.hasStampedFile).toBe(true)
  })

  it('enforces atomic sequential signing, rejects non-current signer, invalidates on return & locks on final signature', async () => {
    const sig1Key = 'aa/11111111-1111-4111-8111-111111111111.png'
    const sig2Key = 'bb/22222222-2222-4222-8222-222222222222.png'
    await storage.put(sig1Key, TRANSPARENT_PNG_BUF)
    await storage.put(sig2Key, TRANSPARENT_PNG_BUF)

    const { pool } = createInMemoryApprovalsPool({
      [creatorId]: { name: 'منشئ الطلب' },
      [signer1Id]: { name: 'الموقّع الأول', savedSigKey: sig1Key },
      [signer2Id]: { name: 'المدير التنفيذي', savedSigKey: sig2Key },
    })
    const svc = new ApprovalsService(pool, storage, 'https://masajid.example')

    // 1. Upload original PDF & create 2-step request
    const pdfBuf = await makeSamplePdf(1)
    const uploaded = await svc.uploadSourceDocument(
      { userId: creatorId },
      creatorActor,
      'projects',
      pdfBuf,
      'application/pdf',
      'مستخلص-1.pdf',
    )
    expect(uploaded.pageCount).toBe(1)

    const created = await svc.createRequest({ userId: creatorId }, creatorActor, {
      moduleKey: 'projects',
      title: 'اعتماد مستخلص مسجد النور',
      sourceStorageKey: uploaded.storageKey,
      sourceMediaType: uploaded.mediaType,
      sourceFilename: uploaded.filename,
      sourceByteSize: uploaded.byteSize,
      pageCount: uploaded.pageCount,
      appendSignaturePage: true,
      steps: [
        { stepOrder: 1, signerUserId: signer1Id, signerRoleLabel: 'المشرف الميداني', coordPage: 1, coordXPct: 15, coordYPct: 75 },
        { stepOrder: 2, signerUserId: signer2Id, signerRoleLabel: 'المدير التنفيذي', coordPage: 1, coordXPct: 55, coordYPct: 75 },
      ],
    })
    expect(created.status).toBe('pending')
    expect(created.currentSignerId).toBe(signer1Id)
    expect(created.steps[0]?.status).toBe('active')
    expect(created.steps[1]?.status).toBe('waiting')

    // 2. Signer 2 tries to sign out of turn -> 409 NOT_CURRENT_SIGNER
    await expect(
      svc.signCurrentStep({ userId: signer2Id }, signer2Actor, created.id, { useSavedSignature: true }),
    ).rejects.toMatchObject({ code: 'NOT_CURRENT_SIGNER' })

    // 3. Signer 1 signs -> advances to Signer 2 and produces intermediate stamped PDF
    const afterStep1 = await svc.signCurrentStep({ userId: signer1Id }, signer1Actor, created.id, { useSavedSignature: true })
    expect(afterStep1.status).toBe('pending')
    expect(afterStep1.approvedSteps).toBe(1)
    expect(afterStep1.currentSignerId).toBe(signer2Id)
    expect(afterStep1.hasStampedFile).toBe(true)

    // 4. Signer 2 returns for revision (mandatory reason) -> invalidates Signer 1's signature & clears stamped file
    const returned = await svc.returnCurrentStep({ userId: signer2Id }, signer2Actor, created.id, {
      reason: 'يرجى تحديث إجمالي المبلغ في الصفحة الأولى',
    })
    expect(returned.status).toBe('returned')
    expect(returned.returnReason).toBe('يرجى تحديث إجمالي المبلغ في الصفحة الأولى')
    expect(returned.hasStampedFile).toBe(false)
    expect(returned.steps[0]?.status).toBe('invalidated')
    expect(returned.steps[1]?.status).toBe('returned')

    // 5. Creator edits title & resubmits -> cycle increments to 2, restarts from Signer 1
    await svc.updateRequest({ userId: creatorId }, creatorActor, created.id, {
      title: 'اعتماد مستخلص مسجد النور (معدّل)',
    })
    const resubmitted = await svc.resubmitRequest({ userId: creatorId }, creatorActor, created.id, {})
    expect(resubmitted.status).toBe('pending')
    expect(resubmitted.cycleNumber).toBe(2)
    expect(resubmitted.currentSignerId).toBe(signer1Id)
    expect(resubmitted.previousCycleSteps.length).toBe(2)

    // 6. Signer 1 signs cycle 2, then Signer 2 signs cycle 2 (cross-module) -> permanently locked
    await svc.signCurrentStep({ userId: signer1Id }, signer1Actor, created.id, { useSavedSignature: true })
    const locked = await svc.signCurrentStep({ userId: signer2Id }, signer2Actor, created.id, {
      liveSignatureBase64: TRANSPARENT_PNG_BASE64,
      liveSignatureMediaType: 'image/png',
    })
    expect(locked.status).toBe('approved')
    expect(locked.lockedAt).toBeTruthy()
    expect(locked.hasStampedFile).toBe(true)

    // 7. Locked request rejects further edits or signing
    await expect(
      svc.signCurrentStep({ userId: signer2Id }, signer2Actor, created.id, { useSavedSignature: true }),
    ).rejects.toBeInstanceOf(ApprovalConflictError)
  })
})

const hasDb = Boolean(process.env.MASAJID_TEST_DATABASE_URL && process.env.MASAJID_TEST_RUNTIME_URL)

describe.skipIf(!hasDb)('PostgreSQL 17 + Migration 021 RLS, cross-module signing & audit_events', () => {
  const owner = new pg.Pool({ connectionString: process.env.MASAJID_TEST_DATABASE_URL })
  const runtime = new pg.Pool({ connectionString: process.env.MASAJID_TEST_RUNTIME_URL })
  const storageDir = mkdtempSync(path.join(tmpdir(), 'masajid-approvals-db-'))
  const storage = new LocalDiskStorageAdapter(storageDir)
  const server = createServer()
  let origin = ''

  const suffix = randomBytes(3).toString('hex')
  const password = 'Approvals#Strong2026'
  const supId = randomUUID()
  const execId = randomUUID()
  const viewerId = randomUUID()
  const contractorId = randomUUID()
  const supLogin = `appr-sup-${suffix}`
  const execLogin = `appr-exec-${suffix}`
  const viewerLogin = `appr-view-${suffix}`
  const contractorLogin = `appr-cont-${suffix}`

  let supCookie = ''
  let execCookie = ''
  let viewerCookie = ''
  let contractorCookie = ''

  async function loginAs(login: string): Promise<string> {
    const res = await fetch(`${origin}/api/login`, {
      method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ login, password }),
    })
    expect(res.status).toBe(204)
    return (res.headers.get('set-cookie') ?? '').split(';')[0]!
  }

  beforeAll(async () => {
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
    server.on('request', createApi(runtime, origin, storage))

    const pwHash = await hashPassword(password)
    const fixtures = [
      { id: supId, name: 'مشرف اعتمادات', login: supLogin, accountType: 'internal', roles: ['supervisor'], perms: { projects: 'supervisor', inventory: 'hidden', management: 'hidden' } },
      { id: execId, name: 'مدير تنفيذي', login: execLogin, accountType: 'internal', roles: ['employee'], perms: { projects: 'hidden', inventory: 'hidden', management: 'dept_manager' } },
      { id: viewerId, name: 'مطّلع مشاريع', login: viewerLogin, accountType: 'internal', roles: ['employee'], perms: { projects: 'viewer', inventory: 'hidden', management: 'hidden' } },
      { id: contractorId, name: 'مقاول خارجي', login: contractorLogin, accountType: 'contractor', roles: ['employee'], perms: { projects: 'hidden', inventory: 'hidden', management: 'hidden' } },
    ] as const

    for (const u of fixtures) {
      await owner.query(
        'INSERT INTO app.users(id, display_name, active, account_type) VALUES($1, $2, true, $3)',
        [u.id, u.name, u.accountType],
      )
      for (const r of u.roles) {
        await owner.query('INSERT INTO app.user_roles(user_id, role) VALUES($1, $2)', [u.id, r])
      }
      for (const [mod, lvl] of Object.entries(u.perms)) {
        await owner.query(
          'INSERT INTO app.user_module_permissions(user_id, module_key, access_level) VALUES($1, $2, $3)',
          [u.id, mod, lvl],
        )
      }
      await owner.query(
        'INSERT INTO internal.local_credentials(user_id, login, password_hash) VALUES($1, $2, $3)',
        [u.id, u.login, pwHash],
      )
    }

    supCookie = await loginAs(supLogin)
    execCookie = await loginAs(execLogin)
    viewerCookie = await loginAs(viewerLogin)
    contractorCookie = await loginAs(contractorLogin)
  })

  afterAll(async () => {
    server.close()
    await runtime.end()
    await owner.end()
    rmSync(storageDir, { recursive: true, force: true })
  })

  it('enforces RLS, blocks contractor & viewer writes, allows cross-module signing & logs audit_events', async () => {
    const pdfBuf = await makeSamplePdf(1)

    // 1. Contractor blocked on /api/approvals/signers
    const contRes = await fetch(`${origin}/api/approvals/signers`, {
      headers: { Origin: origin, Cookie: contractorCookie },
    })
    expect(contRes.status).toBe(403)

    // 2. Viewer blocked from uploading source
    const viewUpload = await fetch(`${origin}/api/approvals/upload-source?moduleKey=projects`, {
      method: 'POST',
      headers: {
        Origin: origin,
        Cookie: viewerCookie,
        'Content-Type': 'application/pdf',
        'X-Masajid-Upload': '1',
        'X-Filename': encodeURIComponent('viewer.pdf'),
      },
      body: new Uint8Array(pdfBuf),
    })
    expect(viewUpload.status).toBe(403)

    // 3. Supervisor uploads PDF and creates request assigned to cross-module Executive Director (who has projects=hidden!)
    const supUpload = await fetch(`${origin}/api/approvals/upload-source?moduleKey=projects`, {
      method: 'POST',
      headers: {
        Origin: origin,
        Cookie: supCookie,
        'Content-Type': 'application/pdf',
        'X-Masajid-Upload': '1',
        'X-Filename': encodeURIComponent('doc.pdf'),
      },
      body: new Uint8Array(pdfBuf),
    })
    expect(supUpload.status).toBe(201)
    const uploaded = (await supUpload.json()) as {
      storageKey: string
      mediaType: string
      filename: string
      byteSize: number
      pageCount: number
    }

    const createRes = await fetch(`${origin}/api/approvals`, {
      method: 'POST',
      headers: { Origin: origin, Cookie: supCookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        moduleKey: 'projects',
        title: 'اعتماد صرف دفعة',
        sourceStorageKey: uploaded.storageKey,
        sourceMediaType: uploaded.mediaType,
        sourceFilename: uploaded.filename,
        sourceByteSize: uploaded.byteSize,
        pageCount: uploaded.pageCount,
        steps: [
          { stepOrder: 1, signerUserId: execId, signerRoleLabel: 'المدير التنفيذي', coordPage: 1, coordXPct: 20, coordYPct: 75 },
        ],
      }),
    })
    expect(createRes.status).toBe(201)
    const created = (await createRes.json()) as { id: string }

    // 4. Executive Director sees it in /api/approvals/pending-mine despite projects=hidden and signs with live signature
    const pendingRes = await fetch(`${origin}/api/approvals/pending-mine`, {
      headers: { Origin: origin, Cookie: execCookie },
    })
    expect(pendingRes.status).toBe(200)
    const pendingList = (await pendingRes.json()) as Array<{ id: string }>
    expect(pendingList.some((item) => item.id === created.id)).toBe(true)

    const signRes = await fetch(`${origin}/api/approvals/${created.id}/sign`, {
      method: 'POST',
      headers: { Origin: origin, Cookie: execCookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ liveSignatureBase64: TRANSPARENT_PNG_BASE64, liveSignatureMediaType: 'image/png' }),
    })
    expect(signRes.status).toBe(200)
    const signed = (await signRes.json()) as { status: string; verificationCode: string; lockedAt: string }
    expect(signed.status).toBe('approved')
    expect(signed.lockedAt).toBeTruthy()
    expect(signed.verificationCode).toMatch(/^MSJ-/)

    // 5. QR verification endpoint returns verified metadata
    const verifyRes = await fetch(`${origin}/api/approvals/verify/${encodeURIComponent(signed.verificationCode)}`, {
      headers: { Origin: origin, Cookie: supCookie },
    })
    expect(verifyRes.status).toBe(200)
    const verified = (await verifyRes.json()) as { id: string; verificationCode: string }
    expect(verified.id).toBe(created.id)

    // 6. Audit events recorded for approval_requests and approval_steps
    const auditRes = await owner.query<{ cnt: string }>(
      "SELECT count(*)::text AS cnt FROM app.audit_events WHERE table_name IN ('approval_requests', 'approval_steps')",
    )
    expect(Number(auditRes.rows[0]?.cnt ?? 0)).toBeGreaterThanOrEqual(3)
  })
})
