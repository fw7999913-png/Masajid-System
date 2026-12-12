import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import pg from 'pg'
import { ProjectService } from '../../server/services/projects.ts'
import { withActor } from '../../server/data/session.ts'
import { ForbiddenError } from '../../server/domain/authorization.ts'
import { ValidationError } from '../../server/contracts/validation.ts'

const owner = new pg.Pool({ connectionString: process.env.PHASE2_OWNER_URL })
const runtime = new pg.Pool({ connectionString: process.env.PHASE2_RUNTIME_URL })
const service = new ProjectService(runtime)
const users = ['10000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000003','10000000-0000-4000-8000-000000000004','10000000-0000-4000-8000-000000000005','10000000-0000-4000-8000-000000000006'] as const
const [admin, sup1, sup2, outsider, employee, approver] = users
const person = (userId: string) => ({ userId })
const mosque1='20000000-0000-4000-8000-000000000001', mosque2='20000000-0000-4000-8000-000000000002'
let project: string, independent: string, visit: string, observation: string
const as = <T>(user: string, run: Parameters<typeof withActor<T>>[2]) => withActor(runtime,person(user),run)

beforeAll(async () => {
  for (const [i,id] of users.entries()) await owner.query('INSERT INTO app.users(id,display_name) VALUES($1,$2)',[id,`تجريبي ${i}`])
  for (const [id,role] of [[admin,'system_admin'],[sup1,'supervisor'],[sup2,'supervisor'],[outsider,'supervisor'],[employee,'employee'],[approver,'lesson_approver']]) await owner.query('INSERT INTO app.user_roles VALUES($1,$2)',[id,role])
  for (const id of [sup1,sup2,outsider]) await owner.query('INSERT INTO app.workspaces(owner_id) VALUES($1)',[id])
  for (const [id,user] of [[mosque1,sup1],[mosque2,sup2]]) await owner.query('INSERT INTO app.mosque_files(id,workspace_id,name,created_by) SELECT $1,id,$2,$3 FROM app.workspaces WHERE owner_id=$3',[id,'مسجد تجريبي',user])
  project = await service.create(person(sup1),{name:'مشروع مشترك',kind:'shared',mosqueIds:[mosque1,mosque2],managerIds:[sup1,sup2]})
  independent = await service.create(person(sup1),{name:'مستقل',kind:'independent',mosqueIds:[mosque1],managerIds:[sup1]})
  await as(sup1, async db => { await db.query('SELECT app.assign_member($1,$2)',[project,employee]) })
  visit = await service.addVisit(person(employee),{projectId:project,occurredAt:'2026-11-26T09:00:00Z'})
  observation = await service.addObservation(person(employee),{projectId:project,visitId:visit,description:'ملاحظة أولى'})
})
afterAll(async () => { await owner.end(); await runtime.end() })

