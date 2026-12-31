import { createHash } from 'node:crypto'
import { readdir, readFile } from 'node:fs/promises'
import type { Client, PoolClient } from 'pg'

export const MIGRATION_FILENAME_PATTERN = /^\d{3}_[a-z0-9_]+\.sql$/
export const MIGRATION_ADVISORY_LOCK_ID = 743219875

export interface MigrationRoleInfo {
  currentRole: string
  isSuperuser: boolean
  canCreateRole: boolean
  ownerRoleExists: boolean
  isOwnerMember: boolean
  isRuntimeMember: boolean
}

export interface OwnershipNormalizationResult {
  schemas: number
  relations: number
  routines: number
}

// Verifies that the active PostgreSQL connection belongs to a privileged admin/owner role
// (never the restricted masajid_runtime / masajid_app role) capable of running migrations
// and assuming masajid_owner via SET LOCAL ROLE.
export async function assertMigrationRole(client: Client | PoolClient): Promise<MigrationRoleInfo> {
  const result = await client.query<{
    current_role: string
    is_superuser: boolean
    can_create_role: boolean
    owner_role_exists: boolean
    is_owner_member: boolean
    is_runtime_member: boolean
  }>(`
    SELECT
      current_user AS current_role,
      r.rolsuper AS is_superuser,
      r.rolcreaterole AS can_create_role,
      EXISTS(SELECT 1 FROM pg_roles WHERE rolname = 'masajid_owner') AS owner_role_exists,
      CASE
        WHEN EXISTS(SELECT 1 FROM pg_roles WHERE rolname = 'masajid_owner')
        THEN pg_has_role(current_user, 'masajid_owner', 'MEMBER')
        ELSE false
      END AS is_owner_member,
      CASE
        WHEN EXISTS(SELECT 1 FROM pg_roles WHERE rolname = 'masajid_runtime')
        THEN pg_has_role(current_user, 'masajid_runtime', 'MEMBER')
        ELSE false
      END AS is_runtime_member
    FROM pg_roles r
    WHERE r.rolname = current_user
  `)
  const row = result.rows[0]
  if (!row) {
    throw new Error('Could not resolve current PostgreSQL migration role from pg_roles.')
  }
  const info: MigrationRoleInfo = {
    currentRole: row.current_role,
    isSuperuser: Boolean(row.is_superuser),
    canCreateRole: Boolean(row.can_create_role),
    ownerRoleExists: Boolean(row.owner_role_exists),
    isOwnerMember: Boolean(row.is_owner_member),
    isRuntimeMember: Boolean(row.is_runtime_member),
  }

  if (!info.isSuperuser && info.isRuntimeMember) {
    throw new Error(
      `Refusing to run migrations with restricted runtime role "${info.currentRole}". ` +
        'Set MIGRATION_DATABASE_URL (or DATABASE_OWNER_URL) to the PostgreSQL admin/owner URL (e.g. postgres).',
    )
  }
  if (!info.isSuperuser && info.ownerRoleExists && !info.isOwnerMember) {
    throw new Error(
      `Migration role "${info.currentRole}" is neither a superuser nor a member of "masajid_owner". ` +
        'Set MIGRATION_DATABASE_URL (or DATABASE_OWNER_URL) to the PostgreSQL admin/owner URL (e.g. postgres).',
    )
  }
  if (!info.isSuperuser && !info.ownerRoleExists && !info.canCreateRole) {
    throw new Error(
      `Migration role "${info.currentRole}" lacks SUPERUSER/CREATEROLE privileges required to initialize "masajid_owner".`,
    )
  }
  return info
}

