import type { Pool, PoolClient } from 'pg'
import { withActor, type TrustedSession } from '../../data/session.ts'
import { resolveInventoryUser, type InvUserProfile } from './permissions.ts'

export class InvHttpError extends Error {
  readonly status: number

  constructor(status: number, message: string) {
    super(message)
    this.name = 'InvHttpError'
    this.status = status
  }
}

export interface InvYearRow {
  id: string
  year_number: number
  is_closed: boolean
  closed_at: string | null
  closed_by: string | null
  created_at: string
}

export interface InvCategoryRow {
  id: string
  code: string
  name_ar: string
  sort_order: number
  created_at: string
}

export interface InvBootstrapCounts {
  itemsCount: number
  pendingApprovalCount: number
  awaitingReceiptCount: number
  completedCount: number
  surveysCount: number
}

export interface InvBootstrapData {
  user: InvUserProfile
  years: InvYearRow[]
  activeYear: InvYearRow | null
  categories: InvCategoryRow[]
  counts: InvBootstrapCounts
}

export interface InvHealthData {
  status: 'ok'
  module: 'inv'
  yearsCount: number
  categoriesCount: number
  timestamp: string
}

export interface InvItemDto {
  id: string
  yearId: string
  yearNumber: number
  categoryId: string
  categoryCode: string
  categoryNameAr: string
  itemCode: string | null
  nameAr: string
  subGroup: string | null
  unit: string
  openingBalance: number
  suppliedQty: number
  dispensedQty: number
  adjustmentQty: number
  totalQty: number
  remainingQty: number
  isLowStock: boolean
  notes: string | null
  sortOrder: number
  isActive: boolean
  createdAt: string
  updatedAt: string
}

export interface InvItemsListResponse {
  year: InvYearRow | null
  items: InvItemDto[]
  totalCount: number
  filteredCount: number
}

export interface InvStockAdjustmentDto {
  id: string
  yearId: string
  itemId: string
  deltaQty: number
  reason: string
  createdBy: string | null
  createdAt: string
}

export interface InvCreateItemInput {
  yearNumber: number
  categoryCode: string
  itemCode: string | null
  nameAr: string
  subGroup: string | null
  unit: string
  openingBalance: number
  suppliedQty: number
  dispensedQty: number
  adjustmentQty: number
  notes: string | null
  sortOrder?: number
}

export interface InvUpdateItemInput {
  categoryCode?: string
  itemCode?: string | null
  nameAr?: string
  subGroup?: string | null
  unit?: string
  openingBalance?: number
  suppliedQty?: number
  dispensedQty?: number
  adjustmentQty?: number
  notes?: string | null
  sortOrder?: number
}

export interface InvAdjustItemInput {
  deltaQty: number
  reason: string
}

interface RawInvItemRow {
  id: string
  year_id: string
  year_number: number
  category_id: string
  category_code: string
  category_name_ar: string
  item_code: string | null
  name_ar: string
  sub_group: string | null
  unit: string
  opening_balance: string | number
  supplied_qty: string | number
  dispensed_qty: string | number
  adjustment_qty: string | number
  notes: string | null
  sort_order: number
  is_active: boolean
  created_at: Date | string
  updated_at: Date | string
}

const VALID_CATEGORY_CODES = new Set([
  'quran',
  'maintenance',
  'care',
  'fragrance',
  'shattaf',
  'assets',
])

const VALID_SUB_GROUPS = new Set(['electrical', 'plumbing'])

const LOW_STOCK_THRESHOLD = 10

function toIsoString(value: Date | string | null | undefined): string {
  if (value instanceof Date) return value.toISOString()
  if (typeof value === 'string') return value
  return new Date().toISOString()
}

function toNullableIsoString(value: Date | string | null | undefined): string | null {
  if (value == null) return null
  return value instanceof Date ? value.toISOString() : String(value)
}

function toNumber(value: string | number | null | undefined): number {
  const n = typeof value === 'number' ? value : Number(value ?? 0)
  return Number.isFinite(n) ? Number(n.toFixed(2)) : 0
}

