import type { Pool } from 'pg'
import { withActor, type TrustedSession } from '../../data/session.ts'
import {
  aggregateSurveySummary,
  validateConfirmReceiptInput,
  type InvSurveyAnswersMap,
  type InvSurveyDto,
  type InvSurveyInputPayload,
  type InvSurveySubmissionSource,
  type InvSurveySummaryResponse,
} from '../../../src/features/inv/domain/surveySchema.ts'
import { completeDispenseReceiptTx } from './approvalsService.ts'
import { writeOperationAuditLog, type InvOperationDto } from './operationsService.ts'
import { resolveInventoryUser } from './permissions.ts'
import { InvHttpError } from './service.ts'

export interface ConfirmReceiptManualInput {
  signedReceiptAttachmentId?: string | null
  survey: InvSurveyInputPayload
}

export interface ConfirmReceiptManualResult {
  operation: InvOperationDto
  survey: InvSurveyDto
  refreshBootstrap: true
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

function toIso(value: Date | string | null | undefined): string {
  if (value instanceof Date) return value.toISOString()
  if (typeof value === 'string') return value
  return new Date().toISOString()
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

export class InvReceiptSurveyService {
  private readonly pool: Pool

  constructor(pool: Pool) {
    this.pool = pool
  }

  /**
   * Atomically confirms manual paper receipt + saves the 9-question beneficiary satisfaction survey:
   * 1. Verifies `canConfirmReceipt` (403 otherwise) and open fiscal year (409 otherwise).
   * 2. Verifies `op_type = 'dispense'`, `status = 'awaiting_receipt'`, active `signed_receipt` attachment,
   *    and complete 9-question survey answers (400 otherwise).
   * 3. Calls `completeDispenseReceiptTx` with `receiptMethod = 'manual_attachment'` inside the same DB tx.
   * 4. Upserts into `app.inv_surveys` using `ON CONFLICT (operation_id) WHERE deleted_at IS NULL DO UPDATE`
   *    (ZERO `DELETE FROM` SQL statements).
   * 5. Records `receipt_confirmed_manual` in `app.inv_audit_logs`.
   */
  async confirmManualReceipt(
    session: TrustedSession,
    operationId: string,
    input: ConfirmReceiptManualInput,
    fallbackDisplayName?: string,
  ): Promise<ConfirmReceiptManualResult> {
    return withActor(this.pool, session, async (client) => {
      const actor = await resolveInventoryUser(client, session.userId, fallbackDisplayName)
      if (!actor.permissions.canConfirmReceipt) {
        throw new InvHttpError(403, 'ليست لديك صلاحية تأكيد استلام عمليات الصرف.')
      }

      const opCheckRes = await client.query<{
        id: string
        operation_code: string
        year_id: string
        year_number: number
        is_closed: boolean
        op_type: 'dispense' | 'supply'
        dispense_scope: string | null
        status: string
        imam_name: string | null
        imam_phone: string | null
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
          o.status,
          o.imam_name,
          o.imam_phone
        FROM app.inv_operations o
        JOIN app.inv_years y ON y.id = o.year_id
        WHERE o.id = $1 AND o.deleted_at IS NULL
        FOR UPDATE OF o
        `,
        [operationId],
      )

      const opRow = opCheckRes.rows[0]
      if (!opRow) {
        throw new InvHttpError(404, 'العملية المطلوبة غير موجودة.')
      }
      if (opRow.is_closed) {
        throw new InvHttpError(409, `السنة المالية ${opRow.year_number} مغلقة ولا يمكن تأكيد الاستلام لها.`)
      }

      // Verify an active non-deleted `signed_receipt` attachment linked to this operation
      let resolvedSignedAttachmentId: string | null
      if (input.signedReceiptAttachmentId) {
        const attRes = await client.query<{ id: string }>(
          `
          SELECT id
          FROM app.inv_attachments
          WHERE id = $1
            AND operation_id = $2
            AND attachment_type = 'signed_receipt'
            AND deleted_at IS NULL
          LIMIT 1
          `,
          [input.signedReceiptAttachmentId, opRow.id],
        )
        resolvedSignedAttachmentId = attRes.rows[0]?.id ?? null
      } else {
        const attRes = await client.query<{ id: string }>(
          `
          SELECT id
          FROM app.inv_attachments
          WHERE operation_id = $1
            AND attachment_type = 'signed_receipt'
            AND deleted_at IS NULL
          ORDER BY created_at DESC
          LIMIT 1
          `,
          [opRow.id],
        )
        resolvedSignedAttachmentId = attRes.rows[0]?.id ?? null
      }

      const validation = validateConfirmReceiptInput({
        opType: opRow.op_type,
        status: opRow.status,
        hasSignedReceiptAttachment: resolvedSignedAttachmentId !== null,
        survey: input.survey,
      })

      if (!validation.ok) {
        throw new InvHttpError(400, validation.message)
      }

      const normalizedSurvey = validation.survey
      const respondentName = normalizedSurvey.respondentName ?? opRow.imam_name ?? null
      const respondentPhone = normalizedSurvey.respondentPhone ?? opRow.imam_phone ?? null

      // 1. Complete receipt atomically (locks stock FOR UPDATE, deducts internal only, archives & clears notes)
      const completedOperation = await completeDispenseReceiptTx({
        client,
        operationId: opRow.id,
        receiptMethod: 'manual_attachment',
        actor: {
          id: actor.id,
          fullName: actor.fullName,
          invRole: actor.invRole,
        },
        auditDetails: {
          signedReceiptAttachmentId: resolvedSignedAttachmentId,
          surveySubmissionSource: 'staff_entry',
        },
      })

      // 2. Upsert survey into app.inv_surveys (matching partial unique index WHERE deleted_at IS NULL)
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
          $1, $2, 'staff_entry', $3::jsonb, $4::jsonb, $5, $6, $7, $8, $9, $10, NULL, NULL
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

      // 3. Append explicit audit log event `receipt_confirmed_manual`
      await writeOperationAuditLog(client, actor, opRow.id, 'receipt_confirmed_manual', {
        operationCode: opRow.operation_code,
        opType: opRow.op_type,
        dispenseScope: opRow.dispense_scope,
        receiptMethod: 'manual_attachment',
        signedReceiptAttachmentId: resolvedSignedAttachmentId,
        surveyId: savedSurvey.id,
        initiativesCount: savedSurvey.initiatives.length,
        hasSuggestions: Boolean(savedSurvey.suggestions),
        hasAdminMessage: Boolean(savedSurvey.adminMessage),
      })

      return {
        operation: completedOperation,
        survey: savedSurvey,
        refreshBootstrap: true,
      }
    })
  }

  /**
   * Returns the saved active survey for a given operation (or `null` if none exists yet).
   */
  async getOperationSurvey(
    session: TrustedSession,
    operationId: string,
    fallbackDisplayName?: string,
  ): Promise<{ survey: InvSurveyDto | null }> {
    return withActor(this.pool, session, async (client) => {
      await resolveInventoryUser(client, session.userId, fallbackDisplayName)

      const opRes = await client.query<{ id: string }>(
        `SELECT id FROM app.inv_operations WHERE id = $1 AND deleted_at IS NULL`,
        [operationId],
      )
      if (!opRes.rows[0]) {
        throw new InvHttpError(404, 'العملية المطلوبة غير موجودة.')
      }

      const res = await client.query<RawSurveyRow>(
        `
        SELECT
          s.id,
          s.operation_id,
          s.year_id,
          s.submission_source,
          s.initiatives,
          s.answers,
          s.suggestions,
          s.admin_message,
          s.news_channel,
          s.respondent_name,
          s.respondent_phone,
          s.submitted_by,
          u.display_name AS submitted_by_name,
          s.created_at
        FROM app.inv_surveys s
        LEFT JOIN app.users u ON u.id = s.submitted_by
        WHERE s.operation_id = $1 AND s.deleted_at IS NULL
        LIMIT 1
        `,
        [operationId],
      )

      const row = res.rows[0]
      return { survey: row ? mapSurveyRow(row) : null }
    })
  }

  /**
   * Returns aggregated yearly survey counters (exact `+1` counts per option across q1..q9,
   * initiatives, news channels, submission source, and overall satisfaction percentage).
   * Ready for Batches 9 & 10 (Logs + Annual Excel export).
   */
  async getSurveysSummary(
    session: TrustedSession,
    yearNumber = 2026,
    fallbackDisplayName?: string,
  ): Promise<InvSurveySummaryResponse> {
    return withActor(this.pool, session, async (client) => {
      await resolveInventoryUser(client, session.userId, fallbackDisplayName)

      const res = await client.query<{
        submission_source: string
        initiatives: unknown
        answers: unknown
        news_channel: string | null
      }>(
        `
        SELECT
          s.submission_source,
          s.initiatives,
          s.answers,
          s.news_channel
        FROM app.inv_surveys s
        JOIN app.inv_years y ON y.id = s.year_id
        JOIN app.inv_operations o ON o.id = s.operation_id
        WHERE y.year_number = $1
          AND s.deleted_at IS NULL
          AND o.deleted_at IS NULL
        `,
        [yearNumber],
      )

      return aggregateSurveySummary(
        yearNumber,
        res.rows.map((r) => ({
          submissionSource: r.submission_source,
          initiatives: r.initiatives,
          answers: r.answers,
          newsChannel: r.news_channel,
        })),
      )
    })
  }
}
