import type { IncomingMessage, ServerResponse } from 'node:http'
import path from 'node:path'
import type { Pool } from 'pg'
import type { AuthenticatedSessionUser } from '../../auth/sessions.ts'
import { ValidationError } from '../../contracts/validation.ts'
import type { TrustedSession } from '../../data/session.ts'
import {
  InvApprovalsService,
  type InvUpdateOperationInput,
} from './approvalsService.ts'
import { InvAttachmentsService, readInvAttachmentUpload } from './attachments.ts'
import {
  InvEsignService,
  type DirectEsignInput,
  type PublicEsignSubmitInput,
} from './esignService.ts'
import {
  InvOperationsService,
  type InvCreateOperationInput,
  type InvCreateOperationLineInput,
  type InvDispenseScope,
  type InvOpType,
} from './operationsService.ts'
import {
  InvReceiptSurveyService,
  type ConfirmReceiptManualInput,
} from './receiptSurveyService.ts'
import { InvHistoryYearsService } from './historyYearsService.ts'
import type { InvHistoryFilters } from '../../../src/features/inv/domain/yearArchive.ts'
import {
  InvHttpError,
  InventoryService,
  type InvAdjustItemInput,
  type InvCreateItemInput,
  type InvUpdateItemInput,
} from './service.ts'

export interface InventoryRouteContext {
  reqPath: string
  method: string | undefined
  parsedUrl: URL
  actor: TrustedSession
  user: AuthenticatedSessionUser
  send: (status: number, value?: unknown) => void
  readBody?: () => Promise<unknown>
  req?: IncomingMessage
  res?: ServerResponse
  storageDir?: string
}

export interface PublicInventoryEsignRouteContext {
  reqPath: string
  method: string | undefined
  req: IncomingMessage
  res: ServerResponse
  send: (status: number, value?: unknown) => void
  clientIp?: string | null
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/

function parseOptionalYearParam(raw: string | null): number | undefined {
  if (raw === null || raw.trim() === '') return undefined
  if (!/^\d{4}$/.test(raw.trim())) {
    throw new InvHttpError(400, 'السنة المالية المطلوبة غير صالحة.')
  }
  const parsed = Number(raw.trim())
  if (!Number.isInteger(parsed) || parsed < 2000 || parsed > 2200) {
    throw new InvHttpError(400, 'السنة المالية خارج النطاق المدعوم.')
  }
  return parsed
}

function parseUuidParam(raw: string): string {
  if (!UUID_PATTERN.test(raw)) {
    throw new InvHttpError(400, 'المعرّف المطلوب غير صالح.')
  }
  return raw
}

function requireJsonObject(raw: unknown): Record<string, unknown> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new InvHttpError(400, 'يجب إرسال كائن JSON صالح.')
  }
  return raw as Record<string, unknown>
}

function parseRequiredText(value: unknown, labelAr: string, maxLen: number): string {
  if (typeof value !== 'string') {
    throw new InvHttpError(400, `الحقل «${labelAr}» مطلوب.`)
  }
  const trimmed = value.trim()
  if (!trimmed) {
    throw new InvHttpError(400, `الحقل «${labelAr}» لا يمكن أن يكون فارغاً.`)
  }
  if (trimmed.length > maxLen) {
    throw new InvHttpError(400, `الحقل «${labelAr}» يتجاوز الحد الأقصى (${maxLen} حرفاً).`)
  }
  return trimmed
}

function parseOptionalNullableText(value: unknown, labelAr: string, maxLen: number): string | null | undefined {
  if (value === undefined) return undefined
  if (value === null) return null
  if (typeof value !== 'string') {
    throw new InvHttpError(400, `قيمة الحقل «${labelAr}» غير صالحة.`)
  }
  const trimmed = value.trim()
  if (!trimmed) return null
  if (trimmed.length > maxLen) {
    throw new InvHttpError(400, `الحقل «${labelAr}» يتجاوز الحد الأقصى (${maxLen} حرفاً).`)
  }
  return trimmed
}

function parseFiniteNumber(
  value: unknown,
  labelAr: string,
  options: { allowNegative?: boolean; disallowZero?: boolean } = {},
): number {
  const num = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN
  if (!Number.isFinite(num)) {
    throw new InvHttpError(400, `الحقل «${labelAr}» يجب أن يكون رقماً صحيحاً أو عشرياً.`)
  }
  if (!options.allowNegative && num < 0) {
    throw new InvHttpError(400, `الحقل «${labelAr}» لا يقبل قيماً سالبة.`)
  }
  if (options.disallowZero && num === 0) {
    throw new InvHttpError(400, `الحقل «${labelAr}» يجب ألا يساوي صفراً.`)
  }
  return Number(num.toFixed(2))
}