function mapItemRow(row: RawInvItemRow): InvItemDto {
  const openingBalance = toNumber(row.opening_balance)
  const suppliedQty = toNumber(row.supplied_qty)
  const dispensedQty = toNumber(row.dispensed_qty)
  const adjustmentQty = toNumber(row.adjustment_qty)
  const totalQty = Number((openingBalance + suppliedQty).toFixed(2))
  const remainingQty = Number((openingBalance + suppliedQty - dispensedQty + adjustmentQty).toFixed(2))
  const isLowStock = row.category_code !== 'assets' && remainingQty < LOW_STOCK_THRESHOLD

  return {
    id: row.id,
    yearId: row.year_id,
    yearNumber: Number(row.year_number),
    categoryId: row.category_id,
    categoryCode: row.category_code,
    categoryNameAr: row.category_name_ar,
    itemCode: row.item_code,
    nameAr: row.name_ar,
    subGroup: row.sub_group,
    unit: row.unit,
    openingBalance,
    suppliedQty,
    dispensedQty,
    adjustmentQty,
    totalQty,
    remainingQty,
    isLowStock,
    notes: row.notes,
    sortOrder: Number(row.sort_order),
    isActive: Boolean(row.is_active),
    createdAt: toIsoString(row.created_at),
    updatedAt: toIsoString(row.updated_at),
  }
}

function assertCanEdit(user: InvUserProfile): void {
  if (!user.permissions.canEditInventory) {
    throw new InvHttpError(403, 'ليست لديك صلاحية تعديل أصناف لوحة الجرد.')
  }
}

function assertYearOpen(isClosed: boolean, yearNumber: number): void {
  if (isClosed) {
    throw new InvHttpError(409, `السنة المالية ${yearNumber} مغلقة للقراءة فقط ولا يمكن تعديلها.`)
  }
}

async function writeAuditLog(
  client: PoolClient,
  actor: InvUserProfile,
  entityType: string,
  entityId: string,
  action: string,
  details: Record<string, unknown>,
): Promise<void> {
  await client.query(
    `
    INSERT INTO app.inv_audit_logs (entity_type, entity_id, action, actor_id, actor_name, actor_role, details)
    VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)
    `,
    [entityType, entityId, action, actor.id, actor.fullName, actor.invRole, JSON.stringify(details)],
  )
}

async function fetchItemById(client: PoolClient, id: string): Promise<RawInvItemRow | null> {
  const res = await client.query<RawInvItemRow>(
    `
    SELECT
      i.id,
      i.year_id,
      y.year_number,
      i.category_id,
      c.code AS category_code,
      c.name_ar AS category_name_ar,
      i.item_code,
      i.name_ar,
      i.sub_group,
      i.unit,
      i.opening_balance,
      i.supplied_qty,
      i.dispensed_qty,
      i.adjustment_qty,
      i.notes,
      i.sort_order,
      i.is_active,
      i.created_at,
      i.updated_at
    FROM app.inv_items i
    JOIN app.inv_years y ON y.id = i.year_id
    JOIN app.inv_categories c ON c.id = i.category_id
    WHERE i.id = $1 AND i.deleted_at IS NULL
    `,
    [id],
  )
  return res.rows[0] ?? null
}

function normalizeOptionalText(value: string | null | undefined, maxLen: number): string | null {
  if (value === undefined || value === null) return null
  const trimmed = value.trim()
  if (!trimmed) return null
  if (trimmed.length > maxLen) {
    throw new InvHttpError(400, `النص يتجاوز الحد الأقصى المسموح (${maxLen} حرفاً).`)
  }
  return trimmed
}

function assertCategoryCode(code: string): string {
  const clean = code.trim()
  if (!VALID_CATEGORY_CODES.has(clean)) {
    throw new InvHttpError(400, 'تصنيف المخزون غير صالح.')
  }
  return clean
}

function normalizeSubGroup(categoryCode: string, subGroup: string | null | undefined): string | null {
  if (categoryCode !== 'maintenance') return null
  if (subGroup === undefined || subGroup === null || subGroup.trim() === '') return null
  const clean = subGroup.trim()
  if (!VALID_SUB_GROUPS.has(clean)) {
    throw new InvHttpError(400, 'التصنيف الفرعي للصيانة يجب أن يكون كهرباء أو سباكة.')
  }
  return clean
}

function mapPgError(error: unknown): never {
  if (error instanceof InvHttpError) throw error
  const code = error && typeof error === 'object' && 'code' in error ? String(error.code) : ''
  if (code === '23505') {
    throw new InvHttpError(409, 'رمز الصنف مستخدم مسبقاً في هذه السنة المالية.')
  }
  if (code === '22P02') {
    throw new InvHttpError(400, 'صيغة المعرّف أو القيمة المدخلة غير صالحة.')
  }
  if (code === '23514' || code === '23503') {
    throw new InvHttpError(400, 'تحقق من صحة البيانات والأرقام المدخلة.')
  }
  throw error
}

