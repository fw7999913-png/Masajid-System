import crypto from 'node:crypto'
import type { Pool, PoolClient } from 'pg'
import { withActor, type TrustedSession } from '../../data/session.ts'
import {
  buildPublicEsignPath,
  isValidPublicEsignTokenFormat,
  validateEsignSignerInput,
  validateEsignTokenTtlHours,
  validateSignatureDataUrl,
  type InvEsignActiveTokenDto,
  type InvEsignSignatureSummaryDto,
  type InvOperationEsignStateDto,
  type InvPublicEsignSessionResponse,
  type InvPublicEsignSubmitResponse,
} from '../../../src/features/inv/domain/esignSchema.ts'
import {
  validateAndNormalizeSurvey,
  type InvSurveyAnswersMap,
  type InvSurveyDto,
  type InvSurveyInputPayload,
  type InvSurveySubmissionSource,
} from '../../../src/features/inv/domain/surveySchema.ts'
import { completeDispenseReceiptTx } from './approvalsService.ts'
import { writeOperationAuditLog, type InvOperationDto } from './operationsService.ts'
import { resolveInventoryUser } from './permissions.ts'
import { InvHttpError } from './service.ts'

export interface DirectEsignInput {
  signerName: string
  signerPhone?: string | null
  signerRole?: string | null
  signatureData: string
  survey: InvSurveyInputPayload
}

export interface DirectEsignResult {
  operation: InvOperationDto
  survey: InvSurveyDto
  signature: InvEsignSignatureSummaryDto
  refreshBootstrap: true
}

export interface PublicEsignSubmitInput {
  signerName: string
  signerPhone?: string | null
  signerRole?: string | null
  signatureData: string
  survey: InvSurveyInputPayload
}

interface RawSurveyRow {
  id: string
  operation_id: string
  year_id: string
  submission_source: string
  initiatives: unknown
  answers: unknown
  suggestions: string | null
  admin_message: string | null
  news_channel: string | null
  respondent_name: string | null
  respondent_phone: string | null
  submitted_by: string | null
  submitted_by_name: string | null
  created_at: Date | string
}

interface RawEsignRow {
  id: string
  operation_id: string
  token: string
  expires_at: Date | string
  used_at: Date | string | null
  is_revoked: boolean
  signer_name: string | null
  signer_phone: string | null
  signer_role: string | null
  signature_data: string | null
  signed_at: Date | string | null
  created_at: Date | string
}

function toIso(value: Date | string | null | undefined): string {
  if (value instanceof Date) return value.toISOString()
  if (typeof value === 'string') return value
  return new Date().toISOString()
}

function toNullableIso(value: Date | string | null | undefined): string | null {
  if (value == null) return null
  return value instanceof Date ? value.toISOString() : String(value)
}

function mapSurveyRow(row: RawSurveyRow): InvSurveyDto {
  const initiatives = Array.isArray(row.initiatives)
    ? row.initiatives.filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
    : []
  const answers = (
    row.answers && typeof row.answers === 'object' && !Array.isArray(row.answers)
      ? row.answers
      : {}
  ) as InvSurveyAnswersMap

  return {
    id: row.id,
    operationId: row.operation_id,
    yearId: row.year_id,
    submissionSource: row.submission_source as InvSurveySubmissionSource,
    initiatives,
    answers,
    suggestions: row.suggestions,
    adminMessage: row.admin_message,
    newsChannel: row.news_channel,
    respondentName: row.respondent_name,
    respondentPhone: row.respondent_phone,
    submittedBy: row.submitted_by,
    submittedByName: row.submitted_by_name,
    createdAt: toIso(row.created_at),
  }
}

function mapSignatureSummary(row: RawEsignRow): InvEsignSignatureSummaryDto {
  return {
    id: row.id,
    signerName: row.signer_name,
    signerPhone: row.signer_phone,
    signerRole: row.signer_role,
    signedAt: toNullableIso(row.signed_at ?? row.used_at),
    signatureData: row.signature_data,
  }
}

