import { randomUUID } from 'node:crypto'
import type { Pool, PoolClient } from 'pg'
import type {
  CostItemRecord,
  CostKind,
  CostVerificationStatus,
  CurrencyCostSummary,
  MeasurementMethod,
  MeasurementRecord,
  MeasurementUnit,
  ProjectCostsResponse,
  QuantityItemRecord,
} from '../../shared/quantities.ts'
import { inputObject, text, uuid, ValidationError } from '../contracts/validation.ts'
import { withActor, type TrustedSession } from '../data/session.ts'
import { ForbiddenError, requirePermission } from '../domain/authorization.ts'
import { NotFoundError } from '../domain/errors.ts'

const validMethods: readonly MeasurementMethod[] = ['length', 'area', 'volume', 'count']
const validUnits: readonly MeasurementUnit[] = ['m', 'm2', 'm3', 'item']
const validCostKinds: readonly CostKind[] = ['estimated', 'actual']
const validVerificationStatuses: readonly CostVerificationStatus[] = ['pending', 'verified', 'approved']
const unitForMethod: Record<MeasurementMethod, MeasurementUnit> = {
  length: 'm',
  area: 'm2',
  volume: 'm3',
  count: 'item',
}
const nonNegDecimalPattern = /^\d{1,12}(?:\.\d{1,6})?$/

function optionalNonNegDecimal(value: unknown, field: string): string | null {
  if (value === undefined || value === null) return null
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || value < 0) throw new ValidationError(`${field}: invalid decimal`)
    return optionalNonNegDecimal(String(value), field)
  }
  if (typeof value !== 'string') throw new ValidationError(`${field}: invalid decimal`)
  const trimmed = value.trim()
  if (!trimmed) return null
  if (!nonNegDecimalPattern.test(trimmed)) throw new ValidationError(`${field}: invalid non-negative decimal`)
  return trimmed
}

function optionalText(value: unknown, field: string, max: number): string {
  if (value === undefined || value === null) return ''
  if (typeof value !== 'string' || value.trim().length > max) throw new ValidationError(`${field}: invalid text`)
  return value.trim()
}

function nullableText(value: unknown, field: string, max: number): string | null {
  if (value === undefined || value === null) return null
  if (typeof value !== 'string') throw new ValidationError(`${field}: invalid text`)
  const trimmed = value.trim()
  if (!trimmed) return null
  if (trimmed.length > max) throw new ValidationError(`${field}: text too long`)
  return trimmed
}

function parseMethod(value: unknown): MeasurementMethod {
  if (typeof value !== 'string' || !validMethods.includes(value as MeasurementMethod)) {
    throw new ValidationError('method: invalid measurement method')
  }
  return value as MeasurementMethod
}

function parseUnit(value: unknown): MeasurementUnit {
  if (typeof value !== 'string' || !validUnits.includes(value as MeasurementUnit)) {
    throw new ValidationError('unit: invalid unit')
  }
  return value as MeasurementUnit
}

function parseCostKind(value: unknown): CostKind {
  if (typeof value !== 'string' || !validCostKinds.includes(value as CostKind)) {
    throw new ValidationError('kind: invalid cost kind')
  }
  return value as CostKind
}

function parseVerificationStatus(value: unknown): CostVerificationStatus {
  if (typeof value !== 'string' || !validVerificationStatuses.includes(value as CostVerificationStatus)) {
    throw new ValidationError('verificationStatus: invalid status')
  }
  return value as CostVerificationStatus
}

function parseCurrency(value: unknown): string {
  if (value === undefined || value === null) return 'SAR'
  if (typeof value !== 'string') throw new ValidationError('currency: invalid currency')
  const normalized = value.trim().toUpperCase()
  if (!/^[A-Z]{3}$/.test(normalized)) throw new ValidationError('currency: expected 3-letter ISO code')
  return normalized
}

function trimNumeric(val: string | number | null | undefined): string | null {
  if (val === null || val === undefined) return null
  const s = String(val)
  if (!s.includes('.')) return s
  const trimmed = s.replace(/0+$/, '').replace(/\.$/, '')
  return trimmed || '0'
}

function toIso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : value
}

async function assertCanReadProject(db: PoolClient, projectId: string): Promise<void> {
  const res = await db.query<{ exists: boolean; allowed: boolean }>(
    'SELECT EXISTS(SELECT 1 FROM app.projects WHERE id=$1) AS exists, internal.can_read($1) AS allowed',
    [projectId],
  )
  if (!res.rows[0]?.allowed) {
    if (res.rows[0]?.exists) throw new ForbiddenError('Permission denied')
    throw new NotFoundError('Project not found')
  }
}