export class InventoryService {
  private readonly pool: Pool

  constructor(pool: Pool) {
    this.pool = pool
  }

  async getHealth(session: TrustedSession): Promise<InvHealthData> {
    return withActor(this.pool, session, async (client) => {
      const result = await client.query<{
        years_count: number
        categories_count: number
      }>(`
        SELECT
          (SELECT COUNT(*)::int FROM app.inv_years) AS years_count,
          (SELECT COUNT(*)::int FROM app.inv_categories) AS categories_count
      `)
      const row = result.rows[0]
      return {
        status: 'ok',
        module: 'inv',
        yearsCount: Number(row?.years_count ?? 0),
        categoriesCount: Number(row?.categories_count ?? 0),
        timestamp: new Date().toISOString(),
      }
    })
  }

  async getMe(session: TrustedSession, fallbackDisplayName?: string): Promise<InvUserProfile> {
    return withActor(this.pool, session, (client) =>
      resolveInventoryUser(client, session.userId, fallbackDisplayName),
    )
  }

  async getBootstrap(
    session: TrustedSession,
    options: { yearNumber?: number; fallbackDisplayName?: string } = {},
  ): Promise<InvBootstrapData> {
    return withActor(this.pool, session, async (client) => {
      const user = await resolveInventoryUser(client, session.userId, options.fallbackDisplayName)

      const yearsResult = await client.query<{
        id: string
        year_number: number
        is_closed: boolean
        closed_at: Date | string | null
        closed_by: string | null
        created_at: Date | string
      }>(`
        SELECT id, year_number, is_closed, closed_at, closed_by, created_at
        FROM app.inv_years
        ORDER BY year_number DESC
      `)

      const years: InvYearRow[] = yearsResult.rows.map((r) => ({
        id: r.id,
        year_number: Number(r.year_number),
        is_closed: Boolean(r.is_closed),
        closed_at: toNullableIsoString(r.closed_at),
        closed_by: r.closed_by,
        created_at: toIsoString(r.created_at),
      }))

      const activeYear =
        (options.yearNumber !== undefined
          ? years.find((y) => y.year_number === options.yearNumber)
          : undefined)
        ?? years.find((y) => !y.is_closed)
        ?? years.find((y) => y.year_number === 2026)
        ?? years[0]
        ?? null

      const categoriesResult = await client.query<{
        id: string
        code: string
        name_ar: string
        sort_order: number
        created_at: Date | string
      }>(`
        SELECT id, code, name_ar, sort_order, created_at
        FROM app.inv_categories
        ORDER BY sort_order ASC, created_at ASC
      `)

      const categories: InvCategoryRow[] = categoriesResult.rows.map((r) => ({
        id: r.id,
        code: r.code,
        name_ar: r.name_ar,
        sort_order: Number(r.sort_order),
        created_at: toIsoString(r.created_at),
      }))

      let counts: InvBootstrapCounts = {
        itemsCount: 0,
        pendingApprovalCount: 0,
        awaitingReceiptCount: 0,
        completedCount: 0,
        surveysCount: 0,
      }

      if (activeYear) {
        const countsResult = await client.query<{
          items_count: number
          pending_approval_count: number
          awaiting_receipt_count: number
          completed_count: number
          surveys_count: number
        }>(
          `
          SELECT
            (
              SELECT COUNT(*)::int
              FROM app.inv_items
              WHERE year_id = $1 AND deleted_at IS NULL AND is_active = true
            ) AS items_count,
            (
              SELECT COUNT(*)::int
              FROM app.inv_operations
              WHERE year_id = $1 AND deleted_at IS NULL
                AND status IN ('pending_approval', 'pending_edit_approval')
            ) AS pending_approval_count,
            (
              SELECT COUNT(*)::int
              FROM app.inv_operations
              WHERE year_id = $1 AND deleted_at IS NULL
                AND status = 'awaiting_receipt'
            ) AS awaiting_receipt_count,
            (
              SELECT COUNT(*)::int
              FROM app.inv_operations
              WHERE year_id = $1 AND deleted_at IS NULL
                AND status = 'completed'
            ) AS completed_count,
            (
              SELECT COUNT(*)::int
              FROM app.inv_surveys
              WHERE year_id = $1 AND deleted_at IS NULL
            ) AS surveys_count
          `,
          [activeYear.id],
        )

        const c = countsResult.rows[0]
        counts = {
          itemsCount: Number(c?.items_count ?? 0),
          pendingApprovalCount: Number(c?.pending_approval_count ?? 0),
          awaitingReceiptCount: Number(c?.awaiting_receipt_count ?? 0),
          completedCount: Number(c?.completed_count ?? 0),
          surveysCount: Number(c?.surveys_count ?? 0),
        }
      }

      return {
        user,
        years,
        activeYear,
        categories,
        counts,
      }
    })
  }