function mapActiveToken(row: RawEsignRow): InvEsignActiveTokenDto {
  return {
    id: row.id,
    operationId: row.operation_id,
    token: row.token,
    expiresAt: toIso(row.expires_at),
    signPath: buildPublicEsignPath(row.token),
    createdAt: toIso(row.created_at),
  }
}

async function revokeOpenTokensTx(client: PoolClient, operationId: string): Promise<number> {
  const res = await client.query(
    `
    UPDATE app.inv_esign_tokens
    SET is_revoked = true
    WHERE operation_id = $1
      AND used_at IS NULL
      AND is_revoked = false
      AND deleted_at IS NULL
    `,
    [operationId],
  )
  return res.rowCount ?? 0
}

function mapPublicSubmitDbError(error: unknown): InvHttpError | null {
  if (!error || typeof error !== 'object' || !('message' in error)) return null
  const msg = String(error.message ?? '')
  if (msg.includes('INV_ESIGN_NOT_FOUND') || msg.includes('INV_OPERATION_NOT_FOUND')) {
    return new InvHttpError(404, 'رابط التوقيع غير صالح أو غير موجود.')
  }
  if (msg.includes('INV_ESIGN_ALREADY_USED')) {
    return new InvHttpError(409, 'تم استخدام هذا الرابط مسبقاً وإغلاقه تلقائياً.')
  }
  if (msg.includes('INV_ESIGN_REVOKED')) {
    return new InvHttpError(410, 'تم إبطال رابط التوقيع هذا. يرجى التواصل مع أمين المستودع لتوليد رابط جديد.')
  }
  if (msg.includes('INV_ESIGN_EXPIRED')) {
    return new InvHttpError(410, 'انتهت صلاحية رابط التوقيع. يرجى التواصل مع أمين المستودع لتوليد رابط جديد.')
  }
  if (msg.includes('INV_YEAR_CLOSED')) {
    return new InvHttpError(409, 'السنة المالية لهذه العملية مغلقة ولا يمكن إتمام الاستلام.')
  }
  if (msg.includes('INV_OPERATION_NOT_AWAITING_RECEIPT')) {
    return new InvHttpError(409, 'هذه العملية لم تعد في حالة «بانتظار الاستلام».')
  }
  if (msg.includes('INV_NO_ACTIVE_ITEMS')) {
    return new InvHttpError(409, 'لا يمكن تأكيد استلام عملية لا تحتوي على بنود نشطة.')
  }
  if (msg.includes('INV_ITEM_NOT_FOUND')) {
    return new InvHttpError(404, 'أحد الأصناف المرتبطة بالعملية غير موجود أو تم أرشفته.')
  }
  if (msg.includes('INV_INSUFFICIENT_STOCK:')) {
    const itemName = msg.split('INV_INSUFFICIENT_STOCK:')[1]?.trim() ?? ''
    return new InvHttpError(
      409,
      itemName
        ? `الرصيد المتاح في المستودع غير كافٍ للصنف «${itemName}». يرجى مراجعة أمين المستودع.`
        : 'الرصيد المتاح في المستودع غير كافٍ لإتمام الصرف.',
    )
  }
  if (msg.includes('INV_ESIGN_INVALID_')) {
    return new InvHttpError(400, 'البيانات المرسلة غير مكتملة أو غير صالحة. تحقق من التوقيع والاستبيان.')
  }
  return null
}

export class InvEsignService {
  private readonly pool: Pool

  constructor(pool: Pool) {
    this.pool = pool
  }

