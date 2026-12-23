import type { Pool, PoolClient } from 'pg'
import { ids, inputObject, text, uuid, ValidationError } from '../contracts/validation.ts'
import { requirePermission } from '../domain/authorization.ts'
import { NotFoundError } from '../domain/errors.ts'
import { withActor, type TrustedSession } from '../data/session.ts'

import { projectRecords } from '../data/projectRecords.ts'
import type { FileChoice } from '../../shared/projects.ts'

async function permission(client: PoolClient, kind: 'read' | 'member' | 'manage' | 'admin' | 'edit' | 'approve', id?: string): Promise<void> {
  const queries = {
    read: 'SELECT internal.can_read($1) AS allowed', member: 'SELECT internal.member_of($1) AS allowed',
    manage: 'SELECT internal.manages($1) AS allowed', edit: 'SELECT internal.edits_observation($1) AS allowed',
    admin: "SELECT internal.has_role('system_admin') AS allowed", approve: "SELECT internal.has_role('lesson_approver') AS allowed",
  }
  const result = await client.query<{allowed: boolean}>(queries[kind], id ? [id] : [])
  requirePermission(result.rows[0]?.allowed === true)
}

export class ProjectService {
  private readonly pool: Pool
  constructor(pool: Pool) { this.pool = pool }

  async list(session: TrustedSession) {
    return withActor(this.pool, session, db => projectRecords(db, null))
  }

  async find(session: TrustedSession, projectId: string) {
    const id = uuid(projectId, 'projectId')
    return withActor(this.pool, session, async db => (await projectRecords(db, id))[0])
  }

  async fileChoices(session: TrustedSession) {
    return withActor(this.pool, session, async db => {
      requirePermission((await db.query("SELECT internal.has_role('supervisor') AS allowed")).rows[0].allowed)
      return (await db.query<FileChoice>(
        `SELECT c.id, c.name, c."ownerId", c."ownerName", mf.location
         FROM app.project_file_choices() c
         LEFT JOIN app.mosque_files mf ON mf.id = c.id`,
      )).rows
    })
  }

  async updateBasics(session: TrustedSession, projectId: string, input: unknown) {
    const id = uuid(projectId, 'projectId')
    const data = inputObject(input, ['name', 'status'])
    const name = text(data.name, 'name', 200)
    if (typeof data.status !== 'string' || !['planned', 'active', 'completed', 'archived'].includes(data.status)) {
      throw new ValidationError('Invalid status')
    }
    await withActor(this.pool, session, async db => {
      await permission(db, 'manage', id)
      const result = await db.query('UPDATE app.projects SET name=$2,status=$3 WHERE id=$1', [id, name, data.status])
      requirePermission(result.rowCount === 1)
    })
  }

