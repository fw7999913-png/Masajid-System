// Idempotent cloud/Railway bootstrap script (safe to run as Railway preDeployCommand).
// 1. Verifies the migration connection uses a privileged admin/owner role (never masajid_runtime)
//    and normalizes ownership of existing app/internal objects to masajid_owner.
// 2. Applies pending SQL migrations (001-latest) under PostgreSQL advisory lock, then re-verifies ownership.
// 3. Ensures the restricted runtime role (masajid_app: NOSUPERUSER, NOBYPASSRLS, member of masajid_runtime)
//    exists and syncs its password when APP_DB_PASSWORD or a non-superuser DATABASE_URL is supplied.
// 4. Creates the initial system_admin user ONCE (only if no active system_admin exists yet)
//    using INITIAL_ADMIN_USERNAME (or INITIAL_ADMIN_EMAIL) + INITIAL_ADMIN_NAME + INITIAL_ADMIN_PASSWORD.
// NEVER prints passwords or raw database URLs to stdout/stderr.
import process from 'node:process'
import { pathToFileURL } from 'node:url'
import pg from 'pg'
import { hashPassword, validatePasswordStrength } from '../../server/auth/password.ts'
import { validLogin } from '../../server/auth/sessions.ts'
import {
  buildPgClientConfig,
  normalizeInitialAdminLogin,
  resolveMigrationDatabaseUrl,
  resolveRuntimeRoleSpec,
} from '../../server/config/pgPool.ts'
import {
  assertMigrationRole,
  migrate,
  normalizeSchemaOwnership,
} from '../../server/data/migrate.ts'

const SAFE_PG_ROLE_RE = /^[a-z_][a-z0-9_]{1,62}$/
const RESERVED_ROLES = new Set(['postgres', 'masajid_owner', 'masajid_runtime', 'public'])
const BOOTSTRAP_ADMIN_LOCK_ID = 743219877

function quoteIdent(ident) {
  return `"${String(ident).replace(/"/g, '""')}"`
}

function quoteLiteral(value) {
  return `'${String(value).replace(/'/g, "''")}'`
}

export { normalizeInitialAdminLogin, resolveRuntimeRoleSpec }

async function ensureRuntimeRole(client, env) {
  const { roleName, password } = resolveRuntimeRoleSpec(env)
  if (!SAFE_PG_ROLE_RE.test(roleName) || RESERVED_ROLES.has(roleName.toLowerCase())) {
    throw new Error(`Invalid restricted runtime role name: "${roleName}". Never use postgres or masajid_owner.`)
  }
  if (!password) {
    globalThis.console.log(
      `[bootstrap] Skipping runtime role "${roleName}" sync (set APP_DB_PASSWORD or a non-superuser DATABASE_URL to configure it automatically).`,
    )
    return
  }
  if (password.length < 12) {
    throw new Error('Runtime database role password must be at least 12 characters long.')
  }

  const existing = await client.query(
    'SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = $1',
    [roleName],
  )
  const ident = quoteIdent(roleName)

  if (existing.rowCount === 0) {
    await client.query(
      `CREATE ROLE ${ident} LOGIN INHERIT NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE PASSWORD ${quoteLiteral(password)}`,
    )
    globalThis.console.log(`[bootstrap] Created restricted runtime role "${roleName}".`)
  } else {
    const row = existing.rows[0]
    if (row.rolsuper || row.rolbypassrls) {
      throw new Error(`Refusing to use privileged role "${roleName}" as runtime role.`)
    }
    await client.query(
      `ALTER ROLE ${ident} LOGIN INHERIT NOSUPERUSER NOBYPASSRLS PASSWORD ${quoteLiteral(password)}`,
    )
    globalThis.console.log(`[bootstrap] Verified and updated restricted runtime role "${roleName}".`)
  }

  await client.query(`GRANT masajid_runtime TO ${ident}`)
  const dbNameRow = await client.query('SELECT current_database() AS db')
  const dbName = dbNameRow.rows[0]?.db
  if (dbName) {
    await client.query(`GRANT CONNECT ON DATABASE ${quoteIdent(dbName)} TO ${ident}`)
  }
}