  /**
   * 1. Direct electronic signature from staff device (no WhatsApp / no public link needed).
   *    POST /api/inventory/operations/:id/esign-direct
   */
  async signDirect(
    session: TrustedSession,
    operationId: string,
    input: DirectEsignInput,
    clientIp: string | null,
    fallbackDisplayName?: string,
  ): Promise<DirectEsignResult> {
    const signerCheck = validateEsignSignerInput({
      signerName: input.signerName,
      signerPhone: input.signerPhone,
      signerRole: input.signerRole,
    })
    if (!signerCheck.ok) {
      throw new InvHttpError(400, signerCheck.message)
    }

    const sigCheck = validateSignatureDataUrl(input.signatureData)
    if (!sigCheck.ok) {
      throw new InvHttpError(400, sigCheck.message)
    }

    const surveyCheck = validateAndNormalizeSurvey(input.survey)
    if (!surveyCheck.ok) {
      throw new InvHttpError(400, surveyCheck.message)
    }

    const signer = signerCheck.value
    const normalizedSurvey = surveyCheck.value

    return withActor(this.pool, session, async (client) => {
      const actor = await resolveInventoryUser(client, session.userId, fallbackDisplayName)
      if (!actor.permissions.canConfirmReceipt) {
        throw new InvHttpError(403, 'ليست لديك صلاحية تأكيد الاستلام أو تسجيل التوقيع الإلكتروني.')
      }

      const opRes = await client.query<{
        id: string
        operation_code: string
        year_id: string
        year_number: number
        is_closed: boolean
        op_type: 'dispense' | 'supply'
        dispense_scope: string | null
        status: string
      }>(
        `
        SELECT
          o.id,
          o.operation_code,
          o.year_id,
          y.year_number,
          y.is_closed,
          o.op_type,
          o.dispense_scope,
          o.status
        FROM app.inv_operations o
        JOIN app.inv_years y ON y.id = o.year_id
        WHERE o.id = $1 AND o.deleted_at IS NULL
        FOR UPDATE OF o
        `,
        [operationId],
      )

      const opRow = opRes.rows[0]
      if (!opRow) {
        throw new InvHttpError(404, 'العملية المطلوبة غير موجودة.')
      }
      if (opRow.is_closed) {
        throw new InvHttpError(409, `السنة المالية ${opRow.year_number} مغلقة ولا يمكن تأكيد الاستلام لها.`)
      }
      if (opRow.op_type !== 'dispense' || opRow.status !== 'awaiting_receipt') {
        throw new InvHttpError(
          400,
          'لا يمكن تسجيل التوقيع الإلكتروني المباشر إلا لعمليات الصرف التي في حالة «بانتظار الاستلام».',
        )
      }

      // 1. Revoke any open QR tokens for this operation
      const revokedPreviousTokens = await revokeOpenTokensTx(client, opRow.id)

      // 2. Insert completed direct-signature record into app.inv_esign_tokens
      const directToken = crypto.randomBytes(32).toString('base64url')
      const esignInsertRes = await client.query<RawEsignRow>(
        `
        INSERT INTO app.inv_esign_tokens (
          operation_id,
          token,
          expires_at,
          used_at,
          is_revoked,
          signer_name,
          signer_phone,
          signer_role,
          signature_data,
          signed_ip,
          signed_at
        )
        VALUES ($1, $2, NOW(), NOW(), false, $3, $4, $5, $6, $7, NOW())
        RETURNING
          id,
          operation_id,
          token,
          expires_at,
          used_at,
          is_revoked,
          signer_name,
          signer_phone,
          signer_role,
          signature_data,
          signed_at,
          created_at
        `,
        [
          opRow.id,
          directToken,
          signer.signerName,
          signer.signerPhone,
          signer.signerRole,
          sigCheck.dataUrl,
          clientIp,
        ],
      )
      const savedSignature = mapSignatureSummary(esignInsertRes.rows[0]!)

      // 3. Atomically finalize receipt (deducts internal stock ONLY, zero deduction for external, clears notes)
      const completedOperation = await completeDispenseReceiptTx({
        client,
        operationId: opRow.id,
        receiptMethod: 'electronic_direct',
        actor: {
          id: actor.id,
          fullName: actor.fullName,
          invRole: actor.invRole,
        },
        auditDetails: {
          esignTokenId: savedSignature.id,
          signerName: signer.signerName,
          signerRole: signer.signerRole,
          revokedPreviousTokens,
          surveySubmissionSource: 'imam_direct',
        },
      })

      // 4. Upsert satisfaction survey (`submission_source = 'imam_direct'`, ZERO DELETE FROM)
      const respondentName = normalizedSurvey.respondentName ?? signer.signerName
      const respondentPhone = normalizedSurvey.respondentPhone ?? signer.signerPhone
      const surveyRes = await client.query<RawSurveyRow>(
        `
        INSERT INTO app.inv_surveys (
          operation_id,
          year_id,
          submission_source,
          initiatives,
          answers,
          suggestions,
          admin_message,
          news_channel,
          respondent_name,
          respondent_phone,
          submitted_by,
          deleted_at,
          deleted_by
        )
        VALUES (
          $1, $2, 'imam_direct', $3::jsonb, $4::jsonb, $5, $6, $7, $8, $9, $10, NULL, NULL
        )
        ON CONFLICT (operation_id) WHERE deleted_at IS NULL
        DO UPDATE SET
          year_id = EXCLUDED.year_id,
          submission_source = EXCLUDED.submission_source,
          initiatives = EXCLUDED.initiatives,
          answers = EXCLUDED.answers,
          suggestions = EXCLUDED.suggestions,
          admin_message = EXCLUDED.admin_message,
          news_channel = EXCLUDED.news_channel,
          respondent_name = EXCLUDED.respondent_name,
          respondent_phone = EXCLUDED.respondent_phone,
          submitted_by = EXCLUDED.submitted_by,
          deleted_at = NULL,
          deleted_by = NULL
        RETURNING
          id,
          operation_id,
          year_id,
          submission_source,
          initiatives,
          answers,
          suggestions,
          admin_message,
          news_channel,
          respondent_name,
          respondent_phone,
          submitted_by,
          $11::text AS submitted_by_name,
          created_at
        `,
        [
          opRow.id,
          opRow.year_id,
          JSON.stringify(normalizedSurvey.initiatives),
          JSON.stringify(normalizedSurvey.answers),
          normalizedSurvey.suggestions,
          normalizedSurvey.adminMessage,
          normalizedSurvey.newsChannel,
          respondentName,
          respondentPhone,
          actor.id,
          actor.fullName,
        ],
      )
      const savedSurvey = mapSurveyRow(surveyRes.rows[0]!)

      // 5. Append explicit audit log event `receipt_confirmed_esign_direct`
      await writeOperationAuditLog(client, actor, opRow.id, 'receipt_confirmed_esign_direct', {
        operationCode: opRow.operation_code,
        opType: opRow.op_type,
        dispenseScope: opRow.dispense_scope,
        receiptMethod: 'electronic_direct',
        esignTokenId: savedSignature.id,
        signerName: signer.signerName,
        signerRole: signer.signerRole,
        signatureBytes: sigCheck.byteLength,
        surveyId: savedSurvey.id,
        revokedPreviousTokens,
      })

      return {
        operation: completedOperation,
        survey: savedSurvey,
        signature: savedSignature,
        refreshBootstrap: true,
      }
    })
  }