function parseCreateItemBody(raw: unknown): InvCreateItemInput {
  const obj = requireJsonObject(raw)
  const yearNumber = obj.yearNumber !== undefined
    ? parseFiniteNumber(obj.yearNumber, 'السنة المالية')
    : 2026
  if (!Number.isInteger(yearNumber) || yearNumber < 2000 || yearNumber > 2200) {
    throw new InvHttpError(400, 'السنة المالية خارج النطاق المدعوم.')
  }

  const sortOrderRaw = obj.sortOrder
  let sortOrder: number | undefined
  if (sortOrderRaw !== undefined && sortOrderRaw !== null && sortOrderRaw !== '') {
    const parsed = parseFiniteNumber(sortOrderRaw, 'الترتيب')
    if (!Number.isInteger(parsed)) {
      throw new InvHttpError(400, 'الترتيب يجب أن يكون عدداً صحيحاً.')
    }
    sortOrder = parsed
  }

  return {
    yearNumber,
    categoryCode: parseRequiredText(obj.categoryCode, 'القسم', 64),
    itemCode: parseOptionalNullableText(obj.itemCode, 'كود الصنف', 64) ?? null,
    nameAr: parseRequiredText(obj.nameAr, 'اسم الصنف', 300),
    subGroup: parseOptionalNullableText(obj.subGroup, 'التصنيف الفرعي', 64) ?? null,
    unit: parseRequiredText(obj.unit ?? 'عدد', 'الوحدة', 64),
    openingBalance: obj.openingBalance !== undefined ? parseFiniteNumber(obj.openingBalance, 'أول الفترة') : 0,
    suppliedQty: obj.suppliedQty !== undefined ? parseFiniteNumber(obj.suppliedQty, 'المورّد') : 0,
    dispensedQty: obj.dispensedQty !== undefined ? parseFiniteNumber(obj.dispensedQty, 'المنصرف') : 0,
    adjustmentQty: obj.adjustmentQty !== undefined
      ? parseFiniteNumber(obj.adjustmentQty, 'العجز/الزيادة', { allowNegative: true })
      : 0,
    notes: parseOptionalNullableText(obj.notes, 'ملاحظات/مكان الصنف', 1000) ?? null,
    sortOrder,
  }
}

function parseUpdateItemBody(raw: unknown): InvUpdateItemInput {
  const obj = requireJsonObject(raw)
  const out: InvUpdateItemInput = {}

  if (obj.categoryCode !== undefined) out.categoryCode = parseRequiredText(obj.categoryCode, 'القسم', 64)
  if (obj.itemCode !== undefined) out.itemCode = parseOptionalNullableText(obj.itemCode, 'كود الصنف', 64)
  if (obj.nameAr !== undefined) out.nameAr = parseRequiredText(obj.nameAr, 'اسم الصنف', 300)
  if (obj.subGroup !== undefined) out.subGroup = parseOptionalNullableText(obj.subGroup, 'التصنيف الفرعي', 64)
  if (obj.unit !== undefined) out.unit = parseRequiredText(obj.unit, 'الوحدة', 64)
  if (obj.openingBalance !== undefined) out.openingBalance = parseFiniteNumber(obj.openingBalance, 'أول الفترة')
  if (obj.suppliedQty !== undefined) out.suppliedQty = parseFiniteNumber(obj.suppliedQty, 'المورّد')
  if (obj.dispensedQty !== undefined) out.dispensedQty = parseFiniteNumber(obj.dispensedQty, 'المنصرف')
  if (obj.adjustmentQty !== undefined) {
    out.adjustmentQty = parseFiniteNumber(obj.adjustmentQty, 'العجز/الزيادة', { allowNegative: true })
  }
  if (obj.notes !== undefined) out.notes = parseOptionalNullableText(obj.notes, 'ملاحظات/مكان الصنف', 1000)
  if (obj.sortOrder !== undefined) {
    const parsed = parseFiniteNumber(obj.sortOrder, 'الترتيب')
    if (!Number.isInteger(parsed)) {
      throw new InvHttpError(400, 'الترتيب يجب أن يكون عدداً صحيحاً.')
    }
    out.sortOrder = parsed
  }

  if (Object.keys(out).length === 0) {
    throw new InvHttpError(400, 'لم تُرسل أي حقول للتعديل.')
  }

  return out
}

function parseAdjustItemBody(raw: unknown): InvAdjustItemInput {
  const obj = requireJsonObject(raw)
  return {
    deltaQty: parseFiniteNumber(obj.deltaQty, 'مقدار العجز/الزيادة', {
      allowNegative: true,
      disallowZero: true,
    }),
    reason: parseRequiredText(obj.reason, 'سبب التسوية', 2000),
  }
}

function parseOptionalUuid(value: unknown, labelAr: string): string | null {
  if (value === undefined || value === null || value === '') return null
  if (typeof value !== 'string' || !UUID_PATTERN.test(value.trim())) {
    throw new InvHttpError(400, `قيمة «${labelAr}» ليست معرّفاً صالحاً.`)
  }
  return value.trim()
}

function parseOptionalIsoDate(value: unknown, labelAr: string): string | null {
  if (value === undefined || value === null || value === '') return null
  if (typeof value !== 'string' || !ISO_DATE_PATTERN.test(value.trim())) {
    throw new InvHttpError(400, `صيغة «${labelAr}» يجب أن تكون YYYY-MM-DD.`)
  }
  const clean = value.trim()
  const dt = new Date(`${clean}T00:00:00Z`)
  if (Number.isNaN(dt.getTime()) || dt.toISOString().slice(0, 10) !== clean) {
    throw new InvHttpError(400, `تاريخ «${labelAr}» غير صالح.`)
  }
  return clean
}

