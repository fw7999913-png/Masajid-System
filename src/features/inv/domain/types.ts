/**
 * Inventory Module (inv_) — Isolated Domain Types
 * Matches PostgreSQL schema `app.inv_*` defined in `db/migrations/401_inv_init.sql`.
 */

export type InvUuid = string
export type InvIsoTimestamp = string
export type InvIsoDate = string

/** Inventory module user roles */
export type InvRole = 'manager' | 'full_access' | 'keeper'

/** Fixed 6 inventory category codes */
export type InvCategoryCode =
  | 'quran'
  | 'maintenance'
  | 'care'
  | 'fragrance'
  | 'shattaf'
  | 'assets'

/** Operation direction */
export type InvOpType = 'dispense' | 'supply'

/**
 * Dispense scope:
 * - `internal`: deducts from stock upon receipt confirmation
 * - `external`: never deducts from warehouse stock
 */
export type InvDispenseScope = 'internal' | 'external'

/** Workflow statuses for inventory operations */
export type InvOperationStatus =
  | 'pending_approval'
  | 'pending_edit_approval'
  | 'awaiting_receipt'
  | 'completed'
  | 'rejected'

/** How receipt confirmation was finalized */
export type InvReceiptMethod =
  | 'manual_attachment'
  | 'electronic_direct'
  | 'electronic_qr'

/** Supported operation attachment categories */
export type InvAttachmentType = 'supply_doc' | 'request_doc' | 'signed_receipt'

/** Source of beneficiary satisfaction survey submission */
export type InvSurveySubmissionSource =
  | 'staff_entry'
  | 'imam_direct'
  | 'imam_qr'

/** Structured keys for the 9 annual satisfaction survey questions */
export type InvSurveyQuestionKey =
  | 'q1'
  | 'q2'
  | 'q3'
  | 'q4'
  | 'q5'
  | 'q6'
  | 'q7'
  | 'q8'
  | 'q9'

/** Structured survey answers object for annual Excel tallying */
export type InvSurveyAnswers = Partial<Record<InvSurveyQuestionKey, string>> & {
  [key: string]: string | number | boolean | null | undefined
}

/** Shared soft-delete metadata for inv_ records */
export interface InvSoftDeletable {
  deleted_at: InvIsoTimestamp | null
  deleted_by: InvUuid | null
}

/** `app.inv_years` */
export interface InvYear {
  id: InvUuid
  year_number: number
  is_closed: boolean
  closed_at: InvIsoTimestamp | null
  closed_by: InvUuid | null
  created_at: InvIsoTimestamp
}

/** `app.inv_categories` */
export interface InvCategory {
  id: InvUuid
  code: InvCategoryCode | string
  name_ar: string
  sort_order: number
  created_at: InvIsoTimestamp
}

/** `app.inv_items` */
export interface InvItem extends InvSoftDeletable {
  id: InvUuid
  year_id: InvUuid
  category_id: InvUuid
  item_code: string | null
  name_ar: string
  sub_group: string | null
  unit: string
  opening_balance: number
  supplied_qty: number
  dispensed_qty: number
  adjustment_qty: number
  notes: string | null
  sort_order: number
  is_active: boolean
  created_at: InvIsoTimestamp
  updated_at: InvIsoTimestamp
}

/** Computed projection for an inventory item including live balance */
export interface InvItemWithBalance extends InvItem {
  current_balance: number
  is_low_stock: boolean
}

/** `app.inv_operations` */
export interface InvOperation extends InvSoftDeletable {
  id: InvUuid
  operation_code: string
  year_id: InvUuid
  op_type: InvOpType
  dispense_scope: InvDispenseScope | null
  status: InvOperationStatus
  mosque_name: string | null
  district: string | null
  imam_name: string | null
  imam_phone: string | null
  deliverer_name: string | null
  receiver_name: string | null
  receiver_id_number: string | null
  registry_number: string | null
  operation_date: InvIsoDate | null
  notes: string | null
  form_template_key: string | null
  created_by: InvUuid | null
  approved_by: InvUuid | null
  approved_at: InvIsoTimestamp | null
  received_confirmed_by: InvUuid | null
  received_confirmed_at: InvIsoTimestamp | null
  receipt_method: InvReceiptMethod | null
  rejection_reason: string | null
  created_at: InvIsoTimestamp
  updated_at: InvIsoTimestamp
}

/** `app.inv_operation_items` */
export interface InvOperationItem extends InvSoftDeletable {
  id: InvUuid
  operation_id: InvUuid
  item_id: InvUuid | null
  category_id: InvUuid | null
  custom_item_name: string | null
  quantity: number
  unit: string
  notes: string | null
  sort_order: number
}

/** `app.inv_attachments` */
export interface InvAttachment extends InvSoftDeletable {
  id: InvUuid
  operation_id: InvUuid
  attachment_type: InvAttachmentType
  file_name: string
  file_path: string
  mime_type: string | null
  file_size: number | null
  uploaded_by: InvUuid | null
  created_at: InvIsoTimestamp
}

/** `app.inv_esign_tokens` */
export interface InvEsignToken extends InvSoftDeletable {
  id: InvUuid
  operation_id: InvUuid
  token: string
  expires_at: InvIsoTimestamp
  used_at: InvIsoTimestamp | null
  is_revoked: boolean
  signer_name: string | null
  signer_phone: string | null
  signer_role: string | null
  signature_data: string | null
  signed_ip: string | null
  signed_at: InvIsoTimestamp | null
  created_at: InvIsoTimestamp
}

/** `app.inv_surveys` */
export interface InvSurvey extends InvSoftDeletable {
  id: InvUuid
  operation_id: InvUuid
  year_id: InvUuid
  submission_source: InvSurveySubmissionSource
  initiatives: string[]
  answers: InvSurveyAnswers
  suggestions: string | null
  admin_message: string | null
  news_channel: string | null
  respondent_name: string | null
  respondent_phone: string | null
  submitted_by: InvUuid | null
  created_at: InvIsoTimestamp
}

/** `app.inv_stock_adjustments` */
export interface InvStockAdjustment extends InvSoftDeletable {
  id: InvUuid
  year_id: InvUuid
  item_id: InvUuid
  delta_qty: number
  reason: string
  created_by: InvUuid | null
  created_at: InvIsoTimestamp
}

/** `app.inv_audit_logs` (append-only) */
export interface InvAuditLog {
  id: InvUuid
  entity_type: string
  entity_id: string
  action: string
  actor_id: InvUuid | null
  actor_name: string | null
  actor_role: InvRole | string | null
  details: Record<string, unknown>
  created_at: InvIsoTimestamp
}