  /**
   * 2. Generate a temporary public signing token & relative path (`/inv/sign/<token>`).
   *    POST /api/inventory/operations/:id/esign-token
   */
  async generateQrToken(
    session: TrustedSession,
    operationId: string,
    rawTtlHours: unknown,
    fallbackDisplayName?: string,
  ): Promise<InvEsignActiveTokenDto> {
    const ttlCheck = validateEsignTokenTtlHours(rawTtlHours)
    if (!ttlCheck.ok) {
      throw new InvHttpError(400, ttlCheck.message)
    }

    return withActor(this.pool, session, async (client) => {
      const actor = await resolveInventoryUser(client, session.userId, fallbackDisplayName)
      if (!actor.permissions.canConfirmReceipt) {
        throw new InvHttpError(403, 'ليست لديك صلاحية توليد رابط التوقيع الإلكتروني.')
      }

      const opRes = await client.query<{
        id: string
        operation_code: string
        year_number: number
        is_closed: boolean
        op_type: 'dispense' | 'supply'
        status: string
      }>(
        `
        SELECT
          o.id,
          o.operation_code,
          y.year_number,
          y.is_closed,
          o.op_type,
          o.status
        FROM app.inv_operations o
        JOIN app.inv_years y ON y.id = o.year_id
        WHERE o.id = $1 AND o.deleted_at IS NULL
        FOR UPDATE OF o
        `,
        [operationId],
      )

      const opRow = opRes.rows[0]
      if (!opRow) {
        throw new InvHttpError(404, 'العملية المطلوبة غير موجودة.')
      }
      if (opRow.is_closed) {
        throw new InvHttpError(409, `السنة المالية ${opRow.year_number} مغلقة ولا يمكن توليد روابط توقيع لها.`)
      }
      if (opRow.op_type !== 'dispense' || opRow.status !== 'awaiting_receipt') {
        throw new InvHttpError(
          400,
          'لا يمكن توليد رابط توقيع إلكتروني إلا لعمليات الصرف التي في حالة «بانتظار الاستلام».',
        )
      }

      const revokedCount = await revokeOpenTokensTx(client, opRow.id)
      const token = crypto.randomBytes(32).toString('base64url')

      const insertRes = await client.query<RawEsignRow>(
        `
        INSERT INTO app.inv_esign_tokens (
          operation_id,
          token,
          expires_at,
          is_revoked
        )
        VALUES ($1, $2, NOW() + make_interval(hours => $3), false)
        RETURNING
          id,
          operation_id,
          token,
          expires_at,
          used_at,
          is_revoked,
          signer_name,
          signer_phone,
          signer_role,
          signature_data,
          signed_at,
          created_at
        `,
        [opRow.id, token, ttlCheck.hours],
      )

      const activeToken = mapActiveToken(insertRes.rows[0]!)

      await writeOperationAuditLog(client, actor, opRow.id, 'esign_token_created', {
        operationCode: opRow.operation_code,
        tokenId: activeToken.id,
        ttlHours: ttlCheck.hours,
        expiresAt: activeToken.expiresAt,
        revokedPreviousCount: revokedCount,
      })

      return activeToken
    })
  }