function parseCreateOperationBody(raw: unknown): InvCreateOperationInput {
  const obj = requireJsonObject(raw)

  const yearNumber = obj.yearNumber !== undefined
    ? parseFiniteNumber(obj.yearNumber, 'السنة المالية')
    : 2026
  if (!Number.isInteger(yearNumber) || yearNumber < 2000 || yearNumber > 2200) {
    throw new InvHttpError(400, 'السنة المالية خارج النطاق المدعوم.')
  }

  const rawOpType = typeof obj.opType === 'string' ? obj.opType.trim() : ''
  if (rawOpType !== 'dispense' && rawOpType !== 'supply') {
    throw new InvHttpError(400, 'نوع العملية يجب أن يكون صرفاً (dispense) أو توريداً (supply).')
  }
  const opType: InvOpType = rawOpType

  let dispenseScope: InvDispenseScope | null = null
  if (opType === 'dispense') {
    const rawScope = typeof obj.dispenseScope === 'string' ? obj.dispenseScope.trim() : ''
    if (rawScope !== 'internal' && rawScope !== 'external') {
      throw new InvHttpError(400, 'نطاق الصرف يجب أن يكون داخلياً (internal) أو خارجياً (external).')
    }
    dispenseScope = rawScope
  }

  if (!Array.isArray(obj.items) || obj.items.length === 0) {
    throw new InvHttpError(400, 'يجب إضافة بند واحد على الأقل للعملية.')
  }

  const items: InvCreateOperationLineInput[] = obj.items.map((entry, idx) => {
    const row = requireJsonObject(entry)
    return {
      itemId: parseOptionalUuid(row.itemId, `معرّف الصنف (السطر ${idx + 1})`),
      categoryId: parseOptionalUuid(row.categoryId, `معرّف القسم (السطر ${idx + 1})`),
      categoryCode: parseOptionalNullableText(row.categoryCode, `رمز القسم (السطر ${idx + 1})`, 64) ?? null,
      customItemName: parseOptionalNullableText(row.customItemName, `اسم البند الخارجي (السطر ${idx + 1})`, 300) ?? null,
      quantity: parseFiniteNumber(row.quantity, `الكمية (السطر ${idx + 1})`, { disallowZero: true }),
      unit: parseOptionalNullableText(row.unit, `الوحدة (السطر ${idx + 1})`, 64) ?? null,
      notes: parseOptionalNullableText(row.notes, `ملاحظات السطر ${idx + 1}`, 500) ?? null,
    }
  })

  return {
    yearNumber,
    opType,
    dispenseScope,
    mosqueName: parseOptionalNullableText(obj.mosqueName, 'اسم المسجد / الجهة', 300) ?? null,
    district: parseOptionalNullableText(obj.district, 'الحي', 200) ?? null,
    imamName: parseOptionalNullableText(obj.imamName, 'اسم الإمام / المسؤول', 200) ?? null,
    imamPhone: parseOptionalNullableText(obj.imamPhone, 'جوال الإمام / المستلم', 64) ?? null,
    delivererName: parseOptionalNullableText(obj.delivererName, 'اسم المسلِّم', 200) ?? null,
    receiverName: parseOptionalNullableText(obj.receiverName, 'اسم المستلم', 200) ?? null,
    receiverIdNumber: parseOptionalNullableText(obj.receiverIdNumber, 'رقم الهوية', 64) ?? null,
    registryNumber: parseOptionalNullableText(obj.registryNumber, 'رقم السجل / الطلب', 64) ?? null,
    operationDate: parseOptionalIsoDate(obj.operationDate, 'تاريخ العملية'),
    notes: parseOptionalNullableText(obj.notes, 'الملاحظات', 2000) ?? null,
    formTemplateKey: parseOptionalNullableText(obj.formTemplateKey, 'المحضر الرسمي', 100) ?? null,
    items,
  }
}

