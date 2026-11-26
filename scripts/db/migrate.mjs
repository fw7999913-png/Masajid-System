import process from 'node:process'
import pg from 'pg'
import { migrate } from '../../server/data/migrate.ts'
if (!process.env.MIGRATION_DATABASE_URL) throw new Error('MIGRATION_DATABASE_URL is required; never use a runtime connection for migrations')
const client = new pg.Client({ connectionString:process.env.MIGRATION_DATABASE_URL })
try { await client.connect(); globalThis.console.log('Applied:', await migrate(client)) }
finally { await client.end() }