describe('PostgreSQL and service authorization', () => {
  it('shows shared project once to participants and all supervisors, hides it from unassigned employees', async () => {
    for (const who of [sup1,sup2,outsider,employee]) expect((await service.list(person(who))).filter(x => x.id===project)).toHaveLength(1)
    expect(await service.list(person(approver))).toHaveLength(0)
    const result = await owner.query('SELECT count(*)::int AS n FROM app.projects WHERE id=$1',[project])
    expect(result.rows[0].n).toBe(1)
  })
  it('permits assigned creator and both managers, denies unassigned supervisor and other employee', async () => {
    await service.editObservation(person(employee),observation,{description:'تحرير المؤلف'})
    await service.editObservation(person(sup2),observation,{description:'تحرير المدير الثاني'})
    await expect(service.editObservation(person(outsider),observation,{description:'مرفوض'})).rejects.toBeInstanceOf(ForbiddenError)
    await expect(service.editObservation(person(approver),observation,{description:'مرفوض'})).rejects.toBeInstanceOf(ForbiddenError)
    const result = await as(outsider, db => db.query('UPDATE app.observations SET description=$1 WHERE id=$2',['غير مصرح',observation]))
    expect(result.rowCount).toBe(0)
    const row = await as(outsider, db => db.query('SELECT description FROM app.observations WHERE id=$1',[observation]))
    expect(row.rows[0].description).toBe('تحرير المدير الثاني')
  })
  it('rejects spoofed authors, raw deletion, role escalation and cross-project visit links', async () => {
    await expect(as(employee, db => db.query('INSERT INTO app.observations(project_id,visit_id,description,created_by) VALUES($1,$2,$3,$4)',[project,visit,'منتحل',sup1]))).rejects.toMatchObject({code:'42501'})
    await expect(as(sup1, db => db.query('DELETE FROM app.observations WHERE id=$1',[observation]))).rejects.toMatchObject({code:'42501'})
    await expect(as(employee, db => db.query("INSERT INTO app.user_roles VALUES($1,'system_admin')",[employee]))).rejects.toMatchObject({code:'42501'})
    await expect(service.addObservation(person(sup1),{projectId:independent,visitId:visit,description:'ربط خاطئ'})).rejects.toMatchObject({code:'23503'})
    await expect(service.addObservation(person(employee),{projectId:project,visitId:visit,description:'test',createdBy:sup1})).rejects.toBeInstanceOf(ValidationError)
  })
  it('prohibits modifying creator, visit, and creation date even for a manager', async () => {
    await expect(as(sup1, db => db.query('UPDATE app.observations SET created_by=$1 WHERE id=$2',[sup1,observation]))).rejects.toMatchObject({code:'23514'})
    await expect(as(sup1, db => db.query("UPDATE app.observations SET created_at='2001-01-01' WHERE id=$1",[observation]))).rejects.toMatchObject({code:'23514'})
  })
  it('adds a co-supervisor without removing existing permissions', async () => {
    await expect(as(sup1, db => db.query('SELECT app.add_co_supervisor($1,$2,$3,$4)',[independent,sup2,mosque2,false]))).rejects.toMatchObject({code:'23514'})
    await as(sup1, db => db.query('SELECT app.add_co_supervisor($1,$2,$3,$4)',[independent,sup2,mosque2,true]))
    const rows = await owner.query("SELECT user_id FROM app.project_memberships WHERE project_id=$1 AND role='responsible' AND ended_at IS NULL ORDER BY user_id",[independent])
    expect(rows.rows.map(x=>x.user_id)).toEqual([sup1,sup2])
  })
  it('transfers responsibility, preserves authorship, and removes only the previous supervisor assignment', async () => {
    const before = await owner.query('SELECT created_by,created_by_name,created_at FROM app.observations WHERE id=$1',[observation])
    await expect(service.transfer(person(admin),{projectId:independent,targetId:sup2,targetMosqueId:mosque2,reason:'تجريبي',convertToShared:true})).rejects.toBeInstanceOf(ValidationError)
    await expect(as(admin,db=>db.query('SELECT app.transfer_project($1,$2,$3,$4,$5)',[independent,sup2,'تجريبي',mosque2,true]))).rejects.toMatchObject({code:'42883'})
    await expect(service.transfer(person(sup1),{projectId:independent,targetId:sup2,targetMosqueId:mosque2,reason:'تجريبي'})).rejects.toBeInstanceOf(ForbiddenError)
    await service.transfer(person(admin),{projectId:independent,targetId:sup2,targetMosqueId:mosque2,reason:'اختبار النقل'})
    await expect(as(sup1,db=>db.query("UPDATE app.projects SET name='مرفوض' WHERE id=$1",[independent])).then(r=>r.rowCount)).resolves.toBe(0)
    expect((await as(sup1,db=>db.query('SELECT id FROM app.projects WHERE id=$1',[independent]))).rowCount).toBe(1)
    expect((await owner.query('SELECT created_by,created_by_name,created_at FROM app.observations WHERE id=$1',[observation])).rows).toEqual(before.rows)
    expect((await owner.query('SELECT from_user_id,to_user_id FROM app.project_transfers WHERE project_id=$1',[independent])).rows).toEqual([{from_user_id:sup1,to_user_id:sup2}])
    await service.editObservation(person(sup1),observation,{description:'ما زلت مسؤول المشروع المشترك الآخر'})
  })
  it('keeps an independently granted management assignment after transfer until revoked', async () => {
    const p = await service.create(person(sup1),{name:'تكليف مستقل',kind:'independent',mosqueIds:[mosque1],managerIds:[sup1]})
    await expect(service.grantManagement(person(sup1),{projectId:p,targetId:sup1,reason:'غير مخول'})).rejects.toBeInstanceOf(ForbiddenError)
    const grant = await service.grantManagement(person(admin),{projectId:p,targetId:sup1,reason:'تكليف منفصل'})
    await service.transfer(person(admin),{projectId:p,targetId:sup2,targetMosqueId:mosque2,reason:'نقل'})
    expect((await as(sup1,db=>db.query("UPDATE app.projects SET name='إدارة بتكليف مستقل' WHERE id=$1",[p]))).rowCount).toBe(1)
    await expect(as(sup1,db=>db.query('UPDATE app.project_management_assignments SET revoked_at=now() WHERE id=$1',[grant]))).rejects.toMatchObject({code:'42501'})
    await service.revokeManagement(person(admin),{assignmentId:grant,reason:'انتهاء التكليف'})
    expect((await as(sup1,db=>db.query("UPDATE app.projects SET name='مرفوض' WHERE id=$1",[p]))).rowCount).toBe(0)
    expect((await as(sup1,db=>db.query('SELECT id FROM app.projects WHERE id=$1',[p]))).rowCount).toBe(1)
    expect((await owner.query("SELECT operation FROM app.audit_events WHERE table_name='project_management_assignments' AND record_id=$1 ORDER BY id",[grant])).rows.map(r=>r.operation)).toEqual(['INSERT','UPDATE'])
  })
  it('preserves historical names and rejects spoofed or modified snapshots', async () => {
    const before = await owner.query('SELECT created_by,created_by_name,created_at FROM app.observations WHERE id=$1',[observation])
    const oldVisit = await owner.query('SELECT created_by,created_by_name,created_at FROM app.visits WHERE id=$1',[visit])
    await owner.query('UPDATE app.users SET display_name=$1 WHERE id=$2',['اسم جديد',employee])
    expect((await owner.query('SELECT created_by,created_by_name,created_at FROM app.observations WHERE id=$1',[observation])).rows).toEqual(before.rows)
    expect((await owner.query('SELECT created_by,created_by_name,created_at FROM app.visits WHERE id=$1',[visit])).rows).toEqual(oldVisit.rows)
    await expect(as(employee,db=>db.query("UPDATE app.observations SET created_by_name='مزور' WHERE id=$1",[observation]))).rejects.toMatchObject({code:'23514'})
    const next = await service.addObservation(person(employee),{projectId:project,visitId:visit,description:'بعد إعادة التسمية'})
    expect((await owner.query('SELECT created_by_name FROM app.observations WHERE id=$1',[next])).rows[0].created_by_name).toBe('اسم جديد')
  })
  it('keeps lesson drafts private, approves immutable versions, and revokes publication', async () => {
    const lesson = await as(employee, async db => (await db.query<{id:string}>('INSERT INTO app.lessons(project_id) VALUES($1) RETURNING id',[project])).rows[0]!.id)
    const version = await as(employee, async db => (await db.query<{id:string}>("INSERT INTO app.lesson_versions(lesson_id,revision,title,problem,solution) VALUES($1,1,'عنوان','مشكلة','حل') RETURNING id",[lesson])).rows[0]!.id)
    expect((await as(outsider, db=>db.query('SELECT id FROM app.lessons WHERE id=$1',[lesson]))).rows).toHaveLength(0)
    await expect(service.approveLesson(person(employee),version)).rejects.toBeInstanceOf(ForbiddenError)
    await service.approveLesson(person(approver),version)
    expect((await as(outsider, db=>db.query('SELECT id FROM app.lesson_versions WHERE id=$1',[version]))).rows).toHaveLength(1)
    expect((await as(employee, db=>db.query("UPDATE app.lesson_versions SET title='تعديل' WHERE id=$1",[version]))).rowCount).toBe(0)
    await as(approver, async db=> { await db.query('SELECT app.revoke_lesson($1,$2)',[version,'مراجعة']) })
    expect((await as(outsider, db=>db.query('SELECT id FROM app.lessons WHERE id=$1',[lesson]))).rows).toHaveLength(0)
  })
  it('does not multiply cost through shared membership and keeps unknown totals unknown', async () => {
    const q = await as(sup2, async db=>(await db.query<{id:string}>("INSERT INTO app.quantity_items(project_id,item_key,description,unit,quantity) VALUES($1,'wall','حائط','m2',10) RETURNING id",[project])).rows[0]!.id)
    await as(sup2, async db=> { await db.query("INSERT INTO app.cost_items(project_id,quantity_id,kind,currency,unit_price) VALUES($1,$2,'estimated','SAR',5)",[project,q]) })
    const totals = await as(outsider,db=>db.query('SELECT item_count,unknown_count,total FROM app.project_cost_totals WHERE project_id=$1',[project]))
    expect(totals.rows[0]).toMatchObject({item_count:'1',unknown_count:'0',total:'50.000000000000'})
    await expect(as(sup2, db=>db.query("INSERT INTO app.quantity_items(project_id,item_key,description,unit,quantity) VALUES($1,'wall','نسخة','m2',1)",[project]))).rejects.toMatchObject({code:'23505'})
    await as(sup2, async db=> { await db.query("UPDATE app.cost_items SET unit_price=NULL WHERE project_id=$1",[project]) })
    const unknown = await as(sup1,db=>db.query('SELECT unknown_count,total FROM app.project_cost_totals WHERE project_id=$1',[project]))
    expect(unknown.rows[0]).toMatchObject({unknown_count:'1',total:null})
  })
  it('prevents access using owner database connection in service code', async () => {
    await expect(withActor(owner, person(sup1), async () => 1)).rejects.toThrow('Unsafe PostgreSQL runtime role')
  })
  it('validates custom form versions and same-project submission types', async () => {
    const template = await as(sup2, async db => (await db.query<{id:string}>("INSERT INTO app.form_templates(project_id,template_key,name) VALUES($1,'field_test','نموذج') RETURNING id",[project])).rows[0]!.id)
    const version = await as(sup2, async db => (await db.query<{id:string}>(`INSERT INTO app.form_versions(project_id,template_id,revision,fields)
      VALUES($1,$2,1,$3) RETURNING id`,[project,template,JSON.stringify({condition:{type:'text',label:'الحالة',required:true},length:{type:'number',label:'الطول',required:false}})])).rows[0]!.id)
    await expect(as(employee, db=>db.query('INSERT INTO app.form_submissions(project_id,observation_id,version_id,values) VALUES($1,$2,$3,$4)',[project,observation,version,'{"condition":123}']))).rejects.toMatchObject({code:'23514'})
    await expect(as(employee, db=>db.query('INSERT INTO app.form_submissions(project_id,observation_id,version_id,values) VALUES($1,$2,$3,$4)',[project,observation,version,'{"extra":true}']))).rejects.toMatchObject({code:'23514'})
    const result = await as(employee, db=>db.query('INSERT INTO app.form_submissions(project_id,observation_id,version_id,values) VALUES($1,$2,$3,$4) RETURNING id',[project,observation,version,'{"condition":"جيد","length":2.5}']))
    expect(result.rowCount).toBe(1)
    await expect(as(sup2, db=>db.query("UPDATE app.form_versions SET fields='{}' WHERE id=$1",[version]))).rejects.toMatchObject({code:'42501'})
  })
  it('preserves scoped audit records without exposing private lessons to project supervisors', async () => {
    const projectAudit = await as(sup2, db=>db.query('SELECT operation FROM app.audit_events WHERE project_id=$1 AND table_name=$2',[project,'observations']))
    expect(projectAudit.rows.some(row=>row.operation==='UPDATE')).toBe(true)
    const lessons = await as(outsider, db=>db.query("SELECT * FROM app.audit_events WHERE lesson_id IS NOT NULL"))
    expect(lessons.rows).toHaveLength(0)
    await expect(as(sup2, db=>db.query('DELETE FROM app.audit_events'))).rejects.toMatchObject({code:'42501'})
  })
  it('clears actor identity between pooled transactions and denies unauthenticated reads', async () => {
    await as(sup2, db=>db.query('SELECT 1'))
    const client = await runtime.connect()
    try {
      const result = await client.query("SELECT nullif(current_setting('masajid.actor_id',true),'') AS actor, (SELECT count(*)::int FROM app.projects) AS visible")
      expect(result.rows[0]).toEqual({actor:null,visible:0})
    } finally { client.release() }
  })
  it('rejects invalid roles, duplicate active members, forged transfers and non-finite values', async () => {
    await expect(as(employee, db=>db.query('SELECT app.assign_member($1,$2)',[project,outsider]))).rejects.toMatchObject({code:'42501'})
    await expect(as(sup2, db=>db.query('SELECT app.assign_member($1,$2)',[project,employee]))).rejects.toMatchObject({code:'23505'})
    await expect(as(sup2, db=>db.query('UPDATE app.projects SET primary_supervisor_id=$1 WHERE id=$2',[outsider,project]))).rejects.toMatchObject({code:'42501'})
    await expect(as(sup2, db=>db.query("INSERT INTO app.quantity_items(project_id,item_key,description,unit,quantity) VALUES($1,'bad','تجربة','m2','NaN')",[project]))).rejects.toMatchObject({code:'23514'})
    await expect(service.transfer(person(admin),{projectId:project,targetId:outsider,targetMosqueId:mosque2,reason:'نقل'})).rejects.toMatchObject({code:'23514'})
  })
})
