import type { Pool, PoolClient } from 'pg'
import { withActor, type TrustedSession } from '../../data/session.ts'
import {
  buildRolledOverItem,
  computeClosingBalance,
  computeHistorySummary,
  evaluateYearCloseReadiness,
  filterHistoryOperations,
  type InvClosePreviewOpenOpDto,
  type InvHistoryFilters,
  type InvHistorySummaryDto,
  type InvHistorySurveySummaryDto,
  type InvRolloverItemSource,
  type InvYearClosePreviewDto,
} from '../../../src/features/inv/domain/yearArchive.ts'
import {
  hydrateOperations,
  OPERATION_SELECT_SQL,
  type InvDispenseScope,
  type InvOperationDto,
  type InvOperationStatus,
  type InvOpType,
  type RawOperationRow,
} from './operationsService.ts'
import { resolveInventoryUser, type InvUserProfile } from './permissions.ts'
import { InvHttpError, type InvYearRow } from './service.ts'

export interface InvHistoryOperationDto extends InvOperationDto {
  survey: InvHistorySurveySummaryDto | null
}

export interface InvHistoryResponseDto {
  year: InvYearRow | null
  operations: InvHistoryOperationDto[]
  totalCount: number
  filteredCount: number
  summary: InvHistorySummaryDto
}

export interface InvAuditLogItemDto {
  id: string
  entityType: string
  entityId: string
  action: string
  actorId: string | null
  actorName: string | null
  actorRole: string | null
  details: Record<string, unknown>
  createdAt: string
}

export interface InvAuditLogsResponseDto {
  year: InvYearRow | null
  logs: InvAuditLogItemDto[]
  totalCount: number
}

export interface InvYearSummaryItemDto {
  id: string
  year: number
  isClosed: boolean
  closedAt: string | null
  closedBy: string | null
  closedByName: string | null
  createdAt: string
  itemsCount: number
  activeItemsCount: number
  completedOpsCount: number
  openOpsCount: number
  surveysCount: number
}

export interface InvYearsListResponseDto {
  years: InvYearSummaryItemDto[]
}

export interface InvCloseRolloverResponseDto {
  closedYear: InvYearRow
  nextYear: InvYearRow
  rolledOverItemsCount: number
  skippedExistingCount: number
  totalClosingBalance: number
  refreshBootstrap: true
}

interface RawYearRow {
  id: string
  year_number: number
  is_closed: boolean
  closed_at: Date | string | null
  closed_by: string | null
  created_at: Date | string
}

interface RawSurveySummaryRow {
  id: string
  operation_id: string
  submission_source: string
  initiatives: unknown
  answers: Record<string, unknown> | null
  suggestions: string | null
  admin_message: string | null
  news_channel: string | null
  respondent_name: string | null
  respondent_phone: string | null
  created_at: Date | string
}

interface RawAuditLogRow {
  id: string
  entity_type: string
  entity_id: string
  action: string
  actor_id: string | null
  actor_name: string | null
  actor_role: string | null
  details: Record<string, unknown> | null
  created_at: Date | string
}

interface RawYearSummaryRow {
  id: string
  year_number: number
  is_closed: boolean
  closed_at: Date | string | null
  closed_by: string | null
  closed_by_name: string | null
  created_at: Date | string
  items_count: number
  active_items_count: number
  completed_ops_count: number
  open_ops_count: number
  surveys_count: number
}

interface RawRolloverItemRow {
  id: string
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
}

interface RawOpenOpRow {
  id: string
  operation_code: string
  op_type: string
  dispense_scope: string | null
  status: string
  mosque_name: string | null
  operation_date: Date | string | null
  created_at: Date | string
}

function toIsoString(value: Date | string | null | undefined): string {
  if (value instanceof Date) return value.toISOString()
  if (typeof value === 'string') return value
  return new Date().toISOString()
}

function toNullableIsoString(value: Date | string | null | undefined): string | null {
  if (value == null) return null
  return value instanceof Date ? value.toISOString() : String(value)
}

function toIsoDateOnly(value: Date | string | null | undefined): string | null {
  if (value == null) return null
  if (value instanceof Date) return value.toISOString().slice(0, 10)
  const str = String(value).trim()
  return str.length >= 10 ? str.slice(0, 10) : str || null
}

function toNumber(value: string | number | null | undefined): number {
  const n = typeof value === 'number' ? value : Number(value ?? 0)
  return Number.isFinite(n) ? Number(n.toFixed(2)) : 0
}

