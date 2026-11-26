import type { Pool, PoolClient } from 'pg'
import { uuid } from '../contracts/validation.ts'

export async function assertRuntimeRole(client: PoolClient | Pool) {
  // Reject privileged logins: RLS is bypassed by superusers, owners and BYPASSRLS roles.
  const role = await client.query<{ unsafe: boolean }>(`SELECT r.rolsuper OR r.rolbypassrls OR EXISTS (
    SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='app' AND c.relkind='r' AND pg_has_role(current_user,c.relowner,'MEMBER')
  ) AS unsafe FROM pg_roles r WHERE r.rolname=current_user`)
  if (role.rows[0]?.unsafe !== false) throw new Error('Unsafe PostgreSQL runtime role')
}

/** Only the server's verified session resolver may supply this identity. */
export type TrustedSession = Readonly<{ userId: string }>
export async function withActor<T>(pool: Pool, session: TrustedSession, action: (client: PoolClient) => Promise<T>): Promise<T> {
  const actor = uuid(session.userId, 'userId')
  const client = await pool.connect()
  try {
    await assertRuntimeRole(client)
    await client.query('BEGIN')
    await client.query("SELECT set_config('masajid.actor_id',$1,true)", [actor])
    const result = await action(client)
    await client.query('COMMIT')
    return result
  } catch (error) { await client.query('ROLLBACK').catch(() => {}); throw error }
  finally { client.release() }
}