function parseUpdateOperationBody(raw: unknown): InvUpdateOperationInput {
  const obj = requireJsonObject(raw)
  const out: InvUpdateOperationInput = {}

  if (obj.dispenseScope !== undefined) {
    if (obj.dispenseScope === null || obj.dispenseScope === '') {
      out.dispenseScope = null
    } else if (typeof obj.dispenseScope === 'string') {
      const clean = obj.dispenseScope.trim()
      if (clean !== 'internal' && clean !== 'external') {
        throw new InvHttpError(400, 'نطاق الصرف يجب أن يكون داخلياً (internal) أو خارجياً (external).')
      }
      out.dispenseScope = clean
    } else {
      throw new InvHttpError(400, 'نطاق الصرف غير صالح.')
    }
  }

  if (obj.mosqueName !== undefined) {
    out.mosqueName = parseOptionalNullableText(obj.mosqueName, 'اسم المسجد / الجهة', 300) ?? null
  }
  if (obj.district !== undefined) {
    out.district = parseOptionalNullableText(obj.district, 'الحي', 200) ?? null
  }
  if (obj.imamName !== undefined) {
    out.imamName = parseOptionalNullableText(obj.imamName, 'اسم الإمام / المسؤول', 200) ?? null
  }
  if (obj.imamPhone !== undefined) {
    out.imamPhone = parseOptionalNullableText(obj.imamPhone, 'جوال الإمام / المستلم', 64) ?? null
  }
  if (obj.delivererName !== undefined) {
    out.delivererName = parseOptionalNullableText(obj.delivererName, 'اسم المسلِّم', 200) ?? null
  }
  if (obj.receiverName !== undefined) {
    out.receiverName = parseOptionalNullableText(obj.receiverName, 'اسم المستلم', 200) ?? null
  }
  if (obj.receiverIdNumber !== undefined) {
    out.receiverIdNumber = parseOptionalNullableText(obj.receiverIdNumber, 'رقم الهوية', 64) ?? null
  }
  if (obj.registryNumber !== undefined) {
    out.registryNumber = parseOptionalNullableText(obj.registryNumber, 'رقم السجل / الطلب', 64) ?? null
  }
  if (obj.operationDate !== undefined) {
    out.operationDate = parseOptionalIsoDate(obj.operationDate, 'تاريخ العملية')
  }
  if (obj.notes !== undefined) {
    out.notes = parseOptionalNullableText(obj.notes, 'الملاحظات', 2000) ?? null
  }
  if (obj.formTemplateKey !== undefined) {
    out.formTemplateKey = parseOptionalNullableText(obj.formTemplateKey, 'المحضر الرسمي', 100) ?? null
  }

  if (obj.items !== undefined) {
    if (!Array.isArray(obj.items) || obj.items.length === 0) {
      throw new InvHttpError(400, 'يجب إضافة بند واحد على الأقل للعملية.')
    }
    out.items = obj.items.map((entry, idx) => {
      const row = requireJsonObject(entry)
      return {
        id: parseOptionalUuid(row.id, `معرّف السطر (${idx + 1})`),
        itemId: parseOptionalUuid(row.itemId, `معرّف الصنف (السطر ${idx + 1})`),
        categoryId: parseOptionalUuid(row.categoryId, `معرّف القسم (السطر ${idx + 1})`),
        categoryCode: parseOptionalNullableText(row.categoryCode, `رمز القسم (السطر ${idx + 1})`, 64) ?? null,
        customItemName: parseOptionalNullableText(row.customItemName, `اسم البند الخارجي (السطر ${idx + 1})`, 300) ?? null,
        quantity: parseFiniteNumber(row.quantity, `الكمية (السطر ${idx + 1})`, { disallowZero: true }),
        unit: parseOptionalNullableText(row.unit, `الوحدة (السطر ${idx + 1})`, 64) ?? null,
        notes: parseOptionalNullableText(row.notes, `ملاحظات السطر ${idx + 1}`, 500) ?? null,
      }
    })
  }

  if (Object.keys(out).length === 0) {
    throw new InvHttpError(400, 'لم تُرسل أي بيانات لتعديل العملية.')
  }

  return out
}

function parseRejectOperationBody(raw: unknown): { rejectionReason: string } {
  const obj = requireJsonObject(raw)
  return {
    rejectionReason: parseRequiredText(obj.rejectionReason, 'سبب الرفض', 2000),
  }
}

function parseRestoreOperationBody(raw: unknown): { reason: string | null } {
  if (raw === undefined || raw === null) {
    return { reason: null }
  }
  const obj = requireJsonObject(raw)
  return {
    reason: parseOptionalNullableText(obj.reason, 'سبب الاسترداد', 2000) ?? null,
  }
}

const ESIGN_MAX_JSON_BYTES = 1024 * 1024 // 1 MB (accommodates <=500KB PNG base64 + survey JSON)

function parseSurveyObject(raw: unknown): ConfirmReceiptManualInput['survey'] {
  const surveyObj = requireJsonObject(raw)
  const answersObj = requireJsonObject(surveyObj.answers)

  const initiatives: string[] = []
  if (Array.isArray(surveyObj.initiatives)) {
    for (const item of surveyObj.initiatives) {
      if (typeof item === 'string' && item.trim()) {
        initiatives.push(item.trim().slice(0, 100))
      }
    }
  }

  return {
    initiatives,
    answers: answersObj,
    suggestions: parseOptionalNullableText(surveyObj.suggestions, 'المقترحات', 2000) ?? null,
    adminMessage: parseOptionalNullableText(surveyObj.adminMessage, 'رسالة للإدارة', 2000) ?? null,
    newsChannel: parseOptionalNullableText(surveyObj.newsChannel, 'وسيلة متابعة الأخبار', 200) ?? null,
    respondentName: parseOptionalNullableText(surveyObj.respondentName, 'اسم المستفيد', 200) ?? null,
    respondentPhone: parseOptionalNullableText(surveyObj.respondentPhone, 'جوال المستفيد', 64) ?? null,
  }
}

function parseConfirmReceiptBody(raw: unknown): ConfirmReceiptManualInput {
  const obj = requireJsonObject(raw)
  const signedReceiptAttachmentId = parseOptionalUuid(
    obj.signedReceiptAttachmentId,
    'معرّف مرفق المحضر الموقّع',
  )

  return {
    signedReceiptAttachmentId,
    survey: parseSurveyObject(obj.survey),
  }
}