  async listItems(
    session: TrustedSession,
    options: {
      yearNumber?: number
      categoryCode?: string
      subGroup?: string
      search?: string
      fallbackDisplayName?: string
    } = {},
  ): Promise<InvItemsListResponse> {
    return withActor(this.pool, session, async (client) => {
      await resolveInventoryUser(client, session.userId, options.fallbackDisplayName)

      const yearsResult = await client.query<{
        id: string
        year_number: number
        is_closed: boolean
        closed_at: Date | string | null
        closed_by: string | null
        created_at: Date | string
      }>(`
        SELECT id, year_number, is_closed, closed_at, closed_by, created_at
        FROM app.inv_years
        ORDER BY year_number DESC
      `)

      const years: InvYearRow[] = yearsResult.rows.map((r) => ({
        id: r.id,
        year_number: Number(r.year_number),
        is_closed: Boolean(r.is_closed),
        closed_at: toNullableIsoString(r.closed_at),
        closed_by: r.closed_by,
        created_at: toIsoString(r.created_at),
      }))

      const activeYear =
        (options.yearNumber !== undefined
          ? years.find((y) => y.year_number === options.yearNumber)
          : undefined)
        ?? years.find((y) => y.year_number === 2026)
        ?? years.find((y) => !y.is_closed)
        ?? years[0]
        ?? null

      if (!activeYear) {
        return { year: null, items: [], totalCount: 0, filteredCount: 0 }
      }

      const totalRes = await client.query<{ total: number }>(
        `
        SELECT COUNT(*)::int AS total
        FROM app.inv_items
        WHERE year_id = $1 AND deleted_at IS NULL AND is_active = true
        `,
        [activeYear.id],
      )
      const totalCount = Number(totalRes.rows[0]?.total ?? 0)

      const params: unknown[] = [activeYear.id]
      const conditions: string[] = ['i.year_id = $1', 'i.deleted_at IS NULL', 'i.is_active = true']

      const categoryClean = options.categoryCode?.trim()
      if (categoryClean && categoryClean !== 'all') {
        params.push(categoryClean)
        conditions.push(`c.code = $${params.length}`)
      }

      const subGroupClean = options.subGroup?.trim()
      if (subGroupClean && subGroupClean !== 'all') {
        params.push(subGroupClean)
        conditions.push(`i.sub_group = $${params.length}`)
      }

      const searchClean = options.search?.trim()
      if (searchClean) {
        params.push(`%${searchClean}%`)
        const idx = params.length
        conditions.push(`(i.name_ar ILIKE $${idx} OR COALESCE(i.item_code, '') ILIKE $${idx})`)
      }

      const itemsRes = await client.query<RawInvItemRow>(
        `
        SELECT
          i.id,
          i.year_id,
          y.year_number,
          i.category_id,
          c.code AS category_code,
          c.name_ar AS category_name_ar,
          i.item_code,
          i.name_ar,
          i.sub_group,
          i.unit,
          i.opening_balance,
          i.supplied_qty,
          i.dispensed_qty,
          i.adjustment_qty,
          i.notes,
          i.sort_order,
          i.is_active,
          i.created_at,
          i.updated_at
        FROM app.inv_items i
        JOIN app.inv_years y ON y.id = i.year_id
        JOIN app.inv_categories c ON c.id = i.category_id
        WHERE ${conditions.join(' AND ')}
        ORDER BY c.sort_order ASC, i.sort_order ASC, i.created_at ASC, i.name_ar ASC
        `,
        params,
      )

      const items = itemsRes.rows.map(mapItemRow)
      return {
        year: activeYear,
        items,
        totalCount,
        filteredCount: items.length,
      }
    })
  }

