import type { Pool } from 'pg'
import { withActor, type TrustedSession } from '../../data/session.ts'
import { resolveInventoryUser, type InvUserProfile } from './permissions.ts'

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

function toIsoString(value: Date | string | null | undefined): string {
  if (value instanceof Date) return value.toISOString()
  if (typeof value === 'string') return value
  return new Date().toISOString()
}

function toNullableIsoString(value: Date | string | null | undefined): string | null {
  if (value == null) return null
  return value instanceof Date ? value.toISOString() : String(value)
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
        ?? years.find((y) => y.year_number === 2026)
        ?? years.find((y) => !y.is_closed)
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
}