function parseEsignSubmitBody(raw: unknown): DirectEsignInput & PublicEsignSubmitInput {
  const obj = requireJsonObject(raw)
  return {
    signerName: typeof obj.signerName === 'string' ? obj.signerName : '',
    signerPhone: parseOptionalNullableText(obj.signerPhone, 'جوال الموقّع', 64) ?? null,
    signerRole: parseOptionalNullableText(obj.signerRole, 'صفة الموقّع', 120) ?? null,
    signatureData: typeof obj.signatureData === 'string' ? obj.signatureData : '',
    survey: parseSurveyObject(obj.survey),
  }
}

function parseGenerateEsignTokenBody(raw: unknown): { ttlHours?: unknown } {
  if (raw === undefined || raw === null) return {}
  const obj = requireJsonObject(raw)
  return { ttlHours: obj.ttlHours }
}

async function readLargeJsonFromReq(
  req: IncomingMessage,
  maxBytes = ESIGN_MAX_JSON_BYTES,
): Promise<unknown> {
  if (req.headers['content-type']?.split(';')[0]?.trim() !== 'application/json') {
    throw new InvHttpError(415, 'يلزم إرسال بيانات JSON.')
  }
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > maxBytes) {
      throw new InvHttpError(413, 'حجم الطلب يتجاوز الحد المسموح (1 MB).')
    }
    chunks.push(chunk as Buffer)
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    throw new InvHttpError(400, 'صيغة JSON غير صالحة.')
  }
}

function extractClientIpFromReq(req?: IncomingMessage): string | null {
  if (!req) return null
  const forwarded = req.headers['x-forwarded-for']
  const raw = Array.isArray(forwarded) ? forwarded[0] : forwarded
  if (typeof raw === 'string' && raw.trim()) {
    return raw.split(',')[0]?.trim().slice(0, 128) || null
  }
  return req.socket?.remoteAddress?.slice(0, 128) ?? null
}

function resolveInvStorageRoot(ctx: InventoryRouteContext): string {
  if (ctx.storageDir && ctx.storageDir.trim()) {
    return path.resolve(ctx.storageDir)
  }
  const raw = (process.env.UPLOADS_DIR ?? '').trim() || (process.env.STORAGE_DIR ?? '').trim() || '.local-data/attachments'
  return path.resolve(raw)
}

async function readJson(ctx: InventoryRouteContext): Promise<unknown> {
  if (!ctx.readBody) {
    throw new InvHttpError(500, 'قارئ بيانات الطلب غير مهيأ.')
  }
  try {
    return await ctx.readBody()
  } catch (error) {
    if (error instanceof ValidationError) {
      throw new InvHttpError(400, 'صيغة JSON غير صالحة.')
    }
    throw error
  }
}

async function readLargeJson(ctx: InventoryRouteContext): Promise<unknown> {
  if (ctx.req) {
    return readLargeJsonFromReq(ctx.req, ESIGN_MAX_JSON_BYTES)
  }
  return readJson(ctx)
}

async function readOptionalJson(ctx: InventoryRouteContext): Promise<unknown> {
  if (!ctx.readBody) return undefined
  try {
    return await ctx.readBody()
  } catch (error) {
    if (error instanceof ValidationError) {
      throw new InvHttpError(400, 'صيغة JSON غير صالحة.')
    }
    throw error
  }
}

/**
 * Isolated HTTP router for `/api/inventory/*`.
 * Protected by the parent API's session resolver, origin policy, and PostgreSQL RLS (`masajid_runtime`).
 * Returns `true` if the request was handled under the `/api/inventory` prefix.
 */
