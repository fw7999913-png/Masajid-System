import type { IncomingMessage, ServerResponse } from 'node:http'
import path from 'node:path'
import type { Pool } from 'pg'
import type { PhotoRole } from '../../shared/field.ts'
import { Sessions, InvalidLogin, RateLimited, type SessionOptions } from '../auth/sessions.ts'
import { AdminService } from '../services/admin.ts'
import { ProjectService } from '../services/projects.ts'
import { FieldService } from '../services/field.ts'
import { RafidExportService } from '../services/rafidExport.ts'
import { QuantitiesService } from '../services/quantities.ts'
import { FormConflictError, FormsService } from '../services/forms.ts'
import { DefectsService } from '../services/defects.ts'
import { SignaturesService } from '../services/signatures.ts'
import { ArchiveService } from '../services/archive/archiveService.ts'
import { TrashConflictError, TrashService } from '../services/trash.ts'
import { ApprovalConflictError, ApprovalsService } from '../services/approvals/approvalsService.ts'
import { WebPushService } from '../services/push/webPushService.ts'
import { WorkspaceService, type BinaryContentResult } from '../services/workspace.ts'
import { parseReportFormat, ReportsService, type GeneratedReport } from '../services/reports/reportsService.ts'
import { ForbiddenError, isExternalAccount, requireModuleAccess } from '../domain/authorization.ts'
import { NotFoundError } from '../domain/errors.ts'
import { ValidationError } from '../contracts/validation.ts'
import { MAX_IMAGE_BYTES, PayloadTooLargeError, UnsupportedMediaError } from '../storage/imageValidation.ts'
import {
  buildUtf8ContentDisposition,
  DocumentTooLargeError,
  MAX_DOCUMENT_BYTES,
  UnsupportedDocumentError,
} from '../storage/documentValidation.ts'
import { LocalDiskStorageAdapter } from '../storage/localStorage.ts'
import type { StorageAdapter } from '../storage/storageAdapter.ts'
import {
  compileOriginPolicy,
  extractClientIp,
  isSecureRequest,
  resolveRequestContext,
  validateRequestOriginHeaders,
} from './originPolicy.ts'

export const SECURITY_CSP =
  "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self'; worker-src 'self' blob:; font-src 'self' data: blob:; connect-src 'self' blob:; frame-ancestors 'none'; base-uri 'self'; form-action 'self'"

export const PERMISSIONS_POLICY = 'camera=(self), microphone=(self), geolocation=()'

export function applySecurityHeaders(res: ServerResponse, isSecure = false): void {
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('X-Frame-Options', 'DENY')
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin')
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
  res.setHeader('Permissions-Policy', PERMISSIONS_POLICY)
  res.setHeader('Content-Security-Policy', SECURITY_CSP)
  if (isSecure) {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains')
  }
}

export interface ApiOptions {
  cookieSecure?: boolean
  storageDir?: string
  backupDir?: string
  allowHttpLan?: boolean
  allowedOrigins?: readonly string[]
  trustProxy?: boolean
  sessionOptions?: SessionOptions
  trashRetentionDays?: number
}

class HttpError extends Error {
  readonly status: number
  constructor(status: number, message: string) { super(message); this.status = status }
}

async function body(req: IncomingMessage, maxBytes = 65536): Promise<unknown> {
  if (req.headers['content-type']?.split(';')[0]?.trim() !== 'application/json') {
    throw new HttpError(415, 'يلزم إرسال بيانات JSON.')
  }
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > maxBytes) throw new HttpError(413, 'حجم الطلب أكبر من المسموح.')
    chunks.push(chunk)
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')) }
  catch { throw new ValidationError('Malformed JSON') }
}

async function binaryBody(req: IncomingMessage, maxBytes = MAX_IMAGE_BYTES): Promise<Buffer> {
  if (req.headers['x-masajid-upload'] !== '1') {
    throw new HttpError(400, 'طلب رفع غير مكتمل.')
  }
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > maxBytes) {
      throw maxBytes > MAX_IMAGE_BYTES
        ? new DocumentTooLargeError('Document exceeds limit')
        : new PayloadTooLargeError('Image exceeds limit')
    }
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}

function decodeHeader(value: string | string[] | undefined): string | undefined {
  if (typeof value !== 'string' || !value) return undefined
  try { return decodeURIComponent(value) }
  catch { throw new ValidationError('Invalid header encoding') }
}

function publicError(error: unknown, method?: string, reqPath?: string): [number, string] {
  if (error instanceof HttpError) return [error.status, error.message]
  if (error instanceof NotFoundError) return [404, 'المورد غير موجود.']
  if (error instanceof DocumentTooLargeError) return [413, 'حجم الملف يتجاوز الحد المسموح (20 ميجابايت).']
  if (error instanceof PayloadTooLargeError) return [413, 'حجم الصورة يتجاوز الحد المسموح (10 ميجابايت).']
  if (error instanceof UnsupportedDocumentError) {
    return [415, 'صيغة الملف غير مدعومة. يُسمح بملفات PDF وWord وExcel وصور JPEG أو PNG أو WebP.']
  }
  if (error instanceof UnsupportedMediaError) return [415, 'صيغة الملف غير مدعومة. يُسمح فقط بصور JPEG أو PNG أو WebP.']
  if (error instanceof RateLimited) {
    const mins = Math.max(1, Math.ceil(error.retryAfterSeconds / 60))
    return [429, `محاولات تسجيل دخول فاشلة كثيرة. أعد المحاولة بعد ${mins} دقيقة.`]
  }
  if (error instanceof InvalidLogin) {
    if (reqPath === '/api/me/password') return [401, 'كلمة المرور الحالية غير صحيحة.']
    return [401, 'اسم الدخول أو كلمة المرور غير صحيحة.']
  }
  const code = error && typeof error === 'object' && 'code' in error ? error.code : undefined
  if (error instanceof ForbiddenError || code === '42501') return [403, 'ليست لديك صلاحية لهذه العملية.']
  if (error instanceof ValidationError || ['23505','23514','23503','22P02'].includes(String(code))) {
    if (error instanceof ValidationError && error.message.startsWith('passwordStrength:')) {
      return [400, error.message.slice('passwordStrength:'.length)]
    }
    if (error instanceof ValidationError && error.message === 'New password must differ from current password') {
      return [400, 'يجب أن تختلف كلمة المرور الجديدة عن كلمة المرور الحالية.']
    }
    if (reqPath === '/api/projects' && method === 'POST') return [400, 'تحقق من الحقول وارتباط ملف المسجد بكل مشرف محدد.']
    if ((reqPath === '/api/login' || reqPath === '/api/auth/login') && method === 'POST') return [400, 'تحقق من صيغة اسم الدخول وكلمة المرور.']
    if (reqPath === '/api/me/password' && method === 'POST') return [400, 'تحقق من كلمة المرور الحالية والجديدة.']
    if (reqPath?.startsWith('/api/admin/users')) {
      if (String(code) === '23505') return [409, 'اسم الدخول مستخدم مسبقًا. اختر اسم دخول آخر.']
      if (error && typeof error === 'object' && 'message' in error && String(error.message).includes('deactivate own account')) {
        return [400, 'لا يمكنك تعطيل حسابك الشخصي أثناء تسجيل الدخول.']
      }
      return [400, 'تحقق من بيانات الحساب (اسم الدخول بالأحرف الإنجليزية والأرقام وكلمة مرور من 10 أحرف فأكثر).']
    }
    if (reqPath?.startsWith('/api/admin/audit-logs')) return [400, 'تحقق من معايير تصفية سجل التدقيق.']
    if (reqPath?.match(/^\/api\/projects\/[^/]+$/)) {
      if (error instanceof ValidationError && error.message.startsWith('projectId:')) return [400, 'معرّف المشروع غير صالح.']
      if (method === 'PATCH') return [400, 'تحقق من صحة اسم المشروع وحالته.']
    }
    if (reqPath?.includes('/attachments')) return [400, 'تحقق من الصورة والارتباط الصحيح بالزيارة أو البند أو الاستمارة.']
    if (reqPath?.includes('/visits')) return [400, 'تحقق من تاريخ الزيارة وبيانات المتابعة المدخلة.']
    if (reqPath?.includes('/observations')) return [400, 'تحقق من وصف البند أو الملاحظة وحالتها.']
    if (reqPath?.includes('/measurements')) return [400, 'تحقق من أبعاد المقاس وطريقة الحساب والفتحات المطروحة.']
    if (reqPath?.includes('/quantities')) {
      if (String(code) === '23505') return [409, 'رمز بند الحصر مستخدم مسبقًا في هذا المشروع. اختر رمزًا فريدًا.']
      return [400, 'تحقق من بيانات بند الحصر والوحدة والكمية المدخلة.']
    }
    if (reqPath?.includes('/costs')) {
      if (String(code) === '23505') return [409, 'يوجد بالفعل بند تكلفة نشط من نفس النوع والعملة لبند الحصر المحدد.']
      return [400, 'تحقق من بند التكلفة وسعر الوحدة أو المبلغ المباشر والعملة.']
    }
    if (reqPath?.includes('/forms')) {
      if (String(code) === '23505') return [409, 'تعارض في رمز الاستمارة أو رقم الإصدار. أعد المحاولة.']
      return [400, 'تحقق من بيانات الاستمارة الهندسية والأقسام والسياقات المدخلة.']
    }
    if (reqPath?.includes('/reports')) {
      return [400, 'تحقق من صيغة التقرير (PDF أو Excel) ونطاق التواريخ المدخل.']
    }
    return [400, 'البيانات المرسلة غير صالحة. تحقق من الحقول وحاول مجددًا.']
  }
  return [500, 'تعذّر إكمال الطلب. حاول مجددًا.']
}

