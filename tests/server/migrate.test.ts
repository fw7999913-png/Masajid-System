// Standalone unit tests for server/data/migrate.ts (range-based independent migrations).
// Verifies:
// 1. Filenames matching /^\d{3}_[a-z0-9_]+\.sql$/ (including digits like v2) are discovered and sorted.
// 2. Applying a 0xx migration (e.g. 018_...) AFTER a 7xx migration (e.g. 701_mgmt_...) is already
//    recorded in public.schema_migrations succeeds without prefix errors.
// 3. Modifying the SQL content of any previously applied migration throws a SHA-256 mismatch error.
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import type { Client } from 'pg'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  assertMigrationRole,
  migrate,
  MIGRATION_FILENAME_PATTERN,
  normalizeSchemaOwnership,
} from '../../server/data/migrate.ts'

const tempDirs: string[] = []

function makeTempMigrations(files: Record<string, string>): URL {
  const dir = mkdtempSync(path.join(tmpdir(), 'masajid-migrate-test-'))
  tempDirs.push(dir)
  for (const [name, content] of Object.entries(files)) {
    writeFileSync(path.join(dir, name), content, 'utf8')
  }
  return pathToFileURL(dir + path.sep)
}

function sha256(text: string): string {
  return createHash('sha256').update(text).digest('hex')
}