async function assertProjectMember(db: PoolClient, projectId: string): Promise<void> {
  const res = await db.query<{ allowed: boolean }>('SELECT internal.member_of($1) AS allowed', [projectId])
  requirePermission(res.rows[0]?.allowed === true)
}

interface MeasurementRow {
  id: string
  projectId: string
  observationId: string | null
  observationDescription: string | null
  method: MeasurementMethod
  unit: MeasurementUnit
  label: string | null
  length: string | null
  width: string | null
  height: string | null
  itemCount: string | null
  deduction: string
  computedQuantity: string | null
  notes: string
  createdBy: string
  createdByName: string
  createdAt: Date | string
  updatedAt: Date | string
  canEdit: boolean
}

function mapMeasurement(row: MeasurementRow): MeasurementRecord {
  return {
    id: row.id,
    projectId: row.projectId,
    observationId: row.observationId,
    observationDescription: row.observationDescription,
    method: row.method,
    unit: row.unit,
    label: row.label,
    length: trimNumeric(row.length),
    width: trimNumeric(row.width),
    height: trimNumeric(row.height),
    itemCount: trimNumeric(row.itemCount),
    deduction: trimNumeric(row.deduction) ?? '0',
    computedQuantity: trimNumeric(row.computedQuantity),
    notes: row.notes,
    createdBy: row.createdBy,
    createdByName: row.createdByName,
    createdAt: toIso(row.createdAt),
    updatedAt: toIso(row.updatedAt),
    canEdit: row.canEdit,
  }
}

async function selectMeasurements(db: PoolClient, projectId: string, measurementId: string | null = null): Promise<MeasurementRecord[]> {
  const rows = await db.query<MeasurementRow>(
    `SELECT m.id, m.project_id AS "projectId", m.observation_id AS "observationId",
      o.description AS "observationDescription", m.method, m.unit, m.label,
      m.length, m.width, m.height, m.item_count AS "itemCount", m.deduction,
      m.computed_quantity AS "computedQuantity", m.notes,
      m.created_by AS "createdBy", m.created_by_name AS "createdByName",
      m.created_at AS "createdAt", m.updated_at AS "updatedAt",
      (internal.manages(m.project_id) OR (m.created_by = internal.actor() AND internal.member_of(m.project_id))) AS "canEdit"
     FROM app.measurement_results m
     LEFT JOIN app.observations o ON o.project_id = m.project_id AND o.id = m.observation_id
     WHERE m.project_id = $1 AND m.archived_at IS NULL AND ($2::uuid IS NULL OR m.id = $2)
     ORDER BY m.created_at DESC, m.id DESC`,
    [projectId, measurementId],
  )
  return rows.rows.map(mapMeasurement)
}

interface QuantityRow {
  id: string
  projectId: string
  itemKey: string
  description: string
  unit: MeasurementUnit
  quantity: string | null
  measurementId: string | null
  measurementLabel: string | null
  measurementMethod: MeasurementMethod | null
  resolvedQuantity: string | null
  notes: string
  createdBy: string
  createdByName: string
  createdAt: Date | string
  updatedAt: Date | string
  canEdit: boolean
}

async function selectQuantities(db: PoolClient, projectId: string, quantityId: string | null = null): Promise<QuantityItemRecord[]> {
  const rows = await db.query<QuantityRow>(
    `SELECT q.id, q.project_id AS "projectId", q.item_key AS "itemKey", q.description, q.unit,
      q.quantity, q.measurement_id AS "measurementId", m.label AS "measurementLabel",
      m.method AS "measurementMethod", q.resolved_quantity AS "resolvedQuantity", q.notes,
      q.created_by AS "createdBy", q.created_by_name AS "createdByName",
      q.created_at AS "createdAt", q.updated_at AS "updatedAt",
      (internal.manages(q.project_id) OR (q.created_by = internal.actor() AND internal.member_of(q.project_id))) AS "canEdit"
     FROM app.resolved_quantities q
     LEFT JOIN app.measurements m ON m.project_id = q.project_id AND m.id = q.measurement_id
     WHERE q.project_id = $1 AND q.archived_at IS NULL AND ($2::uuid IS NULL OR q.id = $2)
     ORDER BY q.created_at DESC, q.id DESC`,
    [projectId, quantityId],
  )
  if (rows.rows.length === 0) return []

  const links = await db.query<{ quantityId: string; observationId: string; description: string }>(
    `SELECT l.quantity_id AS "quantityId", l.observation_id AS "observationId", o.description
     FROM app.quantity_observation_links l
     JOIN app.observations o ON o.project_id = l.project_id AND o.id = l.observation_id
     WHERE l.project_id = $1 AND ($2::uuid IS NULL OR l.quantity_id = $2)
     ORDER BY o.created_at ASC`,
    [projectId, quantityId],
  )
  const linkMap = new Map<string, { ids: string[]; descriptions: string[] }>()
  for (const link of links.rows) {
    const entry = linkMap.get(link.quantityId) ?? { ids: [], descriptions: [] }
    entry.ids.push(link.observationId)
    entry.descriptions.push(link.description)
    linkMap.set(link.quantityId, entry)
  }

  return rows.rows.map((row) => {
    const linked = linkMap.get(row.id) ?? { ids: [], descriptions: [] }
    return {
      id: row.id,
      projectId: row.projectId,
      itemKey: row.itemKey,
      description: row.description,
      unit: row.unit,
      quantity: trimNumeric(row.quantity),
      measurementId: row.measurementId,
      measurementLabel: row.measurementLabel,
      measurementMethod: row.measurementMethod,
      resolvedQuantity: trimNumeric(row.resolvedQuantity),
      linkedObservationIds: linked.ids,
      linkedObservationDescriptions: linked.descriptions,
      notes: row.notes,
      createdBy: row.createdBy,
      createdByName: row.createdByName,
      createdAt: toIso(row.createdAt),
      updatedAt: toIso(row.updatedAt),
      canEdit: row.canEdit,
    }
  })
}

