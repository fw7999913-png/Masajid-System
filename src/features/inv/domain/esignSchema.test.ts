import { describe, expect, it } from 'vitest'
import {
  buildPublicEsignPath,
  INV_ESIGN_DEFAULT_SIGNER_ROLE,
  INV_ESIGN_DEFAULT_TTL_HOURS,
  INV_ESIGN_MAX_SIGNATURE_BYTES,
  isValidPublicEsignTokenFormat,
  resolveEsignTokenStatus,
  validateEsignSignerInput,
  validateEsignTokenTtlHours,
  validateSignatureDataUrl,
} from './esignSchema'
import { buildQrMatrix, generateLocalQrSvg } from './localQr'

function bytesToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000
  let binary = ''
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize)
    binary += String.fromCharCode(...slice)
  }
  return btoa(binary)
}

function makeFakePngDataUrl(totalBytes: number): string {
  const buf = new Uint8Array(totalBytes)
  buf.fill(0x41)
  // Standard 8-byte PNG magic header + IHDR chunk header (00 00 00 0D 'IHDR')
  const header = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52]
  for (let i = 0; i < Math.min(header.length, totalBytes); i += 1) {
    buf[i] = header[i]!
  }
  return `data:image/png;base64,${bytesToBase64(buf)}`
}

describe('inv esignSchema — signature validation', () => {
  it('accepts a valid PNG signature data URL within size bounds', () => {
    const validPng = makeFakePngDataUrl(2048)
    const res = validateSignatureDataUrl(validPng)
    expect(res.ok).toBe(true)
    if (res.ok) {
      expect(res.byteLength).toBe(2048)
      expect(res.dataUrl.startsWith('data:image/png;base64,iVBORw0KGgo')).toBe(true)
    }
  })

  it('rejects empty, null, or non-PNG signature payloads', () => {
    expect(validateSignatureDataUrl(null).ok).toBe(false)
    expect(validateSignatureDataUrl('').ok).toBe(false)
    expect(validateSignatureDataUrl('data:image/jpeg;base64,/9j/4AAQSkZJRg==').ok).toBe(false)
    expect(validateSignatureDataUrl('data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=').ok).toBe(false)
  })

  it('rejects payloads with PNG prefix but non-PNG magic bytes or malformed base64', () => {
    const fakeBody = btoa('not-a-real-png-header-at-all-'.repeat(10))
    expect(validateSignatureDataUrl(`data:image/png;base64,${fakeBody}`).ok).toBe(false)
    expect(validateSignatureDataUrl('data:image/png;base64,iVBORw0KGgo***invalid***').ok).toBe(false)
  })

  it('rejects blank/tiny PNG (<100 bytes) and oversized PNG (>500KB)', () => {
    expect(validateSignatureDataUrl(makeFakePngDataUrl(64)).ok).toBe(false)
    expect(validateSignatureDataUrl(makeFakePngDataUrl(INV_ESIGN_MAX_SIGNATURE_BYTES)).ok).toBe(true)
    expect(validateSignatureDataUrl(makeFakePngDataUrl(INV_ESIGN_MAX_SIGNATURE_BYTES + 1)).ok).toBe(
      false,
    )
  })
})

