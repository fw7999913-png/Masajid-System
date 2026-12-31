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
import { PDFDocument, degrees } from 'pdf-lib'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { hashPassword } from '../../server/auth/password.ts'
import { createApi, SECURITY_CSP } from '../../server/http/api.ts'
import { MIME_TYPES, serveStaticFile } from '../../server/http/productionServer.ts'
import { ApprovalConflictError, ApprovalsService } from '../../server/services/approvals/approvalsService.ts'
import {
  computePdfBoxPlacement,
  inspectSourceDocument,
  stampApprovalDocument,
} from '../../server/services/approvals/pdfStamper.ts'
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

describe('pdfStamper: coordinate math, PDF/image stamping, QR badge & appended signature page', () => {
  it('accurately maps UI top-left percentages to pdf-lib coordinates across 0/90/180/270 rotations', () => {
    const p0 = computePdfBoxPlacement(600, 800, 0, 10, 20, 25, 10)
    expect(p0.rotateDeg).toBe(0)
    expect(p0.x).toBeCloseTo(60, 2)
    expect(p0.width).toBeCloseTo(150, 2)
    expect(p0.height).toBeCloseTo(80, 2)
    expect(p0.y).toBeCloseTo(800 - 160 - 80, 2)

    const p90 = computePdfBoxPlacement(600, 800, 90, 10, 20, 25, 10)
    expect(p90.rotateDeg).toBe(90)
    // Visual width = 800, visual height = 600 => vx=80, vy=120, vw=200, vh=60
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

  it('stamps Arabic signatures + QR badge directly onto an original PDF and supports appended signature page', async () => {
    const sourcePdf = await makeSamplePdf(2)
    const inspection = await inspectSourceDocument(sourcePdf, 'application/pdf')
    expect(inspection.pageCount).toBe(2)

    const stampedWithQr = await stampApprovalDocument({
      sourceBuffer: sourcePdf,
      sourceMediaType: 'application/pdf',
      documentTitle: 'محضر استلام مستخلص رقم 1',
      stamps: [
        {
          stepOrder: 1,
          signerName: 'م. أحمد المشرف',
          signerRoleLabel: 'مشرف المشروع',
          signedAtIso: '2026-12-30T10:15:00.000Z',
          signaturePngBuffer: TRANSPARENT_PNG_BUF,
          signatureMediaType: 'image/png',
          coordPage: 2,
          coordXPct: 12,
          coordYPct: 72,
          boxWPct: 26,
          boxHPct: 12,
        },
      ],
      appendSignaturePage: false,
      verificationCode: 'MSJ-20261230-ABCD1234',
      verificationUrl: 'https://masajid.example/approvals/verify/MSJ-20261230-ABCD1234',
      lockedAtIso: '2026-12-30T10:15:00.000Z',
    })

    expect(stampedWithQr.subarray(0, 5).toString('latin1')).toBe('%PDF-')
    const loadedNoAppend = await PDFDocument.load(stampedWithQr)
    expect(loadedNoAppend.getPageCount()).toBe(2)

    const stampedWithAppendedPage = await stampApprovalDocument({
      sourceBuffer: sourcePdf,
      sourceMediaType: 'application/pdf',
      documentTitle: 'محضر استلام مستخلص رقم 1',
      stamps: [
        {
          stepOrder: 1,
          signerName: 'م. أحمد المشرف',
          signerRoleLabel: 'مشرف المشروع',
          signedAtIso: '2026-12-30T10:15:00.000Z',
          signaturePngBuffer: TRANSPARENT_PNG_BUF,
          signatureMediaType: 'image/png',
          coordPage: 1,
          coordXPct: 15,
          coordYPct: 70,
          boxWPct: 25,
          boxHPct: 12,
        },
      ],
      appendSignaturePage: true,
      verificationCode: 'MSJ-20261230-EFGH5678',
      verificationUrl: 'https://masajid.example/approvals/verify/MSJ-20261230-EFGH5678',
      lockedAtIso: '2026-12-30T10:15:00.000Z',
    })

    const loadedAppended = await PDFDocument.load(stampedWithAppendedPage)
    expect(loadedAppended.getPageCount()).toBe(3)
  })

  it('converts an uploaded PNG image into a PDF page and stamps it cleanly', async () => {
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
      verificationCode: 'MSJ-20261230-IMG00001',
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
}

function createInMemoryApprovalsPool(users: Record<string, { name: string; savedSigKey?: string }>) {
  const requests = new Map<string, MemReq>()
  const steps: MemStep[] = []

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
          requests.set(id, {
            id,
            moduleKey: params[0] as MemReq['moduleKey'],
            projectId: (params[1] as string | null) ?? null,
            title: String(params[2]),
            description: String(params[3]),
            status: params[4] as MemReq['status'],
            sourceStorageKey: String(params[5]),
            sourceMediaType: params[6] as MemReq['sourceMediaType'],
            sourceFilename: String(params[7]),
            sourceByteSize: Number(params[8]),
            pageCount: Number(params[9]),
            stampedStorageKey: null,
            appendSignaturePage: Boolean(params[10]),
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
        // Final sign CTE
        if (s.includes('WITH step_upd AS') && s.includes("SET status = 'approved'") && s.includes('locked_at = clock_timestamp()')) {
          const [stepId, reqId, sigKey, sigSrc, note, stampedKey, verifyCode] = params
          const step = steps.find(
            (st) => st.id === stepId && st.requestId === reqId && st.signerUserId === currentActor && st.status === 'active',
          )
          const req = requests.get(String(reqId))
          if (!step || !req || req.lockedAt) return { rows: [], rowCount: 0 }
          step.status = 'approved'
          step.signatureStorageKey = String(sigKey)
          step.signatureSource = sigSrc as MemStep['signatureSource']
          step.actionNote = (note as string | null) ?? null
          step.actedAt = new Date().toISOString()
          req.status = 'approved'
          req.stampedStorageKey = String(stampedKey)
          req.verificationCode = String(verifyCode)
          req.lockedAt = new Date().toISOString()
          return { rows: [{ id: req.id }], rowCount: 1 }
        }
        // Intermediate sign CTE
        if (s.includes('WITH step_upd AS') && s.includes('next_upd AS')) {
          const [stepId, reqId, sigKey, sigSrc, note, nextStepId, stampedKey] = params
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
  const signer1Actor = { accountType: 'internal' as const, moduleAccess: { projects: 'supervisor' as const, inventory: 'hidden' as const, management: 'hidden' as const } }
  const signer2Actor = { accountType: 'internal' as const, moduleAccess: { projects: 'hidden' as const, inventory: 'hidden' as const, management: 'dept_manager' as const } }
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

  it('enforces atomic sequential signing, rejects non-current signer, invalidates on return & locks with QR on final signature', async () => {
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

    // 6. Signer 1 signs cycle 2, then Signer 2 signs cycle 2 (cross-module) -> permanently locked + QR code
    await svc.signCurrentStep({ userId: signer1Id }, signer1Actor, created.id, { useSavedSignature: true })
    const locked = await svc.signCurrentStep({ userId: signer2Id }, signer2Actor, created.id, {
      liveSignatureBase64: TRANSPARENT_PNG_BASE64,
      liveSignatureMediaType: 'image/png',
    })
    expect(locked.status).toBe('approved')
    expect(locked.lockedAt).toBeTruthy()
    expect(locked.verificationCode).toMatch(/^MSJ-\d{8}-[0-9A-F]{8}$/)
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
