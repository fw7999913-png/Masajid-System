import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises'
import type { IncomingMessage } from 'node:http'
import path from 'node:path'
import type { Pool, PoolClient } from 'pg'
import { withActor, type TrustedSession } from '../../data/session.ts'
import { buildUtf8ContentDisposition } from '../../storage/documentValidation.ts'
import { detectImageMediaType } from '../../storage/imageValidation.ts'
import { resolveInventoryUser, type InvUserProfile } from './permissions.ts'
import { InvHttpError } from './service.ts'

export const INV_MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024 // 10 MB

const PDF_SIGNATURE = Buffer.from([0x25, 0x50, 0x44, 0x46, 0x2d]) // %PDF-

export type InvAllowedAttachmentMime =
  | 'image/jpeg'
  | 'image/png'
  | 'image/webp'
  | 'application/pdf'

export type InvAttachmentType = 'supply_doc' | 'request_doc' | 'signed_receipt'

const ALLOWED_ATTACHMENT_TYPES = new Set<InvAttachmentType>([
  'supply_doc',
  'request_doc',
  'signed_receipt',
])

const EXTENSION_BY_MIME: Record<InvAllowedAttachmentMime, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'application/pdf': 'pdf',
}

export interface InvAttachmentDto {
  id: string
  operationId: string
  attachmentType: InvAttachmentType
  fileName: string
  mimeType: string | null
  fileSize: number | null
  uploadedBy: string | null
  createdAt: string
  fileUrl: string
}

export interface InvAttachmentBinaryResult {
  id: string
  fileName: string
  mimeType: InvAllowedAttachmentMime
  extension: string
  data: Buffer
  contentDisposition: string
}

export interface ParsedUploadPayload {
  buffer: Buffer
  fileName: string
  attachmentType: InvAttachmentType
  declaredMimeType?: string
}

interface RawAttachmentRow {
  id: string
  operation_id: string
  attachment_type: string
  file_name: string
  file_path: string
  mime_type: string | null
  file_size: number | null
  uploaded_by: string | null
  created_at: Date | string
}

function toIsoString(value: Date | string | null | undefined): string {
  if (value instanceof Date) return value.toISOString()
  if (typeof value === 'string') return value
  return new Date().toISOString()
}

export function mapAttachmentRow(row: RawAttachmentRow): InvAttachmentDto {
  return {
    id: row.id,
    operationId: row.operation_id,
    attachmentType: row.attachment_type as InvAttachmentType,
    fileName: row.file_name,
    mimeType: row.mime_type,
    fileSize: row.file_size === null ? null : Number(row.file_size),
    uploadedBy: row.uploaded_by,
    createdAt: toIsoString(row.created_at),
    fileUrl: `/api/inventory/attachments/${encodeURIComponent(row.id)}/file`,
  }
}

export function detectInvAttachmentMime(data: Buffer): InvAllowedAttachmentMime | undefined {
  const img = detectImageMediaType(data)
  if (img === 'image/jpeg' || img === 'image/png' || img === 'image/webp') {
    return img
  }
  if (data.length >= 5 && data.subarray(0, 5).equals(PDF_SIGNATURE)) {
    return 'application/pdf'
  }
  return undefined
}

export function sanitizeDisplayFileName(raw: string | undefined, fallbackExt: string): string {
  const base = (raw ?? '')
    .replace(/[\r\n\0]/g, '')
    .replace(/[/\\]+/g, '_')
    .replace(/\.\.+/g, '.')
    .trim()
  if (!base) return `attachment.${fallbackExt}`
  return base.slice(0, 240)
}

function sanitizeStorageStem(fileName: string): string {
  const withoutExt = fileName.replace(/\.[^.]+$/, '')
  const cleaned = withoutExt
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48)
  return cleaned || 'file'
}

function assertSafePathSegment(segment: string, pattern: RegExp, label: string): string {
  if (!pattern.test(segment)) {
    throw new InvHttpError(400, `مسار التخزين غير صالح (${label}).`)
  }
  return segment
}

/**
 * Resolves and validates an inventory attachment path strictly inside:
 * `<storageRoot>/inv/attachments/...`
 * Prevents any path traversal or escape outside the isolated inventory directory.
 */
