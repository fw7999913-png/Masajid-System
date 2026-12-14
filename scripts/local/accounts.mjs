import pg from 'pg'
import { randomBytes } from 'node:crypto'
import { hashPassword } from '../../server/auth/password.ts'
import { validLogin } from '../../server/auth/sessions.ts'
import { demoProjects } from '../../src/features/projects/data/demoProjects.ts'

// Called only by a local cluster administrator in a transaction, never by HTTP.
export async function provision(db, login, displayName) {
  if (!validLogin.test(login) || !displayName?.trim() || displayName.length > 120) throw new Error('Invalid local account')
  const password = randomBytes(24).toString('base64url')
  const hash = await hashPassword(password)
  let id = (await db.query('SELECT user_id FROM internal.local_credentials WHERE login=$1 FOR UPDATE', [login])).rows[0]?.user_id
  if (id) {
    await db.query('UPDATE internal.local_credentials SET password_hash=$2 WHERE user_id=$1', [id, hash])
    await db.query('DELETE FROM internal.sessions WHERE user_id=$1', [id])
  } else {
    id = (await db.query('INSERT INTO app.users(display_name) VALUES($1) RETURNING id', [displayName])).rows[0].id
    await db.query("INSERT INTO app.user_roles VALUES($1,'supervisor')", [id])
    await db.query('INSERT INTO app.workspaces(owner_id) VALUES($1)', [id])
    await db.query('INSERT INTO internal.local_credentials VALUES($1,$2,$3)', [id, login, hash])
  }
  if (login.trim().toLowerCase() === 'admin') {
    await db.query("INSERT INTO app.user_roles(user_id,role) VALUES($1,'system_admin') ON CONFLICT DO NOTHING", [id])
  }
  return { id, login, password }
}

export async function seed(db) {
  if ((await db.query('SELECT 1 FROM internal.local_credentials LIMIT 1')).rowCount) return
  const accounts = new Map(), files = new Map(), projectIds = new Map()
  const people = new Map(demoProjects.flatMap(p => p.supervisors.map(s => [s.id, s.name])))
  for (const [key, name] of people) accounts.set(key, await provision(db, 'supervisor' + (accounts.size + 1), name))
  for (const project of demoProjects) {
    const managers = project.supervisors.map(s => accounts.get(s.id).id)
    const links = []
    for (const manager of managers) {
      const key = manager + ':' + project.mosqueName
      if (!files.has(key)) {
        await db.query("SELECT set_config('masajid.actor_id',$1,true)", [manager])
        const row = await db.query(`INSERT INTO app.mosque_files(workspace_id,name,location)
          SELECT id,$2,$3 FROM app.workspaces WHERE owner_id=$1 RETURNING id`, [manager, project.mosqueName, project.area])
        files.set(key, row.rows[0].id)
      }
      links.push(files.get(key))
    }
    await db.query("SELECT set_config('masajid.actor_id',$1,true)", [managers[0]])
    const row = await db.query('SELECT app.create_project($1,$2,$3,$4) AS id', [project.name, project.type, links, managers])
    projectIds.set(project.id, row.rows[0].id)
  }
  // Automatically seed a default 'admin' account holding both system_admin and supervisor roles.
  const defaultAdmin = await provision(db, 'admin', 'مدير النظام')
  await db.query(`INSERT INTO app.mosque_files(workspace_id,name,created_by)
    SELECT w.id,'ملف المسجد الافتراضي',w.owner_id FROM app.workspaces w
    WHERE w.owner_id=$1 AND NOT EXISTS(SELECT 1 FROM app.mosque_files WHERE workspace_id=w.id)`, [defaultAdmin.id])
  return { accounts: [...accounts.values(), defaultAdmin], projectIds }
}

export async function initializeAccounts(ownerURL, newAccount) {
  const owner = new pg.Client({ connectionString: ownerURL })
  await owner.connect()
  try {
    await owner.query('BEGIN')
    await owner.query('SELECT pg_advisory_xact_lock(743219876)')
    const sample = await seed(owner)
    let account
    if (newAccount) {
      account = await provision(owner, newAccount.login, newAccount.name)
      // Give a newly provisioned reviewer a usable fictional file in their workspace.
      await owner.query(`INSERT INTO app.mosque_files(workspace_id,name,created_by)
        SELECT w.id,'مسجد المراجعة التجريبي',w.owner_id FROM app.workspaces w
        WHERE w.owner_id=$1 AND NOT EXISTS(SELECT 1 FROM app.mosque_files WHERE workspace_id=w.id)`, [account.id])
    }
    await owner.query('COMMIT')
    return { sample, account }
  } finally { await owner.end() }
}

export async function provisionWithRole(ownerURL, login, displayName, roles = ['supervisor']) {
  const owner = new pg.Client({ connectionString: ownerURL })
  await owner.connect()
  try {
    await owner.query('BEGIN')
    const acc = await provision(owner, login, displayName)
    for (const role of roles) {
      await owner.query('INSERT INTO app.user_roles(user_id, role) VALUES($1,$2) ON CONFLICT DO NOTHING', [acc.id, role])
    }
    await owner.query('COMMIT')
    return acc
  } finally {
    await owner.end()
  }
}