  async createItem(
    session: TrustedSession,
    input: InvCreateItemInput,
    fallbackDisplayName?: string,
  ): Promise<InvItemDto> {
    try {
      return await withActor(this.pool, session, async (client) => {
        const actor = await resolveInventoryUser(client, session.userId, fallbackDisplayName)
        assertCanEdit(actor)

        const categoryCode = assertCategoryCode(input.categoryCode)
        const subGroup = normalizeSubGroup(categoryCode, input.subGroup)
        const itemCode = normalizeOptionalText(input.itemCode, 64)
        const notes = normalizeOptionalText(input.notes, 1000)

        const yearRes = await client.query<{ id: string; year_number: number; is_closed: boolean }>(
          'SELECT id, year_number, is_closed FROM app.inv_years WHERE year_number = $1',
          [input.yearNumber],
        )
        const yearRow = yearRes.rows[0]
        if (!yearRow) {
          throw new InvHttpError(404, `السنة المالية ${input.yearNumber} غير موجودة.`)
        }
        assertYearOpen(Boolean(yearRow.is_closed), Number(yearRow.year_number))

        const catRes = await client.query<{ id: string }>(
          'SELECT id FROM app.inv_categories WHERE code = $1',
          [categoryCode],
        )
        const catRow = catRes.rows[0]
        if (!catRow) {
          throw new InvHttpError(404, 'تصنيف المخزون غير موجود.')
        }

        let sortOrder = input.sortOrder
        if (sortOrder === undefined) {
          const maxSortRes = await client.query<{ max_sort: number }>(
            `
            SELECT COALESCE(MAX(sort_order), 0)::int AS max_sort
            FROM app.inv_items
            WHERE year_id = $1 AND category_id = $2 AND deleted_at IS NULL
            `,
            [yearRow.id, catRow.id],
          )
          sortOrder = Number(maxSortRes.rows[0]?.max_sort ?? 0) + 1
        }

        const insertRes = await client.query<{ id: string }>(
          `
          INSERT INTO app.inv_items (
            year_id,
            category_id,
            item_code,
            name_ar,
            sub_group,
            unit,
            opening_balance,
            supplied_qty,
            dispensed_qty,
            adjustment_qty,
            notes,
            sort_order,
            is_active
          )
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, true)
          RETURNING id
          `,
          [
            yearRow.id,
            catRow.id,
            itemCode,
            input.nameAr,
            subGroup,
            input.unit,
            input.openingBalance,
            input.suppliedQty,
            input.dispensedQty,
            input.adjustmentQty,
            notes,
            sortOrder,
          ],
        )

        const newId = insertRes.rows[0]!.id
        const fullRow = await fetchItemById(client, newId)
        if (!fullRow) {
          throw new InvHttpError(500, 'تعذّر استرجاع الصنف بعد إضافته.')
        }

        const dto = mapItemRow(fullRow)
        await writeAuditLog(client, actor, 'inv_item', newId, 'create', {
          yearNumber: dto.yearNumber,
          categoryCode: dto.categoryCode,
          itemCode: dto.itemCode,
          nameAr: dto.nameAr,
          unit: dto.unit,
          openingBalance: dto.openingBalance,
          suppliedQty: dto.suppliedQty,
          dispensedQty: dto.dispensedQty,
          adjustmentQty: dto.adjustmentQty,
        })

        return dto
      })
    } catch (error) {
      mapPgError(error)
    }
  }

