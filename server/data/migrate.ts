import { createHash } from 'node:crypto'
import { readdir, readFile } from 'node:fs/promises'
import type { Client, PoolClient } from 'pg'

export const MIGRATION_FILENAME_PATTERN = /^\d{3}_[a-z0-9_]+\.sql$/

export async function migrate(client: Client | PoolClient, directory = new URL('../../db/migrations/', import.meta.url)): Promise<string[]> {
  const applied: string[] = []
  // A session lock covers discovery, history verification and all file transactions.
  await client.query('SELECT pg_advisory_lock(743219875)')
  try {
    await client.query('CREATE TABLE IF NOT EXISTS public.schema_migrations (name text PRIMARY KEY, sha256 text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())')
    const files = (await readdir(directory)).filter((name) => MIGRATION_FILENAME_PATTERN.test(name)).sort()
    const history = await client.query<{ name: string; sha256: string }>('SELECT name,sha256 FROM public.schema_migrations ORDER BY name')
    const appliedChecksums = new Map(history.rows.map((row) => [row.name, row.sha256]))

    // Each module owns an isolated numeric range (001-399 core/projects, 400-699 inv_, 700-999 mgmt_).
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
  } finally { await client.query('SELECT pg_advisory_unlock(743219875)') }
}
