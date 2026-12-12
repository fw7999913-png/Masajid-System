import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Pool } from 'pg'
import { Sessions, InvalidLogin, RateLimited } from '../auth/sessions.ts'
import { ProjectService } from '../services/projects.ts'
import { ForbiddenError } from '../domain/authorization.ts'
import { NotFoundError } from '../domain/errors.ts'
import { ValidationError } from '../contracts/validation.ts'

class HttpError extends Error {
  readonly status: number
  constructor(status: number, message: string) { super(message); this.status = status }
}

async function body(req: IncomingMessage): Promise<unknown> {
  if (req.headers['content-type']?.split(';')[0]?.trim() !== 'application/json') {
    throw new HttpError(415, 'يلزم إرسال بيانات JSON.')
  }
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > 16384) throw new HttpError(413, 'حجم الطلب أكبر من المسموح.')
    chunks.push(chunk)
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')) }
  catch { throw new ValidationError('Malformed JSON') }
}

function publicError(error: unknown, method?: string, path?: string): [number, string] {
  if (error instanceof HttpError) return [error.status, error.message]
  if (error instanceof NotFoundError) return [404, 'المورد غير موجود.']
  if (error instanceof RateLimited) return [429, 'محاولات كثيرة. أعد المحاولة بعد ١٥ دقيقة.']
  if (error instanceof InvalidLogin) return [401, 'اسم الدخول أو كلمة المرور غير صحيحة.']
  const code = error && typeof error === 'object' && 'code' in error ? error.code : undefined
  if (error instanceof ForbiddenError || code === '42501') return [403, 'ليست لديك صلاحية لهذه العملية.']
  if (error instanceof ValidationError || ['23505','23514','23503','22P02'].includes(String(code))) {
    if (path === '/api/projects' && method === 'POST') return [400, 'تحقق من الحقول وارتباط ملف المسجد بكل مشرف محدد.']
    if (path === '/api/login' && method === 'POST') return [400, 'تحقق من صيغة اسم الدخول وكلمة المرور.']
    if (path?.startsWith('/api/projects/')) {
      if (error instanceof ValidationError && error.message.startsWith('projectId:')) return [400, 'معرّف المشروع غير صالح.']
      if (method === 'PATCH') return [400, 'تحقق من صحة اسم المشروع وحالته.']
    }
    return [400, 'البيانات المرسلة غير صالحة. تحقق من الحقول وحاول مجددًا.']
  }
  return [500, 'تعذّر إكمال الطلب. حاول مجددًا.']
}

export function createApi(pool: Pool, origin: string) {
  const site = new URL(origin)
  const secure = site.protocol === 'https:'
  if (site.origin !== origin || (!secure && (site.protocol !== 'http:' || !['127.0.0.1','localhost','[::1]'].includes(site.hostname)))) {
    throw new Error('Expected an HTTPS origin or local loopback HTTP origin')
  }
  const cookieName = secure ? '__Host-masajid' : 'masajid_local'
  const cookie = (token: string, age: number) => `${cookieName}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${age}${secure ? '; Secure' : ''}`
  const sessions = new Sessions(pool)
  const projects = new ProjectService(pool)

  return async (req: IncomingMessage, res: ServerResponse) => {
    res.setHeader('Content-Type', 'application/json; charset=utf-8')
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
    const send = (status: number, value?: unknown) => { res.statusCode = status; res.end(JSON.stringify(value)) }
    const method = req.method
    const path = req.url?.split('?')[0]
    try {
      if (req.headers.host !== site.host) throw new ForbiddenError()
      if (method !== 'GET' && (req.headers.origin !== origin || req.headers['sec-fetch-site'] === 'cross-site')) {
        throw new ForbiddenError()
      }
      if (path === '/api/login' && method === 'POST') {
        const token = await sessions.login(await body(req), req.socket.remoteAddress ?? 'local')
        res.setHeader('Set-Cookie', cookie(token, 28800))
        return send(204)
      }
      const token = req.headers.cookie?.split(';').map(c => c.trim()).find(c => c.startsWith(cookieName + '='))?.slice(cookieName.length+1)
      const user = await sessions.user(token)
      if (!user) throw new HttpError(401, 'سجّل الدخول للمتابعة.')
      const actor = { userId: user.id }
      if (path === '/api/session' && method === 'GET') return send(200, user)
      if (path === '/api/logout' && method === 'POST') {
        await body(req)
        await sessions.logout(token!)
        res.setHeader('Set-Cookie', cookie('', 0))
        return send(204)
      }
      if (path === '/api/project-files' && method === 'GET') return send(200, await projects.fileChoices(actor))
      if (path === '/api/projects' && method === 'GET') return send(200, await projects.list(actor))
      if (path === '/api/projects' && method === 'POST') return send(201, { id: await projects.create(actor, await body(req)) })
      const id = path?.match(/^\/api\/projects\/([^/]+)$/)?.[1]
      if (id && method === 'GET') {
        const project = await projects.find(actor, id)
        if (project) return send(200, project)
      }
      if (id && method === 'PATCH') {
        await projects.updateBasics(actor, id, await body(req))
        return send(204)
      }
      throw new HttpError(404, 'المورد غير موجود.')
    } catch (error) {
      const [status, message] = publicError(error, method, path)
      if (status === 429) res.setHeader('Retry-After', '900')
      if (status === 500) console.error('API request failed', error instanceof Error ? error.name : 'UnknownError')
      send(status, { message })
    }
  }
}
