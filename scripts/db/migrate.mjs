import process from 'node:process'
import pg from 'pg'
import { buildPgClientConfig, resolveMigrationDatabaseUrl } from '../../server/config/pgPool.ts'
import { migrate } from '../../server/data/migrate.ts'

const connectionString = resolveMigrationDatabaseUrl(process.env)
const client = new pg.Client(buildPgClientConfig(connectionString, process.env))
try {
  await client.connect()
  const applied = await migrate(client)
  globalThis.console.log('Applied:', applied)
} finally {
  await client.end()
}
