/**
 * Shared Electronic Signature (e-Sign) validation & status helpers for Inventory Module (inv_).
 * Used identically by Backend (`server/services/inv/esignService.ts`) and Frontend (`src/features/inv/`).
 */

export const INV_ESIGN_MAX_SIGNATURE_BYTES = 500 * 1024 // 500 KB
export const INV_ESIGN_MIN_SIGNATURE_BYTES = 100 // Rejects empty / 1x1 blank PNGs
export const INV_ESIGN_DEFAULT_TTL_HOURS = 48
export const INV_ESIGN_MIN_TTL_HOURS = 1
export const INV_ESIGN_MAX_TTL_HOURS = 168
export const INV_ESIGN_DEFAULT_SIGNER_ROLE = 'إمام المسجد'

const PNG_DATA_URL_PREFIX = 'data:image/png;base64,'
// Exact 8-byte PNG signature (89 50 4E 47 0D 0A 1A 0A) in Base64:
// first 64 bits = 'iVBORw0KGg' + top 4 bits of 11th char (1010xx => o/p/q/r)
const PNG_MAGIC_BASE64_PATTERN = /^iVBORw0KGg[opqr]/
const BASE64_BODY_PATTERN = /^[A-Za-z0-9+/]+={0,2}$/
const PUBLIC_TOKEN_PATTERN = /^[A-Za-z0-9_-]{16,128}$/

export type InvEsignSessionStatus = 'valid' | 'used' | 'expired' | 'revoked' | 'not_found'

export interface InvEsignSignatureSummaryDto {
  id: string
  signerName: string | null
  signerPhone: string | null
  signerRole: string | null
  signedAt: string | null
  signatureData: string | null
}

export interface InvEsignActiveTokenDto {
  id: string
  operationId: string
  token: string
  expiresAt: string
  signPath: string
  createdAt: string
}

export interface InvOperationEsignStateDto {
  operationId: string
  receiptMethod: string | null
  activeToken: InvEsignActiveTokenDto | null
  completedSignature: InvEsignSignatureSummaryDto | null
}

export interface InvPublicEsignOperationItemDto {
  id: string
  itemNameAr: string
  categoryNameAr: string | null
  quantity: number
  unit: string
}

export interface InvPublicEsignOperationDto {
  operationCode: string
  operationDate: string | null
  opType: 'dispense'
  dispenseScope: 'internal' | 'external' | null
  mosqueName: string | null
  district: string | null
  imamName: string | null
  imamPhone: string | null
  items: InvPublicEsignOperationItemDto[]
}

export type InvPublicEsignSessionResponse =
  | {
      status: 'valid'
      expiresAt: string
      operation: InvPublicEsignOperationDto
    }
  | {
      status: 'used'
      operationCode?: string
      mosqueName?: string | null
      signerName?: string | null
      signerRole?: string | null
      signedAt?: string | null
    }
  | {
      status: 'expired'
      operationCode?: string
      expiresAt?: string
    }
  | {
      status: 'revoked'
      operationCode?: string
    }
  | {
      status: 'not_found'
    }

export interface InvPublicEsignSubmitResponse {
  status: 'completed'
  operationCode: string
  mosqueName: string | null
  signerName: string
  signerRole: string
  signedAt: string
  linkClosed: true
}

export interface InvValidatedSignerInfo {
  signerName: string
  signerPhone: string | null
  signerRole: string
}

export function isValidPublicEsignTokenFormat(token: unknown): token is string {
  return typeof token === 'string' && PUBLIC_TOKEN_PATTERN.test(token.trim())
}

export function buildPublicEsignPath(token: string): string {
  return `/inv/sign/${encodeURIComponent(token.trim())}`
}

/**
 * Computes exact decoded byte length of a valid Base64 string without allocating large buffers.
 */
export function estimateBase64ByteLength(base64Body: string): number {
  const len = base64Body.length
  if (len === 0) return 0
  let padding = 0
  if (base64Body.endsWith('==')) padding = 2
  else if (base64Body.endsWith('=')) padding = 1
  return Math.floor((len * 3) / 4) - padding
}

/**
 * Strictly validates an electronic signature image payload:
 * - Must be a PNG Data URL (`data:image/png;base64,...`)
 * - Valid Base64 body starting with the 8-byte PNG magic header (`iVBORw0KGgo`)
 * - Decoded byte size within [100 bytes, 500 KB]
 */