export function resolveInvAttachmentAbsolutePath(storageRoot: string, relativePath: string): string {
  const normalizedRel = relativePath.replace(/\\/g, '/').replace(/^\/+/, '')
  if (
    !normalizedRel.startsWith('inv/attachments/')
    || normalizedRel.includes('..')
    || normalizedRel.includes('://')
    || normalizedRel.includes('\0')
  ) {
    throw new InvHttpError(400, 'مسار المرفق غير صالح.')
  }

  const invRoot = path.resolve(storageRoot, 'inv', 'attachments')
  const invRootWithSep = invRoot.endsWith(path.sep) ? invRoot : invRoot + path.sep
  const target = path.resolve(storageRoot, normalizedRel)

  if (!target.startsWith(invRootWithSep)) {
    throw new InvHttpError(400, 'مسار المرفق خارج نطاق التخزين المسموح.')
  }
  return target
}

function buildInvRelativePath(
  yearNumber: number,
  operationCode: string,
  displayFileName: string,
  extension: string,
): string {
  const yearSeg = assertSafePathSegment(String(yearNumber), /^\d{4}$/, 'year')
  const opSeg = assertSafePathSegment(operationCode, /^OP-\d{4}-\d{3,}$/, 'operationCode')
  const stem = sanitizeStorageStem(displayFileName)
  const uniqueName = `${randomUUID()}_${stem}.${extension}`
  return `inv/attachments/${yearSeg}/${opSeg}/${uniqueName}`
}

async function writeFileAtomically(targetPath: string, data: Buffer): Promise<void> {
  await mkdir(path.dirname(targetPath), { recursive: true })
  const tempPath = `${targetPath}.${randomUUID()}.tmp`
  try {
    await writeFile(tempPath, data, { flag: 'wx' })
    await rename(tempPath, targetPath)
  } catch (error) {
    await unlink(tempPath).catch(() => {})
    throw error
  }
}

function parseAttachmentType(raw: string | undefined, fallback: InvAttachmentType): InvAttachmentType {
  const clean = (raw ?? '').trim()
  if (!clean) return fallback
  if (ALLOWED_ATTACHMENT_TYPES.has(clean as InvAttachmentType)) {
    return clean as InvAttachmentType
  }
  throw new InvHttpError(400, 'نوع المرفق غير مدعوم. الأنواع المسموحة: supply_doc أو request_doc أو signed_receipt.')
}

function decodeHeaderValue(raw: string | string[] | undefined): string | undefined {
  if (typeof raw !== 'string' || !raw.trim()) return undefined
  try {
    return decodeURIComponent(raw.trim())
  } catch {
    return raw.trim()
  }
}

async function readStreamWithLimit(req: IncomingMessage, maxBytes: number): Promise<Buffer> {
  const chunks: Buffer[] = []
  let total = 0
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    total += buf.length
    if (total > maxBytes) {
      throw new InvHttpError(413, 'حجم الملف يتجاوز الحد الأقصى المسموح (10 ميجابايت).')
    }
    chunks.push(buf)
  }
  return Buffer.concat(chunks)
}

function extractMultipartBoundary(contentType: string): string | null {
  const match = contentType.match(/boundary=(?:"([^"]+)"|([^;\s]+))/i)
  return (match?.[1] ?? match?.[2] ?? '').trim() || null
}

