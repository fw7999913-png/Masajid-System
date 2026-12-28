import type { Pool } from 'pg'
import type { AuthenticatedSessionUser } from '../../auth/sessions.ts'
import { ValidationError } from '../../contracts/validation.ts'
import type { TrustedSession } from '../../data/session.ts'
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
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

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
    throw new InvHttpError(400, 'معرّف الصنف غير صالح.')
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