function resolveDefaultStorageDir(): string {
  const raw = (process.env.UPLOADS_DIR ?? '').trim() || (process.env.STORAGE_DIR ?? '').trim() || '.local-data/attachments'
  return path.resolve(raw)
}

export function createApi(
  pool: Pool,
  origin: string,
  storage?: StorageAdapter,
  options: ApiOptions = {},
) {
  const allowHttpLan = options.allowHttpLan === true
  const trustProxy = options.trustProxy === true
  const policy = compileOriginPolicy(origin, options.allowedOrigins, allowHttpLan)
  const forceCookieSecure = policy.primaryProtocol === 'https:' || options.cookieSecure === true
  const buildCookie = (cookieName: string, isSecure: boolean, token: string, age: number) =>
    `${cookieName}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${age}${isSecure ? '; Secure' : ''}`
  const storageDir = options.storageDir ? path.resolve(options.storageDir) : resolveDefaultStorageDir()
  const resolvedStorage = storage ?? new LocalDiskStorageAdapter(storageDir)
  const backupDir = options.backupDir ?? path.resolve(process.env.BACKUP_DIR || 'backups')
  const sessions = new Sessions(pool, options.sessionOptions)
  const admin = new AdminService(pool, storageDir, backupDir)
  const projects = new ProjectService(pool)
  const field = new FieldService(pool, resolvedStorage)
  const rafidExport = new RafidExportService(pool, field, resolvedStorage)
  const quantities = new QuantitiesService(pool)
  const forms = new FormsService(pool)
  const defects = new DefectsService(pool, resolvedStorage)
  const signatures = new SignaturesService(pool, resolvedStorage)
  const reports = new ReportsService(pool, resolvedStorage)
  const archive = new ArchiveService(pool, resolvedStorage)
  const trash = new TrashService(pool, resolvedStorage, options.trashRetentionDays)
  const workspace = new WorkspaceService(pool, resolvedStorage)
  const webPush = new WebPushService(pool, policy.primaryOrigin)
  const approvals = new ApprovalsService(pool, resolvedStorage, policy.primaryOrigin, webPush)

  return async (req: IncomingMessage, res: ServerResponse) => {
    const requestSecure = isSecureRequest(req, policy.primaryProtocol, forceCookieSecure, trustProxy)
    res.setHeader('Content-Type', 'application/json; charset=utf-8')
    res.setHeader('Cache-Control', 'no-store')
    applySecurityHeaders(res, requestSecure)
    const send = (status: number, value?: unknown) => { res.statusCode = status; res.end(value === undefined ? '' : JSON.stringify(value)) }
    const sendReport = (report: GeneratedReport) => {
      res.statusCode = 200
      res.setHeader('Content-Type', report.contentType)
      res.setHeader('Content-Length', String(report.buffer.length))
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${report.asciiFilename}"; filename*=UTF-8''${encodeURIComponent(report.filename)}`,
      )
      res.setHeader('Cache-Control', 'private, no-store')
      res.end(report.buffer)
    }
    const sendBinaryContent = (item: BinaryContentResult, fallbackBase: string, forceDownload = false) => {
      const canInline = !forceDownload && (item.mediaType.startsWith('image/') || item.mediaType === 'application/pdf')
      res.statusCode = 200
      res.setHeader('Content-Type', item.mediaType)
      res.setHeader('Content-Length', String(item.data.length))
      res.setHeader('X-Content-Type-Options', 'nosniff')
      res.setHeader(
        'Content-Disposition',
        buildUtf8ContentDisposition(item.originalFilename, fallbackBase, item.extension, canInline ? 'inline' : 'attachment'),
      )
      res.setHeader('Cache-Control', 'private, no-store')
      res.end(item.data)
    }
    const method = req.method
    const requestContext = resolveRequestContext(req, policy, {
      cookieSecure: forceCookieSecure,
      trustProxy,
    })
    const parsedUrl = new URL(req.url ?? '/', requestContext?.origin ?? policy.primaryOrigin)
    const reqPath = parsedUrl.pathname
    try {
      // Unauthenticated health probe (safe for Docker/load-balancer localhost probes, returns zero secrets).
      if (reqPath === '/api/health' && method === 'GET') {
        const health = await admin.getHealth()
        return send(health.status === 'ok' ? 200 : 503, health)
      }

      if (!requestContext || !validateRequestOriginHeaders(req, requestContext, policy)) {
        throw new ForbiddenError()
      }

      const cookieName = requestContext.isSecure ? '__Host-masajid' : 'masajid_local'
      const cookie = (token: string, age: number) => buildCookie(cookieName, requestContext.isSecure, token, age)

      if ((reqPath === '/api/login' || reqPath === '/api/auth/login') && method === 'POST') {
        const token = await sessions.login(await body(req), extractClientIp(req, trustProxy))
        res.setHeader('Set-Cookie', cookie(token, sessions.ttlSeconds))
        return send(204)
      }
      const token = req.headers.cookie?.split(';').map(c => c.trim()).find(c => c.startsWith(cookieName + '='))?.slice(cookieName.length + 1)
      const resolvedSession = await sessions.resolveSession(token)
      if (!resolvedSession) throw new HttpError(401, 'سجّل الدخول للمتابعة.')
      const user = resolvedSession.user
      if (resolvedSession.renewed && reqPath !== '/api/logout') {
        res.setHeader('Set-Cookie', cookie(token!, sessions.ttlSeconds))
      }
      const actor = { userId: user.id }
      if (reqPath === '/api/session' && method === 'GET') return send(200, user)
      if (reqPath === '/api/me/password' && method === 'POST') {
        await sessions.changePassword(user.id, await body(req), token)
        return send(204)
      }
      if (reqPath === '/api/logout' && method === 'POST') {
        await body(req)
        await sessions.logout(token!)
        res.setHeader('Set-Cookie', cookie('', 0))
        return send(204)
      }

      // Central module access enforcement (blocks hidden modules and external contractor/consultant accounts)
      if (reqPath === '/api/inventory' || reqPath.startsWith('/api/inventory/')) {
        requireModuleAccess(user, 'inventory', 'viewer')
      } else if (reqPath === '/api/mgmt' || reqPath.startsWith('/api/mgmt/')) {
        requireModuleAccess(user, 'management', 'viewer')
      } else if (
        reqPath === '/api/projects' ||
        reqPath.startsWith('/api/projects/') ||
        reqPath === '/api/project-files' ||
        reqPath === '/api/observation-categories' ||
        reqPath === '/api/forms' ||
        reqPath.startsWith('/api/forms/') ||
        reqPath === '/api/sync/manifest' ||
        reqPath === '/api/trash' ||
        reqPath.startsWith('/api/trash/') ||
        reqPath === '/api/notebook' ||
        reqPath.startsWith('/api/notebook/') ||
        reqPath === '/api/lessons' ||
        reqPath.startsWith('/api/lessons/')
      ) {
        requireModuleAccess(user, 'projects', 'viewer')
      }

      if (reqPath === '/api/project-files' && method === 'GET') return send(200, await projects.fileChoices(actor))
      if (reqPath === '/api/observation-categories' && method === 'GET') return send(200, await field.listCategories(actor))
      if (reqPath === '/api/projects' && method === 'GET') return send(200, await projects.list(actor))
      if (reqPath === '/api/projects' && method === 'POST') return send(201, { id: await projects.create(actor, await body(req)) })

      const attachmentContentId = reqPath.match(/^\/api\/attachments\/([^/]+)\/content$/)?.[1]
      if (attachmentContentId && method === 'GET') {
        const file = await field.readAttachmentContent(actor, attachmentContentId)
        res.statusCode = 200
        res.setHeader('Content-Type', file.mediaType)
        res.setHeader('Content-Length', String(file.data.length))
        res.setHeader('Content-Disposition', 'inline')
        res.setHeader('Cache-Control', 'private, no-store')
        res.end(file.data)
        return
      }

      const projectId = reqPath.match(/^\/api\/projects\/([^/]+)$/)?.[1]
      if (projectId && method === 'GET') {
        const project = await projects.find(actor, projectId)
        if (project) return send(200, project)
      }
      if (projectId && method === 'PATCH') {
        await projects.updateBasics(actor, projectId, await body(req))
        return send(204)
      }

      const visitsProjectId = reqPath.match(/^\/api\/projects\/([^/]+)\/visits$/)?.[1]
      if (visitsProjectId && method === 'GET') return send(200, await field.listVisits(actor, visitsProjectId))
      if (visitsProjectId && method === 'POST') {
        const result = await field.createVisit(actor, visitsProjectId, await body(req))
        return send(result.deduplicated ? 200 : 201, result.visit)
      }

      const visitsRafidBulkMatch = reqPath.match(/^\/api\/projects\/([^/]+)\/visits\/rafid-bulk$/)
      if (visitsRafidBulkMatch?.[1] && method === 'POST') {
        return send(200, await field.setVisitsRafidStatusBulk(actor, visitsRafidBulkMatch[1], await body(req)))
      }

      const visitMatch = reqPath.match(/^\/api\/projects\/([^/]+)\/visits\/([^/]+)$/)
      if (visitMatch?.[1] && visitMatch[2]) {
        if (method === 'GET') {
          const visit = await field.findVisit(actor, visitMatch[1], visitMatch[2])
          if (visit) return send(200, visit)
        }
        if (method === 'PATCH') {
          return send(200, await field.updateVisit(actor, visitMatch[1], visitMatch[2], await body(req)))
        }
      }

      const visitRafidMatch = reqPath.match(/^\/api\/projects\/([^/]+)\/visits\/([^/]+)\/rafid$/)
      if (visitRafidMatch?.[1] && visitRafidMatch[2] && method === 'POST') {
        return send(200, await field.setVisitRafidStatus(actor, visitRafidMatch[1], visitRafidMatch[2], await body(req)))
      }

      const visitInternalStatusMatch = reqPath.match(/^\/api\/projects\/([^/]+)\/visits\/([^/]+)\/internal-status$/)
      if (visitInternalStatusMatch?.[1] && visitInternalStatusMatch[2] && method === 'PATCH') {
        return send(200, await field.updateVisitInternalStatus(actor, visitInternalStatusMatch[1], visitInternalStatusMatch[2], await body(req)))
      }

      const rafidExportZipMatch = reqPath.match(/^\/api\/projects\/([^/]+)\/rafid\/export-zip$/)
      if (rafidExportZipMatch?.[1] && method === 'POST') {
        const zip = await rafidExport.exportZip(actor, rafidExportZipMatch[1], await body(req))
        res.statusCode = 200
        res.setHeader('Content-Type', 'application/zip')
        res.setHeader('Content-Length', String(zip.data.length))
        res.setHeader('Content-Disposition', buildUtf8ContentDisposition(zip.filename, 'rafid-bundle', 'zip', 'attachment'))
        res.setHeader('Cache-Control', 'private, no-store')
        return res.end(zip.data)
      }

      const rafidExportPdfMatch = reqPath.match(/^\/api\/projects\/([^/]+)\/rafid\/export-pdf$/)
      if (rafidExportPdfMatch?.[1] && method === 'POST') {
        const pdf = await rafidExport.exportPdf(actor, rafidExportPdfMatch[1], await body(req))
        res.statusCode = 200
        res.setHeader('Content-Type', 'application/pdf')
        res.setHeader('Content-Length', String(pdf.data.length))
        res.setHeader('Content-Disposition', buildUtf8ContentDisposition(pdf.filename, 'rafid-report', 'pdf', 'attachment'))
        res.setHeader('Cache-Control', 'private, no-store')
        return res.end(pdf.data)
      }

      const obsProjectId = reqPath.match(/^\/api\/projects\/([^/]+)\/observations$/)?.[1]
      if (obsProjectId && method === 'GET') return send(200, await field.listObservations(actor, obsProjectId))
      if (obsProjectId && method === 'POST') {
        const result = await field.createObservation(actor, obsProjectId, await body(req))
        return send(result.deduplicated ? 200 : 201, result.observation)
      }

      const obsMatch = reqPath.match(/^\/api\/projects\/([^/]+)\/observations\/([^/]+)$/)
      if (obsMatch?.[1] && obsMatch[2] && method === 'PATCH') {
        return send(200, await field.updateObservation(actor, obsMatch[1], obsMatch[2], await body(req)))
      }

      const attachBulkSortMatch = reqPath.match(/^\/api\/projects\/([^/]+)\/attachments\/bulk-sorting$/)
      if (attachBulkSortMatch?.[1] && method === 'POST') {
        return send(200, await field.bulkUpdateAttachmentSorting(actor, attachBulkSortMatch[1], await body(req)))
      }

      const attachSortMatch = reqPath.match(/^\/api\/projects\/([^/]+)\/attachments\/([^/]+)\/sorting$/)
      if (attachSortMatch?.[1] && attachSortMatch[2] && method === 'PATCH') {
        return send(200, await field.updateAttachmentSorting(actor, attachSortMatch[1], attachSortMatch[2], await body(req)))
      }

      const attachProjectId = reqPath.match(/^\/api\/projects\/([^/]+)\/attachments$/)?.[1]
      if (attachProjectId && method === 'POST') {
        const data = await binaryBody(req)
        const params = parsedUrl.searchParams
        const wmParam = params.get('watermark')
        const watermark = wmParam === null ? undefined : wmParam !== 'false' && wmParam !== '0'
        const photoRoleParam = params.get('photoRole') ?? undefined
        const result = await field.uploadAttachment(
          actor,
          attachProjectId,
          {
            visitId: params.get('visitId') ?? undefined,
            observationId: params.get('observationId') ?? undefined,
            formSubmissionId: params.get('formSubmissionId') ?? undefined,
            formFieldKey: params.get('formFieldKey') ?? undefined,
            formContextKey: params.get('formContextKey') ?? undefined,
            photoRole: photoRoleParam as PhotoRole | undefined,
            watermark,
            replaceAttachmentId: params.get('replaceAttachmentId') ?? undefined,
            clientRequestId: params.get('clientRequestId') ?? undefined,
            caption: decodeHeader(req.headers['x-caption']),
            originalFilename: decodeHeader(req.headers['x-filename']),
            declaredMediaType: typeof req.headers['content-type'] === 'string' ? req.headers['content-type'] : undefined,
          },
          data,
        )
        return send(result.deduplicated ? 200 : 201, result.attachment)
      }

      const archiveMatch = reqPath.match(/^\/api\/projects\/([^/]+)\/attachments\/([^/]+)\/archive$/)
      if (archiveMatch?.[1] && archiveMatch[2] && method === 'POST') {
        await body(req)
        await field.archiveAttachment(actor, archiveMatch[1], archiveMatch[2])
        return send(204)
      }

      const measurementsProjectId = reqPath.match(/^\/api\/projects\/([^/]+)\/measurements$/)?.[1]
      if (measurementsProjectId && method === 'GET') return send(200, await quantities.listMeasurements(actor, measurementsProjectId))
      if (measurementsProjectId && method === 'POST') {
        const result = await quantities.createMeasurement(actor, measurementsProjectId, await body(req))
        return send(result.deduplicated ? 200 : 201, result)
      }

      const measurementMatch = reqPath.match(/^\/api\/projects\/([^/]+)\/measurements\/([^/]+)$/)
      if (measurementMatch?.[1] && measurementMatch[2] && method === 'PATCH') {
        return send(200, await quantities.updateMeasurement(actor, measurementMatch[1], measurementMatch[2], await body(req)))
      }

      const measurementArchiveMatch = reqPath.match(/^\/api\/projects\/([^/]+)\/measurements\/([^/]+)\/archive$/)
      if (measurementArchiveMatch?.[1] && measurementArchiveMatch[2] && method === 'POST') {
        await body(req)
        await quantities.archiveMeasurement(actor, measurementArchiveMatch[1], measurementArchiveMatch[2])
        return send(204)
      }

      const quantitiesProjectId = reqPath.match(/^\/api\/projects\/([^/]+)\/quantities$/)?.[1]
      if (quantitiesProjectId && method === 'GET') return send(200, await quantities.listQuantities(actor, quantitiesProjectId))
      if (quantitiesProjectId && method === 'POST') {
        const result = await quantities.createQuantity(actor, quantitiesProjectId, await body(req))
        return send(result.deduplicated ? 200 : 201, result.quantityItem)
      }

      const quantityMatch = reqPath.match(/^\/api\/projects\/([^/]+)\/quantities\/([^/]+)$/)
      if (quantityMatch?.[1] && quantityMatch[2] && method === 'PATCH') {
        return send(200, await quantities.updateQuantity(actor, quantityMatch[1], quantityMatch[2], await body(req)))
      }

      const quantityArchiveMatch = reqPath.match(/^\/api\/projects\/([^/]+)\/quantities\/([^/]+)\/archive$/)
      if (quantityArchiveMatch?.[1] && quantityArchiveMatch[2] && method === 'POST') {
        await body(req)
        await quantities.archiveQuantity(actor, quantityArchiveMatch[1], quantityArchiveMatch[2])
        return send(204)
      }

      const costsProjectId = reqPath.match(/^\/api\/projects\/([^/]+)\/costs$/)?.[1]
      if (costsProjectId && method === 'GET') return send(200, await quantities.listCosts(actor, costsProjectId))
      if (costsProjectId && method === 'POST') {
        const result = await quantities.createCost(actor, costsProjectId, await body(req))
        return send(result.deduplicated ? 200 : 201, result.costItem)
      }

      const costMatch = reqPath.match(/^\/api\/projects\/([^/]+)\/costs\/([^/]+)$/)
      if (costMatch?.[1] && costMatch[2] && method === 'PATCH') {
        return send(200, await quantities.updateCost(actor, costMatch[1], costMatch[2], await body(req)))
      }

      const costArchiveMatch = reqPath.match(/^\/api\/projects\/([^/]+)\/costs\/([^/]+)\/archive$/)
      if (costArchiveMatch?.[1] && costArchiveMatch[2] && method === 'POST') {
        await body(req)
        await quantities.archiveCost(actor, costArchiveMatch[1], costArchiveMatch[2])
        return send(204)
      }

      // Phase 6: Versioned Engineering Forms Engine (41 forms) & Project Customization.
      const formsProjectId = reqPath.match(/^\/api\/projects\/([^/]+)\/forms$/)?.[1]
      if (formsProjectId && method === 'GET') {
        return send(200, await forms.listProjectCatalog(actor, formsProjectId))
      }

      const formTemplateMatch = reqPath.match(/^\/api\/projects\/([^/]+)\/forms\/templates\/([^/]+)$/)
      if (formTemplateMatch?.[1] && formTemplateMatch[2] && method === 'GET') {
        return send(200, await forms.getTemplateDetail(actor, formTemplateMatch[1], formTemplateMatch[2]))
      }

      const formCustMatch = reqPath.match(/^\/api\/projects\/([^/]+)\/forms\/templates\/([^/]+)\/customization$/)
      if (formCustMatch?.[1] && formCustMatch[2] && method === 'PUT') {
        return send(200, await forms.updateProjectCustomization(actor, formCustMatch[1], formCustMatch[2], await body(req, 196608)))
      }

      const formV17StructureMatch = reqPath.match(/^\/api\/projects\/([^/]+)\/forms\/templates\/([^/]+)\/v17-structure$/)
      if (formV17StructureMatch?.[1] && formV17StructureMatch[2] && method === 'PUT') {
        return send(200, await forms.saveProjectV17Structure(actor, formV17StructureMatch[1], formV17StructureMatch[2], await body(req, 196608)))
      }

      const formPropTargetsMatch = reqPath.match(/^\/api\/projects\/([^/]+)\/forms\/templates\/([^/]+)\/propagation-targets$/)
      if (formPropTargetsMatch?.[1] && formPropTargetsMatch[2] && method === 'GET') {
        return send(200, await forms.listStructurePropagationTargets(actor, formPropTargetsMatch[1], formPropTargetsMatch[2]))
      }

      const formPropApplyMatch = reqPath.match(/^\/api\/projects\/([^/]+)\/forms\/templates\/([^/]+)\/propagate-structure$/)
      if (formPropApplyMatch?.[1] && formPropApplyMatch[2] && method === 'POST') {
        return send(200, await forms.propagateV17Structure(actor, formPropApplyMatch[1], formPropApplyMatch[2], await body(req, 196608)))
      }

      const formVersionMatch = reqPath.match(/^\/api\/forms\/templates\/([^/]+)\/versions$/)
      if (formVersionMatch?.[1] && method === 'POST') {
        return send(201, await forms.createTemplateVersion(actor, formVersionMatch[1], await body(req, 196608)))
      }

      const formSubsProjectId = reqPath.match(/^\/api\/projects\/([^/]+)\/forms\/submissions$/)?.[1]
      if (formSubsProjectId && method === 'POST') {
        const result = await forms.createSubmission(actor, formSubsProjectId, await body(req, 196608))
        return send(result.deduplicated ? 200 : 201, result.submission)
      }

      const formSubMatch = reqPath.match(/^\/api\/projects\/([^/]+)\/forms\/submissions\/([^/]+)$/)
      if (formSubMatch?.[1] && formSubMatch[2]) {
        if (method === 'GET') {
          return send(200, await forms.getSubmission(actor, formSubMatch[1], formSubMatch[2]))
        }
        if (method === 'PATCH') {
          return send(200, await forms.updateSubmission(actor, formSubMatch[1], formSubMatch[2], await body(req, 196608)))
        }
      }

      const formSubFromVisitMatch = reqPath.match(/^\/api\/projects\/([^/]+)\/forms\/submissions\/([^/]+)\/attachments\/from-visit$/)
      if (formSubFromVisitMatch?.[1] && formSubFromVisitMatch[2] && method === 'POST') {
        return send(
          201,
          await field.attachFromVisitPhotos(actor, formSubFromVisitMatch[1], formSubFromVisitMatch[2], await body(req)),
        )
      }

      const formSubArchiveMatch = reqPath.match(/^\/api\/projects\/([^/]+)\/forms\/submissions\/([^/]+)\/archive$/)
      if (formSubArchiveMatch?.[1] && formSubArchiveMatch[2] && method === 'POST') {
        await body(req)
        await forms.archiveSubmission(actor, formSubArchiveMatch[1], formSubArchiveMatch[2])
        return send(204)
      }

      const formSubUnlockMatch = reqPath.match(/^\/api\/projects\/([^/]+)\/forms\/submissions\/([^/]+)\/unlock$/)
      if (formSubUnlockMatch?.[1] && formSubUnlockMatch[2] && method === 'POST') {
        await body(req)
        return send(200, await forms.unlockSubmission(actor, formSubUnlockMatch[1], formSubUnlockMatch[2]))
      }

      const formSubReleaseMatch = reqPath.match(/^\/api\/projects\/([^/]+)\/forms\/submissions\/([^/]+)\/release$/)
      if (formSubReleaseMatch?.[1] && formSubReleaseMatch[2] && method === 'POST') {
        await body(req)
        return send(200, await forms.releaseSubmissionOwnership(actor, formSubReleaseMatch[1], formSubReleaseMatch[2]))
      }

      const formSubTransferMatch = reqPath.match(/^\/api\/projects\/([^/]+)\/forms\/submissions\/([^/]+)\/transfer$/)
      if (formSubTransferMatch?.[1] && formSubTransferMatch[2] && method === 'POST') {
        return send(
          200,
          await forms.transferSubmissionOwnership(actor, formSubTransferMatch[1], formSubTransferMatch[2], await body(req)),
        )
      }

      const formSubRafidMatch = reqPath.match(/^\/api\/projects\/([^/]+)\/forms\/submissions\/([^/]+)\/rafid$/)
      if (formSubRafidMatch?.[1] && formSubRafidMatch[2] && method === 'POST') {
        return send(
          200,
          await forms.setSubmissionRafidTransferred(actor, formSubRafidMatch[1], formSubRafidMatch[2], await body(req)),
        )
      }

      // Phase 7: Official PDF & Excel Reports (RLS-enforced read-only exports).
      const reportFormMatch = reqPath.match(/^\/api\/projects\/([^/]+)\/reports\/forms\/([^/]+)$/)
      if (reportFormMatch?.[1] && reportFormMatch[2] && method === 'GET') {
        const format = parseReportFormat(parsedUrl.searchParams.get('format') ?? 'pdf')
        return sendReport(await reports.exportFormSubmission(actor, reportFormMatch[1], reportFormMatch[2], format))
      }

      const reportVisitsProjectId = reqPath.match(/^\/api\/projects\/([^/]+)\/reports\/visits$/)?.[1]
      if (reportVisitsProjectId && method === 'GET') {
        const params = parsedUrl.searchParams
        const format = parseReportFormat(params.get('format') ?? 'pdf')
        return sendReport(
          await reports.exportVisitsReport(actor, reportVisitsProjectId, format, {
            visitId: params.get('visitId') ?? undefined,
            fromDate: params.get('fromDate') ?? undefined,
            toDate: params.get('toDate') ?? undefined,
            includePhotos: params.get('includePhotos') !== 'false',
          }),
        )
      }

      const reportCostsProjectId = reqPath.match(/^\/api\/projects\/([^/]+)\/reports\/costs$/)?.[1]
      if (reportCostsProjectId && method === 'GET') {
        const format = parseReportFormat(parsedUrl.searchParams.get('format') ?? 'pdf')
        return sendReport(await reports.exportCostsReport(actor, reportCostsProjectId, format))
      }

      const reportSummaryProjectId = reqPath.match(/^\/api\/projects\/([^/]+)\/reports\/summary$/)?.[1]
      if (reportSummaryProjectId && method === 'GET') {
        const format = parseReportFormat(parsedUrl.searchParams.get('format') ?? 'pdf')
        return sendReport(await reports.exportExecutiveSummary(actor, reportSummaryProjectId, format))
      }

      // Phase 8: Contractor Defects PDF (zero financial data)
      const reportDefectsProjectId = reqPath.match(/^\/api\/projects\/([^/]+)\/reports\/defects$/)?.[1]
      if (reportDefectsProjectId && method === 'GET') {
        const onlyOpen = parsedUrl.searchParams.get('onlyOpen') === 'true' || parsedUrl.searchParams.get('onlyOpen') === '1'
        return sendReport(await reports.exportContractorDefectsPdf(actor, reportDefectsProjectId, { onlyOpen }))
      }

      // Phase 8: Unified Project Defects (observations + 41 forms needs_fix) & resolution
      const defectsProjectId = reqPath.match(/^\/api\/projects\/([^/]+)\/defects$/)?.[1]
      if (defectsProjectId && method === 'GET') {
        return send(200, await defects.listProjectDefects(actor, defectsProjectId))
      }
      const defectsResolveProjectId = reqPath.match(/^\/api\/projects\/([^/]+)\/defects\/resolve$/)?.[1]
      if (defectsResolveProjectId && method === 'POST') {
        return send(200, await defects.resolveDefect(actor, defectsResolveProjectId, await body(req)))
      }

      // Phase 8: User preferences (automatic photo watermark toggle) & personal saved signature
      if (reqPath === '/api/me/preferences') {
        if (method === 'GET') return send(200, await signatures.getPreferences(actor))
        if (method === 'PATCH') return send(200, await signatures.updatePreferences(actor, await body(req)))
      }
      if (reqPath === '/api/me/signature') {
        if (method === 'GET') return send(200, { signature: await signatures.getSavedSignature(actor) })
        if (method === 'POST') {
          const bytes = await binaryBody(req)
          const saved = await signatures.uploadSavedSignature(actor, bytes, {
            declaredMediaType: typeof req.headers['content-type'] === 'string' ? req.headers['content-type'] : undefined,
            originalFilename: decodeHeader(req.headers['x-filename']),
            inkColor: decodeHeader(req.headers['x-ink-color']),
            strokeWidth: decodeHeader(req.headers['x-stroke-width']),
            sourceMode: decodeHeader(req.headers['x-source-mode']),
          })
          return send(201, { signature: saved })
        }
      }
      if (reqPath === '/api/me/signature/content' && method === 'GET') {
        const content = await signatures.readSavedSignatureContent(actor)
        res.statusCode = 200
        res.setHeader('Content-Type', content.mediaType)
        res.setHeader('Content-Length', String(content.byteSize))
        res.end(content.data)
        return
      }
      if (reqPath === '/api/me/signature/archive' && method === 'POST') {
        await body(req)
        await signatures.archiveSavedSignature(actor)
        return send(204)
      }

      // Web Push Notification Subscription Endpoints
      if (reqPath === '/api/push/vapid-public-key' && method === 'GET') {
        return send(200, await webPush.getPublicKey(actor))
      }
      if (reqPath === '/api/push/subscribe' && method === 'POST') {
        const ua = typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : ''
        return send(200, await webPush.saveSubscription(actor, await body(req), ua))
      }
      if (reqPath === '/api/push/unsubscribe' && method === 'POST') {
        await webPush.removeSubscription(actor, await body(req))
        return send(204)
      }

      // Phase 8: Form submission signatures (saved snapshot or drawn touch signature)
      const formSigsMatch = reqPath.match(/^\/api\/projects\/([^/]+)\/forms\/submissions\/([^/]+)\/signatures$/)
      if (formSigsMatch?.[1] && formSigsMatch[2] && method === 'GET') {
        return send(200, await signatures.listFormSignatures(actor, formSigsMatch[1], formSigsMatch[2]))
      }
      const formSigSavedMatch = reqPath.match(/^\/api\/projects\/([^/]+)\/forms\/submissions\/([^/]+)\/signatures\/apply-saved$/)
      if (formSigSavedMatch?.[1] && formSigSavedMatch[2] && method === 'POST') {
        return send(201, await signatures.applySavedSignatureToForm(actor, formSigSavedMatch[1], formSigSavedMatch[2], await body(req)))
      }
      const formSigDrawMatch = reqPath.match(/^\/api\/projects\/([^/]+)\/forms\/submissions\/([^/]+)\/signatures\/draw$/)
      if (formSigDrawMatch?.[1] && formSigDrawMatch[2] && method === 'POST') {
        const bytes = await binaryBody(req)
        const created = await signatures.addDrawnSignatureToForm(actor, formSigDrawMatch[1], formSigDrawMatch[2], bytes, {
          declaredMediaType: typeof req.headers['content-type'] === 'string' ? req.headers['content-type'] : undefined,
          signerRole: decodeHeader(req.headers['x-signer-role']),
          signerName: decodeHeader(req.headers['x-signer-name']),
          signerTitle: decodeHeader(req.headers['x-signer-title']),
        })
        return send(201, created)
      }
      const formSigContentMatch = reqPath.match(/^\/api\/projects\/([^/]+)\/forms\/submissions\/([^/]+)\/signatures\/([^/]+)\/content$/)
      if (formSigContentMatch?.[1] && formSigContentMatch[2] && formSigContentMatch[3] && method === 'GET') {
        const content = await signatures.readFormSignatureContent(actor, formSigContentMatch[1], formSigContentMatch[2], formSigContentMatch[3])
        res.statusCode = 200
        res.setHeader('Content-Type', content.mediaType)
        res.setHeader('Content-Length', String(content.byteSize))
        res.end(content.data)
        return
      }
      const formSigArchiveMatch = reqPath.match(/^\/api\/projects\/([^/]+)\/forms\/submissions\/([^/]+)\/signatures\/([^/]+)\/archive$/)
      if (formSigArchiveMatch?.[1] && formSigArchiveMatch[2] && formSigArchiveMatch[3] && method === 'POST') {
        await body(req)
        await signatures.archiveFormSignature(actor, formSigArchiveMatch[1], formSigArchiveMatch[2], formSigArchiveMatch[3])
        return send(204)
      }

      // Phase 8: Project ZIP Archive & Incremental PC Sync Manifest
      const archiveSummaryProjectId = reqPath.match(/^\/api\/projects\/([^/]+)\/archive\/summary$/)?.[1]
      if (archiveSummaryProjectId && method === 'GET') {
        return send(200, await archive.getProjectArchiveSummary(actor, archiveSummaryProjectId))
      }
      const archiveZipProjectId = reqPath.match(/^\/api\/projects\/([^/]+)\/archive\.zip$/)?.[1]
      if (archiveZipProjectId && method === 'GET') {
        return sendReport(await archive.exportProjectArchiveZip(actor, archiveZipProjectId))
      }
      if (reqPath === '/api/sync/manifest' && method === 'GET') {
        const scopeParam = parsedUrl.searchParams.get('scope') === 'all' ? 'all' : 'assigned'
        const projectIdParam = parsedUrl.searchParams.get('projectId') ?? undefined
        return send(200, await archive.getSyncManifest(actor, { scope: scopeParam, projectId: projectIdParam }))
      }

      // Unified Soft Delete & Trash Bin (blocked for viewer; restore & purge restricted to dept_manager / system_admin)
      if (reqPath === '/api/trash' || reqPath.startsWith('/api/trash/')) {
        requireModuleAccess(user, 'projects', 'supervisor')
      }
      if (reqPath === '/api/trash' && method === 'GET') {
        return send(200, await trash.listTrash(actor))
      }
      if (reqPath === '/api/trash/delete' && method === 'POST') {
        return send(200, await trash.softDelete(actor, await body(req)))
      }
      if (reqPath === '/api/trash/restore' && method === 'POST') {
        requireModuleAccess(user, 'projects', 'dept_manager')
        return send(200, await trash.restore(actor, await body(req)))
      }
      // Permanent deletion is dept_manager / system_admin only (re-checked inside PostgreSQL).
      if (reqPath === '/api/trash/purge' && method === 'POST') {
        requireModuleAccess(user, 'projects', 'dept_manager')
        return send(200, await trash.purgeEntity(actor, await body(req)))
      }
      if (reqPath === '/api/trash/purge-all' && method === 'POST') {
        requireModuleAccess(user, 'projects', 'dept_manager')
        return send(200, await trash.purgeAll(actor))
      }

      // Workspace Summary (Notebook, Documents Vault, Open Issues counts)
      const wsSummaryProjectId = reqPath.match(/^\/api\/projects\/([^/]+)\/workspace-summary$/)?.[1]
      if (wsSummaryProjectId && method === 'GET') {
        return send(200, await workspace.getProjectWorkspaceSummary(actor, decodeURIComponent(wsSummaryProjectId)))
      }

      // Notebook (Association-wide & Project-scoped)
      if (reqPath === '/api/notebook') {
        if (method === 'GET') return send(200, await workspace.listNotebookNotes(actor, null))
        if (method === 'POST') return send(201, await workspace.createNotebookNote(actor, null, await body(req)))
      }
      const projNotebookId = reqPath.match(/^\/api\/projects\/([^/]+)\/notebook$/)?.[1]
      if (projNotebookId) {
        const pid = decodeURIComponent(projNotebookId)
        if (method === 'GET') return send(200, await workspace.listNotebookNotes(actor, pid))
        if (method === 'POST') return send(201, await workspace.createNotebookNote(actor, pid, await body(req)))
      }
      const noteMatch = reqPath.match(/^\/api\/notebook\/([^/]+)$/)?.[1]
      if (noteMatch && method === 'PATCH') {
        return send(200, await workspace.updateNotebookNote(actor, decodeURIComponent(noteMatch), await body(req)))
      }
      const noteArchiveMatch = reqPath.match(/^\/api\/notebook\/([^/]+)\/archive$/)?.[1]
      if (noteArchiveMatch && method === 'POST') {
        await body(req)
        await workspace.archiveNotebookNote(actor, decodeURIComponent(noteArchiveMatch))
        return send(204)
      }
      const noteAttachmentsMatch = reqPath.match(/^\/api\/notebook\/([^/]+)\/attachments$/)?.[1]
      if (noteAttachmentsMatch && method === 'POST') {
        const data = await binaryBody(req, MAX_DOCUMENT_BYTES)
        const declaredType = typeof req.headers['content-type'] === 'string' ? req.headers['content-type'] : undefined
        const filename = decodeHeader(req.headers['x-filename'])
        return send(
          201,
          await workspace.uploadNotebookAttachment(actor, decodeURIComponent(noteAttachmentsMatch), data, declaredType, filename),
        )
      }
      const noteAttContentMatch = reqPath.match(/^\/api\/notebook\/attachments\/([^/]+)\/content$/)?.[1]
      if (noteAttContentMatch && method === 'GET') {
        const forceDownload = parsedUrl.searchParams.get('download') === '1'
        const content = await workspace.getNotebookAttachmentContent(actor, decodeURIComponent(noteAttContentMatch))
        return sendBinaryContent(content, 'notebook-attachment', forceDownload)
      }
      const noteAttArchiveMatch = reqPath.match(/^\/api\/notebook\/attachments\/([^/]+)\/archive$/)?.[1]
      if (noteAttArchiveMatch && method === 'POST') {
        await body(req)
        await workspace.archiveNotebookAttachment(actor, decodeURIComponent(noteAttArchiveMatch))
        return send(204)
      }

      // Project Documents & Contracts Vault
      const projDocsId = reqPath.match(/^\/api\/projects\/([^/]+)\/documents$/)?.[1]
      if (projDocsId) {
        const pid = decodeURIComponent(projDocsId)
        if (method === 'GET') return send(200, await workspace.listProjectDocuments(actor, pid))
        if (method === 'POST') {
          const data = await binaryBody(req, MAX_DOCUMENT_BYTES)
          const declaredType = typeof req.headers['content-type'] === 'string' ? req.headers['content-type'] : undefined
          const filename = decodeHeader(req.headers['x-filename'])
          const title = decodeHeader(req.headers['x-doc-title'])
          const category = parsedUrl.searchParams.get('category') ?? decodeHeader(req.headers['x-doc-category'])
          const notes = decodeHeader(req.headers['x-doc-notes'])
          const pinned = parsedUrl.searchParams.get('pinned') === '1' || req.headers['x-doc-pinned'] === '1'
          return send(
            201,
            await workspace.uploadProjectDocument(actor, pid, data, declaredType, filename, {
              title,
              category: category ?? undefined,
              notes,
              pinned,
            }),
          )
        }
      }
      const projDocItem = reqPath.match(/^\/api\/projects\/([^/]+)\/documents\/([^/]+)$/)
      if (projDocItem && method === 'PATCH') {
        return send(
          200,
          await workspace.updateProjectDocument(
            actor,
            decodeURIComponent(projDocItem[1]!),
            decodeURIComponent(projDocItem[2]!),
            await body(req),
          ),
        )
      }
      const projDocArchive = reqPath.match(/^\/api\/projects\/([^/]+)\/documents\/([^/]+)\/archive$/)
      if (projDocArchive && method === 'POST') {
        await body(req)
        await workspace.archiveProjectDocument(actor, decodeURIComponent(projDocArchive[1]!), decodeURIComponent(projDocArchive[2]!))
        return send(204)
      }
      const projDocContent = reqPath.match(/^\/api\/projects\/([^/]+)\/documents\/([^/]+)\/content$/)
      if (projDocContent && method === 'GET') {
        const forceDownload = parsedUrl.searchParams.get('download') === '1'
        const content = await workspace.getProjectDocumentContent(
          actor,
          decodeURIComponent(projDocContent[1]!),
          decodeURIComponent(projDocContent[2]!),
        )
        return sendBinaryContent(content, 'project-document', forceDownload)
      }

      // Project Issues (Manual + Automatic Daily Visit Contractor Defects)
      const projIssuesId = reqPath.match(/^\/api\/projects\/([^/]+)\/issues$/)?.[1]
      if (projIssuesId) {
        const pid = decodeURIComponent(projIssuesId)
        if (method === 'GET') return send(200, await workspace.listProjectIssues(actor, pid))
        if (method === 'POST') return send(201, await workspace.createManualProjectIssue(actor, pid, await body(req)))
      }
      const projIssueItem = reqPath.match(/^\/api\/projects\/([^/]+)\/issues\/([^/]+)$/)
      if (projIssueItem && method === 'PATCH') {
        return send(
          200,
          await workspace.updateProjectIssue(
            actor,
            decodeURIComponent(projIssueItem[1]!),
            decodeURIComponent(projIssueItem[2]!),
            await body(req),
          ),
        )
      }
      const projIssueArchive = reqPath.match(/^\/api\/projects\/([^/]+)\/issues\/([^/]+)\/archive$/)
      if (projIssueArchive && method === 'POST') {
        await body(req)
        await workspace.archiveProjectIssue(actor, decodeURIComponent(projIssueArchive[1]!), decodeURIComponent(projIssueArchive[2]!))
        return send(204)
      }
      const projIssuePhoto = reqPath.match(/^\/api\/projects\/([^/]+)\/issues\/([^/]+)\/photo$/)
      if (projIssuePhoto) {
        const pid = decodeURIComponent(projIssuePhoto[1]!)
        const iid = decodeURIComponent(projIssuePhoto[2]!)
        if (method === 'GET') {
          const content = await workspace.getProjectIssuePhotoContent(actor, pid, iid)
          return sendBinaryContent(content, 'issue-photo', false)
        }
        if (method === 'POST') {
          const data = await binaryBody(req, MAX_IMAGE_BYTES)
          const declaredType = typeof req.headers['content-type'] === 'string' ? req.headers['content-type'] : undefined
          const filename = decodeHeader(req.headers['x-filename'])
          return send(201, await workspace.uploadProjectIssuePhoto(actor, pid, iid, data, declaredType, filename))
        }
      }

      // Association Lessons Learned Bank
      if (reqPath === '/api/lessons') {
        if (method === 'GET') return send(200, await workspace.listLessonsLearned(actor))
        if (method === 'POST') return send(201, await workspace.createLessonLearned(actor, await body(req)))
      }
      const lessonItem = reqPath.match(/^\/api\/lessons\/([^/]+)$/)?.[1]
      if (lessonItem && method === 'PATCH') {
        return send(200, await workspace.updateLessonLearned(actor, decodeURIComponent(lessonItem), await body(req)))
      }
      const lessonArchive = reqPath.match(/^\/api\/lessons\/([^/]+)\/archive$/)?.[1]
      if (lessonArchive && method === 'POST') {
        await body(req)
        await workspace.archiveLessonLearned(actor, decodeURIComponent(lessonArchive))
        return send(204)
      }

      // Phase 9: Admin-only endpoints (strictly protected by session + user.isAdmin + PostgreSQL system_admin role)
      if (reqPath.startsWith('/api/admin/')) {
        if (!user.isAdmin) throw new ForbiddenError()
        if (reqPath === '/api/admin/status' && method === 'GET') {
          return send(200, await admin.getSystemStatus(actor))
        }
        if (reqPath === '/api/admin/users' && method === 'GET') {
          return send(200, await admin.listUsers(actor))
        }
        if (reqPath === '/api/admin/users' && method === 'POST') {
          return send(201, await admin.createUser(actor, await body(req)))
        }
        const adminActiveUserId = reqPath.match(/^\/api\/admin\/users\/([^/]+)\/active$/)?.[1]
        if (adminActiveUserId && method === 'PATCH') {
          await admin.setUserActive(actor, adminActiveUserId, await body(req))
          return send(204)
        }
        const adminRoleUserId = reqPath.match(/^\/api\/admin\/users\/([^/]+)\/role$/)?.[1]
        if (adminRoleUserId && method === 'PATCH') {
          await admin.setUserRole(actor, adminRoleUserId, await body(req))
          return send(204)
        }
        const adminAccessUserId = reqPath.match(/^\/api\/admin\/users\/([^/]+)\/access$/)?.[1]
        if (adminAccessUserId && method === 'PATCH') {
          await admin.setUserAccess(actor, adminAccessUserId, await body(req))
          return send(204)
        }
        const adminResetUserId = reqPath.match(/^\/api\/admin\/users\/([^/]+)\/reset-password$/)?.[1]
        if (adminResetUserId && method === 'POST') {
          await admin.resetUserPassword(actor, adminResetUserId, await body(req))
          return send(204)
        }
        if (reqPath === '/api/admin/projects' && method === 'GET') {
          return send(200, await admin.listProjects(actor))
        }
        const adminProjectMembersId = reqPath.match(/^\/api\/admin\/projects\/([^/]+)\/members$/)?.[1]
        if (adminProjectMembersId && method === 'POST') {
          await admin.assignProjectMember(actor, adminProjectMembersId, await body(req))
          return send(204)
        }
        if (reqPath === '/api/admin/audit-logs' && method === 'GET') {
          const limitRaw = parsedUrl.searchParams.get('limit')
          const limit = limitRaw ? Number(limitRaw) : undefined
          return send(200, await admin.listAuditEvents(actor, {
            actorId: parsedUrl.searchParams.get('actorId') ?? undefined,
            operation: parsedUrl.searchParams.get('operation') ?? undefined,
            tableName: parsedUrl.searchParams.get('tableName') ?? undefined,
            fromDate: parsedUrl.searchParams.get('fromDate') ?? undefined,
            toDate: parsedUrl.searchParams.get('toDate') ?? undefined,
            limit: Number.isInteger(limit) ? limit : undefined,
          }))
        }
      }

      // Unified Core Approvals & Direct PDF/Image Signing Engine (projects / inventory / management)
      if (reqPath === '/api/approvals' || reqPath.startsWith('/api/approvals/')) {
        if (isExternalAccount(user)) {
          throw new ForbiddenError('حسابات المقاولين والاستشاريين محجوبة عن نظام الاعتمادات.')
        }
        if (reqPath === '/api/approvals/signers' && method === 'GET') {
          return send(200, await approvals.listInternalSigners(actor, user))
        }
        if (reqPath === '/api/approvals/pending-mine' && method === 'GET') {
          return send(200, await approvals.listPendingMine(actor, user))
        }
        if (reqPath === '/api/approvals/official-stamp') {
          if (method === 'GET') {
            return send(200, await approvals.getOfficialStampStatus(actor, user))
          }
          if (method === 'POST') {
            const data = await binaryBody(req, 5 * 1024 * 1024)
            const declaredType = typeof req.headers['content-type'] === 'string' ? req.headers['content-type'] : undefined
            const filename = decodeHeader(req.headers['x-filename'])
            return send(200, await approvals.uploadOfficialStamp(actor, user, data, declaredType, filename))
          }
        }
        if (reqPath === '/api/approvals/official-stamp/content' && method === 'GET') {
          const file = await approvals.readOfficialStampContent(actor, user)
          return sendBinaryContent(file, 'official-stamp', false)
        }
        if (reqPath === '/api/approvals/official-stamp/archive' && method === 'POST') {
          await body(req)
          await approvals.archiveOfficialStamp(actor, user)
          return send(204)
        }
        const approvalVerifyCode = reqPath.match(/^\/api\/approvals\/verify\/([^/]+)$/)?.[1]
        if (approvalVerifyCode && method === 'GET') {
          return send(200, await approvals.verifyByCode(actor, user, decodeURIComponent(approvalVerifyCode)))
        }
        if (reqPath === '/api/approvals/upload-source' && method === 'POST') {
          const data = await binaryBody(req, MAX_DOCUMENT_BYTES)
          const declaredType = typeof req.headers['content-type'] === 'string' ? req.headers['content-type'] : undefined
          const filename = decodeHeader(req.headers['x-filename'])
          const moduleKey = parsedUrl.searchParams.get('moduleKey') ?? decodeHeader(req.headers['x-module-key']) ?? 'projects'
          return send(201, await approvals.uploadSourceDocument(actor, user, moduleKey, data, declaredType, filename))
        }
        if (reqPath === '/api/approvals/committees') {
          if (method === 'GET') {
            return send(200, await approvals.listCommittees(actor, user, parsedUrl.searchParams.get('moduleKey') ?? undefined))
          }
          if (method === 'POST') {
            return send(201, await approvals.createCommittee(actor, user, await body(req)))
          }
        }
        const approvalCommitteeArchive = reqPath.match(/^\/api\/approvals\/committees\/([^/]+)\/archive$/)?.[1]
        if (approvalCommitteeArchive && method === 'POST') {
          await body(req)
          await approvals.archiveCommittee(actor, user, decodeURIComponent(approvalCommitteeArchive))
          return send(204)
        }
        if (reqPath === '/api/approvals/fixed-forms' && method === 'GET') {
          return send(200, await approvals.listFixedForms(actor, user, parsedUrl.searchParams.get('moduleKey') ?? undefined))
        }
        if (reqPath === '/api/approvals/templates') {
          if (method === 'GET') {
            return send(200, await approvals.listTemplates(actor, user, parsedUrl.searchParams.get('moduleKey') ?? undefined))
          }
          if (method === 'POST') {
            return send(201, await approvals.createTemplate(actor, user, await body(req)))
          }
        }
        const approvalTemplateArchive = reqPath.match(/^\/api\/approvals\/templates\/([^/]+)\/archive$/)?.[1]
        if (approvalTemplateArchive && method === 'POST') {
          await body(req)
          await approvals.archiveTemplate(actor, user, decodeURIComponent(approvalTemplateArchive))
          return send(204)
        }
        const approvalTemplateId = reqPath.match(/^\/api\/approvals\/templates\/([^/]+)$/)?.[1]
        if (approvalTemplateId && method === 'PATCH') {
          return send(200, await approvals.updateTemplate(actor, user, decodeURIComponent(approvalTemplateId), await body(req)))
        }
        if (reqPath === '/api/approvals') {
          if (method === 'GET') {
            return send(200, await approvals.listRequests(actor, user, {
              moduleKey: parsedUrl.searchParams.get('moduleKey') ?? undefined,
              filter: parsedUrl.searchParams.get('filter') ?? undefined,
              projectId: parsedUrl.searchParams.get('projectId') ?? undefined,
              query: parsedUrl.searchParams.get('q') ?? undefined,
            }))
          }
          if (method === 'POST') {
            return send(201, await approvals.createRequest(actor, user, await body(req, 262144)))
          }
        }
        const approvalSourceId = reqPath.match(/^\/api\/approvals\/([^/]+)\/source$/)?.[1]
        if (approvalSourceId && method === 'GET') {
          const file = await approvals.readSourceFile(actor, user, decodeURIComponent(approvalSourceId))
          const forceDownload = parsedUrl.searchParams.get('download') === '1'
          return sendBinaryContent(file, 'approval-source', forceDownload)
        }
        const approvalStampedId = reqPath.match(/^\/api\/approvals\/([^/]+)\/stamped$/)?.[1]
        if (approvalStampedId && method === 'GET') {
          const file = await approvals.readStampedFile(actor, user, decodeURIComponent(approvalStampedId))
          const forceDownload = parsedUrl.searchParams.get('download') === '1'
          return sendBinaryContent(file, 'approval-stamped', forceDownload)
        }
        const approvalSignId = reqPath.match(/^\/api\/approvals\/([^/]+)\/sign$/)?.[1]
        if (approvalSignId && method === 'POST') {
          return send(200, await approvals.signCurrentStep(actor, user, decodeURIComponent(approvalSignId), await body(req, 4 * 1024 * 1024)))
        }
        const approvalReturnId = reqPath.match(/^\/api\/approvals\/([^/]+)\/return$/)?.[1]
        if (approvalReturnId && method === 'POST') {
          return send(200, await approvals.returnCurrentStep(actor, user, decodeURIComponent(approvalReturnId), await body(req)))
        }
        const approvalRejectId = reqPath.match(/^\/api\/approvals\/([^/]+)\/reject$/)?.[1]
        if (approvalRejectId && method === 'POST') {
          return send(200, await approvals.rejectCurrentStep(actor, user, decodeURIComponent(approvalRejectId), await body(req)))
        }
        const approvalResubmitId = reqPath.match(/^\/api\/approvals\/([^/]+)\/resubmit$/)?.[1]
        if (approvalResubmitId && method === 'POST') {
          return send(200, await approvals.resubmitRequest(actor, user, decodeURIComponent(approvalResubmitId), await body(req, 262144)))
        }
        const approvalArchiveId = reqPath.match(/^\/api\/approvals\/([^/]+)\/archive$/)?.[1]
        if (approvalArchiveId && method === 'POST') {
          await body(req)
          await approvals.archiveRequest(actor, user, decodeURIComponent(approvalArchiveId))
          return send(204)
        }
        const approvalId = reqPath.match(/^\/api\/approvals\/([^/]+)$/)?.[1]
        if (approvalId) {
          if (method === 'GET') {
            return send(200, await approvals.getRequestDetail(actor, user, decodeURIComponent(approvalId)))
          }
          if (method === 'PATCH') {
            return send(200, await approvals.updateRequest(actor, user, decodeURIComponent(approvalId), await body(req, 262144)))
          }
        }
      }

      throw new HttpError(404, 'المورد غير موجود.')
    } catch (error) {
      if (
        error instanceof TrashConflictError ||
        error instanceof FormConflictError ||
        error instanceof ApprovalConflictError
      ) {
        return send(409, { message: error.message, code: error.code })
      }
      if (error instanceof ForbiddenError && error.message && error.message !== 'Forbidden') {
        return send(403, { message: error.message })
      }
      const [status, message] = publicError(error, method, reqPath)
      if (status === 429) {
        const retryAfter = error instanceof RateLimited ? error.retryAfterSeconds : 900
        res.setHeader('Retry-After', String(retryAfter))
      }
      if (status === 500) {
        const errName = error instanceof Error ? error.name : 'UnknownError'
        const errCode = error && typeof error === 'object' && 'code' in error && error.code != null ? String(error.code) : undefined
        const rawMessage = error instanceof Error ? error.message : ''
        const safeMessage = rawMessage
          .replace(/([a-z][a-z0-9+.-]*:\/\/[^:\s/]+:)[^@\s/]+@/gi, '$1[REDACTED]@')
          .replace(/(password|passwd|secret|token|authorization|cookie)\s*[:=]\s*\S+/gi, '$1=[REDACTED]')
          .slice(0, 300)
        console.error('API request failed', {
          method,
          path: reqPath,
          name: errName,
          ...(errCode ? { code: errCode } : {}),
          ...(safeMessage ? { message: safeMessage } : {}),
        })
      }
      send(status, { message })
    }
  }
}