  async create(session: TrustedSession, input: unknown): Promise<string> {
    const data = inputObject(input, ['name', 'kind', 'mosqueIds', 'managerIds', 'newMosque'])
    const name = text(data.name, 'name', 200)
    if (data.kind !== 'independent' && data.kind !== 'shared') throw new ValidationError('Invalid project kind')
    const managerIds = ids(data.managerIds, 'managerIds')

    let newMosqueSpec: { name: string; location: string | null } | null = null
    if (data.newMosque !== undefined) {
      const nm = inputObject(data.newMosque, ['name', 'location'])
      const mosqueName = text(nm.name, 'newMosque.name', 200)
      const mosqueLocation =
        nm.location === undefined || nm.location === null || (typeof nm.location === 'string' && !nm.location.trim())
          ? null
          : text(nm.location, 'newMosque.location', 200)
      newMosqueSpec = { name: mosqueName, location: mosqueLocation }
    }

    const baseMosqueIds =
      newMosqueSpec && (data.mosqueIds === undefined || (Array.isArray(data.mosqueIds) && data.mosqueIds.length === 0))
        ? []
        : ids(data.mosqueIds, 'mosqueIds')

    return withActor(this.pool, session, async (db) => {
      const role = await db.query<{ allowed: boolean }>("SELECT internal.has_role('supervisor') AS allowed")
      requirePermission(role.rows[0]?.allowed === true)

      let mosqueIds = baseMosqueIds
      if (newMosqueSpec) {
        const ws = await db.query<{ id: string }>(
          'SELECT id FROM app.workspaces WHERE owner_id = internal.actor() LIMIT 1',
        )
        const workspaceId = ws.rows[0]?.id
        if (!workspaceId) throw new ValidationError('Supervisor workspace not found')
        const createdMosque = await db.query<{ id: string }>(
          'INSERT INTO app.mosque_files(workspace_id, name, location) VALUES($1, $2, $3) RETURNING id',
          [workspaceId, newMosqueSpec.name, newMosqueSpec.location],
        )
        mosqueIds = [createdMosque.rows[0]!.id, ...baseMosqueIds]
      }

      const result = await db.query<{ id: string }>('SELECT app.create_project($1,$2,$3,$4) AS id', [
        name,
        data.kind,
        mosqueIds,
        managerIds,
      ])
      return result.rows[0]!.id
    })
  }
  async addVisit(session: TrustedSession, input: unknown): Promise<string> {
    const data = inputObject(input,['projectId','occurredAt','notes'])
    const project = uuid(data.projectId,'projectId')
    if (typeof data.occurredAt !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d{1,3})?)?(?:Z|[+-]\d\d:\d\d)$/.test(data.occurredAt) || Number.isNaN(Date.parse(data.occurredAt))) throw new ValidationError('Invalid timestamp')
    const notes = data.notes === undefined ? '' : text(data.notes,'notes',10000)
    return withActor(this.pool,session,async (db) => {
      await permission(db,'member',project)
      return (await db.query<{id:string}>('INSERT INTO app.visits(project_id,occurred_at,notes) VALUES($1,$2,$3) RETURNING id',[project,data.occurredAt,notes])).rows[0]!.id
    })
  }
  async addObservation(session: TrustedSession, input: unknown): Promise<string> {
    const data = inputObject(input,['projectId','visitId','description','location','category'])
    const project = uuid(data.projectId,'projectId'), visit = uuid(data.visitId,'visitId')
    const description = text(data.description,'description',10000)
    const location = data.location == null ? null : text(data.location,'location',500)
    const category = data.category == null ? null : text(data.category,'category',50)
    return withActor(this.pool,session,async (db) => {
      await permission(db,'member',project)
      return (await db.query<{id:string}>('INSERT INTO app.observations(project_id,visit_id,description,location,category_code) VALUES($1,$2,$3,$4,$5) RETURNING id',[project,visit,description,location,category])).rows[0]!.id
    })
  }
  async editObservation(session: TrustedSession, observationId: string, input: unknown): Promise<void> {
    const id = uuid(observationId,'observationId'), data = inputObject(input,['description'])
    const description = text(data.description,'description',10000)
    await withActor(this.pool,session,async (db) => {
      await permission(db,'edit',id)
      const result = await db.query('UPDATE app.observations SET description=$1 WHERE id=$2',[description,id])
      if (result.rowCount !== 1) throw new NotFoundError('Observation not found')
    })
  }
  async transfer(session: TrustedSession, input: unknown): Promise<void> {
    const data = inputObject(input,['projectId','targetId','targetMosqueId','reason'])
    const project = uuid(data.projectId,'projectId'), target = uuid(data.targetId,'targetId'), targetMosque = uuid(data.targetMosqueId,'targetMosqueId'), reason = text(data.reason,'reason',1000)
    await withActor(this.pool,session,async (db) => { await permission(db,'admin'); await db.query('SELECT app.transfer_project($1,$2,$3,$4)',[project,target,reason,targetMosque]) })
  }
  async addCoSupervisor(session: TrustedSession, input: unknown): Promise<void> {
    const data = inputObject(input,['projectId','targetId','targetMosqueId','convertToShared'])
    const project = uuid(data.projectId,'projectId'), target = uuid(data.targetId,'targetId'), mosque = uuid(data.targetMosqueId,'targetMosqueId')
    if (data.convertToShared !== undefined && typeof data.convertToShared !== 'boolean') throw new ValidationError('Invalid conversion flag')
    await withActor(this.pool,session,async (db) => { await permission(db,'manage',project); await db.query('SELECT app.add_co_supervisor($1,$2,$3,$4)',[project,target,mosque,data.convertToShared ?? false]) })
  }
  async grantManagement(session: TrustedSession, input: unknown): Promise<string> {
    const data = inputObject(input,['projectId','targetId','reason'])
    const project = uuid(data.projectId,'projectId'), target = uuid(data.targetId,'targetId'), reason = text(data.reason,'reason',1000)
    return withActor(this.pool,session,async (db) => {
      await permission(db,'admin')
      return (await db.query<{id:string}>('SELECT app.grant_project_management($1,$2,$3) AS id',[project,target,reason])).rows[0]!.id
    })
  }
  async revokeManagement(session: TrustedSession, input: unknown): Promise<void> {
    const data = inputObject(input,['assignmentId','reason'])
    const id = uuid(data.assignmentId,'assignmentId'), reason = text(data.reason,'reason',1000)
    await withActor(this.pool,session,async (db) => { await permission(db,'admin'); await db.query('SELECT app.revoke_project_management($1,$2)',[id,reason]) })
  }
  async approveLesson(session: TrustedSession, versionId: string): Promise<void> {
    const id = uuid(versionId,'versionId')
    await withActor(this.pool,session,async (db) => { await permission(db,'approve'); await db.query('SELECT app.approve_lesson($1)',[id]) })
  }
}