interface CostRow {
  id: string
  projectId: string
  quantityId: string
  quantityItemKey: string
  quantityDescription: string
  quantityUnit: MeasurementUnit
  resolvedQuantity: string | null
  kind: CostKind
  currency: string
  unitPrice: string | null
  directAmount: string | null
  amount: string | null
  verificationStatus: CostVerificationStatus
  notes: string
  createdBy: string
  createdByName: string
  createdAt: Date | string
  updatedAt: Date | string
  canEdit: boolean
}

function mapCost(row: CostRow): CostItemRecord {
  return {
    id: row.id,
    projectId: row.projectId,
    quantityId: row.quantityId,
    quantityItemKey: row.quantityItemKey,
    quantityDescription: row.quantityDescription,
    quantityUnit: row.quantityUnit,
    resolvedQuantity: trimNumeric(row.resolvedQuantity),
    kind: row.kind,
    currency: row.currency,
    unitPrice: trimNumeric(row.unitPrice),
    directAmount: trimNumeric(row.directAmount),
    amount: trimNumeric(row.amount),
    verificationStatus: row.verificationStatus,
    notes: row.notes,
    createdBy: row.createdBy,
    createdByName: row.createdByName,
    createdAt: toIso(row.createdAt),
    updatedAt: toIso(row.updatedAt),
    canEdit: row.canEdit,
  }
}

async function selectCosts(db: PoolClient, projectId: string, costId: string | null = null): Promise<CostItemRecord[]> {
  const rows = await db.query<CostRow>(
    `SELECT c.id, c.project_id AS "projectId", c.quantity_id AS "quantityId",
      q.item_key AS "quantityItemKey", q.description AS "quantityDescription", q.unit AS "quantityUnit",
      c.resolved_quantity AS "resolvedQuantity", c.kind, c.currency,
      c.unit_price AS "unitPrice", c.direct_amount AS "directAmount", c.amount,
      c.verification_status AS "verificationStatus", c.notes,
      c.created_by AS "createdBy", c.created_by_name AS "createdByName",
      c.created_at AS "createdAt", c.updated_at AS "updatedAt",
      (internal.manages(c.project_id) OR (c.created_by = internal.actor() AND internal.member_of(c.project_id))) AS "canEdit"
     FROM app.cost_item_amounts c
     JOIN app.quantity_items q ON q.project_id = c.project_id AND q.id = c.quantity_id
     WHERE c.project_id = $1 AND ($2::uuid IS NULL OR c.id = $2)
     ORDER BY c.created_at DESC, c.id DESC`,
    [projectId, costId],
  )
  return rows.rows.map(mapCost)
}

export class QuantitiesService {
  private readonly pool: Pool

  constructor(pool: Pool) {
    this.pool = pool
  }

  async listMeasurements(session: TrustedSession, projectId: string): Promise<MeasurementRecord[]> {
    const pid = uuid(projectId, 'projectId')
    return withActor(this.pool, session, async (db) => {
      await assertCanReadProject(db, pid)
      return selectMeasurements(db, pid)
    })
  }