export async function handleInventoryRequest(
  pool: Pool,
  ctx: InventoryRouteContext,
): Promise<boolean> {
  const { reqPath, method, parsedUrl, actor, user, send } = ctx
  if (reqPath !== '/api/inventory' && !reqPath.startsWith('/api/inventory/')) {
    return false
  }

  const service = new InventoryService(pool)
  const operationsService = new InvOperationsService(pool)
  const approvalsService = new InvApprovalsService(pool)
  const attachmentsService = new InvAttachmentsService(pool, resolveInvStorageRoot(ctx))
  const receiptSurveyService = new InvReceiptSurveyService(pool)
  const esignService = new InvEsignService(pool)
  const historyYearsService = new InvHistoryYearsService(pool)

  try {
    if (reqPath === '/api/inventory/health' && method === 'GET') {
      send(200, await service.getHealth(actor))
      return true
    }

    if (reqPath === '/api/inventory/me' && method === 'GET') {
      send(200, await service.getMe(actor, user.name))
      return true
    }

    if (reqPath === '/api/inventory/bootstrap' && method === 'GET') {
      const yearNumber = parseOptionalYearParam(parsedUrl.searchParams.get('year'))
      send(200, await service.getBootstrap(actor, { yearNumber, fallbackDisplayName: user.name }))
      return true
    }

    // ---- History, Audit Logs & Fiscal Years ----
    if (reqPath === '/api/inventory/history' && method === 'GET') {
      const yearNumber = parseOptionalYearParam(parsedUrl.searchParams.get('year'))
      const rawOpType = parsedUrl.searchParams.get('opType')?.trim()
      const rawScope = parsedUrl.searchParams.get('dispenseScope')?.trim()
      const rawStatus = parsedUrl.searchParams.get('status')?.trim()
      const rawReceipt = parsedUrl.searchParams.get('receiptMethod')?.trim()
      const rawDateFrom = parsedUrl.searchParams.get('dateFrom')
      const rawDateTo = parsedUrl.searchParams.get('dateTo')

      const filters: InvHistoryFilters = {
        search: parsedUrl.searchParams.get('search') ?? undefined,
        opType:
          rawOpType === 'dispense' || rawOpType === 'supply' || rawOpType === 'all'
            ? rawOpType
            : undefined,
        dispenseScope:
          rawScope === 'internal' || rawScope === 'external' || rawScope === 'all'
            ? rawScope
            : undefined,
        status:
          rawStatus === 'completed'
          || rawStatus === 'rejected'
          || rawStatus === 'awaiting_receipt'
          || rawStatus === 'pending_approval'
          || rawStatus === 'pending_edit_approval'
          || rawStatus === 'all'
            ? rawStatus
            : undefined,
        receiptMethod:
          rawReceipt === 'manual_attachment'
          || rawReceipt === 'electronic_direct'
          || rawReceipt === 'electronic_qr'
          || rawReceipt === 'all'
            ? rawReceipt
            : undefined,
        dateFrom: rawDateFrom ? (parseOptionalIsoDate(rawDateFrom, 'من تاريخ') ?? undefined) : undefined,
        dateTo: rawDateTo ? (parseOptionalIsoDate(rawDateTo, 'إلى تاريخ') ?? undefined) : undefined,
        category: parsedUrl.searchParams.get('category') ?? undefined,
      }

      send(
        200,
        await historyYearsService.getHistory(actor, {
          yearNumber,
          filters,
          fallbackDisplayName: user.name,
        }),
      )
      return true
    }

    if (reqPath === '/api/inventory/audit-logs' && method === 'GET') {
      const yearNumber = parseOptionalYearParam(parsedUrl.searchParams.get('year'))
      const action = parsedUrl.searchParams.get('action') ?? undefined
      const search = parsedUrl.searchParams.get('search') ?? undefined
      const limitRaw = parsedUrl.searchParams.get('limit')
      const limit = limitRaw && /^\d+$/.test(limitRaw) ? Number(limitRaw) : undefined
      send(
        200,
        await historyYearsService.listAuditLogs(actor, {
          yearNumber,
          action,
          search,
          limit,
          fallbackDisplayName: user.name,
        }),
      )
      return true
    }

    if (reqPath === '/api/inventory/years' && method === 'GET') {
      send(200, await historyYearsService.listYears(actor, user.name))
      return true
    }

    const yearClosePreviewMatch = reqPath.match(/^\/api\/inventory\/years\/([^/]+)\/close-preview$/)
    if (yearClosePreviewMatch && method === 'GET') {
      const targetYear = parseOptionalYearParam(yearClosePreviewMatch[1]!)
      if (targetYear === undefined) {
        throw new InvHttpError(400, 'السنة المالية المطلوبة غير صالحة.')
      }
      send(200, await historyYearsService.getYearClosePreview(actor, targetYear, user.name))
      return true
    }

    const yearCloseRolloverMatch = reqPath.match(/^\/api\/inventory\/years\/([^/]+)\/close-and-rollover$/)
    if (yearCloseRolloverMatch && method === 'POST') {
      const targetYear = parseOptionalYearParam(yearCloseRolloverMatch[1]!)
      if (targetYear === undefined) {
        throw new InvHttpError(400, 'السنة المالية المطلوبة غير صالحة.')
      }
      send(200, await historyYearsService.closeAndRolloverYear(actor, targetYear, user.name))
      return true
    }

    if (reqPath === '/api/inventory/items' && method === 'GET') {
      const yearNumber = parseOptionalYearParam(parsedUrl.searchParams.get('year'))
      const categoryCode = parsedUrl.searchParams.get('category') ?? undefined
      const subGroup = parsedUrl.searchParams.get('subGroup') ?? undefined
      const search = parsedUrl.searchParams.get('search') ?? undefined
      send(
        200,
        await service.listItems(actor, {
          yearNumber,
          categoryCode,
          subGroup,
          search,
          fallbackDisplayName: user.name,
        }),
      )
      return true
    }

    if (reqPath === '/api/inventory/items' && method === 'POST') {
      const input = parseCreateItemBody(await readJson(ctx))
      send(201, await service.createItem(actor, input, user.name))
      return true
    }

    const adjustMatch = reqPath.match(/^\/api\/inventory\/items\/([^/]+)\/adjust$/)
    if (adjustMatch && method === 'POST') {
      const itemId = parseUuidParam(adjustMatch[1]!)
      const input = parseAdjustItemBody(await readJson(ctx))
      send(200, await service.adjustItem(actor, itemId, input, user.name))
      return true
    }

    const archiveMatch = reqPath.match(/^\/api\/inventory\/items\/([^/]+)\/archive$/)
    if (archiveMatch && method === 'POST') {
      const itemId = parseUuidParam(archiveMatch[1]!)
      send(200, await service.archiveItem(actor, itemId, user.name))
      return true
    }

    const itemMatch = reqPath.match(/^\/api\/inventory\/items\/([^/]+)$/)
    if (itemMatch && method === 'PATCH') {
      const itemId = parseUuidParam(itemMatch[1]!)
      const input = parseUpdateItemBody(await readJson(ctx))
      send(200, await service.updateItem(actor, itemId, input, user.name))
      return true
    }

    if (itemMatch && method === 'DELETE') {
      // Logical soft-archive only (UPDATE deleted_at, deleted_by, is_active = false)
      const itemId = parseUuidParam(itemMatch[1]!)
      send(200, await service.archiveItem(actor, itemId, user.name))
      return true
    }

    // ---- Operations ----
    if (reqPath === '/api/inventory/operations' && method === 'GET') {
      const yearNumber = parseOptionalYearParam(parsedUrl.searchParams.get('year'))
      const status = parsedUrl.searchParams.get('status') ?? undefined
      const opType = parsedUrl.searchParams.get('opType') ?? undefined
      const scope = parsedUrl.searchParams.get('scope') ?? undefined
      const limitRaw = parsedUrl.searchParams.get('limit')
      const limit = limitRaw && /^\d+$/.test(limitRaw) ? Number(limitRaw) : undefined
      send(
        200,
        await operationsService.listOperations(actor, {
          yearNumber,
          status,
          opType,
          scope,
          limit,
          fallbackDisplayName: user.name,
        }),
      )
      return true
    }

    if (reqPath === '/api/inventory/operations' && method === 'POST') {
      const input = parseCreateOperationBody(await readJson(ctx))
      send(201, await operationsService.createOperation(actor, input, user.name))
      return true
    }

    const opApproveMatch = reqPath.match(/^\/api\/inventory\/operations\/([^/]+)\/approve$/)
    if (opApproveMatch && method === 'POST') {
      const operationId = parseUuidParam(opApproveMatch[1]!)
      send(200, await approvalsService.approveOperation(actor, operationId, user.name))
      return true
    }

    const opRejectMatch = reqPath.match(/^\/api\/inventory\/operations\/([^/]+)\/reject$/)
    if (opRejectMatch && method === 'POST') {
      const operationId = parseUuidParam(opRejectMatch[1]!)
      const { rejectionReason } = parseRejectOperationBody(await readJson(ctx))
      send(200, await approvalsService.rejectOperation(actor, operationId, rejectionReason, user.name))
      return true
    }

    const opRestoreMatch = reqPath.match(/^\/api\/inventory\/operations\/([^/]+)\/restore$/)
    if (opRestoreMatch && method === 'POST') {
      const operationId = parseUuidParam(opRestoreMatch[1]!)
      const { reason } = parseRestoreOperationBody(await readOptionalJson(ctx))
      send(200, await approvalsService.restoreOperation(actor, operationId, reason, user.name))
      return true
    }

    const opConfirmReceiptMatch = reqPath.match(/^\/api\/inventory\/operations\/([^/]+)\/confirm-receipt$/)
    if (opConfirmReceiptMatch && method === 'POST') {
      const operationId = parseUuidParam(opConfirmReceiptMatch[1]!)
      const input = parseConfirmReceiptBody(await readJson(ctx))
      send(200, await receiptSurveyService.confirmManualReceipt(actor, operationId, input, user.name))
      return true
    }

    const opEsignDirectMatch = reqPath.match(/^\/api\/inventory\/operations\/([^/]+)\/esign-direct$/)
    if (opEsignDirectMatch && method === 'POST') {
      const operationId = parseUuidParam(opEsignDirectMatch[1]!)
      const input = parseEsignSubmitBody(await readLargeJson(ctx))
      const clientIp = extractClientIpFromReq(ctx.req)
      send(200, await esignService.signDirect(actor, operationId, input, clientIp, user.name))
      return true
    }

    const opEsignTokenRevokeMatch = reqPath.match(/^\/api\/inventory\/operations\/([^/]+)\/esign-token\/revoke$/)
    if (opEsignTokenRevokeMatch && method === 'POST') {
      const operationId = parseUuidParam(opEsignTokenRevokeMatch[1]!)
      send(200, await esignService.revokeQrToken(actor, operationId, user.name))
      return true
    }

    const opEsignTokenMatch = reqPath.match(/^\/api\/inventory\/operations\/([^/]+)\/esign-token$/)
    if (opEsignTokenMatch && method === 'POST') {
      const operationId = parseUuidParam(opEsignTokenMatch[1]!)
      const { ttlHours } = parseGenerateEsignTokenBody(await readOptionalJson(ctx))
      send(201, await esignService.generateQrToken(actor, operationId, ttlHours, user.name))
      return true
    }

    const opEsignMatch = reqPath.match(/^\/api\/inventory\/operations\/([^/]+)\/esign$/)
    if (opEsignMatch && method === 'GET') {
      const operationId = parseUuidParam(opEsignMatch[1]!)
      send(200, await esignService.getOperationEsign(actor, operationId, user.name))
      return true
    }

    const opSurveyMatch = reqPath.match(/^\/api\/inventory\/operations\/([^/]+)\/survey$/)
    if (opSurveyMatch && method === 'GET') {
      const operationId = parseUuidParam(opSurveyMatch[1]!)
      send(200, await receiptSurveyService.getOperationSurvey(actor, operationId, user.name))
      return true
    }

    if (reqPath === '/api/inventory/surveys/summary' && method === 'GET') {
      const yearNumber = parseOptionalYearParam(parsedUrl.searchParams.get('year')) ?? 2026
      send(200, await receiptSurveyService.getSurveysSummary(actor, yearNumber, user.name))
      return true
    }

    const opAttachmentsMatch = reqPath.match(/^\/api\/inventory\/operations\/([^/]+)\/attachments$/)
    if (opAttachmentsMatch && method === 'POST') {
      const operationId = parseUuidParam(opAttachmentsMatch[1]!)
      if (!ctx.req) {
        throw new InvHttpError(500, 'تدفق الطلب غير متاح لرفع المرفقات.')
      }
      const uploaded = await readInvAttachmentUpload(ctx.req)
      const dto = await attachmentsService.uploadForOperation(actor, operationId, uploaded, user.name)
      send(201, dto)
      return true
    }

    const opDetailMatch = reqPath.match(/^\/api\/inventory\/operations\/([^/]+)$/)
    if (opDetailMatch && method === 'GET') {
      const operationId = parseUuidParam(opDetailMatch[1]!)
      send(200, await operationsService.getOperationById(actor, operationId, user.name))
      return true
    }

    if (opDetailMatch && method === 'PATCH') {
      const operationId = parseUuidParam(opDetailMatch[1]!)
      const input = parseUpdateOperationBody(await readJson(ctx))
      send(200, await approvalsService.updateOperation(actor, operationId, input, user.name))
      return true
    }

    // ---- Attachments ----
    const attFileMatch = reqPath.match(/^\/api\/inventory\/attachments\/([^/]+)\/file$/)
    if (attFileMatch && method === 'GET') {
      const attachmentId = parseUuidParam(attFileMatch[1]!)
      if (!ctx.res) {
        throw new InvHttpError(500, 'كائن الاستجابة غير متاح لتقديم الملف.')
      }
      const forceDownload = parsedUrl.searchParams.get('download') === '1'
      const file = await attachmentsService.readAttachmentFile(actor, attachmentId, forceDownload, user.name)
      ctx.res.statusCode = 200
      ctx.res.setHeader('Content-Type', file.mimeType)
      ctx.res.setHeader('Content-Length', String(file.data.length))
      ctx.res.setHeader('X-Content-Type-Options', 'nosniff')
      ctx.res.setHeader('Content-Disposition', file.contentDisposition)
      ctx.res.setHeader('Cache-Control', 'private, no-store')
      ctx.res.end(file.data)
      return true
    }

    const attArchiveMatch = reqPath.match(/^\/api\/inventory\/attachments\/([^/]+)\/archive$/)
    if (attArchiveMatch && method === 'POST') {
      const attachmentId = parseUuidParam(attArchiveMatch[1]!)
      send(200, await attachmentsService.archiveAttachment(actor, attachmentId, user.name))
      return true
    }

    send(404, { message: 'المورد المطلوب في قسم المخزون غير موجود.' })
    return true
  } catch (error) {
    if (error instanceof InvHttpError) {
      send(error.status, { message: error.message })
      return true
    }
    throw error
  }
}

