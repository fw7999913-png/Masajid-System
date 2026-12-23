// Standalone unit tests for server/data/migrate.ts (range-based independent migrations).
// Verifies:
// 1. Filenames matching /^\d{3}_[a-z0-9_]+\.sql$/ (including digits like v2) are discovered and sorted.
// 2. Applying a 0xx migration (e.g. 018_...) AFTER a 7xx migration (e.g. 701_mgmt_...) is already
//    recorded in public.schema_migrations succeeds without prefix errors.
// 3. Modifying the SQL content of any previously applied migration throws a SHA-256 mismatch error.
import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import type { Client } from 'pg'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { migrate, MIGRATION_FILENAME_PATTERN } from '../../server/data/migrate.ts'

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