  /**
   * 3. Manually revoke any currently open signing token for an operation.
   *    POST /api/inventory/operations/:id/esign-token/revoke
   */
  async revokeQrToken(
    session: TrustedSession,
    operationId: string,
    fallbackDisplayName?: string,
  ): Promise<{ operationId: string; revokedCount: number }> {
    return withActor(this.pool, session, async (client) => {
      const actor = await resolveInventoryUser(client, session.userId, fallbackDisplayName)
      if (!actor.permissions.canConfirmReceipt) {
        throw new InvHttpError(403, 'ليست لديك صلاحية إبطال رابط التوقيع الإلكتروني.')
      }

      const opRes = await client.query<{
        id: string
        operation_code: string
        year_number: number
        is_closed: boolean
      }>(
        `
        SELECT o.id, o.operation_code, y.year_number, y.is_closed
        FROM app.inv_operations o
        JOIN app.inv_years y ON y.id = o.year_id
        WHERE o.id = $1 AND o.deleted_at IS NULL
        FOR UPDATE OF o
        `,
        [operationId],
      )

      const opRow = opRes.rows[0]
      if (!opRow) {
        throw new InvHttpError(404, 'العملية المطلوبة غير موجودة.')
      }
      if (opRow.is_closed) {
        throw new InvHttpError(409, `السنة المالية ${opRow.year_number} مغلقة ولا يمكن تعديل روابطها.`)
      }

      const revokedCount = await revokeOpenTokensTx(client, opRow.id)

      await writeOperationAuditLog(client, actor, opRow.id, 'esign_token_revoked', {
        operationCode: opRow.operation_code,
        revokedCount,
      })

      return { operationId: opRow.id, revokedCount }
    })
  }

