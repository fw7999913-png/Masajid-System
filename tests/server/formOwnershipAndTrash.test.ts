// Server unit & HTTP tests for Batch 3 Step 2 (Migration 020):
// - Atomic form claim race condition (409 Conflict + FORM_OWNED_BY_OTHER with Arabic owner name)
// - Post-approval auto-lock (409 Conflict + FORM_LOCKED on edit/delete)
// - Unlock, release, and transfer ownership actions
// - Trash Bin guards: viewer blocked (403), supervisor blocked from restore/purge (403)
// - Narrow Rafid markers for viewer on approved forms and daily visits while blocking edits
import { createServer } from 'node:http'
import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import type { Pool } from 'pg'
import { describe, expect, it } from 'vitest'
import { createApi } from '../../server/http/api.ts'

const VALID_TOKEN = 'B'.repeat(43)
const PID = '11111111-1111-4111-8111-111111111111'
const SID = '22222222-2222-4222-8222-222222222222'
const VID = '33333333-3333-4333-8333-333333333333'
const TID = '44444444-4444-4444-8444-444444444444'
const TV_ID = '55555555-5555-4555-8555-555555555555'
const USER_A = '66666666-6666-4666-8666-666666666666'
const USER_B = '77777777-7777-4777-8777-777777777777'

interface MockSubState {
  status: 'draft' | 'completed'
  isLocked: boolean
  ownerUserId: string | null
  ownerName: string
  rafidTransferredAt: string | null
  rafidTransferredBy: string | null
  rafidTransferredByName: string
  raceClaimedBy?: string
}

function buildSubmissionRow(state: MockSubState, actorId: string, isDeptManager: boolean, canEdit: boolean) {
  return {
    id: SID,
    projectId: PID,
    templateId: TID,
    templateCode: 'F01',
    templateTitle: 'استمارة تجريبية',
    categoryCode: 'prep_foundations',
    categoryLabel: 'التجهيز',
    templateVersionId: TV_ID,
    templateVersion: 1,
    schemaSnapshot: { sections: [{ key: 's1', title: 'قسم 1', repeatable: false, fields: [{ key: 'f1', label: 'حقل', type: 'text' }] }] },
    visitId: null,
    title: 'استمارة فحص',
    stageName: 'التجهيز',
    stageStartDate: null,
    stageEndDate: null,
    status: state.status,
    payload: { contexts: {} },
    generalNotes: '',
    createdBy: USER_A,
    createdByName: 'المشرف أ',
    createdAt: '2026-12-30T10:00:00.000Z',
    updatedAt: '2026-12-30T10:00:00.000Z',
    ownerUserId: state.ownerUserId,
    ownerName: state.ownerName,
    claimedAt: state.ownerUserId ? '2026-12-30T10:05:00.000Z' : null,
    isLocked: state.isLocked,
    approvedBy: state.isLocked ? USER_A : null,
    approvedByName: state.isLocked ? 'المشرف أ' : '',
    approvedAt: state.isLocked ? '2026-12-30T10:10:00.000Z' : null,
    rafidTransferredAt: state.rafidTransferredAt,
    rafidTransferredBy: state.rafidTransferredBy,
    rafidTransferredByName: state.rafidTransferredByName,
    canEdit,
    isDeptManager,
    isOwner: state.ownerUserId === actorId,
  }
}