/**
 * Isolated public HTTP router for `/api/inventory/public/esign/...` (NO staff session required).
 * Protected strictly by unguessable cryptographic tokens and SECURITY DEFINER PostgreSQL functions.
 */
export async function handlePublicInventoryEsignRequest(
  pool: Pool,
  ctx: PublicInventoryEsignRouteContext,
): Promise<boolean> {
  const { reqPath, method, req, res, send } = ctx
  if (!reqPath.startsWith('/api/inventory/public/esign/')) {
    return false
  }

  res.setHeader('Cache-Control', 'no-store')
  const esignService = new InvEsignService(pool)

  try {
    const submitMatch = reqPath.match(/^\/api\/inventory\/public\/esign\/([^/]+)\/submit$/)
    if (submitMatch && method === 'POST') {
      let token: string
      try {
        token = decodeURIComponent(submitMatch[1]!)
      } catch {
        throw new InvHttpError(404, 'رابط التوقيع غير صالح أو غير موجود.')
      }
      const input = parseEsignSubmitBody(await readLargeJsonFromReq(req, ESIGN_MAX_JSON_BYTES))
      const clientIp = ctx.clientIp ?? extractClientIpFromReq(req)
      const result = await esignService.submitPublicEsign(token, input, clientIp)
      send(200, result)
      return true
    }

    const sessionMatch = reqPath.match(/^\/api\/inventory\/public\/esign\/([^/]+)$/)
    if (sessionMatch && method === 'GET') {
      let token: string
      try {
        token = decodeURIComponent(sessionMatch[1]!)
      } catch {
        send(200, { status: 'not_found' })
        return true
      }
      const session = await esignService.getPublicEsignSession(token)
      send(200, session)
      return true
    }

    send(404, { message: 'رابط التوقيع المطلوب غير موجود.' })
    return true
  } catch (error) {
    if (error instanceof InvHttpError) {
      send(error.status, { message: error.message })
      return true
    }
    throw error
  }
}