function mapYearRow(r: RawYearRow): InvYearRow {
  return {
    id: r.id,
    year_number: Number(r.year_number),
    is_closed: Boolean(r.is_closed),
    closed_at: toNullableIsoString(r.closed_at),
    closed_by: r.closed_by,
    created_at: toIsoString(r.created_at),
  }
}

function assertCanManageYears(user: InvUserProfile): void {
  if (!user.permissions.canManageYears) {
    throw new InvHttpError(403, 'صلاحية إغلاق السنة المالية والترحيل مقتصرة على المدير وأصحاب الصلاحيات الكاملة فقط.')
  }
}

async function resolveTargetYear(client: PoolClient, yearNumber?: number): Promise<InvYearRow | null> {
  const res = await client.query<RawYearRow>(
    `
    SELECT id, year_number, is_closed, closed_at, closed_by, created_at
    FROM app.inv_years
    ORDER BY year_number DESC
    `,
  )
  const years = res.rows.map(mapYearRow)
  if (yearNumber !== undefined) {
    return years.find((y) => y.year_number === yearNumber) ?? null
  }
  return (
    years.find((y) => !y.is_closed)
    ?? years.find((y) => y.year_number === 2026)
    ?? years[0]
    ?? null
  )
}

function normalizeNameKey(categoryId: string, nameAr: string): string {
  return `${categoryId}::${nameAr.trim().toLowerCase()}`
}

export class InvHistoryYearsService {
  private readonly pool: Pool

  constructor(pool: Pool) {
    this.pool = pool
  }

  /**
   * GET /api/inventory/history
   * Returns filtered operations for the selected fiscal year with items, attachments,
   * esign summary, survey summary, decision trail, and live KPI summary.
   */
  async getHistory(
    session: TrustedSession,
    options: {
      yearNumber?: number
      filters?: InvHistoryFilters
      fallbackDisplayName?: string
    } = {},
  ): Promise<InvHistoryResponseDto> {
    return withActor(this.pool, session, async (client) => {
      await resolveInventoryUser(client, session.userId, options.fallbackDisplayName)

      const targetYear = await resolveTargetYear(client, options.yearNumber)
      if (!targetYear) {
        return {
          year: null,
          operations: [],
          totalCount: 0,
          filteredCount: 0,
          summary: computeHistorySummary([]),
        }
      }

      const opRes = await client.query<RawOperationRow>(
        `
        ${OPERATION_SELECT_SQL}
        WHERE o.year_id = $1
          AND o.deleted_at IS NULL
        ORDER BY COALESCE(o.operation_date, o.created_at::date) DESC, o.created_at DESC, o.id DESC
        `,
        [targetYear.id],
      )

      const hydrated = await hydrateOperations(client, opRes.rows)
      const opIds = hydrated.map((op) => op.id)

      const surveyByOp = new Map<string, InvHistorySurveySummaryDto>()
      if (opIds.length > 0) {
        const surveyRes = await client.query<RawSurveySummaryRow>(
          `
          SELECT
            id,
            operation_id,
            submission_source,
            initiatives,
            answers,
            suggestions,
            admin_message,
            news_channel,
            respondent_name,
            respondent_phone,
            created_at
          FROM app.inv_surveys
          WHERE operation_id = ANY($1::uuid[])
            AND deleted_at IS NULL
          `,
          [opIds],
        )

        for (const s of surveyRes.rows) {
          const initiatives = Array.isArray(s.initiatives)
            ? s.initiatives.filter((v): v is string => typeof v === 'string')
            : []
          const answersCount =
            s.answers && typeof s.answers === 'object' ? Object.keys(s.answers).length : 0
          surveyByOp.set(s.operation_id, {
            id: s.id,
            submissionSource: s.submission_source,
            respondentName: s.respondent_name,
            respondentPhone: s.respondent_phone,
            initiatives,
            suggestions: s.suggestions,
            adminMessage: s.admin_message,
            newsChannel: s.news_channel,
            answersCount,
            createdAt: toIsoString(s.created_at),
          })
        }
      }

      const allOperations: InvHistoryOperationDto[] = hydrated.map((op) => ({
        ...op,
        survey: surveyByOp.get(op.id) ?? null,
      }))

      const filtered = filterHistoryOperations(allOperations, options.filters ?? {})
      const summary = computeHistorySummary(filtered)

      return {
        year: targetYear,
        operations: filtered,
        totalCount: allOperations.length,
        filteredCount: filtered.length,
        summary,
      }
    })
  }