// Idempotently transfers ownership of any objects in schemas "app" and "internal"
// (schemas, tables, partitioned tables, views, materialized views, sequences, functions, procedures)
// not yet owned by "masajid_owner" to "masajid_owner". Prevents 42501 ("must be owner of table ...")
// errors when an earlier applied migration (such as 021_approvals_engine.sql) omitted
// "SET LOCAL ROLE masajid_owner;" and created objects under the superuser role instead.
export async function normalizeSchemaOwnership(client: Client | PoolClient): Promise<OwnershipNormalizationResult> {
  await client.query('BEGIN')
  try {
    await client.query('SELECT pg_advisory_xact_lock($1)', [MIGRATION_ADVISORY_LOCK_ID])
    const res = await client.query<{ schemas: number; relations: number; routines: number }>(`
      WITH counts AS (
        SELECT
          (SELECT count(*)::int FROM pg_namespace n JOIN pg_roles r ON r.oid = n.nspowner
           WHERE n.nspname IN ('app', 'internal') AND r.rolname <> 'masajid_owner') AS schemas,
          (SELECT count(*)::int FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace JOIN pg_roles r ON r.oid = c.relowner
           WHERE n.nspname IN ('app', 'internal') AND c.relkind IN ('r', 'p', 'v', 'm', 'S') AND r.rolname <> 'masajid_owner') AS relations,
          (SELECT count(*)::int FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace JOIN pg_roles r ON r.oid = p.proowner
           WHERE n.nspname IN ('app', 'internal') AND p.prokind IN ('f', 'p') AND r.rolname <> 'masajid_owner') AS routines
        WHERE EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'masajid_owner')
      )
      SELECT
        coalesce((SELECT schemas FROM counts), 0) AS schemas,
        coalesce((SELECT relations FROM counts), 0) AS relations,
        coalesce((SELECT routines FROM counts), 0) AS routines
    `)
    const counts: OwnershipNormalizationResult = {
      schemas: res.rows[0]?.schemas ?? 0,
      relations: res.rows[0]?.relations ?? 0,
      routines: res.rows[0]?.routines ?? 0,
    }
    if (counts.schemas > 0 || counts.relations > 0 || counts.routines > 0) {
      await client.query(`
        DO $$
        DECLARE
          rec record;
        BEGIN
          IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'masajid_owner') THEN
            RETURN;
          END IF;

          FOR rec IN
            SELECT n.nspname
            FROM pg_namespace n
            JOIN pg_roles r ON r.oid = n.nspowner
            WHERE n.nspname IN ('app', 'internal')
              AND r.rolname <> 'masajid_owner'
          LOOP
            EXECUTE format('ALTER SCHEMA %I OWNER TO masajid_owner', rec.nspname);
          END LOOP;

          FOR rec IN
            SELECT n.nspname, c.relname, c.relkind
            FROM pg_class c
            JOIN pg_namespace n ON n.oid = c.relnamespace
            JOIN pg_roles r ON r.oid = c.relowner
            WHERE n.nspname IN ('app', 'internal')
              AND c.relkind IN ('r', 'p', 'v', 'm', 'S')
              AND r.rolname <> 'masajid_owner'
          LOOP
            IF rec.relkind IN ('r', 'p') THEN
              EXECUTE format('ALTER TABLE %I.%I OWNER TO masajid_owner', rec.nspname, rec.relname);
            ELSIF rec.relkind = 'v' THEN
              EXECUTE format('ALTER VIEW %I.%I OWNER TO masajid_owner', rec.nspname, rec.relname);
            ELSIF rec.relkind = 'm' THEN
              EXECUTE format('ALTER MATERIALIZED VIEW %I.%I OWNER TO masajid_owner', rec.nspname, rec.relname);
            ELSIF rec.relkind = 'S' THEN
              EXECUTE format('ALTER SEQUENCE %I.%I OWNER TO masajid_owner', rec.nspname, rec.relname);
            END IF;
          END LOOP;

          FOR rec IN
            SELECT n.nspname, p.proname, p.prokind, pg_get_function_identity_arguments(p.oid) AS args
            FROM pg_proc p
            JOIN pg_namespace n ON n.oid = p.pronamespace
            JOIN pg_roles r ON r.oid = p.proowner
            WHERE n.nspname IN ('app', 'internal')
              AND p.prokind IN ('f', 'p')
              AND r.rolname <> 'masajid_owner'
          LOOP
            IF rec.prokind = 'p' THEN
              EXECUTE format('ALTER PROCEDURE %I.%I(%s) OWNER TO masajid_owner', rec.nspname, rec.proname, rec.args);
              IF rec.nspname = 'internal' THEN
                EXECUTE format('REVOKE EXECUTE ON PROCEDURE %I.%I(%s) FROM PUBLIC', rec.nspname, rec.proname, rec.args);
              END IF;
            ELSE
              EXECUTE format('ALTER FUNCTION %I.%I(%s) OWNER TO masajid_owner', rec.nspname, rec.proname, rec.args);
              IF rec.nspname = 'internal' THEN
                EXECUTE format('REVOKE EXECUTE ON FUNCTION %I.%I(%s) FROM PUBLIC', rec.nspname, rec.proname, rec.args);
              END IF;
            END IF;
          END LOOP;
        END $$;
      `)
    }
    await client.query('COMMIT')
    return counts
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {})
    throw error
  }
}

export async function migrate(client: Client | PoolClient, directory = new URL('../../db/migrations/', import.meta.url)): Promise<string[]> {
  const applied: string[] = []
  // A session lock covers discovery, history verification and all file transactions.
  await client.query(`SELECT pg_advisory_lock(${MIGRATION_ADVISORY_LOCK_ID})`)
  try {
    await client.query('CREATE TABLE IF NOT EXISTS public.schema_migrations (name text PRIMARY KEY, sha256 text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())')
    const files = (await readdir(directory)).filter((name) => MIGRATION_FILENAME_PATTERN.test(name)).sort()
    const history = await client.query<{ name: string; sha256: string }>('SELECT name,sha256 FROM public.schema_migrations ORDER BY name')
    const appliedChecksums = new Map(history.rows.map((row) => [row.name, row.sha256]))

    // Each module owns an isolated numeric range (001-399 core/projects, 400-499 inv_, 500-599 mgmt_).
    // Apply any migration absent from schema_migrations regardless of range order, while strictly
    // rejecting any checksum change to previously applied migrations.
    for (const name of files) {
      const sql = await readFile(new URL(name, directory), 'utf8')
      const checksum = createHash('sha256').update(sql).digest('hex')
      const previousChecksum = appliedChecksums.get(name)
      if (previousChecksum !== undefined) {
        if (previousChecksum !== checksum) throw new Error(`Applied migration was modified: ${name}`)
        continue
      }
      await client.query('BEGIN')
      try {
        await client.query(sql)
        await client.query('RESET ROLE')
        await client.query('INSERT INTO public.schema_migrations(name,sha256) VALUES ($1,$2)', [name, checksum])
        await client.query('COMMIT')
        appliedChecksums.set(name, checksum)
        applied.push(name)
      } catch (error) { await client.query('ROLLBACK'); throw new Error(`Migration failed: ${name}`, { cause: error }) }
    }
    return applied
  } finally { await client.query(`SELECT pg_advisory_unlock(${MIGRATION_ADVISORY_LOCK_ID})`) }
}