async function ensureInitialAdmin(client, env) {
  const login = normalizeInitialAdminLogin(env)
  const password = env.INITIAL_ADMIN_PASSWORD ?? ''
  const displayName = (env.INITIAL_ADMIN_NAME ?? 'مدير النظام').trim()

  if (!login && !password) {
    globalThis.console.log('[bootstrap] No INITIAL_ADMIN_* variables set; skipping initial admin seeding.')
    return
  }
  if (!login || !password) {
    throw new Error('Both INITIAL_ADMIN_USERNAME (or INITIAL_ADMIN_EMAIL) and INITIAL_ADMIN_PASSWORD must be provided together.')
  }
  if (!validLogin.test(login)) {
    throw new Error(
      `Invalid INITIAL_ADMIN_USERNAME "${login}". Must match ^[a-z0-9][a-z0-9._-]{2,63}$ (lowercase English letters, digits, dot, underscore, hyphen).`,
    )
  }
  if (!displayName || displayName.length > 120) {
    throw new Error('INITIAL_ADMIN_NAME must be between 1 and 120 characters.')
  }
  const strengthErr = validatePasswordStrength(password)
  if (strengthErr) {
    throw new Error(`INITIAL_ADMIN_PASSWORD is too weak: ${strengthErr}`)
  }

  await client.query('BEGIN')
  try {
    await client.query('SELECT pg_advisory_xact_lock($1)', [BOOTSTRAP_ADMIN_LOCK_ID])
    const existingAdmin = await client.query(
      `SELECT u.id
       FROM app.users u
       JOIN app.user_roles r ON r.user_id = u.id
       WHERE u.active AND r.role = 'system_admin'
       LIMIT 1`,
    )
    if (existingAdmin.rowCount > 0) {
      await client.query('COMMIT')
      globalThis.console.log('[bootstrap] Active system_admin already exists; skipping one-time initial admin creation.')
      return
    }

    const existingLogin = await client.query(
      'SELECT user_id FROM internal.local_credentials WHERE login = $1',
      [login],
    )
    if (existingLogin.rowCount > 0) {
      const uid = existingLogin.rows[0].user_id
      await client.query('UPDATE app.users SET active = true WHERE id = $1', [uid])
      await client.query(
        "INSERT INTO app.user_roles(user_id, role) VALUES ($1, 'system_admin') ON CONFLICT DO NOTHING",
        [uid],
      )
      await client.query('COMMIT')
      globalThis.console.log(`[bootstrap] Promoted existing account "${login}" to active system_admin.`)
      return
    }

    const passwordHash = await hashPassword(password)
    const userRes = await client.query(
      'INSERT INTO app.users(display_name, active) VALUES ($1, true) RETURNING id',
      [displayName],
    )
    const userId = userRes.rows[0].id
    await client.query(
      "INSERT INTO app.user_roles(user_id, role) VALUES ($1, 'system_admin'), ($1, 'supervisor') ON CONFLICT DO NOTHING",
      [userId],
    )
    await client.query(
      'INSERT INTO app.workspaces(owner_id) VALUES ($1) ON CONFLICT (owner_id) DO NOTHING',
      [userId],
    )
    await client.query(
      'INSERT INTO internal.local_credentials(user_id, login, password_hash) VALUES ($1, $2, $3)',
      [userId, login, passwordHash],
    )
    await client.query('COMMIT')
    globalThis.console.log(`[bootstrap] Created initial system_admin account "${login}" (remove INITIAL_ADMIN_* after first login).`)
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {})
    throw error
  }
}

export async function runRailwayBootstrap(env = process.env) {
  const ownerUrl = resolveMigrationDatabaseUrl(env)
  const client = new pg.Client(buildPgClientConfig(ownerUrl, env))
  await client.connect()
  try {
    const roleInfo = await assertMigrationRole(client)
    globalThis.console.log(
      `[bootstrap] Connected as privileged migration role "${roleInfo.currentRole}" (superuser=${roleInfo.isSuperuser}).`,
    )
    const preOwned = await normalizeSchemaOwnership(client)
    if (preOwned.schemas || preOwned.relations || preOwned.routines) {
      globalThis.console.log(
        `[bootstrap] Normalized pre-existing app/internal ownership to masajid_owner ` +
          `(schemas=${preOwned.schemas}, relations=${preOwned.relations}, routines=${preOwned.routines}).`,
      )
    }
    const applied = await migrate(client)
    globalThis.console.log(`[bootstrap] Migrations verified. Newly applied: ${applied.length ? applied.join(', ') : 'none'}.`)
    const postOwned = await normalizeSchemaOwnership(client)
    if (postOwned.schemas || postOwned.relations || postOwned.routines) {
      globalThis.console.log(
        `[bootstrap] Normalized newly created app/internal ownership to masajid_owner ` +
          `(schemas=${postOwned.schemas}, relations=${postOwned.relations}, routines=${postOwned.routines}).`,
      )
    }
    await ensureRuntimeRole(client, env)
    await ensureInitialAdmin(client, env)
  } finally {
    await client.end()
  }
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href
if (isMain) {
  await import('../local/check-node.mjs')
  await runRailwayBootstrap(process.env)
}