function parseMultipartFormData(
  bodyBuffer: Buffer,
  boundary: string,
  defaultAttachmentType: InvAttachmentType,
): ParsedUploadPayload {
  const boundaryBuf = Buffer.from(`--${boundary}`)
  const headerEndSep = Buffer.from('\r\n\r\n')
  const parts: Array<{ headers: string; content: Buffer }> = []

  let cursor = bodyBuffer.indexOf(boundaryBuf)
  if (cursor < 0) {
    throw new InvHttpError(400, 'تنسيق رفع الملف (multipart/form-data) غير صالح.')
  }

  while (cursor >= 0) {
    const afterBoundary = cursor + boundaryBuf.length
    // Check for closing boundary `--`
    if (
      bodyBuffer[afterBoundary] === 0x2d
      && bodyBuffer[afterBoundary + 1] === 0x2d
    ) {
      break
    }

    // Skip optional CRLF after boundary
    let partStart = afterBoundary
    if (bodyBuffer[partStart] === 0x0d && bodyBuffer[partStart + 1] === 0x0a) {
      partStart += 2
    }

    const nextBoundary = bodyBuffer.indexOf(boundaryBuf, partStart)
    if (nextBoundary < 0) break

    const headerEnd = bodyBuffer.indexOf(headerEndSep, partStart)
    if (headerEnd >= 0 && headerEnd < nextBoundary) {
      const headers = bodyBuffer.subarray(partStart, headerEnd).toString('utf8')
      let contentEnd = nextBoundary
      // Strip trailing CRLF belonging to the next boundary delimiter
      if (
        contentEnd >= 2
        && bodyBuffer[contentEnd - 2] === 0x0d
        && bodyBuffer[contentEnd - 1] === 0x0a
      ) {
        contentEnd -= 2
      }
      const content = bodyBuffer.subarray(headerEnd + 4, contentEnd)
      parts.push({ headers, content })
    }

    cursor = nextBoundary
  }

  let fileBuffer: Buffer | null = null
  let fileName: string | undefined
  let declaredMimeType: string | undefined
  let attachmentTypeRaw: string | undefined

  for (const part of parts) {
    const dispMatch = part.headers.match(/content-disposition:[^\r\n]*name="([^"]+)"/i)
    const fieldName = dispMatch?.[1] ?? ''
    const fileMatch = part.headers.match(/filename\*=UTF-8''([^\r\n;]+)|filename="([^"]*)"/i)
    const ctMatch = part.headers.match(/content-type:\s*([^\r\n;]+)/i)

    if (fileMatch || fieldName === 'file') {
      fileBuffer = part.content
      if (fileMatch?.[1]) {
        try {
          fileName = decodeURIComponent(fileMatch[1].trim())
        } catch {
          fileName = fileMatch[1].trim()
        }
      } else if (fileMatch?.[2]) {
        fileName = fileMatch[2].trim()
      }
      if (ctMatch?.[1]) {
        declaredMimeType = ctMatch[1].trim().toLowerCase()
      }
    } else if (fieldName === 'attachmentType' || fieldName === 'attachment_type') {
      attachmentTypeRaw = part.content.toString('utf8').trim()
    } else if (fieldName === 'fileName' || fieldName === 'file_name') {
      const val = part.content.toString('utf8').trim()
      if (val && !fileName) fileName = val
    }
  }

  if (!fileBuffer || fileBuffer.length === 0) {
    throw new InvHttpError(400, 'لم يتم إرفاق أي ملف أو أن الملف فارغ.')
  }
  if (fileBuffer.length > INV_MAX_ATTACHMENT_BYTES) {
    throw new InvHttpError(413, 'حجم الملف يتجاوز الحد الأقصى المسموح (10 ميجابايت).')
  }

  return {
    buffer: fileBuffer,
    fileName: fileName ?? 'attachment',
    attachmentType: parseAttachmentType(attachmentTypeRaw, defaultAttachmentType),
    declaredMimeType,
  }
}

/**
 * Reads an uploaded file from either `multipart/form-data` or raw binary request body.
 */
export async function readInvAttachmentUpload(
  req: IncomingMessage,
  defaultAttachmentType: InvAttachmentType = 'request_doc',
): Promise<ParsedUploadPayload> {
  const contentType = (req.headers['content-type'] ?? '').toString()
  const lowerCt = contentType.toLowerCase()

  if (lowerCt.startsWith('multipart/form-data')) {
    const boundary = extractMultipartBoundary(contentType)
    if (!boundary) {
      throw new InvHttpError(400, 'ترويسة multipart/form-data تفتقد boundary.')
    }
    // Allow small overhead (256 KB) for multipart headers alongside 10 MB file
    const rawBody = await readStreamWithLimit(req, INV_MAX_ATTACHMENT_BYTES + 262144)
    return parseMultipartFormData(rawBody, boundary, defaultAttachmentType)
  }

  const buffer = await readStreamWithLimit(req, INV_MAX_ATTACHMENT_BYTES)
  if (buffer.length === 0) {
    throw new InvHttpError(400, 'الملف المرفوع فارغ.')
  }

  const headerType = decodeHeaderValue(req.headers['x-inv-attachment-type'])
  const headerFileName = decodeHeaderValue(req.headers['x-inv-file-name'])
    ?? decodeHeaderValue(req.headers['x-file-name'])

  return {
    buffer,
    fileName: headerFileName ?? 'attachment',
    attachmentType: parseAttachmentType(headerType, defaultAttachmentType),
    declaredMimeType: contentType.split(';')[0]?.trim().toLowerCase(),
  }
}