  /**
   * GET /api/inventory/audit-logs
   * Returns chronological audit entries from app.inv_audit_logs filtered by year, action, search, and limit.
   */
  async listAuditLogs(
    session: TrustedSession,
    options: {
      yearNumber?: number
      action?: string
      search?: string
      limit?: number
      fallbackDisplayName?: string
    } = {},
  ): Promise<InvAuditLogsResponseDto> {
    return withActor(this.pool, session, async (client) => {
      await resolveInventoryUser(client, session.userId, options.fallbackDisplayName)

      const targetYear = await resolveTargetYear(client, options.yearNumber)
      const params: unknown[] = []
      const conditions: string[] = []

      if (targetYear) {
        params.push(targetYear.id)
        const yearIdIdx = params.length
        params.push(String(targetYear.year_number))
        const yearNumStrIdx = params.length
        conditions.push(`(
          l.details->>'yearNumber' = $${yearNumStrIdx}
          OR l.details->>'nextYear' = $${yearNumStrIdx}
          OR (l.entity_type = 'inv_year' AND l.entity_id = $${yearIdIdx}::text)
          OR (
            l.entity_type = 'inv_operation'
            AND EXISTS (
              SELECT 1 FROM app.inv_operations o
              WHERE o.id::text = l.entity_id AND o.year_id = $${yearIdIdx}
            )
          )
          OR (
            l.entity_type = 'inv_item'
            AND EXISTS (
              SELECT 1 FROM app.inv_items i
              WHERE i.id::text = l.entity_id AND i.year_id = $${yearIdIdx}
            )
          )
        )`)
      }

      if (options.action && options.action !== 'all' && options.action.trim()) {
        params.push(options.action.trim())
        conditions.push(`l.action = $${params.length}`)
      }

      if (options.search && options.search.trim()) {
        params.push(`%${options.search.trim()}%`)
        const searchIdx = params.length
        conditions.push(`(
          COALESCE(l.actor_name, u.display_name, '') ILIKE $${searchIdx}
          OR l.action ILIKE $${searchIdx}
          OR l.entity_type ILIKE $${searchIdx}
          OR l.entity_id ILIKE $${searchIdx}
          OR l.details::text ILIKE $${searchIdx}
        )`)
      }

      const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : ''
      const safeLimit = Math.min(Math.max(1, options.limit ?? 150), 300)
      params.push(safeLimit)
      const limitIdx = params.length

      const res = await client.query<RawAuditLogRow>(
        `
        SELECT
          l.id,
          l.entity_type,
          l.entity_id,
          l.action,
          l.actor_id,
          COALESCE(NULLIF(BTRIM(l.actor_name), ''), u.display_name, 'النظام') AS actor_name,
          l.actor_role,
          l.details,
          l.created_at
        FROM app.inv_audit_logs l
        LEFT JOIN app.users u ON u.id = l.actor_id
        ${whereSql}
        ORDER BY l.created_at DESC, l.id DESC
        LIMIT $${limitIdx}
        `,
        params,
      )

      const logs: InvAuditLogItemDto[] = res.rows.map((r) => ({
        id: r.id,
        entityType: r.entity_type,
        entityId: r.entity_id,
        action: r.action,
        actorId: r.actor_id,
        actorName: r.actor_name,
        actorRole: r.actor_role,
        details: r.details && typeof r.details === 'object' ? r.details : {},
        createdAt: toIsoString(r.created_at),
      }))

      return {
        year: targetYear,
        logs,
        totalCount: logs.length,
      }
    })
  }