  async createMeasurement(
    session: TrustedSession,
    projectId: string,
    input: unknown,
  ): Promise<{
    measurement: MeasurementRecord
    quantityItem?: QuantityItemRecord
    costItem?: CostItemRecord
    deduplicated: boolean
  }> {
    const pid = uuid(projectId, 'projectId')
    const data = inputObject(input, [
      'observationId', 'method', 'label', 'length', 'width', 'height', 'itemCount', 'deduction',
      'notes', 'clientRequestId', 'quantityDescription', 'quantityItemKey', 'estimatedUnitPrice', 'currency',
    ])
    const observationId = data.observationId == null || data.observationId === '' ? null : uuid(data.observationId, 'observationId')
    const method = parseMethod(data.method)
    const unit = unitForMethod[method]
    const label = nullableText(data.label, 'label', 200)
    const length = optionalNonNegDecimal(data.length, 'length')
    const width = optionalNonNegDecimal(data.width, 'width')
    const height = optionalNonNegDecimal(data.height, 'height')
    const itemCount = optionalNonNegDecimal(data.itemCount, 'itemCount')
    const deduction = optionalNonNegDecimal(data.deduction, 'deduction') ?? '0'
    const notes = optionalText(data.notes, 'notes', 5000)
    const clientRequestId = data.clientRequestId === undefined ? null : uuid(data.clientRequestId, 'clientRequestId')
    const quantityDescription = nullableText(data.quantityDescription, 'quantityDescription', 500)
    const quantityItemKey = nullableText(data.quantityItemKey, 'quantityItemKey', 100)
    const estimatedUnitPrice = optionalNonNegDecimal(data.estimatedUnitPrice, 'estimatedUnitPrice')
    const currency = parseCurrency(data.currency)

    if (method !== 'area' && Number(deduction) > 0) {
      throw new ValidationError('deduction: only supported for area measurements')
    }

    return withActor(this.pool, session, async (db) => {
      await assertProjectMember(db, pid)
      if (observationId) {
        const obsCheck = await db.query<{ allowed: boolean }>(
          'SELECT internal.edits_observation(id) AS allowed FROM app.observations WHERE project_id=$1 AND id=$2 AND archived_at IS NULL',
          [pid, observationId],
        )
        if (!obsCheck.rows[0]) throw new ValidationError('observationId: observation not found in this project')
        requirePermission(obsCheck.rows[0].allowed === true)
      }

      if (clientRequestId) {
        const existing = await db.query<{ id: string }>(
          'SELECT id FROM app.measurements WHERE project_id=$1 AND created_by=internal.actor() AND client_request_id=$2',
          [pid, clientRequestId],
        )
        const hit = existing.rows[0]
        if (hit) {
          const measurement = (await selectMeasurements(db, pid, hit.id))[0]!
          const qHit = await db.query<{ id: string }>(
            'SELECT id FROM app.quantity_items WHERE project_id=$1 AND measurement_id=$2 AND archived_at IS NULL LIMIT 1',
            [pid, hit.id],
          )
          const quantityItem = qHit.rows[0] ? (await selectQuantities(db, pid, qHit.rows[0].id))[0] : undefined
          return { measurement, quantityItem, deduplicated: true }
        }
      }

      const inserted = await db.query<{ id: string }>(
        `INSERT INTO app.measurements(
          project_id, observation_id, method, unit, label, length, width, height, item_count, deduction, notes, client_request_id
         )
         VALUES($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
         RETURNING id`,
        [pid, observationId, method, unit, label, length, width, height, itemCount, deduction, notes, clientRequestId],
      )
      const measurementId = inserted.rows[0]!.id
      const measurement = (await selectMeasurements(db, pid, measurementId))[0]!

      let quantityItem: QuantityItemRecord | undefined
      let costItem: CostItemRecord | undefined

      if (quantityDescription) {
        const key = quantityItemKey ?? `QTY-${randomUUID().slice(0, 8).toUpperCase()}`
        const qInserted = await db.query<{ id: string }>(
          `INSERT INTO app.quantity_items(project_id, item_key, description, unit, measurement_id, notes)
           VALUES($1, $2, $3, $4, $5, $6)
           RETURNING id`,
          [pid, key, quantityDescription, unit, measurementId, notes],
        )
        const quantityId = qInserted.rows[0]!.id
        if (observationId) {
          await db.query(
            'INSERT INTO app.quantity_observation_links(project_id, quantity_id, observation_id) VALUES($1, $2, $3) ON CONFLICT DO NOTHING',
            [pid, quantityId, observationId],
          )
        }
        quantityItem = (await selectQuantities(db, pid, quantityId))[0]

        if (estimatedUnitPrice !== null) {
          const cInserted = await db.query<{ id: string }>(
            `INSERT INTO app.cost_items(project_id, quantity_id, kind, currency, unit_price, verification_status)
             VALUES($1, $2, 'estimated', $3, $4, 'pending')
             RETURNING id`,
            [pid, quantityId, currency, estimatedUnitPrice],
          )
          costItem = (await selectCosts(db, pid, cInserted.rows[0]!.id))[0]
        }
      }

      return { measurement, quantityItem, costItem, deduplicated: false }
    })
  }

