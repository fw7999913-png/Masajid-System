import { randomBytes, randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { CostItemRecord, MeasurementRecord, ProjectCostsResponse, QuantityItemRecord } from '../../shared/quantities.ts'
import { hashPassword } from '../../server/auth/password.ts'
import { createApi } from '../../server/http/api.ts'
import { FieldService } from '../../server/services/field.ts'
import { ProjectService } from '../../server/services/projects.ts'
import { QuantitiesService } from '../../server/services/quantities.ts'
import { LocalDiskStorageAdapter } from '../../server/storage/localStorage.ts'

const owner = new pg.Pool({ connectionString: process.env.PHASE2_OWNER_URL })
const runtime = new pg.Pool({ connectionString: process.env.PHASE2_RUNTIME_URL })
const storageDir = mkdtempSync(path.join(tmpdir(), 'masajid-qty-test-'))
const storage = new LocalDiskStorageAdapter(storageDir)
const projectService = new ProjectService(runtime)
const fieldService = new FieldService(runtime, storage)
const quantitiesService = new QuantitiesService(runtime)
const server = createServer()
let origin: string

function apiJson(reqPath: string, method = 'GET', cookie = '', data?: unknown, site?: string) {
  return fetch(origin + '/api/' + reqPath, {
    method,
    headers: { Cookie: cookie, Origin: site ?? origin, 'Content-Type': 'application/json' },
    body: data === undefined ? undefined : JSON.stringify(data),
  })
}

async function createSupervisor(login: string, displayName: string) {
  const id = randomUUID()
  const file = randomUUID()
  const password = randomBytes(24).toString('hex')
  await owner.query('INSERT INTO app.users(id,display_name) VALUES($1,$2)', [id, displayName])
  await owner.query("INSERT INTO app.user_roles VALUES($1,'supervisor')", [id])
  await owner.query('INSERT INTO app.workspaces(owner_id) VALUES($1)', [id])
  await owner.query(
    'INSERT INTO app.mosque_files(id,workspace_id,name,created_by) SELECT $1,id,$2,$3 FROM app.workspaces WHERE owner_id=$3',
    [file, `مسجد ${login}`, id],
  )
  await owner.query('INSERT INTO internal.local_credentials VALUES($1,$2,$3)', [id, login, await hashPassword(password)])
  const res = await apiJson('login', 'POST', '', { login, password })
  expect(res.status).toBe(204)
  return { id, file, login, displayName, cookie: res.headers.get('set-cookie')!.split(';')[0]! }
}

type Supervisor = Awaited<ReturnType<typeof createSupervisor>>
let supA: Supervisor
let supB: Supervisor
let outsiderSup: Supervisor
const adminId = randomUUID()
const unassignedEmployeeId = randomUUID()
let sharedProjectId: string
let independentProjectId: string
let otherProjectId: string
let sharedObsId: string
let otherObsId: string

beforeAll(async () => {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  origin = 'http://127.0.0.1:' + (server.address() as AddressInfo).port
  server.on('request', createApi(runtime, origin, storage))

  supA = await createSupervisor('qty-a', 'المشرف أ للكميات')
  supB = await createSupervisor('qty-b', 'المشرف ب للكميات')
  outsiderSup = await createSupervisor('qty-out', 'مشرف قراءة فقط')

  await owner.query("INSERT INTO app.users(id,display_name) VALUES($1,'مدير الكميات')", [adminId])
  await owner.query("INSERT INTO app.user_roles VALUES($1,'system_admin')", [adminId])
  await owner.query("INSERT INTO app.users(id,display_name) VALUES($1,'موظف غير مكلف')", [unassignedEmployeeId])
  await owner.query("INSERT INTO app.user_roles VALUES($1,'employee')", [unassignedEmployeeId])

  sharedProjectId = await projectService.create(
    { userId: supA.id },
    { name: 'مشروع حصر مشترك', kind: 'shared', mosqueIds: [supA.file, supB.file], managerIds: [supA.id, supB.id] },
  )
  independentProjectId = await projectService.create(
    { userId: supA.id },
    { name: 'مشروع حصر مستقل', kind: 'independent', mosqueIds: [supA.file], managerIds: [supA.id] },
  )
  otherProjectId = await projectService.create(
    { userId: outsiderSup.id },
    { name: 'مشروع آخر معزول', kind: 'independent', mosqueIds: [outsiderSup.file], managerIds: [outsiderSup.id] },
  )

  const nowIso = new Date().toISOString()
  const visitShared = await fieldService.createVisit({ userId: supA.id }, sharedProjectId, { occurredAt: nowIso, notes: 'زيارة حصر' })
  sharedObsId = (
    await fieldService.createObservation({ userId: supA.id }, sharedProjectId, {
      visitId: visitShared.visit.id,
      description: 'دهان الجدار الشرقي',
    })
  ).observation.id

  const visitOther = await fieldService.createVisit({ userId: outsiderSup.id }, otherProjectId, { occurredAt: nowIso, notes: 'زيارة مشروع آخر' })
  otherObsId = (
    await fieldService.createObservation({ userId: outsiderSup.id }, otherProjectId, {
      visitId: visitOther.visit.id,
      description: 'ملاحظة مشروع آخر',
    })
  ).observation.id
})

afterAll(async () => {
  server.close()
  await runtime.end()
  await owner.end()
  rmSync(storageDir, { recursive: true, force: true })
})

describe('Phase 5 — Measurements, Quantities, Calculator, and Costs (PostgreSQL + RLS + HTTP)', () => {
  it('calculates area with openings deduction, volume, length, count, and supports atomic calculator save with idempotency', async () => {
    const reqId = randomUUID()
    // Area: (10 * 4 * 2) - 4.5 = 75.5 m2, unitPrice: 12.5 => estimated amount = 943.75 SAR
    const createRes = await apiJson(`projects/${sharedProjectId}/measurements`, 'POST', supA.cookie, {
      method: 'area',
      label: 'دهان جدران القاعة',
      length: '10',
      width: '4',
      itemCount: '2',
      deduction: '4.5',
      observationId: sharedObsId,
      quantityDescription: 'بند دهان جدران القاعة',
      estimatedUnitPrice: '12.5',
      currency: 'SAR',
      clientRequestId: reqId,
    })
    expect(createRes.status).toBe(201)
    const created = (await createRes.json()) as {
      measurement: MeasurementRecord
      quantityItem: QuantityItemRecord | null
      costItem: CostItemRecord | null
      deduplicated: boolean
    }
    expect(created.deduplicated).toBe(false)
    expect(created.measurement.computedQuantity).toBe('75.5')
    expect(created.measurement.deduction).toBe('4.5')
    expect(created.measurement.observationId).toBe(sharedObsId)
    expect(created.measurement.createdByName).toBe('المشرف أ للكميات')
    expect(created.quantityItem).not.toBeNull()
    expect(created.quantityItem!.resolvedQuantity).toBe('75.5')
    expect(created.quantityItem!.linkedObservationIds).toEqual([sharedObsId])
    expect(created.costItem).not.toBeNull()
    expect(created.costItem!.kind).toBe('estimated')
    expect(created.costItem!.amount).toBe('943.75')

    // Replay with the same clientRequestId must deduplicate cleanly (HTTP 200, same IDs).
    const replayRes = await apiJson(`projects/${sharedProjectId}/measurements`, 'POST', supA.cookie, {
      method: 'area',
      label: 'دهان جدران القاعة',
      length: '10',
      width: '4',
      itemCount: '2',
      deduction: '4.5',
      observationId: sharedObsId,
      quantityDescription: 'بند دهان جدران القاعة',
      estimatedUnitPrice: '12.5',
      currency: 'SAR',
      clientRequestId: reqId,
    })
    expect(replayRes.status).toBe(200)
    const replayed = (await replayRes.json()) as { measurement: MeasurementRecord; deduplicated: boolean }
    expect(replayed.deduplicated).toBe(true)
    expect(replayed.measurement.id).toBe(created.measurement.id)

    // Volume: 5 * 4 * 0.25 * 2 = 10 m3 (without observation link).
    const volRes = await apiJson(`projects/${sharedProjectId}/measurements`, 'POST', supB.cookie, {
      method: 'volume',
      label: 'صبة خرسانة الممر',
      length: '5',
      width: '4',
      height: '0.25',
      itemCount: '2',
    })
    expect(volRes.status).toBe(201)
    const volBody = (await volRes.json()) as { measurement: MeasurementRecord }
    expect(volBody.measurement.computedQuantity).toBe('10')
    expect(volBody.measurement.unit).toBe('m3')

    // Length: 12.5 * 3 = 37.5 m.
    const lenRes = await apiJson(`projects/${sharedProjectId}/measurements`, 'POST', supA.cookie, {
      method: 'length',
      label: 'كابل إنارة',
      length: '12.5',
      itemCount: '3',
    })
    expect(lenRes.status).toBe(201)
    expect(((await lenRes.json()) as { measurement: MeasurementRecord }).measurement.computedQuantity).toBe('37.5')

    // Count: 18 items.
    const cntRes = await apiJson(`projects/${sharedProjectId}/measurements`, 'POST', supA.cookie, {
      method: 'count',
      label: 'مراوح سقفية',
      itemCount: '18',
    })
    expect(cntRes.status).toBe(201)
    expect(((await cntRes.json()) as { measurement: MeasurementRecord }).measurement.computedQuantity).toBe('18')
  })

  it('keeps unknown (NULL) amounts separate from zero and never duplicates totals in shared projects', async () => {
    // Shared project has TWO responsible supervisors (supA & supB).
    // Add an actual cost with directAmount = 900.25 SAR for the existing quantity item.
    const qtyList = (await (await apiJson(`projects/${sharedProjectId}/quantities`, 'GET', supA.cookie)).json()) as QuantityItemRecord[]
    expect(qtyList.length).toBe(1)
    const paintQty = qtyList[0]!

    const actualRes = await apiJson(`projects/${sharedProjectId}/costs`, 'POST', supB.cookie, {
      quantityId: paintQty.id,
      kind: 'actual',
      directAmount: '900.25',
      currency: 'SAR',
      verificationStatus: 'verified',
      notes: 'فاتورة التنفيذ الفعلية',
    })
    expect(actualRes.status).toBe(201)
    const actualItem = (await actualRes.json()) as CostItemRecord
    expect(actualItem.amount).toBe('900.25')
    expect(actualItem.unitPrice).toBeNull()

    // Add a second quantity item with unknown quantity (NULL) and an unpriced estimated cost.
    const qty2Res = await apiJson(`projects/${sharedProjectId}/quantities`, 'POST', supA.cookie, {
      description: 'بند سجاد قيد التقدير',
      unit: 'm2',
      quantity: null,
    })
    expect(qty2Res.status).toBe(201)
    const qty2 = (await qty2Res.json()) as QuantityItemRecord
    expect(qty2.resolvedQuantity).toBeNull()

    const unpricedCostRes = await apiJson(`projects/${sharedProjectId}/costs`, 'POST', supA.cookie, {
      quantityId: qty2.id,
      kind: 'estimated',
      unitPrice: null,
      directAmount: null,
      currency: 'SAR',
    })
    expect(unpricedCostRes.status).toBe(201)
    const unpricedCost = (await unpricedCostRes.json()) as CostItemRecord
    expect(unpricedCost.amount).toBeNull()

    // Check totals: estimated has 1 known (943.75) + 1 unknown => knownSubtotal='943.75', unknownCount=1, total=null (NOT 0!).
    // Actual has 1 known (900.25) + 0 unknown => total='900.25' (counted ONCE despite 2 responsible supervisors!).
    const costsRes = await apiJson(`projects/${sharedProjectId}/costs`, 'GET', supA.cookie)
    expect(costsRes.status).toBe(200)
    const costs = (await costsRes.json()) as ProjectCostsResponse
    expect(costs.totals.length).toBe(1)
    const sar = costs.totals[0]!
    expect(sar.currency).toBe('SAR')
    expect(sar.estimated.itemCount).toBe(2)
    expect(sar.estimated.unknownCount).toBe(1)
    expect(sar.estimated.knownSubtotal).toBe('943.75')
    expect(sar.estimated.total).toBeNull()
    expect(sar.actual.itemCount).toBe(1)
    expect(sar.actual.unknownCount).toBe(0)
    expect(sar.actual.knownSubtotal).toBe('900.25')
    expect(sar.actual.total).toBe('900.25')

    // Soft-archiving the unpriced cost removes it from active totals, resolving estimated.total to 943.75.
    const archiveRes = await apiJson(`projects/${sharedProjectId}/costs/${unpricedCost.id}/archive`, 'POST', supA.cookie, {})
    expect(archiveRes.status).toBe(204)

    const costsAfter = (await (await apiJson(`projects/${sharedProjectId}/costs`, 'GET', supA.cookie)).json()) as ProjectCostsResponse
    expect(costsAfter.totals[0]!.estimated.unknownCount).toBe(0)
    expect(costsAfter.totals[0]!.estimated.total).toBe('943.75')
    expect(costsAfter.items.some((item) => item.id === unpricedCost.id)).toBe(false)

    // Verify DB row is preserved (soft archive, not hard delete) and audit_events recorded the archive.
    const dbRow = await owner.query('SELECT archived_at FROM app.cost_items WHERE id=$1', [unpricedCost.id])
    expect(dbRow.rows[0]?.archived_at).not.toBeNull()
    const auditRes = await owner.query(
      "SELECT operation FROM app.audit_events WHERE table_name='cost_items' AND record_id=$1 ORDER BY occurred_at, id",
      [unpricedCost.id],
    )
    expect(auditRes.rows.map((r) => r.operation)).toEqual(['INSERT', 'UPDATE'])
  })

  it('rejects invalid numbers, negative values, deduction exceeding gross area, dual pricing, cross-project links, and duplicate active costs', async () => {
    // Negative dimension
    const negRes = await apiJson(`projects/${sharedProjectId}/measurements`, 'POST', supA.cookie, {
      method: 'area',
      length: '-5',
      width: '4',
    })
    expect(negRes.status).toBe(400)

    // NaN / non-numeric string
    const nanRes = await apiJson(`projects/${sharedProjectId}/measurements`, 'POST', supA.cookie, {
      method: 'area',
      length: 'NaN',
      width: '4',
    })
    expect(nanRes.status).toBe(400)

    // Infinity string
    const infRes = await apiJson(`projects/${sharedProjectId}/measurements`, 'POST', supA.cookie, {
      method: 'length',
      length: 'Infinity',
    })
    expect(infRes.status).toBe(400)

    // Deduction > gross area (3 * 2 * 1 = 6 < 10)
    const badDeductRes = await apiJson(`projects/${sharedProjectId}/measurements`, 'POST', supA.cookie, {
      method: 'area',
      length: '3',
      width: '2',
      itemCount: '1',
      deduction: '10',
    })
    expect(badDeductRes.status).toBe(400)

    // Cross-project observation linkage
    const crossObsRes = await apiJson(`projects/${sharedProjectId}/measurements`, 'POST', supA.cookie, {
      method: 'count',
      itemCount: '5',
      observationId: otherObsId,
    })
    expect(crossObsRes.status).toBe(400)

    // Both unitPrice and directAmount simultaneously
    const qtyList = (await (await apiJson(`projects/${sharedProjectId}/quantities`, 'GET', supA.cookie)).json()) as QuantityItemRecord[]
    const qtyId = qtyList.find((q) => q.description === 'بند دهان جدران القاعة')!.id
    const dualPriceRes = await apiJson(`projects/${sharedProjectId}/costs`, 'POST', supA.cookie, {
      quantityId: qtyId,
      kind: 'estimated',
      unitPrice: '10',
      directAmount: '100',
    })
    expect(dualPriceRes.status).toBe(400)

    // Duplicate active cost for same (quantityId, kind, currency)
    const dupCostRes = await apiJson(`projects/${sharedProjectId}/costs`, 'POST', supA.cookie, {
      quantityId: qtyId,
      kind: 'estimated',
      unitPrice: '20',
      currency: 'SAR',
    })
    expect(dupCostRes.status).toBe(409)
  })

  it('enforces RLS & API permissions, preserves historical createdByName, blocks hard DELETE, and revokes write immediately on transfer', async () => {
    // Non-assigned supervisor can read (200) with canEdit=false, but cannot write (403).
    const readMeas = await apiJson(`projects/${sharedProjectId}/measurements`, 'GET', outsiderSup.cookie)
    expect(readMeas.status).toBe(200)
    const outsiderMeasList = (await readMeas.json()) as MeasurementRecord[]
    expect(outsiderMeasList.length).toBeGreaterThan(0)
    expect(outsiderMeasList.every((m) => m.canEdit === false)).toBe(true)

    const readCosts = await apiJson(`projects/${sharedProjectId}/costs`, 'GET', outsiderSup.cookie)
    expect(readCosts.status).toBe(200)
    expect(((await readCosts.json()) as ProjectCostsResponse).items.every((c) => c.canEdit === false)).toBe(true)

    expect(
      (await apiJson(`projects/${sharedProjectId}/measurements`, 'POST', outsiderSup.cookie, { method: 'count', itemCount: '1' })).status,
    ).toBe(403)
    expect(
      (await apiJson(`projects/${sharedProjectId}/quantities`, 'POST', outsiderSup.cookie, { description: 'مرفوض', unit: 'item', quantity: '1' }))
        .status,
    ).toBe(403)
    expect(
      (await apiJson(`projects/${sharedProjectId}/measurements/${outsiderMeasList[0]!.id}/archive`, 'POST', outsiderSup.cookie, {})).status,
    ).toBe(403)

    // Unassigned employee cannot even read via service/RLS.
    await expect(quantitiesService.listMeasurements({ userId: unassignedEmployeeId }, sharedProjectId)).rejects.toThrow()
    await expect(quantitiesService.listCosts({ userId: unassignedEmployeeId }, sharedProjectId)).rejects.toThrow()

    // Direct DELETE by masajid_runtime is forbidden on measurements, quantity_items, cost_items.
    await expect(runtime.query('DELETE FROM app.measurements WHERE project_id=$1', [sharedProjectId])).rejects.toThrow()
    await expect(runtime.query('DELETE FROM app.quantity_items WHERE project_id=$1', [sharedProjectId])).rejects.toThrow()
    await expect(runtime.query('DELETE FROM app.cost_items WHERE project_id=$1', [sharedProjectId])).rejects.toThrow()

    // Create measurement + quantity + cost on independentProjectId by supA.
    const indRes = await apiJson(`projects/${independentProjectId}/measurements`, 'POST', supA.cookie, {
      method: 'length',
      label: 'سياج خارجي',
      length: '20',
      itemCount: '1',
      quantityDescription: 'سياج الحوش',
      estimatedUnitPrice: '50',
      currency: 'SAR',
    })
    expect(indRes.status).toBe(201)
    const indBody = (await indRes.json()) as {
      measurement: MeasurementRecord
      quantityItem: QuantityItemRecord
      costItem: CostItemRecord
    }
    const origCreatedAt = indBody.measurement.createdAt
    const origQtyCreatedAt = indBody.quantityItem.createdAt
    const origCostCreatedAt = indBody.costItem.createdAt

    // Rename supA in app.users, then edit measurement, quantity, and cost: historical createdByName & createdAt MUST NOT change.
    await owner.query("UPDATE app.users SET display_name='اسم جديد لاحقًا' WHERE id=$1", [supA.id])

    const patchMeasRes = await apiJson(
      `projects/${independentProjectId}/measurements/${indBody.measurement.id}`,
      'PATCH',
      supA.cookie,
      { label: 'سياج خارجي محدّث', length: '25' },
    )
    expect(patchMeasRes.status).toBe(200)
    const patchedMeas = (await patchMeasRes.json()) as MeasurementRecord
    expect(patchedMeas.computedQuantity).toBe('25')
    expect(patchedMeas.createdByName).toBe('المشرف أ للكميات')
    expect(patchedMeas.createdAt).toBe(origCreatedAt)

    const patchQtyRes = await apiJson(
      `projects/${independentProjectId}/quantities/${indBody.quantityItem.id}`,
      'PATCH',
      supA.cookie,
      { notes: 'تم التحديث بعد المعاينة' },
    )
    expect(patchQtyRes.status).toBe(200)
    const patchedQty = (await patchQtyRes.json()) as QuantityItemRecord
    expect(patchedQty.createdByName).toBe('المشرف أ للكميات')
    expect(patchedQty.createdAt).toBe(origQtyCreatedAt)
    expect(patchedQty.resolvedQuantity).toBe('25')

    const patchCostRes = await apiJson(
      `projects/${independentProjectId}/costs/${indBody.costItem.id}`,
      'PATCH',
      supA.cookie,
      { unitPrice: '60', verificationStatus: 'verified' },
    )
    expect(patchCostRes.status).toBe(200)
    const patchedCost = (await patchCostRes.json()) as CostItemRecord
    expect(patchedCost.amount).toBe('1500')
    expect(patchedCost.createdByName).toBe('المشرف أ للكميات')
    expect(patchedCost.createdAt).toBe(origCostCreatedAt)

    // Transfer responsibility of independentProjectId from supA to supB => supA immediately loses write access (403).
    await projectService.transfer(
      { userId: adminId },
      { projectId: independentProjectId, targetId: supB.id, targetMosqueId: supB.file, reason: 'نقل مسؤولية لاختبار الصلاحيات' },
    )

    expect(
      (await apiJson(`projects/${independentProjectId}/measurements`, 'POST', supA.cookie, { method: 'count', itemCount: '1' })).status,
    ).toBe(403)
    expect(
      (await apiJson(`projects/${independentProjectId}/measurements/${indBody.measurement.id}`, 'PATCH', supA.cookie, { label: 'محاولة بعد النقل' }))
        .status,
    ).toBe(403)
    expect(
      (await apiJson(`projects/${independentProjectId}/costs/${indBody.costItem.id}`, 'PATCH', supA.cookie, { unitPrice: '70' })).status,
    ).toBe(403)

    // supB (the new responsible supervisor) can now edit/manage the records!
    const supBEdit = await apiJson(
      `projects/${independentProjectId}/costs/${indBody.costItem.id}`,
      'PATCH',
      supB.cookie,
      { verificationStatus: 'approved' },
    )
    expect(supBEdit.status).toBe(200)
    expect(((await supBEdit.json()) as CostItemRecord).verificationStatus).toBe('approved')

    // Independent management assignment restores write access for supA cleanly.
    await projectService.grantManagement(
      { userId: adminId },
      { projectId: independentProjectId, targetId: supA.id, reason: 'تكليف إداري مستقل' },
    )
    const supARestored = await apiJson(
      `projects/${independentProjectId}/measurements`,
      'POST',
      supA.cookie,
      { method: 'count', label: 'بعد التكليف المستقل', itemCount: '3' },
    )
    expect(supARestored.status).toBe(201)
  })
})