  /**
   * GET /api/inventory/years
   * Returns all fiscal years with per-year KPI counts and closure metadata.
   */
  async listYears(
    session: TrustedSession,
    fallbackDisplayName?: string,
  ): Promise<InvYearsListResponseDto> {
    return withActor(this.pool, session, async (client) => {
      await resolveInventoryUser(client, session.userId, fallbackDisplayName)

      const res = await client.query<RawYearSummaryRow>(
        `
        SELECT
          y.id,
          y.year_number,
          y.is_closed,
          y.closed_at,
          y.closed_by,
          u.display_name AS closed_by_name,
          y.created_at,
          (
            SELECT COUNT(*)::int
            FROM app.inv_items i
            WHERE i.year_id = y.id AND i.deleted_at IS NULL
          ) AS items_count,
          (
            SELECT COUNT(*)::int
            FROM app.inv_items i
            WHERE i.year_id = y.id AND i.deleted_at IS NULL AND i.is_active = true
          ) AS active_items_count,
          (
            SELECT COUNT(*)::int
            FROM app.inv_operations o
            WHERE o.year_id = y.id AND o.deleted_at IS NULL AND o.status = 'completed'
          ) AS completed_ops_count,
          (
            SELECT COUNT(*)::int
            FROM app.inv_operations o
            WHERE o.year_id = y.id AND o.deleted_at IS NULL
              AND o.status IN ('pending_approval', 'pending_edit_approval', 'awaiting_receipt')
          ) AS open_ops_count,
          (
            SELECT COUNT(*)::int
            FROM app.inv_surveys s
            WHERE s.year_id = y.id AND s.deleted_at IS NULL
          ) AS surveys_count
        FROM app.inv_years y
        LEFT JOIN app.users u ON u.id = y.closed_by
        ORDER BY y.year_number DESC
        `,
      )

      const years: InvYearSummaryItemDto[] = res.rows.map((r) => ({
        id: r.id,
        year: Number(r.year_number),
        isClosed: Boolean(r.is_closed),
        closedAt: toNullableIsoString(r.closed_at),
        closedBy: r.closed_by,
        closedByName: r.closed_by_name,
        createdAt: toIsoString(r.created_at),
        itemsCount: Number(r.items_count ?? 0),
        activeItemsCount: Number(r.active_items_count ?? 0),
        completedOpsCount: Number(r.completed_ops_count ?? 0),
        openOpsCount: Number(r.open_ops_count ?? 0),
        surveysCount: Number(r.surveys_count ?? 0),
      }))

      return { years }
    })
  }

  /**
   * GET /api/inventory/years/:year/close-preview
   * Manager / full_access only. Computes readiness report before closing & rolling over.
   */
  async getYearClosePreview(
    session: TrustedSession,
    yearNumber: number,
    fallbackDisplayName?: string,
  ): Promise<InvYearClosePreviewDto> {
    return withActor(this.pool, session, async (client) => {
      const user = await resolveInventoryUser(client, session.userId, fallbackDisplayName)
      assertCanManageYears(user)

      const yearRes = await client.query<RawYearRow>(
        `
        SELECT id, year_number, is_closed, closed_at, closed_by, created_at
        FROM app.inv_years
        WHERE year_number = $1
        `,
        [yearNumber],
      )
      const yearRow = yearRes.rows[0]
      if (!yearRow) {
        throw new InvHttpError(404, `السنة المالية ${yearNumber} غير موجودة.`)
      }

      const [openOpsRes, itemsRes] = await Promise.all([
        client.query<RawOpenOpRow>(
          `
          SELECT
            id,
            operation_code,
            op_type,
            dispense_scope,
            status,
            mosque_name,
            operation_date,
            created_at
          FROM app.inv_operations
          WHERE year_id = $1
            AND deleted_at IS NULL
            AND status IN ('pending_approval', 'pending_edit_approval', 'awaiting_receipt')
          ORDER BY created_at ASC, id ASC
          `,
          [yearRow.id],
        ),
        client.query<RawRolloverItemRow>(
          `
          SELECT
            i.id,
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
            i.sort_order
          FROM app.inv_items i
          JOIN app.inv_categories c ON c.id = i.category_id
          WHERE i.year_id = $1
            AND i.deleted_at IS NULL
            AND i.is_active = true
          ORDER BY c.sort_order ASC, i.sort_order ASC, i.id ASC
          `,
          [yearRow.id],
        ),
      ])

      const openOperations: InvClosePreviewOpenOpDto[] = openOpsRes.rows.map((r) => ({
        id: r.id,
        operationCode: r.operation_code,
        opType: r.op_type as InvOpType,
        dispenseScope: (r.dispense_scope as InvDispenseScope | null) ?? null,
        status: r.status as InvOperationStatus,
        mosqueName: r.mosque_name,
        operationDate: toIsoDateOnly(r.operation_date),
        createdAt: toIsoString(r.created_at),
      }))

      const activeItems: InvRolloverItemSource[] = itemsRes.rows.map((r) => ({
        id: r.id,
        categoryId: r.category_id,
        categoryCode: r.category_code,
        categoryNameAr: r.category_name_ar,
        itemCode: r.item_code,
        nameAr: r.name_ar,
        subGroup: r.sub_group,
        unit: r.unit,
        openingBalance: toNumber(r.opening_balance),
        suppliedQty: toNumber(r.supplied_qty),
        dispensedQty: toNumber(r.dispensed_qty),
        adjustmentQty: toNumber(r.adjustment_qty),
        notes: r.notes,
        sortOrder: Number(r.sort_order),
      }))

      return evaluateYearCloseReadiness({
        yearNumber: Number(yearRow.year_number),
        isClosed: Boolean(yearRow.is_closed),
        openOperations,
        activeItems,
      })
    })
  }