function createFakeClient(initialHistory: Array<{ name: string; sha256: string }>) {
  const history = [...initialHistory]
  const executedSql: string[] = []
  let locked = false

  const client = {
    query: vi.fn(async (sql: string, params?: unknown[]) => {
      const normalized = sql.trim()
      if (normalized.startsWith('SELECT pg_advisory_lock')) {
        locked = true
        return { rows: [] }
      }
      if (normalized.startsWith('SELECT pg_advisory_unlock')) {
        locked = false
        return { rows: [] }
      }
      if (normalized.startsWith('CREATE TABLE IF NOT EXISTS public.schema_migrations')) {
        return { rows: [] }
      }
      if (normalized.startsWith('SELECT name,sha256 FROM public.schema_migrations')) {
        return {
          rows: [...history].sort((a, b) => a.name.localeCompare(b.name)),
        }
      }
      if (normalized === 'BEGIN' || normalized === 'COMMIT' || normalized === 'ROLLBACK' || normalized === 'RESET ROLE') {
        return { rows: [] }
      }
      if (normalized.startsWith('INSERT INTO public.schema_migrations')) {
        history.push({ name: String(params?.[0]), sha256: String(params?.[1]) })
        return { rows: [] }
      }
      executedSql.push(normalized)
      return { rows: [] }
    }),
  }

  return {
    client: client as unknown as Client,
    history,
    executedSql,
    isLocked: () => locked,
  }
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe('server/data/migrate.ts — isolated module ranges & SHA-256 integrity', () => {
  it('matches ^\\d{3}_[a-z0-9_]+\\.sql$ and ignores non-migration files', () => {
    expect(MIGRATION_FILENAME_PATTERN.test('018_projects_feature.sql')).toBe(true)
    expect(MIGRATION_FILENAME_PATTERN.test('401_inv_v2_items.sql')).toBe(true)
    expect(MIGRATION_FILENAME_PATTERN.test('701_mgmt_init.sql')).toBe(true)
    expect(MIGRATION_FILENAME_PATTERN.test('01_short.sql')).toBe(false)
    expect(MIGRATION_FILENAME_PATTERN.test('018_Upper.sql')).toBe(false)
    expect(MIGRATION_FILENAME_PATTERN.test('README.md')).toBe(false)
  })

  it('applies a 0xx migration after a 7xx migration without error and supports digits in filenames', async () => {
    const sql701 = 'CREATE TABLE app.mgmt_notes (id uuid PRIMARY KEY);'
    const sql018 = 'CREATE TABLE app.projects_extra (id uuid PRIMARY KEY);'
    const sql401 = 'CREATE TABLE app.inv_items_v2 (id uuid PRIMARY KEY);'

    const dirUrl = makeTempMigrations({
      '018_projects_extra.sql': sql018,
      '401_inv_items_v2.sql': sql401,
      '701_mgmt_init.sql': sql701,
      'README.md': '# ignore me',
    })

    // Simulate a database that already applied 701_mgmt_init.sql first
    const fake = createFakeClient([{ name: '701_mgmt_init.sql', sha256: sha256(sql701) }])

    const applied = await migrate(fake.client, dirUrl)

    expect(applied).toEqual(['018_projects_extra.sql', '401_inv_items_v2.sql'])
    expect(fake.executedSql).toEqual([sql018, sql401])
    expect(fake.history.map((r) => r.name).sort()).toEqual([
      '018_projects_extra.sql',
      '401_inv_items_v2.sql',
      '701_mgmt_init.sql',
    ])
    expect(fake.isLocked()).toBe(false)

    // Re-running is idempotent
    const secondRun = await migrate(fake.client, dirUrl)
    expect(secondRun).toEqual([])
  })

  it('strictly rejects any modification to a previously applied migration (SHA-256 mismatch)', async () => {
    const originalSql = 'CREATE TABLE app.mgmt_notes (id uuid PRIMARY KEY);'
    const tamperedSql = 'CREATE TABLE app.mgmt_notes (id uuid PRIMARY KEY, extra text);'

    const dirUrl = makeTempMigrations({
      '701_mgmt_init.sql': tamperedSql,
    })

    const fake = createFakeClient([{ name: '701_mgmt_init.sql', sha256: sha256(originalSql) }])

    await expect(migrate(fake.client, dirUrl)).rejects.toThrow(
      'Applied migration was modified: 701_mgmt_init.sql',
    )
    expect(fake.executedSql).toHaveLength(0)
    expect(fake.isLocked()).toBe(false)
  })
})

describe('assertMigrationRole & normalizeSchemaOwnership', () => {
  function makeRoleClient(row: {
    current_role: string
    is_superuser: boolean
    can_create_role: boolean
    owner_role_exists: boolean
    is_owner_member: boolean
    is_runtime_member: boolean
  }): Client {
    return {
      query: vi.fn(async () => ({ rows: [row] })),
    } as unknown as Client
  }

  it('allows superuser migration roles and masajid_owner members, and rejects restricted runtime roles', async () => {
    const superInfo = await assertMigrationRole(
      makeRoleClient({
        current_role: 'postgres',
        is_superuser: true,
        can_create_role: true,
        owner_role_exists: true,
        is_owner_member: true,
        is_runtime_member: true,
      }),
    )
    expect(superInfo).toMatchObject({ currentRole: 'postgres', isSuperuser: true })

    const ownerMemberInfo = await assertMigrationRole(
      makeRoleClient({
        current_role: 'db_admin',
        is_superuser: false,
        can_create_role: false,
        owner_role_exists: true,
        is_owner_member: true,
        is_runtime_member: false,
      }),
    )
    expect(ownerMemberInfo).toMatchObject({ currentRole: 'db_admin', isOwnerMember: true })

    await expect(
      assertMigrationRole(
        makeRoleClient({
          current_role: 'masajid_app',
          is_superuser: false,
          can_create_role: false,
          owner_role_exists: true,
          is_owner_member: false,
          is_runtime_member: true,
        }),
      ),
    ).rejects.toThrow(/restricted runtime role "masajid_app"/i)

    await expect(
      assertMigrationRole(
        makeRoleClient({
          current_role: 'random_user',
          is_superuser: false,
          can_create_role: false,
          owner_role_exists: true,
          is_owner_member: false,
          is_runtime_member: false,
        }),
      ),
    ).rejects.toThrow(/neither a superuser nor a member of "masajid_owner"/i)
  })

  it('normalizes drifted app/internal object ownership under advisory lock and skips DO block when already clean', async () => {
    const queriesClean: string[] = []
    const cleanClient = {
      query: vi.fn(async (sql: string) => {
        queriesClean.push(sql.trim())
        if (sql.includes('WITH counts AS')) {
          return { rows: [{ schemas: 0, relations: 0, routines: 0 }] }
        }
        return { rows: [] }
      }),
    } as unknown as Client

    const cleanResult = await normalizeSchemaOwnership(cleanClient)
    expect(cleanResult).toEqual({ schemas: 0, relations: 0, routines: 0 })
    expect(queriesClean.some((q) => q.includes('ALTER TABLE'))).toBe(false)
    expect(queriesClean.at(-1)).toBe('COMMIT')

    const queriesDrifted: string[] = []
    const driftedClient = {
      query: vi.fn(async (sql: string) => {
        queriesDrifted.push(sql.trim())
        if (sql.includes('WITH counts AS')) {
          return { rows: [{ schemas: 0, relations: 3, routines: 10 }] }
        }
        return { rows: [] }
      }),
    } as unknown as Client

    const driftedResult = await normalizeSchemaOwnership(driftedClient)
    expect(driftedResult).toEqual({ schemas: 0, relations: 3, routines: 10 })
    expect(queriesDrifted.some((q) => q.includes('pg_advisory_xact_lock'))).toBe(true)
    expect(queriesDrifted.some((q) => q.includes('OWNER TO masajid_owner'))).toBe(true)
    expect(queriesDrifted.at(-1)).toBe('COMMIT')
  })

  it('keeps 022_approvals_official_stamp.sql idempotent and reconciles 021 ownership before SET LOCAL ROLE masajid_owner', () => {
    const sql022 = readFileSync(
      new URL('../../db/migrations/022_approvals_official_stamp.sql', import.meta.url),
      'utf8',
    )
    const ownerFixIdx = sql022.indexOf('OWNER TO masajid_owner')
    const setLocalRoleIdx = sql022.indexOf('SET LOCAL ROLE masajid_owner;')
    expect(ownerFixIdx).toBeGreaterThan(-1)
    expect(setLocalRoleIdx).toBeGreaterThan(ownerFixIdx)
    expect(sql022).toContain('ADD COLUMN IF NOT EXISTS show_stamp_meta')
    expect(sql022).toContain('ADD COLUMN IF NOT EXISTS apply_official_stamp')
    expect(sql022).toContain('CREATE TABLE IF NOT EXISTS app.organization_stamps')
    expect(sql022).not.toMatch(/^\s*CREATE FUNCTION\b/m)
    expect(sql022).toContain('DROP TRIGGER IF EXISTS organization_stamps_stamp ON app.organization_stamps;')
    expect(sql022).toContain('DROP POLICY IF EXISTS organization_stamps_read ON app.organization_stamps;')
    expect(sql022).not.toMatch(/\bGRANT\b[^;]*\bDELETE\b[^;]*\bmasajid_runtime\b/i)
  })
})