  async updateMeasurement(
    session: TrustedSession,
    projectId: string,
    measurementId: string,
    input: unknown,
  ): Promise<MeasurementRecord> {
    const pid = uuid(projectId, 'projectId')
    const mid = uuid(measurementId, 'measurementId')
    const data = inputObject(input, ['label', 'length', 'width', 'height', 'itemCount', 'deduction', 'notes'])
    if (Object.keys(data).length === 0) throw new ValidationError('At least one field is required')

    const hasLabel = Object.prototype.hasOwnProperty.call(data, 'label')
    const hasLength = Object.prototype.hasOwnProperty.call(data, 'length')
    const hasWidth = Object.prototype.hasOwnProperty.call(data, 'width')
    const hasHeight = Object.prototype.hasOwnProperty.call(data, 'height')
    const hasItemCount = Object.prototype.hasOwnProperty.call(data, 'itemCount')
    const hasDeduction = Object.prototype.hasOwnProperty.call(data, 'deduction')
    const hasNotes = Object.prototype.hasOwnProperty.call(data, 'notes')

    const label = hasLabel ? nullableText(data.label, 'label', 200) : undefined
    const length = hasLength ? optionalNonNegDecimal(data.length, 'length') : undefined
    const width = hasWidth ? optionalNonNegDecimal(data.width, 'width') : undefined
    const height = hasHeight ? optionalNonNegDecimal(data.height, 'height') : undefined
    const itemCount = hasItemCount ? optionalNonNegDecimal(data.itemCount, 'itemCount') : undefined
    const deduction = hasDeduction ? (optionalNonNegDecimal(data.deduction, 'deduction') ?? '0') : undefined
    const notes = hasNotes ? optionalText(data.notes, 'notes', 5000) : undefined

    return withActor(this.pool, session, async (db) => {
      const check = await db.query<{ exists: boolean; allowed: boolean }>(
        `SELECT EXISTS(SELECT 1 FROM app.measurements WHERE project_id=$1 AND id=$2 AND archived_at IS NULL) AS exists,
          (internal.manages($1) OR EXISTS(SELECT 1 FROM app.measurements WHERE project_id=$1 AND id=$2 AND created_by=internal.actor() AND internal.member_of($1))) AS allowed`,
        [pid, mid],
      )
      if (!check.rows[0]?.exists) throw new NotFoundError('Measurement not found')
      requirePermission(check.rows[0]?.allowed === true)

      const sets: string[] = []
      const params: unknown[] = [pid, mid]
      const add = (col: string, val: unknown) => {
        params.push(val)
        sets.push(`${col}=$${params.length}`)
      }
      if (hasLabel) add('label', label)
      if (hasLength) add('length', length)
      if (hasWidth) add('width', width)
      if (hasHeight) add('height', height)
      if (hasItemCount) add('item_count', itemCount)
      if (hasDeduction) add('deduction', deduction)
      if (hasNotes) add('notes', notes)

      const updated = await db.query(
        `UPDATE app.measurements SET ${sets.join(', ')} WHERE project_id=$1 AND id=$2 AND archived_at IS NULL`,
        params,
      )
      if (updated.rowCount !== 1) throw new NotFoundError('Measurement not found')
      return (await selectMeasurements(db, pid, mid))[0]!
    })
  }

  async archiveMeasurement(session: TrustedSession, projectId: string, measurementId: string): Promise<void> {
    const pid = uuid(projectId, 'projectId')
    const mid = uuid(measurementId, 'measurementId')
    await withActor(this.pool, session, async (db) => {
      const check = await db.query<{ exists: boolean; allowed: boolean }>(
        `SELECT EXISTS(SELECT 1 FROM app.measurements WHERE project_id=$1 AND id=$2 AND archived_at IS NULL) AS exists,
          (internal.manages($1) OR EXISTS(SELECT 1 FROM app.measurements WHERE project_id=$1 AND id=$2 AND created_by=internal.actor() AND internal.member_of($1))) AS allowed`,
        [pid, mid],
      )
      if (!check.rows[0]?.exists) throw new NotFoundError('Measurement not found')
      requirePermission(check.rows[0]?.allowed === true)
      const res = await db.query(
        'UPDATE app.measurements SET archived_at=clock_timestamp() WHERE project_id=$1 AND id=$2 AND archived_at IS NULL',
        [pid, mid],
      )
      if (res.rowCount !== 1) throw new NotFoundError('Measurement not found')
    })
  }

  async listQuantities(session: TrustedSession, projectId: string): Promise<QuantityItemRecord[]> {
    const pid = uuid(projectId, 'projectId')
    return withActor(this.pool, session, async (db) => {
      await assertCanReadProject(db, pid)
      return selectQuantities(db, pid)
    })
  }