export function validateSignatureDataUrl(
  raw: unknown,
): { ok: true; dataUrl: string; byteLength: number } | { ok: false; message: string } {
  if (typeof raw !== 'string') {
    return { ok: false, message: 'يرجى رسم التوقيع الإلكتروني داخل لوحة التوقيع أولاً.' }
  }
  const trimmed = raw.trim()
  if (!trimmed.startsWith(PNG_DATA_URL_PREFIX)) {
    return {
      ok: false,
      message: 'صيغة صورة التوقيع غير مدعومة؛ يجب أن تكون بصيغة PNG صالحة.',
    }
  }

  const base64Body = trimmed.slice(PNG_DATA_URL_PREFIX.length)
  if (!base64Body || base64Body.length % 4 !== 0 || !BASE64_BODY_PATTERN.test(base64Body)) {
    return {
      ok: false,
      message: 'بيانات صورة التوقيع غير مكتملة أو تالفة. أعد التوقيع وحاول مجدداً.',
    }
  }

  if (!PNG_MAGIC_BASE64_PATTERN.test(base64Body)) {
    return {
      ok: false,
      message: 'الملف المرسل ليس صورة PNG صالحة للتوقيع.',
    }
  }

  const byteLength = estimateBase64ByteLength(base64Body)
  if (byteLength < INV_ESIGN_MIN_SIGNATURE_BYTES) {
    return {
      ok: false,
      message: 'لوحة التوقيع فارغة. يرجى رسم التوقيع بوضوح قبل الاعتماد.',
    }
  }
  if (byteLength > INV_ESIGN_MAX_SIGNATURE_BYTES) {
    return {
      ok: false,
      message: 'حجم صورة التوقيع يتجاوز الحد الأقصى المسموح (500 KB).',
    }
  }

  return {
    ok: true,
    dataUrl: `${PNG_DATA_URL_PREFIX}${base64Body}`,
    byteLength,
  }
}

export function validateEsignSignerInput(raw: {
  signerName?: unknown
  signerPhone?: unknown
  signerRole?: unknown
}): { ok: true; value: InvValidatedSignerInfo } | { ok: false; message: string } {
  if (typeof raw.signerName !== 'string') {
    return { ok: false, message: 'اسم الموقّع (الإمام / المستلم) مطلوب.' }
  }
  const signerName = raw.signerName.trim()
  if (signerName.length < 2) {
    return { ok: false, message: 'يرجى إدخال اسم الموقّع بشكل واضح (حرفان على الأقل).' }
  }
  if (signerName.length > 200) {
    return { ok: false, message: 'اسم الموقّع يتجاوز الحد الأقصى المسموح (200 حرف).' }
  }

  let signerPhone: string | null = null
  if (raw.signerPhone !== undefined && raw.signerPhone !== null && raw.signerPhone !== '') {
    if (typeof raw.signerPhone !== 'string') {
      return { ok: false, message: 'رقم جوال الموقّع غير صالح.' }
    }
    const cleanPhone = raw.signerPhone.trim()
    if (cleanPhone.length > 64) {
      return { ok: false, message: 'رقم جوال الموقّع يتجاوز الحد الأقصى (64 حرفاً).' }
    }
    signerPhone = cleanPhone || null
  }

  let signerRole = INV_ESIGN_DEFAULT_SIGNER_ROLE
  if (raw.signerRole !== undefined && raw.signerRole !== null && raw.signerRole !== '') {
    if (typeof raw.signerRole !== 'string') {
      return { ok: false, message: 'صفة الموقّع غير صالحة.' }
    }
    const cleanRole = raw.signerRole.trim()
    if (cleanRole.length > 120) {
      return { ok: false, message: 'صفة الموقّع تتجاوز الحد الأقصى (120 حرفاً).' }
    }
    if (cleanRole) {
      signerRole = cleanRole
    }
  }

  return {
    ok: true,
    value: { signerName, signerPhone, signerRole },
  }
}

export function validateEsignTokenTtlHours(
  raw: unknown,
): { ok: true; hours: number } | { ok: false; message: string } {
  if (raw === undefined || raw === null || raw === '') {
    return { ok: true, hours: INV_ESIGN_DEFAULT_TTL_HOURS }
  }
  const num = typeof raw === 'number' ? raw : typeof raw === 'string' ? Number(raw.trim()) : NaN
  if (
    !Number.isInteger(num)
    || num < INV_ESIGN_MIN_TTL_HOURS
    || num > INV_ESIGN_MAX_TTL_HOURS
  ) {
    return {
      ok: false,
      message: `مدة صلاحية الرابط يجب أن تكون عدداً صحيحاً بين ${INV_ESIGN_MIN_TTL_HOURS} و${INV_ESIGN_MAX_TTL_HOURS} ساعة.`,
    }
  }
  return { ok: true, hours: num }
}

/**
 * Pure evaluator for token lifecycle status (mirrors DB `inv_public_get_esign_session` rules).
 */
export function resolveEsignTokenStatus(
  record: {
    usedAt: string | Date | null
    isRevoked: boolean
    expiresAt: string | Date
    operationStatus?: string
    opType?: string
    yearClosed?: boolean
  } | null,
  now: Date = new Date(),
): InvEsignSessionStatus {
  if (!record) return 'not_found'
  if (record.usedAt !== null) return 'used'
  if (record.isRevoked) return 'revoked'

  const expiresMs =
    record.expiresAt instanceof Date ? record.expiresAt.getTime() : new Date(record.expiresAt).getTime()
  if (!Number.isFinite(expiresMs) || expiresMs <= now.getTime()) {
    return 'expired'
  }

  if (record.operationStatus === 'completed') {
    return 'used'
  }
  if (
    (record.opType !== undefined && record.opType !== 'dispense')
    || (record.operationStatus !== undefined && record.operationStatus !== 'awaiting_receipt')
    || record.yearClosed === true
  ) {
    return 'revoked'
  }

  return 'valid'
}
