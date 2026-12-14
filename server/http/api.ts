import type { IncomingMessage, ServerResponse } from 'node:http'
import path from 'node:path'
import type { Pool } from 'pg'
import type { PhotoRole } from '../../shared/field.ts'
import { Sessions, InvalidLogin, RateLimited, type SessionOptions } from '../auth/sessions.ts'
import { AdminService } from '../services/admin.ts'
import { ProjectService } from '../services/projects.ts'
import { FieldService } from '../services/field.ts'
import { QuantitiesService } from '../services/quantities.ts'
import { FormsService } from '../services/forms.ts'
import { DefectsService } from '../services/defects.ts'
import { SignaturesService } from '../services/signatures.ts'
import { ArchiveService } from '../services/archive/archiveService.ts'
import { parseReportFormat, ReportsService, type GeneratedReport } from '../services/reports/reportsService.ts'
import { ForbiddenError } from '../domain/authorization.ts'
import { NotFoundError } from '../domain/errors.ts'
import { ValidationError } from '../contracts/validation.ts'
import { MAX_IMAGE_BYTES, PayloadTooLargeError, UnsupportedMediaError } from '../storage/imageValidation.ts'
import { LocalDiskStorageAdapter } from '../storage/localStorage.ts'
import type { StorageAdapter } from '../storage/storageAdapter.ts'

export const SECURITY_CSP =
  "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self'; font-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'"

export function applySecurityHeaders(res: ServerResponse, isSecure = false): void {
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('X-Frame-Options', 'DENY')
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin')
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
  res.setHeader('Permissions-Policy', 'camera=(self), microphone=(), geolocation=()')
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
  sessionOptions?: SessionOptions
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

async function binaryBody(req: IncomingMessage): Promise<Buffer> {
  if (req.headers['x-masajid-upload'] !== '1') {
    throw new HttpError(400, 'طلب رفع غير مكتمل.')
  }
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > MAX_IMAGE_BYTES) throw new PayloadTooLargeError('Image exceeds limit')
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
  if (error instanceof PayloadTooLargeError) return [413, 'حجم الصورة يتجاوز الحد المسموح (10 ميجابايت).']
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

export function createApi(
  pool: Pool,
  origin: string,
  storage: StorageAdapter = new LocalDiskStorageAdapter(path.resolve('.local-data/attachments')),
  options: ApiOptions = {},
) {
  const site = new URL(origin)
  const isLoopback = ['127.0.0.1', 'localhost', '[::1]'].includes(site.hostname)
  const secure = site.protocol === 'https:' || options.cookieSecure === true
  const allowHttp = isLoopback || options.allowHttpLan === true
  if (site.origin !== origin || (site.protocol !== 'https:' && !(site.protocol === 'http:' && allowHttp))) {
    throw new Error('Expected an HTTPS origin or local loopback HTTP origin')
  }
  const cookieName = secure ? '__Host-masajid' : 'masajid_local'
  const cookie = (token: string, age: number) => `${cookieName}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${age}${secure ? '; Secure' : ''}`
  const storageDir = options.storageDir ?? path.resolve('.local-data/attachments')
  const backupDir = options.backupDir ?? path.resolve(process.env.BACKUP_DIR || 'backups')
  const sessions = new Sessions(pool, options.sessionOptions)
  const admin = new AdminService(pool, storageDir, backupDir)
  const projects = new ProjectService(pool)
  const field = new FieldService(pool, storage)
  const quantities = new QuantitiesService(pool)
  const forms = new FormsService(pool)
  const defects = new DefectsService(pool, storage)
  const signatures = new SignaturesService(pool, storage)
  const reports = new ReportsService(pool, storage)
  const archive = new ArchiveService(pool, storage)

  return async (req: IncomingMessage, res: ServerResponse) => {
    res.setHeader('Content-Type', 'application/json; charset=utf-8')
    res.setHeader('Cache-Control', 'no-store')
    applySecurityHeaders(res, secure)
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
    const method = req.method
    const parsedUrl = new URL(req.url ?? '/', origin)
    const reqPath = parsedUrl.pathname
    try {
      // Unauthenticated health probe (safe for Docker/load-balancer localhost probes, returns zero secrets).
      if (reqPath === '/api/health' && method === 'GET') {
        const health = await admin.getHealth()
        return send(health.status === 'ok' ? 200 : 503, health)
      }

      if (req.headers.host !== site.host) throw new ForbiddenError()
      if (method !== 'GET' && (req.headers.origin !== origin || req.headers['sec-fetch-site'] === 'cross-site')) {
        throw new ForbiddenError()
      }
      if ((reqPath === '/api/login' || reqPath === '/api/auth/login') && method === 'POST') {
        const token = await sessions.login(await body(req), req.socket.remoteAddress ?? 'local')
        res.setHeader('Set-Cookie', cookie(token, 28800))
        return send(204)
      }
      const token = req.headers.cookie?.split(';').map(c => c.trim()).find(c => c.startsWith(cookieName + '='))?.slice(cookieName.length+1)
      const user = await sessions.user(token)
      if (!user) throw new HttpError(401, 'سجّل الدخول للمتابعة.')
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

      const formSubArchiveMatch = reqPath.match(/^\/api\/projects\/([^/]+)\/forms\/submissions\/([^/]+)\/archive$/)
      if (formSubArchiveMatch?.[1] && formSubArchiveMatch[2] && method === 'POST') {
        await body(req)
        await forms.archiveSubmission(actor, formSubArchiveMatch[1], formSubArchiveMatch[2])
        return send(204)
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

      throw new HttpError(404, 'المورد غير موجود.')
    } catch (error) {
      const [status, message] = publicError(error, method, reqPath)
      if (status === 429) {
        const retryAfter = error instanceof RateLimited ? error.retryAfterSeconds : 900
        res.setHeader('Retry-After', String(retryAfter))
      }
      if (status === 500) console.error('API request failed', error instanceof Error ? error.name : 'UnknownError')
      send(status, { message })
    }
  }
}