  async createQuantity(
    session: TrustedSession,
    projectId: string,
    input: unknown,
  ): Promise<{ quantityItem: QuantityItemRecord; deduplicated: boolean }> {
    const pid = uuid(projectId, 'projectId')
    const data = inputObject(input, ['itemKey', 'description', 'unit', 'quantity', 'measurementId', 'observationId', 'notes', 'clientRequestId'])
    const description = text(data.description, 'description', 500)
    const unit = parseUnit(data.unit)
    const measurementId = data.measurementId == null || data.measurementId === '' ? null : uuid(data.measurementId, 'measurementId')
    const quantity = optionalNonNegDecimal(data.quantity, 'quantity')
    if (measurementId && quantity !== null) {
      throw new ValidationError('Provide either quantity or measurementId, not both')
    }
    const observationId = data.observationId == null || data.observationId === '' ? null : uuid(data.observationId, 'observationId')
    const itemKey = nullableText(data.itemKey, 'itemKey', 100) ?? `QTY-${randomUUID().slice(0, 8).toUpperCase()}`
    const notes = optionalText(data.notes, 'notes', 5000)
    const clientRequestId = data.clientRequestId === undefined ? null : uuid(data.clientRequestId, 'clientRequestId')

    return withActor(this.pool, session, async (db) => {
      await assertProjectMember(db, pid)
      if (clientRequestId) {
        const existing = await db.query<{ id: string }>(
          'SELECT id FROM app.quantity_items WHERE project_id=$1 AND created_by=internal.actor() AND client_request_id=$2',
          [pid, clientRequestId],
        )
        const hit = existing.rows[0]
        if (hit) {
          return { quantityItem: (await selectQuantities(db, pid, hit.id))[0]!, deduplicated: true }
        }
      }

      const inserted = await db.query<{ id: string }>(
        `INSERT INTO app.quantity_items(project_id, item_key, description, unit, quantity, measurement_id, notes, client_request_id)
         VALUES($1, $2, $3, $4, $5, $6, $7, $8)
         RETURNING id`,
        [pid, itemKey, description, unit, quantity, measurementId, notes, clientRequestId],
      )
      const qid = inserted.rows[0]!.id
      if (observationId) {
        await db.query(
          'INSERT INTO app.quantity_observation_links(project_id, quantity_id, observation_id) VALUES($1, $2, $3) ON CONFLICT DO NOTHING',
          [pid, qid, observationId],
        )
      }
      return { quantityItem: (await selectQuantities(db, pid, qid))[0]!, deduplicated: false }
    })
  }

  async updateQuantity(
    session: TrustedSession,
    projectId: string,
    quantityId: string,
    input: unknown,
  ): Promise<QuantityItemRecord> {
    const pid = uuid(projectId, 'projectId')
    const qid = uuid(quantityId, 'quantityId')
    const data = inputObject(input, ['description', 'quantity', 'notes'])
    if (Object.keys(data).length === 0) throw new ValidationError('At least one field is required')

    const hasDesc = Object.prototype.hasOwnProperty.call(data, 'description')
    const hasQty = Object.prototype.hasOwnProperty.call(data, 'quantity')
    const hasNotes = Object.prototype.hasOwnProperty.call(data, 'notes')
    const description = hasDesc ? text(data.description, 'description', 500) : undefined
    const quantity = hasQty ? optionalNonNegDecimal(data.quantity, 'quantity') : undefined
    const notes = hasNotes ? optionalText(data.notes, 'notes', 5000) : undefined

    return withActor(this.pool, session, async (db) => {
      const check = await db.query<{ exists: boolean; allowed: boolean }>(
        `SELECT EXISTS(SELECT 1 FROM app.quantity_items WHERE project_id=$1 AND id=$2 AND archived_at IS NULL) AS exists,
          (internal.manages($1) OR EXISTS(SELECT 1 FROM app.quantity_items WHERE project_id=$1 AND id=$2 AND created_by=internal.actor() AND internal.member_of($1))) AS allowed`,
        [pid, qid],
      )
      if (!check.rows[0]?.exists) throw new NotFoundError('Quantity item not found')
      requirePermission(check.rows[0]?.allowed === true)

      const sets: string[] = []
      const params: unknown[] = [pid, qid]
      const add = (col: string, val: unknown) => {
        params.push(val)
        sets.push(`${col}=$${params.length}`)
      }
      if (hasDesc) add('description', description)
      if (hasQty) add('quantity', quantity)
      if (hasNotes) add('notes', notes)

      const updated = await db.query(
        `UPDATE app.quantity_items SET ${sets.join(', ')} WHERE project_id=$1 AND id=$2 AND archived_at IS NULL`,
        params,
      )
      if (updated.rowCount !== 1) throw new NotFoundError('Quantity item not found')
      return (await selectQuantities(db, pid, qid))[0]!
    })
  }