  /**
   * POST /api/inventory/years/:year/close-and-rollover
   * Manager / full_access only.
   * Atomic transaction: locks year, ensures 0 open operations, locks active items,
   * closes current year, creates/opens next year, rolls over active items with
   * opening_balance = GREATEST(0, opening + supplied - dispensed + adjustment),
   * resets supplied/dispensed/adjustment to 0, and records audit log — ZERO DELETE FROM.
   */
  async closeAndRolloverYear(
    session: TrustedSession,
    yearNumber: number,
    fallbackDisplayName?: string,
  ): Promise<InvCloseRolloverResponseDto> {
    if (!Number.isInteger(yearNumber) || yearNumber < 2000 || yearNumber >= 2200) {
      throw new InvHttpError(400, 'السنة المالية المطلوبة خارج النطاق المدعوم.')
    }

    return withActor(this.pool, session, async (client) => {
      const user = await resolveInventoryUser(client, session.userId, fallbackDisplayName)
      assertCanManageYears(user)

      // 1. Lock current fiscal year row FOR UPDATE
      const yearRes = await client.query<RawYearRow>(
        `
        SELECT id, year_number, is_closed, closed_at, closed_by, created_at
        FROM app.inv_years
        WHERE year_number = $1
        FOR UPDATE
        `,
        [yearNumber],
      )
      const currentYear = yearRes.rows[0]
      if (!currentYear) {
        throw new InvHttpError(404, `السنة المالية ${yearNumber} غير موجودة.`)
      }
      if (currentYear.is_closed) {
        throw new InvHttpError(409, `السنة المالية ${yearNumber} مغلقة مسبقاً ولا يمكن إعادة إغلاقها.`)
      }

      // 2. Reject if any open operations exist in this year
      const openOpsRes = await client.query<{ id: string; operation_code: string; status: string }>(
        `
        SELECT id, operation_code, status
        FROM app.inv_operations
        WHERE year_id = $1
          AND deleted_at IS NULL
          AND status IN ('pending_approval', 'pending_edit_approval', 'awaiting_receipt')
        ORDER BY created_at ASC
        FOR UPDATE
        `,
        [currentYear.id],
      )

      if (openOpsRes.rows.length > 0) {
        const codesPreview = openOpsRes.rows
          .slice(0, 5)
          .map((r) => r.operation_code)
          .join('، ')
        const moreSuffix = openOpsRes.rows.length > 5 ? ` وغيرها` : ''
        throw new InvHttpError(
          409,
          `لا يمكن إغلاق السنة المالية ${yearNumber} لوجود ${openOpsRes.rows.length} عملية مفتوحة (${codesPreview}${moreSuffix}). يرجى إتمامها أو رفضها أولاً لحماية دقة الجرد.`,
        )
      }

      // 3. Lock all active non-deleted items in current year FOR UPDATE
      const itemsRes = await client.query<RawRolloverItemRow>(
        `
        SELECT
          i.id,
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
          i.sort_order
        FROM app.inv_items i
        JOIN app.inv_categories c ON c.id = i.category_id
        WHERE i.year_id = $1
          AND i.deleted_at IS NULL
          AND i.is_active = true
        ORDER BY i.sort_order ASC, i.id ASC
        FOR UPDATE OF i
        `,
        [currentYear.id],
      )

      // 4. Close current fiscal year
      const closedYearRes = await client.query<RawYearRow>(
        `
        UPDATE app.inv_years
        SET is_closed = TRUE,
            closed_at = NOW(),
            closed_by = $2
        WHERE id = $1
        RETURNING id, year_number, is_closed, closed_at, closed_by, created_at
        `,
        [currentYear.id, user.id],
      )
      const closedYear = mapYearRow(closedYearRes.rows[0]!)

      // 5. Create or retrieve next fiscal year (yearNumber + 1) safely without conflicts
      const nextYearNumber = yearNumber + 1
      await client.query(
        `
        INSERT INTO app.inv_years (year_number, is_closed)
        VALUES ($1, FALSE)
        ON CONFLICT (year_number) DO NOTHING
        `,
        [nextYearNumber],
      )

      const nextYearRes = await client.query<RawYearRow>(
        `
        SELECT id, year_number, is_closed, closed_at, closed_by, created_at
        FROM app.inv_years
        WHERE year_number = $1
        FOR UPDATE
        `,
        [nextYearNumber],
      )
      const nextYearRow = nextYearRes.rows[0]
      if (!nextYearRow) {
        throw new InvHttpError(500, `تعذّر إنشاء السنة المالية التالية ${nextYearNumber}.`)
      }
      if (nextYearRow.is_closed) {
        throw new InvHttpError(
          409,
          `السنة المالية التالية ${nextYearNumber} مغلقة مسبقاً ولا يمكن الترحيل إليها.`,
        )
      }
      const nextYear = mapYearRow(nextYearRow)

      // 6. Inspect existing items in nextYear to prevent duplicates (NO DELETE FROM)
      const existingNextRes = await client.query<{
        item_code: string | null
        category_id: string
        name_ar: string
      }>(
        `
        SELECT item_code, category_id, name_ar
        FROM app.inv_items
        WHERE year_id = $1
          AND deleted_at IS NULL
        `,
        [nextYear.id],
      )

      const existingCodes = new Set<string>()
      const existingNameKeys = new Set<string>()
      for (const ex of existingNextRes.rows) {
        if (ex.item_code && ex.item_code.trim()) {
          existingCodes.add(ex.item_code.trim())
        }
        existingNameKeys.add(normalizeNameKey(ex.category_id, ex.name_ar))
      }

      // 7. Roll over each active item with closing_balance as opening_balance
      let rolledOverItemsCount = 0
      let skippedExistingCount = 0
      let totalClosingBalance = 0

      for (const rawItem of itemsRes.rows) {
        const source: InvRolloverItemSource = {
          id: rawItem.id,
          categoryId: rawItem.category_id,
          categoryCode: rawItem.category_code,
          categoryNameAr: rawItem.category_name_ar,
          itemCode: rawItem.item_code,
          nameAr: rawItem.name_ar,
          subGroup: rawItem.sub_group,
          unit: rawItem.unit,
          openingBalance: toNumber(rawItem.opening_balance),
          suppliedQty: toNumber(rawItem.supplied_qty),
          dispensedQty: toNumber(rawItem.dispensed_qty),
          adjustmentQty: toNumber(rawItem.adjustment_qty),
          notes: rawItem.notes,
          sortOrder: Number(rawItem.sort_order),
        }

        const closingBalance = computeClosingBalance(source)
        const codeKey = source.itemCode?.trim() || null
        const nameKey = normalizeNameKey(source.categoryId, source.nameAr)

        if ((codeKey && existingCodes.has(codeKey)) || existingNameKeys.has(nameKey)) {
          skippedExistingCount += 1
          continue
        }

        const rolled = buildRolledOverItem(source)
        await client.query(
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
          VALUES ($1, $2, $3, $4, $5, $6, $7, 0, 0, 0, $8, $9, TRUE)
          `,
          [
            nextYear.id,
            rolled.categoryId,
            rolled.itemCode,
            rolled.nameAr,
            rolled.subGroup,
            rolled.unit,
            rolled.openingBalance,
            rolled.notes,
            rolled.sortOrder,
          ],
        )

        if (codeKey) existingCodes.add(codeKey)
        existingNameKeys.add(nameKey)
        rolledOverItemsCount += 1
        totalClosingBalance = Number((totalClosingBalance + closingBalance).toFixed(2))
      }

      // 8. Record audit log
      await client.query(
        `
        INSERT INTO app.inv_audit_logs (
          entity_type,
          entity_id,
          action,
          actor_id,
          actor_name,
          actor_role,
          details
        )
        VALUES ('inv_year', $1, 'year_closed_and_rolled_over', $2, $3, $4, $5::jsonb)
        `,
        [
          closedYear.id,
          user.id,
          user.fullName,
          user.invRole,
          JSON.stringify({
            yearNumber,
            nextYear: nextYearNumber,
            rolledOverItemsCount,
            skippedExistingCount,
            totalClosingBalance,
          }),
        ],
      )

      return {
        closedYear,
        nextYear,
        rolledOverItemsCount,
        skippedExistingCount,
        totalClosingBalance,
        refreshBootstrap: true,
      }
    })
  }
}
