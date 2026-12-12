import type { IncomingMessage, ServerResponse } from 'node:http'
import path from 'node:path'
import type { Pool } from 'pg'
import { Sessions, InvalidLogin, RateLimited } from '../auth/sessions.ts'
import { ProjectService } from '../services/projects.ts'
import { FieldService } from '../services/field.ts'
import { QuantitiesService } from '../services/quantities.ts'
import { FormsService } from '../services/forms.ts'
import { parseReportFormat, ReportsService, type GeneratedReport } from '../services/reports/reportsService.ts'
import { ForbiddenError } from '../domain/authorization.ts'
import { NotFoundError } from '../domain/errors.ts'
import { ValidationError } from '../contracts/validation.ts'
import { MAX_IMAGE_BYTES, PayloadTooLargeError, UnsupportedMediaError } from '../storage/imageValidation.ts'
import { LocalDiskStorageAdapter } from '../storage/localStorage.ts'
import type { StorageAdapter } from '../storage/storageAdapter.ts'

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
  if (error instanceof RateLimited) return [429, 'محاولات كثيرة. أعد المحاولة بعد ١٥ دقيقة.']
  if (error instanceof InvalidLogin) return [401, 'اسم الدخول أو كلمة المرور غير صحيحة.']
  const code = error && typeof error === 'object' && 'code' in error ? error.code : undefined
  if (error instanceof ForbiddenError || code === '42501') return [403, 'ليست لديك صلاحية لهذه العملية.']
  if (error instanceof ValidationError || ['23505','23514','23503','22P02'].includes(String(code))) {
    if (reqPath === '/api/projects' && method === 'POST') return [400, 'تحقق من الحقول وارتباط ملف المسجد بكل مشرف محدد.']
    if (reqPath === '/api/login' && method === 'POST') return [400, 'تحقق من صيغة اسم الدخول وكلمة المرور.']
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
) {
  const site = new URL(origin)
  const secure = site.protocol === 'https:'
  if (site.origin !== origin || (!secure && (site.protocol !== 'http:' || !['127.0.0.1','localhost','[::1]'].includes(site.hostname)))) {
    throw new Error('Expected an HTTPS origin or local loopback HTTP origin')
  }
  const cookieName = secure ? '__Host-masajid' : 'masajid_local'
  const cookie = (token: string, age: number) => `${cookieName}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${age}${secure ? '; Secure' : ''}`
  const sessions = new Sessions(pool)
  const projects = new ProjectService(pool)
  const field = new FieldService(pool, storage)
  const quantities = new QuantitiesService(pool)
  const forms = new FormsService(pool)
  const reports = new ReportsService(pool, storage)

  return async (req: IncomingMessage, res: ServerResponse) => {
    res.setHeader('Content-Type', 'application/json; charset=utf-8')
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
    const send = (status: number, value?: unknown) => { res.statusCode = status; res.end(JSON.stringify(value)) }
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
      if (req.headers.host !== site.host) throw new ForbiddenError()
      if (method !== 'GET' && (req.headers.origin !== origin || req.headers['sec-fetch-site'] === 'cross-site')) {
        throw new ForbiddenError()
      }
      if (reqPath === '/api/login' && method === 'POST') {
        const token = await sessions.login(await body(req), req.socket.remoteAddress ?? 'local')
        res.setHeader('Set-Cookie', cookie(token, 28800))
        return send(204)
      }
      const token = req.headers.cookie?.split(';').map(c => c.trim()).find(c => c.startsWith(cookieName + '='))?.slice(cookieName.length+1)
      const user = await sessions.user(token)
      if (!user) throw new HttpError(401, 'سجّل الدخول للمتابعة.')
      const actor = { userId: user.id }
      if (reqPath === '/api/session' && method === 'GET') return send(200, user)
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
        const result = await field.uploadAttachment(
          actor,
          attachProjectId,
          {
            visitId: params.get('visitId') ?? undefined,
            observationId: params.get('observationId') ?? undefined,
            formSubmissionId: params.get('formSubmissionId') ?? undefined,
            formFieldKey: params.get('formFieldKey') ?? undefined,
            formContextKey: params.get('formContextKey') ?? undefined,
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

      throw new HttpError(404, 'المورد غير موجود.')
    } catch (error) {
      const [status, message] = publicError(error, method, reqPath)
      if (status === 429) res.setHeader('Retry-After', '900')
      if (status === 500) console.error('API request failed', error instanceof Error ? error.name : 'UnknownError')
      send(status, { message })
    }
  }
}