  async archiveQuantity(session: TrustedSession, projectId: string, quantityId: string): Promise<void> {
    const pid = uuid(projectId, 'projectId')
    const qid = uuid(quantityId, 'quantityId')
    await withActor(this.pool, session, async (db) => {
      const check = await db.query<{ exists: boolean; allowed: boolean }>(
        `SELECT EXISTS(SELECT 1 FROM app.quantity_items WHERE project_id=$1 AND id=$2 AND archived_at IS NULL) AS exists,
          (internal.manages($1) OR EXISTS(SELECT 1 FROM app.quantity_items WHERE project_id=$1 AND id=$2 AND created_by=internal.actor() AND internal.member_of($1))) AS allowed`,
        [pid, qid],
      )
      if (!check.rows[0]?.exists) throw new NotFoundError('Quantity item not found')
      requirePermission(check.rows[0]?.allowed === true)
      const res = await db.query(
        'UPDATE app.quantity_items SET archived_at=clock_timestamp() WHERE project_id=$1 AND id=$2 AND archived_at IS NULL',
        [pid, qid],
      )
      if (res.rowCount !== 1) throw new NotFoundError('Quantity item not found')
    })
  }

  async listCosts(session: TrustedSession, projectId: string): Promise<ProjectCostsResponse> {
    const pid = uuid(projectId, 'projectId')
    return withActor(this.pool, session, async (db) => {
      await assertCanReadProject(db, pid)
      const items = await selectCosts(db, pid)
      const rawTotals = await db.query<{
        currency: string
        kind: CostKind
        itemCount: string
        unknownCount: string
        knownSubtotal: string | null
        total: string | null
      }>(
        `SELECT currency, kind, item_count AS "itemCount", unknown_count AS "unknownCount",
          known_subtotal AS "knownSubtotal", total
         FROM app.project_cost_totals
         WHERE project_id = $1
         ORDER BY currency ASC, kind ASC`,
        [pid],
      )

      const byCurrency = new Map<string, CurrencyCostSummary>()
      for (const row of rawTotals.rows) {
        const entry = byCurrency.get(row.currency) ?? {
          currency: row.currency,
          estimated: { itemCount: 0, unknownCount: 0, knownSubtotal: null, total: null },
          actual: { itemCount: 0, unknownCount: 0, knownSubtotal: null, total: null },
        }
        entry[row.kind] = {
          itemCount: Number(row.itemCount),
          unknownCount: Number(row.unknownCount),
          knownSubtotal: trimNumeric(row.knownSubtotal),
          total: trimNumeric(row.total),
        }
        byCurrency.set(row.currency, entry)
      }

      return { items, totals: Array.from(byCurrency.values()) }
    })
  }

  async createCost(
    session: TrustedSession,
    projectId: string,
    input: unknown,
  ): Promise<{ costItem: CostItemRecord; deduplicated: boolean }> {
    const pid = uuid(projectId, 'projectId')
    const data = inputObject(input, ['quantityId', 'kind', 'currency', 'unitPrice', 'directAmount', 'verificationStatus', 'notes', 'clientRequestId'])
    const quantityId = uuid(data.quantityId, 'quantityId')
    const kind = parseCostKind(data.kind)
    const currency = parseCurrency(data.currency)
    const unitPrice = optionalNonNegDecimal(data.unitPrice, 'unitPrice')
    const directAmount = optionalNonNegDecimal(data.directAmount, 'directAmount')
    if (unitPrice !== null && directAmount !== null) {
      throw new ValidationError('Provide either unitPrice or directAmount, not both')
    }
    const verificationStatus = data.verificationStatus === undefined ? 'pending' : parseVerificationStatus(data.verificationStatus)
    const notes = optionalText(data.notes, 'notes', 5000)
    const clientRequestId = data.clientRequestId === undefined ? null : uuid(data.clientRequestId, 'clientRequestId')

    return withActor(this.pool, session, async (db) => {
      await assertProjectMember(db, pid)
      if (clientRequestId) {
        const existing = await db.query<{ id: string }>(
          'SELECT id FROM app.cost_items WHERE project_id=$1 AND created_by=internal.actor() AND client_request_id=$2 AND archived_at IS NULL',
          [pid, clientRequestId],
        )
        const hit = existing.rows[0]
        if (hit) {
          return { costItem: (await selectCosts(db, pid, hit.id))[0]!, deduplicated: true }
        }
      }

      const inserted = await db.query<{ id: string }>(
        `INSERT INTO app.cost_items(project_id, quantity_id, kind, currency, unit_price, direct_amount, verification_status, notes, client_request_id)
         VALUES($1, $2, $3, $4, $5, $6, $7, $8, $9)
         RETURNING id`,
        [pid, quantityId, kind, currency, unitPrice, directAmount, verificationStatus, notes, clientRequestId],
      )
      return { costItem: (await selectCosts(db, pid, inserted.rows[0]!.id))[0]!, deduplicated: false }
    })
  }