async function writeAttachmentAuditLog(
  client: PoolClient,
  actor: InvUserProfile,
  entityId: string,
  action: string,
  details: Record<string, unknown>,
): Promise<void> {
  await client.query(
    `
    INSERT INTO app.inv_audit_logs (entity_type, entity_id, action, actor_id, actor_name, actor_role, details)
    VALUES ('inv_attachment', $1, $2, $3, $4, $5, $6::jsonb)
    `,
    [entityId, action, actor.id, actor.fullName, actor.invRole, JSON.stringify(details)],
  )
}

export class InvAttachmentsService {
  private readonly pool: Pool
  private readonly storageRoot: string

  constructor(pool: Pool, storageRoot: string) {
    this.pool = pool
    this.storageRoot = path.resolve(storageRoot)
  }

  async uploadForOperation(
    session: TrustedSession,
    operationId: string,
    payload: ParsedUploadPayload,
    fallbackDisplayName?: string,
  ): Promise<InvAttachmentDto> {
    if (payload.buffer.length === 0) {
      throw new InvHttpError(400, 'الملف المرفوع فارغ.')
    }
    if (payload.buffer.length > INV_MAX_ATTACHMENT_BYTES) {
      throw new InvHttpError(413, 'حجم الملف يتجاوز الحد الأقصى المسموح (10 ميجابايت).')
    }

    const detectedMime = detectInvAttachmentMime(payload.buffer)
    if (!detectedMime) {
      throw new InvHttpError(
        415,
        'نوع الملف غير مدعوم. يُسمح فقط بصور JPEG أو PNG أو WebP أو ملفات PDF.',
      )
    }

    const extension = EXTENSION_BY_MIME[detectedMime]
    const cleanFileName = sanitizeDisplayFileName(payload.fileName, extension)

    return withActor(this.pool, session, async (client) => {
      const actor = await resolveInventoryUser(client, session.userId, fallbackDisplayName)

      const opRes = await client.query<{
        id: string
        operation_code: string
        op_type: string
        status: string
        year_number: number
        is_closed: boolean
      }>(
        `
        SELECT
          o.id,
          o.operation_code,
          o.op_type,
          o.status,
          y.year_number,
          y.is_closed
        FROM app.inv_operations o
        JOIN app.inv_years y ON y.id = o.year_id
        WHERE o.id = $1 AND o.deleted_at IS NULL
        `,
        [operationId],
      )

      const opRow = opRes.rows[0]
      if (!opRow) {
        throw new InvHttpError(404, 'العملية المطلوبة غير موجودة.')
      }
      if (opRow.is_closed) {
        throw new InvHttpError(409, `السنة المالية ${opRow.year_number} مغلقة ولا يمكن رفع مرفقات لها.`)
      }
      if (opRow.status === 'rejected') {
        throw new InvHttpError(409, 'لا يمكن رفع مرفقات لعملية مرفوضة.')
      }

      const attachmentType = payload.attachmentType
      const isSignedReceiptForAwaitingDispense =
        attachmentType === 'signed_receipt'
        && opRow.op_type === 'dispense'
        && opRow.status === 'awaiting_receipt'

      if (isSignedReceiptForAwaitingDispense) {
        if (!actor.permissions.canConfirmReceipt) {
          throw new InvHttpError(403, 'ليست لديك صلاحية رفع محضر الاستلام الموقّع.')
        }
      } else if (!actor.permissions.canCreateOperations) {
        throw new InvHttpError(403, 'ليست لديك صلاحية رفع مرفقات لعمليات المخزون.')
      }
      const relativePath = buildInvRelativePath(
        Number(opRow.year_number),
        opRow.operation_code,
        cleanFileName,
        extension,
      )
      const absolutePath = resolveInvAttachmentAbsolutePath(this.storageRoot, relativePath)

      await writeFileAtomically(absolutePath, payload.buffer)

      try {
        const insertRes = await client.query<RawAttachmentRow>(
          `
          INSERT INTO app.inv_attachments (
            operation_id,
            attachment_type,
            file_name,
            file_path,
            mime_type,
            file_size,
            uploaded_by
          )
          VALUES ($1, $2, $3, $4, $5, $6, $7)
          RETURNING id, operation_id, attachment_type, file_name, file_path, mime_type, file_size, uploaded_by, created_at
          `,
          [
            opRow.id,
            attachmentType,
            cleanFileName,
            relativePath,
            detectedMime,
            payload.buffer.length,
            actor.id,
          ],
        )

        const created = insertRes.rows[0]!
        await writeAttachmentAuditLog(client, actor, created.id, 'attachment_uploaded', {
          operationId: opRow.id,
          operationCode: opRow.operation_code,
          attachmentType,
          fileName: cleanFileName,
          mimeType: detectedMime,
          fileSize: payload.buffer.length,
        })

        return mapAttachmentRow(created)
      } catch (error) {
        await unlink(absolutePath).catch(() => {})
        throw error
      }
    })
  }

