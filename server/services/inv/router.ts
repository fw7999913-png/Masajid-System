import type { Pool } from 'pg'
import type { AuthenticatedSessionUser } from '../../auth/sessions.ts'
import { ValidationError } from '../../contracts/validation.ts'
import type { TrustedSession } from '../../data/session.ts'
import { InventoryService } from './service.ts'

export interface InventoryRouteContext {
  reqPath: string
  method: string | undefined
  parsedUrl: URL
  actor: TrustedSession
  user: AuthenticatedSessionUser
  send: (status: number, value?: unknown) => void
}

function parseOptionalYearParam(raw: string | null): number | undefined {
  if (raw === null || raw.trim() === '') return undefined
  if (!/^\d{4}$/.test(raw.trim())) {
    throw new ValidationError('Invalid inventory year parameter')
  }
  const parsed = Number(raw.trim())
  if (!Number.isInteger(parsed) || parsed < 2000 || parsed > 2200) {
    throw new ValidationError('Inventory year out of supported range')
  }
  return parsed
}

/**
 * Isolated HTTP router for `/api/inventory/*`.
 * Protected by the parent API's session resolver, origin policy, and PostgreSQL RLS (`masajid_runtime`).
 * Returns `true` if the request was handled under the `/api/inventory` prefix.
 */
export async function handleInventoryRequest(
  pool: Pool,
  ctx: InventoryRouteContext,
): Promise<boolean> {
  const { reqPath, method, parsedUrl, actor, user, send } = ctx
  if (reqPath !== '/api/inventory' && !reqPath.startsWith('/api/inventory/')) {
    return false
  }

  const service = new InventoryService(pool)

  if (reqPath === '/api/inventory/health' && method === 'GET') {
    send(200, await service.getHealth(actor))
    return true
  }

  if (reqPath === '/api/inventory/me' && method === 'GET') {
    send(200, await service.getMe(actor, user.name))
    return true
  }

  if (reqPath === '/api/inventory/bootstrap' && method === 'GET') {
    const yearNumber = parseOptionalYearParam(parsedUrl.searchParams.get('year'))
    send(200, await service.getBootstrap(actor, { yearNumber, fallbackDisplayName: user.name }))
    return true
  }

  send(404, { message: 'المورد المطلوب في قسم المخزون غير موجود.' })
  return true
}