describe('Batch 3 Step 2 — Form Ownership, Locking, Trash Guards & Rafid Viewer', () => {
  it('handles 409 atomic claim race, post-approval lock, unlock/release/transfer, trash guards, and viewer Rafid markers', async () => {
    let sessionUser = {
      id: USER_A,
      name: 'المشرف أ',
      roles: ['supervisor'],
      account_type: 'internal',
      module_access: { projects: 'supervisor', inventory: 'hidden', management: 'hidden' },
      default_landing_module: 'projects',
    }

    const subState: MockSubState = {
      status: 'draft',
      isLocked: false,
      ownerUserId: null,
      ownerName: '',
      rafidTransferredAt: null,
      rafidTransferredBy: null,
      rafidTransferredByName: '',
    }

    const fakePool = {
      query: async (sql: string) => {
        if (sql.includes('session_user_v4')) {
          return {
            rows: [
              {
                ...sessionUser,
                renewed: false,
                expires_at: new Date(Date.now() + 7_776_000_000).toISOString(),
              },
            ],
          }
        }
        return { rows: [] }
      },
      connect: async () => {
        let actorId = USER_A
        const isDeptManager = () =>
          sessionUser.roles.includes('system_admin') || sessionUser.module_access.projects === 'dept_manager'
        const isViewerOnly = () =>
          sessionUser.module_access.projects === 'viewer' && !sessionUser.roles.includes('system_admin')

        return {
          query: async (sql: string, params?: unknown[]) => {
            if (sql.includes('pg_roles')) return { rows: [{ unsafe: false }] }
            if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') return { rows: [] }
            if (sql.includes("set_config('masajid.actor_id'")) {
              actorId = String(params?.[0] ?? USER_A)
              return { rows: [] }
            }

            // updateSubmission pre-check
            if (sql.includes('internal.edits_form_submission(s.id) AS allowed')) {
              const allowed =
                !isViewerOnly() &&
                !subState.isLocked &&
                (isDeptManager() || subState.ownerUserId === null || subState.ownerUserId === actorId)
              return {
                rows: [
                  {
                    exists: true,
                    allowed,
                    isLocked: subState.isLocked,
                    ownerUserId: subState.ownerUserId,
                    ownerName: subState.ownerName,
                    isDeptManager: isDeptManager(),
                    actorName: sessionUser.name,
                    schemaSnapshot: { sections: [{ key: 's1', title: 'قسم 1', repeatable: false, fields: [{ key: 'f1', label: 'حقل', type: 'text' }] }] },
                  },
                ],
              }
            }

            // Atomic conditional claim UPDATE ... WHERE owner_user_id IS NULL
            if (sql.includes('UPDATE app.engineering_form_submissions') && sql.includes('owner_user_id IS NULL')) {
              if (subState.raceClaimedBy) {
                // Simulate another supervisor claiming it concurrently before our UPDATE committed
                subState.ownerUserId = USER_B
                subState.ownerName = subState.raceClaimedBy
                subState.raceClaimedBy = undefined
                return { rowCount: 0, rows: [] }
              }
              subState.ownerUserId = actorId
              subState.ownerName = sessionUser.name
              if (sql.includes('is_locked=true')) {
                subState.status = 'completed'
                subState.isLocked = true
              }
              return { rowCount: 1, rows: [] }
            }

            // Conflict re-read after race
            if (sql.includes('SELECT owner_name AS "ownerName", is_locked AS "isLocked"')) {
              return { rows: [{ ownerName: subState.ownerName, isLocked: subState.isLocked }] }
            }

            // Normal UPDATE (owned draft)
            if (sql.includes('UPDATE app.engineering_form_submissions')) {
              if (subState.isLocked) return { rowCount: 0, rows: [] }
              if (sql.includes('is_locked=true')) {
                subState.status = 'completed'
                subState.isLocked = true
              }
              return { rowCount: 1, rows: [] }
            }

            // unlock / release / transfer / rafid RPCs
            if (sql.includes('app.unlock_form_submission')) {
              if (!isDeptManager()) throw new Error('DEPT_MANAGER_REQUIRED')
              subState.isLocked = false
              subState.status = 'draft'
              return { rows: [{ ok: true }] }
            }
            if (sql.includes('app.release_form_submission')) {
              if (subState.isLocked && !isDeptManager()) throw new Error('FORM_LOCKED')
              if (!isDeptManager() && subState.ownerUserId !== actorId) throw new Error('FORM_OWNED_BY_OTHER')
              subState.ownerUserId = null
              subState.ownerName = ''
              return { rows: [{ ok: true }] }
            }
            if (sql.includes('app.transfer_form_submission')) {
              if (!isDeptManager()) throw new Error('DEPT_MANAGER_REQUIRED')
              subState.ownerUserId = String(params?.[2] ?? USER_B)
              subState.ownerName = 'المشرف ب'
              return { rows: [{ ok: true }] }
            }
            if (sql.includes('app.set_form_rafid_transferred')) {
              if (subState.status !== 'completed') throw new Error('FORM_NOT_APPROVED')
              const transferred = Boolean(params?.[2])
              subState.rafidTransferredAt = transferred ? '2026-12-30T11:00:00.000Z' : null
              subState.rafidTransferredBy = transferred ? actorId : null
              subState.rafidTransferredByName = transferred ? sessionUser.name : ''
              return { rows: [{ result: { transferred } }] }
            }
            if (sql.includes('app.set_visit_rafid_status')) {
              const st = String(params?.[2] ?? 'uploaded')
              return {
                rows: [
                  {
                    result: {
                      visitId: VID,
                      rafidStatus: st,
                      rafidUploadedAt: st === 'uploaded' ? '2026-12-30T11:05:00.000Z' : null,
                    },
                  },
                ],
              }
            }

            // selectSingleSubmission + attachments
            if (sql.includes('FROM app.engineering_form_submissions s')) {
              const canEdit =
                !isViewerOnly() &&
                !subState.isLocked &&
                (isDeptManager() || subState.ownerUserId === null || subState.ownerUserId === actorId)
              return { rows: [buildSubmissionRow(subState, actorId, isDeptManager(), canEdit)] }
            }
            if (sql.includes('FROM app.attachments')) {
              return { rows: [] }
            }
            if (sql.includes('SELECT internal.edits_form_submission(id) AS allowed, is_locked')) {
              return { rows: [{ allowed: !subState.isLocked && !isViewerOnly(), isLocked: subState.isLocked }] }
            }
            return { rows: [] }
          },
          release: () => {},
        }
      },
    } as unknown as Pool

    const server = createServer()
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
    server.on('request', createApi(fakePool, origin))

    const req = (path: string, method: string, body?: unknown) =>
      fetch(`${origin}/api/${path}`, {
        method,
        headers: {
          Origin: origin,
          Cookie: `masajid_local=${VALID_TOKEN}`,
          ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      })

    try {
      // 1. Atomic claim race condition -> 409 Conflict with FORM_OWNED_BY_OTHER and claiming supervisor's name
      subState.raceClaimedBy = 'م. خالد العتيبي'
      const raceRes = await req(`projects/${PID}/forms/submissions/${SID}`, 'PATCH', { title: 'تعديل أول' })
      expect(raceRes.status).toBe(409)
      const raceBody = (await raceRes.json()) as { code: string; message: string }
      expect(raceBody.code).toBe('FORM_OWNED_BY_OTHER')
      expect(raceBody.message).toContain('م. خالد العتيبي')

      // 2. Non-owner supervisor cannot edit owned form -> 409 FORM_OWNED_BY_OTHER
      const otherEditRes = await req(`projects/${PID}/forms/submissions/${SID}`, 'PATCH', { title: 'تعديل آخر' })
      expect(otherEditRes.status).toBe(409)
      expect(((await otherEditRes.json()) as { code: string }).code).toBe('FORM_OWNED_BY_OTHER')

      // 3. Supervisor cannot unlock or transfer -> 403
      expect((await req(`projects/${PID}/forms/submissions/${SID}/unlock`, 'POST', {})).status).toBe(403)
      expect((await req(`projects/${PID}/forms/submissions/${SID}/transfer`, 'POST', { newOwnerId: USER_A })).status).toBe(403)

      // 4. Dept manager transfers ownership to USER_A, then USER_A approves -> auto-locks
      sessionUser = {
        ...sessionUser,
        module_access: { projects: 'dept_manager', inventory: 'hidden', management: 'hidden' },
      }
      const transferRes = await req(`projects/${PID}/forms/submissions/${SID}/transfer`, 'POST', { newOwnerId: USER_A })
      expect(transferRes.status).toBe(200)

      const approveRes = await req(`projects/${PID}/forms/submissions/${SID}`, 'PATCH', { status: 'completed' })
      expect(approveRes.status).toBe(200)
      const approved = (await approveRes.json()) as { isLocked: boolean; status: string }
      expect(approved.status).toBe('completed')
      expect(approved.isLocked).toBe(true)

      // 5. Locked form rejects both PATCH and archive with 409 FORM_LOCKED (even for dept_manager until unlocked)
      const lockedEdit = await req(`projects/${PID}/forms/submissions/${SID}`, 'PATCH', { title: 'بعد القفل' })
      expect(lockedEdit.status).toBe(409)
      expect(((await lockedEdit.json()) as { code: string }).code).toBe('FORM_LOCKED')

      const lockedArchive = await req(`projects/${PID}/forms/submissions/${SID}/archive`, 'POST', {})
      expect(lockedArchive.status).toBe(409)

      // 6. Viewer (Rafid staff):
      //    - Blocked from trash (GET /api/trash, delete, restore, purge -> 403)
      //    - Allowed to mark Rafid on approved form AND daily visit (200)
      //    - Blocked from editing unlocked form (403)
      sessionUser = {
        id: USER_B,
        name: 'موظف رافد',
        roles: ['employee'],
        account_type: 'internal',
        module_access: { projects: 'viewer', inventory: 'hidden', management: 'hidden' },
        default_landing_module: 'projects',
      }
      expect((await req('trash', 'GET')).status).toBe(403)
      expect((await req('trash/delete', 'POST', { entityType: 'visit', entityId: VID })).status).toBe(403)
      expect((await req('trash/restore', 'POST', { entityType: 'visit', entityId: VID })).status).toBe(403)
      expect((await req('trash/purge', 'POST', { entityType: 'visit', entityId: VID })).status).toBe(403)

      const formRafidRes = await req(`projects/${PID}/forms/submissions/${SID}/rafid`, 'POST', { transferred: true })
      expect(formRafidRes.status).toBe(200)
      const formRafidBody = (await formRafidRes.json()) as { rafidTransferredAt: string | null; rafidTransferredByName: string }
      expect(formRafidBody.rafidTransferredAt).toBeTruthy()
      expect(formRafidBody.rafidTransferredByName).toBe('موظف رافد')

      const visitRafidRes = await req(`projects/${PID}/visits/${VID}/rafid`, 'POST', { rafidStatus: 'uploaded' })
      expect(visitRafidRes.status).toBe(200)
      expect(((await visitRafidRes.json()) as { rafidStatus: string }).rafidStatus).toBe('uploaded')

      // 7. Dept manager unlocks and releases ownership -> supervisor blocked from trash restore/purge (403)
      sessionUser = {
        id: USER_A,
        name: 'مدير القسم',
        roles: ['supervisor'],
        account_type: 'internal',
        module_access: { projects: 'dept_manager', inventory: 'hidden', management: 'hidden' },
        default_landing_module: 'projects',
      }
      const unlockRes = await req(`projects/${PID}/forms/submissions/${SID}/unlock`, 'POST', {})
      expect(unlockRes.status).toBe(200)
      expect(((await unlockRes.json()) as { isLocked: boolean }).isLocked).toBe(false)

      const releaseRes = await req(`projects/${PID}/forms/submissions/${SID}/release`, 'POST', {})
      expect(releaseRes.status).toBe(200)
      expect(((await releaseRes.json()) as { ownerUserId: string | null }).ownerUserId).toBeNull()

      // Supervisor cannot restore or purge trash
      sessionUser = {
        ...sessionUser,
        module_access: { projects: 'supervisor', inventory: 'hidden', management: 'hidden' },
      }
      expect((await req('trash/restore', 'POST', { entityType: 'visit', entityId: VID })).status).toBe(403)
      expect((await req('trash/purge', 'POST', { entityType: 'visit', entityId: VID })).status).toBe(403)

      // Viewer still blocked from editing unlocked unowned form (403)
      sessionUser = {
        id: USER_B,
        name: 'موظف رافد',
        roles: ['employee'],
        account_type: 'internal',
        module_access: { projects: 'viewer', inventory: 'hidden', management: 'hidden' },
        default_landing_module: 'projects',
      }
      expect((await req(`projects/${PID}/forms/submissions/${SID}`, 'PATCH', { title: 'محاولة تعديل' })).status).toBe(403)
    } finally {
      server.close()
    }
  })
})