  async updateItem(
    session: TrustedSession,
    itemId: string,
    input: InvUpdateItemInput,
    fallbackDisplayName?: string,
  ): Promise<InvItemDto> {
    try {
      return await withActor(this.pool, session, async (client) => {
        const actor = await resolveInventoryUser(client, session.userId, fallbackDisplayName)
        assertCanEdit(actor)

        const existing = await fetchItemById(client, itemId)
        if (!existing) {
          throw new InvHttpError(404, 'الصنف المطلوب غير موجود أو محذوف.')
        }

        const yearRes = await client.query<{ is_closed: boolean; year_number: number }>(
          'SELECT is_closed, year_number FROM app.inv_years WHERE id = $1',
          [existing.year_id],
        )
        const yearRow = yearRes.rows[0]
        if (!yearRow) {
          throw new InvHttpError(404, 'السنة المالية للصنف غير موجودة.')
        }
        assertYearOpen(Boolean(yearRow.is_closed), Number(yearRow.year_number))

        const nextCategoryCode = input.categoryCode !== undefined
          ? assertCategoryCode(input.categoryCode)
          : existing.category_code

        let nextCategoryId = existing.category_id
        if (nextCategoryCode !== existing.category_code) {
          const catRes = await client.query<{ id: string }>(
            'SELECT id FROM app.inv_categories WHERE code = $1',
            [nextCategoryCode],
          )
          const catRow = catRes.rows[0]
          if (!catRow) throw new InvHttpError(404, 'تصنيف المخزون غير موجود.')
          nextCategoryId = catRow.id
        }

        const nextSubGroup = input.subGroup !== undefined
          ? normalizeSubGroup(nextCategoryCode, input.subGroup)
          : normalizeSubGroup(nextCategoryCode, existing.sub_group)

        const nextItemCode = input.itemCode !== undefined
          ? normalizeOptionalText(input.itemCode, 64)
          : existing.item_code

        const nextNameAr = input.nameAr !== undefined ? input.nameAr : existing.name_ar
        const nextUnit = input.unit !== undefined ? input.unit : existing.unit
        const nextOpening = input.openingBalance !== undefined ? input.openingBalance : toNumber(existing.opening_balance)
        const nextSupplied = input.suppliedQty !== undefined ? input.suppliedQty : toNumber(existing.supplied_qty)
        const nextDispensed = input.dispensedQty !== undefined ? input.dispensedQty : toNumber(existing.dispensed_qty)
        const nextAdjustment = input.adjustmentQty !== undefined ? input.adjustmentQty : toNumber(existing.adjustment_qty)
        const nextNotes = input.notes !== undefined
          ? normalizeOptionalText(input.notes, 1000)
          : existing.notes
        const nextSortOrder = input.sortOrder !== undefined ? input.sortOrder : Number(existing.sort_order)

        await client.query(
          `
          UPDATE app.inv_items
          SET
            category_id = $2,
            item_code = $3,
            name_ar = $4,
            sub_group = $5,
            unit = $6,
            opening_balance = $7,
            supplied_qty = $8,
            dispensed_qty = $9,
            adjustment_qty = $10,
            notes = $11,
            sort_order = $12
          WHERE id = $1 AND deleted_at IS NULL
          `,
          [
            itemId,
            nextCategoryId,
            nextItemCode,
            nextNameAr,
            nextSubGroup,
            nextUnit,
            nextOpening,
            nextSupplied,
            nextDispensed,
            nextAdjustment,
            nextNotes,
            nextSortOrder,
          ],
        )

        const updatedRow = await fetchItemById(client, itemId)
        if (!updatedRow) {
          throw new InvHttpError(404, 'تعذّر العثور على الصنف بعد التحديث.')
        }

        const beforeDto = mapItemRow(existing)
        const afterDto = mapItemRow(updatedRow)

        await writeAuditLog(client, actor, 'inv_item', itemId, 'update', {
          before: {
            categoryCode: beforeDto.categoryCode,
            itemCode: beforeDto.itemCode,
            nameAr: beforeDto.nameAr,
            subGroup: beforeDto.subGroup,
            unit: beforeDto.unit,
            openingBalance: beforeDto.openingBalance,
            suppliedQty: beforeDto.suppliedQty,
            dispensedQty: beforeDto.dispensedQty,
            adjustmentQty: beforeDto.adjustmentQty,
            notes: beforeDto.notes,
          },
          after: {
            categoryCode: afterDto.categoryCode,
            itemCode: afterDto.itemCode,
            nameAr: afterDto.nameAr,
            subGroup: afterDto.subGroup,
            unit: afterDto.unit,
            openingBalance: afterDto.openingBalance,
            suppliedQty: afterDto.suppliedQty,
            dispensedQty: afterDto.dispensedQty,
            adjustmentQty: afterDto.adjustmentQty,
            notes: afterDto.notes,
          },
        })

        return afterDto
      })
    } catch (error) {
      mapPgError(error)
    }
  }