  /**
   * 4. Inspect active token & completed signature for an operation.
   *    GET /api/inventory/operations/:id/esign
   */
  async getOperationEsign(
    session: TrustedSession,
    operationId: string,
    fallbackDisplayName?: string,
  ): Promise<InvOperationEsignStateDto> {
    return withActor(this.pool, session, async (client) => {
      await resolveInventoryUser(client, session.userId, fallbackDisplayName)

      const opRes = await client.query<{ id: string; receipt_method: string | null }>(
        `
        SELECT id, receipt_method
        FROM app.inv_operations
        WHERE id = $1 AND deleted_at IS NULL
        `,
        [operationId],
      )
      const opRow = opRes.rows[0]
      if (!opRow) {
        throw new InvHttpError(404, 'العملية المطلوبة غير موجودة.')
      }

      const [activeRes, completedRes] = await Promise.all([
        client.query<RawEsignRow>(
          `
          SELECT
            id, operation_id, token, expires_at, used_at, is_revoked,
            signer_name, signer_phone, signer_role, signature_data, signed_at, created_at
          FROM app.inv_esign_tokens
          WHERE operation_id = $1
            AND deleted_at IS NULL
            AND used_at IS NULL
            AND is_revoked = false
            AND expires_at > NOW()
          ORDER BY created_at DESC
          LIMIT 1
          `,
          [operationId],
        ),
        client.query<RawEsignRow>(
          `
          SELECT
            id, operation_id, token, expires_at, used_at, is_revoked,
            signer_name, signer_phone, signer_role, signature_data, signed_at, created_at
          FROM app.inv_esign_tokens
          WHERE operation_id = $1
            AND deleted_at IS NULL
            AND used_at IS NOT NULL
            AND signature_data IS NOT NULL
          ORDER BY signed_at DESC NULLS LAST, created_at DESC
          LIMIT 1
          `,
          [operationId],
        ),
      ])

      return {
        operationId: opRow.id,
        receiptMethod: opRow.receipt_method,
        activeToken: activeRes.rows[0] ? mapActiveToken(activeRes.rows[0]) : null,
        completedSignature: completedRes.rows[0]
          ? mapSignatureSummary(completedRes.rows[0])
          : null,
      }
    })
  }

  /**
   * 5. Public unauthenticated session lookup by random token (via SECURITY DEFINER function).
   *    GET /api/inventory/public/esign/:token
   */
  async getPublicEsignSession(token: string): Promise<InvPublicEsignSessionResponse> {
    if (!isValidPublicEsignTokenFormat(token)) {
      return { status: 'not_found' }
    }

    const res = await this.pool.query<{ result: InvPublicEsignSessionResponse }>(
      `SELECT app.inv_public_get_esign_session($1) AS result`,
      [token.trim()],
    )
    return res.rows[0]?.result ?? { status: 'not_found' }
  }

  /**
   * 6. Public unauthenticated atomic signature + 9-question survey submission (via SECURITY DEFINER).
   *    POST /api/inventory/public/esign/:token/submit
   */
  async submitPublicEsign(
    token: string,
    input: PublicEsignSubmitInput,
    clientIp: string | null,
  ): Promise<InvPublicEsignSubmitResponse> {
    if (!isValidPublicEsignTokenFormat(token)) {
      throw new InvHttpError(404, 'رابط التوقيع غير صالح أو غير موجود.')
    }

    const signerCheck = validateEsignSignerInput({
      signerName: input.signerName,
      signerPhone: input.signerPhone,
      signerRole: input.signerRole,
    })
    if (!signerCheck.ok) {
      throw new InvHttpError(400, signerCheck.message)
    }

    const sigCheck = validateSignatureDataUrl(input.signatureData)
    if (!sigCheck.ok) {
      throw new InvHttpError(400, sigCheck.message)
    }

    const surveyCheck = validateAndNormalizeSurvey(input.survey)
    if (!surveyCheck.ok) {
      throw new InvHttpError(400, surveyCheck.message)
    }

    const signer = signerCheck.value
    const survey = surveyCheck.value

    try {
      const res = await this.pool.query<{ result: InvPublicEsignSubmitResponse }>(
        `
        SELECT app.inv_public_submit_esign(
          $1, $2, $3, $4, $5, $6,
          $7::jsonb, $8::jsonb, $9, $10, $11
        ) AS result
        `,
        [
          token.trim(),
          signer.signerName,
          signer.signerPhone,
          signer.signerRole,
          sigCheck.dataUrl,
          clientIp,
          JSON.stringify(survey.initiatives),
          JSON.stringify(survey.answers),
          survey.suggestions,
          survey.adminMessage,
          survey.newsChannel,
        ],
      )

      const payload = res.rows[0]?.result
      if (!payload) {
        throw new InvHttpError(500, 'تعذّر إتمام التوقيع الإلكتروني. حاول مجدداً.')
      }
      return payload
    } catch (error) {
      if (error instanceof InvHttpError) throw error
      const mapped = mapPublicSubmitDbError(error)
      if (mapped) throw mapped
      throw error
    }
  }
}