  async readAttachmentFile(
    session: TrustedSession,
    attachmentId: string,
    forceDownload = false,
    fallbackDisplayName?: string,
  ): Promise<InvAttachmentBinaryResult> {
    const row = await withActor(this.pool, session, async (client) => {
      await resolveInventoryUser(client, session.userId, fallbackDisplayName)

      const res = await client.query<{
        id: string
        file_name: string
        file_path: string
        mime_type: string | null
      }>(
        `
        SELECT a.id, a.file_name, a.file_path, a.mime_type
        FROM app.inv_attachments a
        JOIN app.inv_operations o ON o.id = a.operation_id
        WHERE a.id = $1 AND a.deleted_at IS NULL AND o.deleted_at IS NULL
        `,
        [attachmentId],
      )
      return res.rows[0] ?? null
    })

    if (!row) {
      throw new InvHttpError(404, 'المرفق المطلوب غير موجود.')
    }

    const absolutePath = resolveInvAttachmentAbsolutePath(this.storageRoot, row.file_path)
    let data: Buffer
    try {
      data = await readFile(absolutePath)
    } catch (error) {
      if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT') {
        throw new InvHttpError(404, 'ملف المرفق غير موجود على وحدة التخزين.')
      }
      throw error
    }

    const detectedMime = detectInvAttachmentMime(data)
    const mimeType: InvAllowedAttachmentMime =
      detectedMime
      ?? (row.mime_type === 'image/jpeg'
        || row.mime_type === 'image/png'
        || row.mime_type === 'image/webp'
        || row.mime_type === 'application/pdf'
        ? row.mime_type
        : 'application/pdf')

    const extension = EXTENSION_BY_MIME[mimeType]
    const contentDisposition = buildUtf8ContentDisposition(
      row.file_name,
      'inv-attachment',
      extension,
      forceDownload ? 'attachment' : 'inline',
    )

    return {
      id: row.id,
      fileName: row.file_name,
      mimeType,
      extension,
      data,
      contentDisposition,
    }
  }

  async archiveAttachment(
    session: TrustedSession,
    attachmentId: string,
    fallbackDisplayName?: string,
  ): Promise<{ id: string; archived: true }> {
    return withActor(this.pool, session, async (client) => {
      const actor = await resolveInventoryUser(client, session.userId, fallbackDisplayName)
      if (!actor.permissions.canCreateOperations) {
        throw new InvHttpError(403, 'ليست لديك صلاحية أرشفة مرفقات المخزون.')
      }

      const res = await client.query<{
        id: string
        operation_id: string
        operation_code: string
        status: string
        file_name: string
        year_number: number
        is_closed: boolean
      }>(
        `
        SELECT
          a.id,
          a.operation_id,
          o.operation_code,
          o.status,
          a.file_name,
          y.year_number,
          y.is_closed
        FROM app.inv_attachments a
        JOIN app.inv_operations o ON o.id = a.operation_id
        JOIN app.inv_years y ON y.id = o.year_id
        WHERE a.id = $1 AND a.deleted_at IS NULL AND o.deleted_at IS NULL
        `,
        [attachmentId],
      )

      const row = res.rows[0]
      if (!row) {
        throw new InvHttpError(404, 'المرفق المطلوب غير موجود أو تمت أرشفته مسبقاً.')
      }
      if (row.is_closed) {
        throw new InvHttpError(409, `السنة المالية ${row.year_number} مغلقة ولا يمكن تعديل مرفقاتها.`)
      }
      if (row.status === 'completed') {
        throw new InvHttpError(409, 'لا يمكن حذف مرفق بعد اكتمال العملية.')
      }

      // Logical soft delete only — never DELETE FROM
      await client.query(
        `
        UPDATE app.inv_attachments
        SET deleted_at = now(), deleted_by = $2
        WHERE id = $1 AND deleted_at IS NULL
        `,
        [attachmentId, actor.id],
      )

      await writeAttachmentAuditLog(client, actor, attachmentId, 'attachment_archived', {
        operationId: row.operation_id,
        operationCode: row.operation_code,
        fileName: row.file_name,
      })

      return { id: attachmentId, archived: true }
    })
  }
}