describe('inv esignSchema — signer, TTL, token format & lifecycle states', () => {
  it('validates signer input and applies default imam role', () => {
    expect(validateEsignSignerInput({ signerName: ' ' }).ok).toBe(false)
    expect(validateEsignSignerInput({ signerName: 'أ' }).ok).toBe(false)

    const ok = validateEsignSignerInput({
      signerName: '  الشيخ عبدالله الحربي  ',
      signerPhone: ' 0551234567 ',
      signerRole: '',
    })
    expect(ok.ok).toBe(true)
    if (ok.ok) {
      expect(ok.value.signerName).toBe('الشيخ عبدالله الحربي')
      expect(ok.value.signerPhone).toBe('0551234567')
      expect(ok.value.signerRole).toBe(INV_ESIGN_DEFAULT_SIGNER_ROLE)
    }
  })

  it('validates TTL hours within [1, 168] with 48h default', () => {
    expect(validateEsignTokenTtlHours(undefined)).toEqual({
      ok: true,
      hours: INV_ESIGN_DEFAULT_TTL_HOURS,
    })
    expect(validateEsignTokenTtlHours(24)).toEqual({ ok: true, hours: 24 })
    expect(validateEsignTokenTtlHours(168)).toEqual({ ok: true, hours: 168 })
    expect(validateEsignTokenTtlHours(0).ok).toBe(false)
    expect(validateEsignTokenTtlHours(169).ok).toBe(false)
    expect(validateEsignTokenTtlHours(12.5).ok).toBe(false)
  })

  it('validates cryptographic token format and builds safe relative signPath', () => {
    const validTok = 'aB3dE5fG7hI9jK1lM3nO5pQ7rS9tU1vW3xY5zA7bC9d'
    expect(isValidPublicEsignTokenFormat(validTok)).toBe(true)
    expect(isValidPublicEsignTokenFormat('short')).toBe(false)
    expect(isValidPublicEsignTokenFormat('invalid token with spaces!!')).toBe(false)
    expect(buildPublicEsignPath(validTok)).toBe(`/inv/sign/${validTok}`)
  })

  it('accurately resolves valid, used, revoked, expired, and not_found states', () => {
    const now = new Date('2026-05-01T12:00:00Z')
    const future = new Date('2026-05-03T12:00:00Z')
    const past = new Date('2026-04-30T12:00:00Z')

    expect(resolveEsignTokenStatus(null, now)).toBe('not_found')

    expect(
      resolveEsignTokenStatus(
        {
          usedAt: null,
          isRevoked: false,
          expiresAt: future,
          opType: 'dispense',
          operationStatus: 'awaiting_receipt',
          yearClosed: false,
        },
        now,
      ),
    ).toBe('valid')

    expect(
      resolveEsignTokenStatus(
        {
          usedAt: '2026-05-01T11:00:00Z',
          isRevoked: false,
          expiresAt: future,
        },
        now,
      ),
    ).toBe('used')

    expect(
      resolveEsignTokenStatus(
        {
          usedAt: null,
          isRevoked: true,
          expiresAt: future,
        },
        now,
      ),
    ).toBe('revoked')

    expect(
      resolveEsignTokenStatus(
        {
          usedAt: null,
          isRevoked: false,
          expiresAt: past,
        },
        now,
      ),
    ).toBe('expired')

    expect(
      resolveEsignTokenStatus(
        {
          usedAt: null,
          isRevoked: false,
          expiresAt: future,
          opType: 'dispense',
          operationStatus: 'completed',
        },
        now,
      ),
    ).toBe('used')

    expect(
      resolveEsignTokenStatus(
        {
          usedAt: null,
          isRevoked: false,
          expiresAt: future,
          opType: 'dispense',
          operationStatus: 'awaiting_receipt',
          yearClosed: true,
        },
        now,
      ),
    ).toBe('revoked')
  })
})

describe('inv localQr — 100% local SVG QR generator', () => {
  it('builds a valid ISO/IEC 18004 matrix with standard 7x7 finder patterns', () => {
    const targetUrl = 'https://masajid.up.railway.app/inv/sign/tok_1234567890abcdef123456'
    const { size, modules } = buildQrMatrix(targetUrl)

    expect(size).toBeGreaterThanOrEqual(29)
    expect((size - 17) % 4).toBe(0)
    expect(modules.length).toBe(size * size)
    // Top-left finder corners and 3x3 center
    expect(modules[0]).toBe(1)
    expect(modules[6]).toBe(1)
    expect(modules[1 * size + 1]).toBe(0)
    expect(modules[3 * size + 3]).toBe(1)
    // Top-right finder center
    expect(modules[3 * size + (size - 4)]).toBe(1)
    // Bottom-left finder center
    expect(modules[(size - 4) * size + 3]).toBe(1)
  })

  it('generates a clean standalone SVG without any external QR API URLs', async () => {
    const targetUrl = 'https://masajid.up.railway.app/inv/sign/tok_1234567890abcdef123456'
    const svg = await generateLocalQrSvg(targetUrl)

    expect(svg.startsWith('<svg')).toBe(true)
    expect(svg.endsWith('</svg>')).toBe(true)
    expect(svg).toContain('viewBox=')
    expect(svg).toContain('<path')
    expect(svg.toLowerCase()).not.toContain('qrserver')
    expect(svg.toLowerCase()).not.toContain('<img')
    expect(svg.toLowerCase()).not.toContain('masajid.up.railway.app')
  })

  it('rejects empty payload', async () => {
    await expect(generateLocalQrSvg('   ')).rejects.toThrow()
  })
})