  async adjustItem(
    session: TrustedSession,
    itemId: string,
    input: InvAdjustItemInput,
    fallbackDisplayName?: string,
  ): Promise<{ item: InvItemDto; adjustment: InvStockAdjustmentDto }> {
    try {
      return await withActor(this.pool, session, async (client) => {
        const actor = await resolveInventoryUser(client, session.userId, fallbackDisplayName)
        assertCanEdit(actor)

        const existing = await fetchItemById(client, itemId)
        if (!existing) {
          throw new InvHttpError(404, 'الصنف المطلوب غير موجود أو محذوف.')
        }

        const yearRes = await client.query<{ is_closed: boolean; year_number: number }>(
          'SELECT is_closed, year_number FROM app.inv_years WHERE id = $1',
          [existing.year_id],
        )
        const yearRow = yearRes.rows[0]
        if (!yearRow) {
          throw new InvHttpError(404, 'السنة المالية للصنف غير موجودة.')
        }
        assertYearOpen(Boolean(yearRow.is_closed), Number(yearRow.year_number))

        const adjRes = await client.query<{
          id: string
          year_id: string
          item_id: string
          delta_qty: string | number
          reason: string
          created_by: string | null
          created_at: Date | string
        }>(
          `
          INSERT INTO app.inv_stock_adjustments (year_id, item_id, delta_qty, reason, created_by)
          VALUES ($1, $2, $3, $4, $5)
          RETURNING id, year_id, item_id, delta_qty, reason, created_by, created_at
          `,
          [existing.year_id, itemId, input.deltaQty, input.reason, actor.id],
        )

        await client.query(
          `
          UPDATE app.inv_items
          SET adjustment_qty = adjustment_qty + $2
          WHERE id = $1 AND deleted_at IS NULL
          `,
          [itemId, input.deltaQty],
        )

        const updatedRow = await fetchItemById(client, itemId)
        if (!updatedRow) {
          throw new InvHttpError(500, 'تعذّر استرجاع الصنف بعد تسجيل التسوية.')
        }

        const adjRow = adjRes.rows[0]!
        const itemDto = mapItemRow(updatedRow)
        const adjustmentDto: InvStockAdjustmentDto = {
          id: adjRow.id,
          yearId: adjRow.year_id,
          itemId: adjRow.item_id,
          deltaQty: toNumber(adjRow.delta_qty),
          reason: adjRow.reason,
          createdBy: adjRow.created_by,
          createdAt: toIsoString(adjRow.created_at),
        }

        await writeAuditLog(client, actor, 'inv_item', itemId, 'adjust', {
          itemCode: itemDto.itemCode,
          nameAr: itemDto.nameAr,
          adjustmentId: adjustmentDto.id,
          deltaQty: adjustmentDto.deltaQty,
          reason: adjustmentDto.reason,
          previousAdjustmentQty: toNumber(existing.adjustment_qty),
          newAdjustmentQty: itemDto.adjustmentQty,
          newRemainingQty: itemDto.remainingQty,
        })

        return { item: itemDto, adjustment: adjustmentDto }
      })
    } catch (error) {
      mapPgError(error)
    }
  }

  async archiveItem(
    session: TrustedSession,
    itemId: string,
    fallbackDisplayName?: string,
  ): Promise<{ id: string; archived: true }> {
    try {
      return await withActor(this.pool, session, async (client) => {
        const actor = await resolveInventoryUser(client, session.userId, fallbackDisplayName)
        assertCanEdit(actor)

        const existing = await fetchItemById(client, itemId)
        if (!existing) {
          throw new InvHttpError(404, 'الصنف المطلوب غير موجود أو محذوف مسبقاً.')
        }

        const yearRes = await client.query<{ is_closed: boolean; year_number: number }>(
          'SELECT is_closed, year_number FROM app.inv_years WHERE id = $1',
          [existing.year_id],
        )
        const yearRow = yearRes.rows[0]
        if (!yearRow) {
          throw new InvHttpError(404, 'السنة المالية للصنف غير موجودة.')
        }
        assertYearOpen(Boolean(yearRow.is_closed), Number(yearRow.year_number))

        await client.query(
          `
          UPDATE app.inv_items
          SET deleted_at = NOW(), deleted_by = $2, is_active = false
          WHERE id = $1 AND deleted_at IS NULL
          `,
          [itemId, actor.id],
        )

        await writeAuditLog(client, actor, 'inv_item', itemId, 'archive', {
          itemCode: existing.item_code,
          nameAr: existing.name_ar,
          yearNumber: Number(existing.year_number),
          categoryCode: existing.category_code,
        })

        return { id: itemId, archived: true }
      })
    } catch (error) {
      mapPgError(error)
    }
  }
}