  async updateCost(
    session: TrustedSession,
    projectId: string,
    costId: string,
    input: unknown,
  ): Promise<CostItemRecord> {
    const pid = uuid(projectId, 'projectId')
    const cid = uuid(costId, 'costId')
    const data = inputObject(input, ['unitPrice', 'directAmount', 'verificationStatus', 'notes'])
    if (Object.keys(data).length === 0) throw new ValidationError('At least one field is required')

    const hasUnitPrice = Object.prototype.hasOwnProperty.call(data, 'unitPrice')
    const hasDirectAmount = Object.prototype.hasOwnProperty.call(data, 'directAmount')
    const hasStatus = Object.prototype.hasOwnProperty.call(data, 'verificationStatus')
    const hasNotes = Object.prototype.hasOwnProperty.call(data, 'notes')

    const unitPrice = hasUnitPrice ? optionalNonNegDecimal(data.unitPrice, 'unitPrice') : undefined
    const directAmount = hasDirectAmount ? optionalNonNegDecimal(data.directAmount, 'directAmount') : undefined
    if (unitPrice !== undefined && unitPrice !== null && directAmount !== undefined && directAmount !== null) {
      throw new ValidationError('Provide either unitPrice or directAmount, not both')
    }
    const verificationStatus = hasStatus ? parseVerificationStatus(data.verificationStatus) : undefined
    const notes = hasNotes ? optionalText(data.notes, 'notes', 5000) : undefined

    return withActor(this.pool, session, async (db) => {
      const check = await db.query<{ exists: boolean; allowed: boolean }>(
        `SELECT EXISTS(SELECT 1 FROM app.cost_items WHERE project_id=$1 AND id=$2 AND archived_at IS NULL) AS exists,
          (internal.manages($1) OR EXISTS(SELECT 1 FROM app.cost_items WHERE project_id=$1 AND id=$2 AND created_by=internal.actor() AND internal.member_of($1))) AS allowed`,
        [pid, cid],
      )
      if (!check.rows[0]?.exists) throw new NotFoundError('Cost item not found')
      requirePermission(check.rows[0]?.allowed === true)

      const sets: string[] = []
      const params: unknown[] = [pid, cid]
      const add = (col: string, val: unknown) => {
        params.push(val)
        sets.push(`${col}=$${params.length}`)
      }
      if (hasUnitPrice) {
        add('unit_price', unitPrice)
        if (unitPrice !== null && !hasDirectAmount) add('direct_amount', null)
      }
      if (hasDirectAmount) {
        add('direct_amount', directAmount)
        if (directAmount !== null && !hasUnitPrice) add('unit_price', null)
      }
      if (hasStatus) add('verification_status', verificationStatus)
      if (hasNotes) add('notes', notes)

      const updated = await db.query(
        `UPDATE app.cost_items SET ${sets.join(', ')} WHERE project_id=$1 AND id=$2 AND archived_at IS NULL`,
        params,
      )
      if (updated.rowCount !== 1) throw new NotFoundError('Cost item not found')
      return (await selectCosts(db, pid, cid))[0]!
    })
  }

  async archiveCost(session: TrustedSession, projectId: string, costId: string): Promise<void> {
    const pid = uuid(projectId, 'projectId')
    const cid = uuid(costId, 'costId')
    await withActor(this.pool, session, async (db) => {
      const check = await db.query<{ exists: boolean; allowed: boolean }>(
        `SELECT EXISTS(SELECT 1 FROM app.cost_items WHERE project_id=$1 AND id=$2 AND archived_at IS NULL) AS exists,
          (internal.manages($1) OR EXISTS(SELECT 1 FROM app.cost_items WHERE project_id=$1 AND id=$2 AND created_by=internal.actor() AND internal.member_of($1))) AS allowed`,
        [pid, cid],
      )
      if (!check.rows[0]?.exists) throw new NotFoundError('Cost item not found')
      requirePermission(check.rows[0]?.allowed === true)
      const res = await db.query(
        'UPDATE app.cost_items SET archived_at=clock_timestamp() WHERE project_id=$1 AND id=$2 AND archived_at IS NULL',
        [pid, cid],
      )
      if (res.rowCount !== 1) throw new NotFoundError('Cost item not found')
    })
  }
}
