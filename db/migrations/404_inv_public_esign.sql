-- Inventory Module (inv_) — Public Electronic Signature Functions (SECURITY DEFINER)
-- Scope: 400-699 (Inventory only). Does NOT weaken RLS on any table and does NOT touch prior migrations (001-403).
-- Strictly zero DELETE FROM statements.

SET LOCAL ROLE masajid_owner;

-- ============================================================================
-- 1. Safe Token-Gated Public Session Reader (Zero Staff Session Required)
--    Returns ONLY minimal imam-facing display fields (never internal balances,
--    staff accounts, or private notes).
-- ============================================================================

CREATE OR REPLACE FUNCTION app.inv_public_get_esign_session(p_token text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = app, internal, pg_catalog
AS $$
DECLARE
  v_clean_token text;
  v_tok record;
  v_items jsonb;
BEGIN
  v_clean_token := btrim(coalesce(p_token, ''));
  IF length(v_clean_token) < 16 OR length(v_clean_token) > 128 THEN
    RETURN jsonb_build_object('status', 'not_found');
  END IF;

  SELECT
    t.id AS token_id,
    t.operation_id,
    t.expires_at,
    t.used_at,
    t.is_revoked,
    t.signer_name,
    t.signer_role,
    t.signed_at,
    o.operation_code,
    o.op_type,
    o.dispense_scope,
    o.status AS operation_status,
    o.mosque_name,
    o.district,
    o.imam_name,
    o.imam_phone,
    o.operation_date,
    o.created_at AS operation_created_at,
    o.deleted_at AS operation_deleted_at,
    y.is_closed AS year_is_closed
  INTO v_tok
  FROM app.inv_esign_tokens t
  JOIN app.inv_operations o ON o.id = t.operation_id
  JOIN app.inv_years y ON y.id = o.year_id
  WHERE t.token = v_clean_token
    AND t.deleted_at IS NULL
  LIMIT 1;

  IF NOT FOUND OR v_tok.operation_deleted_at IS NOT NULL THEN
    RETURN jsonb_build_object('status', 'not_found');
  END IF;

  IF v_tok.used_at IS NOT NULL THEN
    RETURN jsonb_build_object(
      'status', 'used',
      'operationCode', v_tok.operation_code,
      'mosqueName', v_tok.mosque_name,
      'signerName', v_tok.signer_name,
      'signerRole', v_tok.signer_role,
      'signedAt', coalesce(v_tok.signed_at, v_tok.used_at)
    );
  END IF;

  IF v_tok.is_revoked THEN
    RETURN jsonb_build_object(
      'status', 'revoked',
      'operationCode', v_tok.operation_code
    );
  END IF;

  IF v_tok.expires_at <= now() THEN
    RETURN jsonb_build_object(
      'status', 'expired',
      'operationCode', v_tok.operation_code,
      'expiresAt', v_tok.expires_at
    );
  END IF;

  IF v_tok.operation_status = 'completed' THEN
    RETURN jsonb_build_object(
      'status', 'used',
      'operationCode', v_tok.operation_code,
      'mosqueName', v_tok.mosque_name
    );
  END IF;

  IF v_tok.op_type <> 'dispense'
     OR v_tok.operation_status <> 'awaiting_receipt'
     OR v_tok.year_is_closed THEN
    RETURN jsonb_build_object(
      'status', 'revoked',
      'operationCode', v_tok.operation_code
    );
  END IF;

  SELECT coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', oi.id,
        'itemNameAr', coalesce(i.name_ar, oi.custom_item_name, 'بند غير مسمّى'),
        'categoryNameAr', c.name_ar,
        'quantity', round(oi.quantity, 2),
        'unit', oi.unit
      )
      ORDER BY oi.sort_order ASC, oi.id ASC
    ),
    '[]'::jsonb
  )
  INTO v_items
  FROM app.inv_operation_items oi
  LEFT JOIN app.inv_items i ON i.id = oi.item_id
  LEFT JOIN app.inv_categories c ON c.id = coalesce(oi.category_id, i.category_id)
  WHERE oi.operation_id = v_tok.operation_id
    AND oi.deleted_at IS NULL;

  RETURN jsonb_build_object(
    'status', 'valid',
    'expiresAt', v_tok.expires_at,
    'operation', jsonb_build_object(
      'operationCode', v_tok.operation_code,
      'operationDate', coalesce(
        to_char(v_tok.operation_date, 'YYYY-MM-DD'),
        to_char(v_tok.operation_created_at AT TIME ZONE 'Asia/Riyadh', 'YYYY-MM-DD')
      ),
      'opType', v_tok.op_type,
      'dispenseScope', v_tok.dispense_scope,
      'mosqueName', v_tok.mosque_name,
      'district', v_tok.district,
      'imamName', v_tok.imam_name,
      'imamPhone', v_tok.imam_phone,
      'items', v_items
    )
  );
END;
$$;

-- ============================================================================
-- 2. Atomic Public E-Signature & Survey Submission (QR Link Flow)
--    - Row-locks token & operation (`FOR UPDATE`).
--    - Internal dispense: locks items (`ORDER BY id ASC FOR UPDATE`), verifies
--      remaining stock, and increments `dispensed_qty`.
--    - External dispense: ZERO modification to `app.inv_items`.
--    - Marks token used & revokes any sibling unused tokens.
--    - Upserts 9-question survey (`submission_source = 'imam_qr'`).
--    - Archives previous `notes` in `app.inv_audit_logs` and clears `notes = NULL`.
--    - Transitions operation to `completed` with `receipt_method = 'electronic_qr'`.
-- ============================================================================

CREATE OR REPLACE FUNCTION app.inv_public_submit_esign(
  p_token text,
  p_signer_name text,
  p_signer_phone text,
  p_signer_role text,
  p_signature_data text,
  p_signed_ip text,
  p_initiatives jsonb,
  p_answers jsonb,
  p_suggestions text,
  p_admin_message text,
  p_news_channel text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = app, internal, pg_catalog
AS $$
DECLARE
  v_now timestamptz := now();
  v_clean_token text;
  v_signer_name text;
  v_signer_phone text;
  v_signer_role text;
  v_signed_ip text;
  v_tok record;
  v_op record;
  v_active_lines_count integer := 0;
  v_line record;
  v_item record;
  v_remaining numeric(12, 2);
  v_deducted_count integer := 0;
  v_revoked_siblings integer := 0;
  v_previous_notes text;
  v_survey_id uuid;
  v_initiatives jsonb;
BEGIN
  v_clean_token := btrim(coalesce(p_token, ''));
  v_signer_name := btrim(coalesce(p_signer_name, ''));
  v_signer_phone := nullif(btrim(coalesce(p_signer_phone, '')), '');
  v_signer_role := coalesce(nullif(btrim(coalesce(p_signer_role, '')), ''), 'إمام المسجد');
  v_signed_ip := nullif(btrim(coalesce(p_signed_ip, '')), '');
  v_initiatives := CASE
    WHEN p_initiatives IS NOT NULL AND jsonb_typeof(p_initiatives) = 'array' THEN p_initiatives
    ELSE '[]'::jsonb
  END;

  IF length(v_clean_token) < 16 OR length(v_clean_token) > 128 THEN
    RAISE EXCEPTION 'INV_ESIGN_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  IF length(v_signer_name) < 2 OR length(v_signer_name) > 200 THEN
    RAISE EXCEPTION 'INV_ESIGN_INVALID_SIGNER' USING ERRCODE = '22023';
  END IF;

  IF p_signature_data IS NULL OR left(p_signature_data, 22) <> 'data:image/png;base64,' THEN
    RAISE EXCEPTION 'INV_ESIGN_INVALID_SIGNATURE' USING ERRCODE = '22023';
  END IF;

  IF p_answers IS NULL OR jsonb_typeof(p_answers) <> 'object' THEN
    RAISE EXCEPTION 'INV_ESIGN_INVALID_SURVEY' USING ERRCODE = '22023';
  END IF;

  -- 1. Lock the token row
  SELECT
    id,
    operation_id,
    expires_at,
    used_at,
    is_revoked
  INTO v_tok
  FROM app.inv_esign_tokens
  WHERE token = v_clean_token
    AND deleted_at IS NULL
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'INV_ESIGN_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  IF v_tok.used_at IS NOT NULL THEN
    RAISE EXCEPTION 'INV_ESIGN_ALREADY_USED' USING ERRCODE = 'P0001';
  END IF;

  IF v_tok.is_revoked THEN
    RAISE EXCEPTION 'INV_ESIGN_REVOKED' USING ERRCODE = 'P0001';
  END IF;

  IF v_tok.expires_at <= v_now THEN
    RAISE EXCEPTION 'INV_ESIGN_EXPIRED' USING ERRCODE = 'P0001';
  END IF;

  -- 2. Lock the operation row and verify year + status
  SELECT
    o.id,
    o.operation_code,
    o.year_id,
    y.year_number,
    y.is_closed,
    o.op_type,
    o.dispense_scope,
    o.status,
    o.mosque_name,
    o.notes
  INTO v_op
  FROM app.inv_operations o
  JOIN app.inv_years y ON y.id = o.year_id
  WHERE o.id = v_tok.operation_id
    AND o.deleted_at IS NULL
  FOR UPDATE OF o;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'INV_OPERATION_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  IF v_op.is_closed THEN
    RAISE EXCEPTION 'INV_YEAR_CLOSED:%', v_op.year_number USING ERRCODE = 'P0001';
  END IF;

  IF v_op.op_type <> 'dispense' OR v_op.status <> 'awaiting_receipt' THEN
    RAISE EXCEPTION 'INV_OPERATION_NOT_AWAITING_RECEIPT' USING ERRCODE = 'P0001';
  END IF;

  -- 3. Verify operation has active line items
  SELECT count(*)
  INTO v_active_lines_count
  FROM app.inv_operation_items
  WHERE operation_id = v_op.id
    AND deleted_at IS NULL;

  IF v_active_lines_count = 0 THEN
    RAISE EXCEPTION 'INV_NO_ACTIVE_ITEMS' USING ERRCODE = 'P0001';
  END IF;

  -- 4. Stock deduction ONLY for internal dispense (ordered row lock to prevent deadlocks)
  IF v_op.dispense_scope = 'internal' THEN
    FOR v_line IN
      SELECT
        oi.item_id,
        round(sum(oi.quantity), 2) AS total_qty
      FROM app.inv_operation_items oi
      WHERE oi.operation_id = v_op.id
        AND oi.deleted_at IS NULL
        AND oi.item_id IS NOT NULL
      GROUP BY oi.item_id
      ORDER BY oi.item_id ASC
    LOOP
      SELECT
        id,
        name_ar,
        opening_balance,
        supplied_qty,
        dispensed_qty,
        adjustment_qty
      INTO v_item
      FROM app.inv_items
      WHERE id = v_line.item_id
        AND deleted_at IS NULL
      ORDER BY id ASC
      FOR UPDATE;

      IF NOT FOUND THEN
        RAISE EXCEPTION 'INV_ITEM_NOT_FOUND' USING ERRCODE = 'P0002';
      END IF;

      v_remaining := round(
        v_item.opening_balance + v_item.supplied_qty - v_item.dispensed_qty + v_item.adjustment_qty,
        2
      );

      IF v_remaining < v_line.total_qty THEN
        RAISE EXCEPTION 'INV_INSUFFICIENT_STOCK:%', v_item.name_ar USING ERRCODE = 'P0001';
      END IF;

      UPDATE app.inv_items
      SET dispensed_qty = dispensed_qty + v_line.total_qty
      WHERE id = v_item.id
        AND deleted_at IS NULL;

      v_deducted_count := v_deducted_count + 1;
    END LOOP;
  END IF;

  -- 5. Finalize token with imam signature & permanently close link
  UPDATE app.inv_esign_tokens
  SET
    signer_name = v_signer_name,
    signer_phone = v_signer_phone,
    signer_role = v_signer_role,
    signature_data = p_signature_data,
    signed_ip = v_signed_ip,
    signed_at = v_now,
    used_at = v_now
  WHERE id = v_tok.id;

  -- Revoke any sibling unused tokens for the same operation
  UPDATE app.inv_esign_tokens
  SET is_revoked = true
  WHERE operation_id = v_op.id
    AND id <> v_tok.id
    AND used_at IS NULL
    AND is_revoked = false
    AND deleted_at IS NULL;

  GET DIAGNOSTICS v_revoked_siblings = ROW_COUNT;

  -- 6. Upsert 9-question satisfaction survey (`submission_source = 'imam_qr'`)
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
    v_op.id,
    v_op.year_id,
    'imam_qr',
    v_initiatives,
    p_answers,
    nullif(btrim(coalesce(p_suggestions, '')), ''),
    nullif(btrim(coalesce(p_admin_message, '')), ''),
    nullif(btrim(coalesce(p_news_channel, '')), ''),
    v_signer_name,
    v_signer_phone,
    NULL,
    NULL,
    NULL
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
    submitted_by = NULL,
    deleted_at = NULL,
    deleted_by = NULL
  RETURNING id INTO v_survey_id;

  -- 7. Archive previous notes & mark operation completed
  v_previous_notes := v_op.notes;

  UPDATE app.inv_operations
  SET
    status = 'completed',
    receipt_method = 'electronic_qr',
    received_confirmed_by = NULL,
    received_confirmed_at = v_now,
    notes = NULL
  WHERE id = v_op.id
    AND deleted_at IS NULL;

  INSERT INTO app.inv_audit_logs (
    entity_type,
    entity_id,
    action,
    actor_id,
    actor_name,
    actor_role,
    details
  )
  VALUES (
    'inv_operation',
    v_op.id::text,
    'receipt_confirmed_esign_qr',
    NULL,
    v_signer_name,
    v_signer_role,
    jsonb_build_object(
      'operationCode', v_op.operation_code,
      'opType', v_op.op_type,
      'dispenseScope', v_op.dispense_scope,
      'previousStatus', v_op.status,
      'nextStatus', 'completed',
      'receiptMethod', 'electronic_qr',
      'previousNotes', v_previous_notes,
      'notesCleared', v_previous_notes IS NOT NULL,
      'stockDeducted', v_op.dispense_scope = 'internal',
      'deductedItemsCount', v_deducted_count,
      'tokenId', v_tok.id,
      'revokedSiblingTokens', v_revoked_siblings,
      'surveyId', v_survey_id,
      'signerName', v_signer_name,
      'signerRole', v_signer_role,
      'signedIp', v_signed_ip
    )
  );

  RETURN jsonb_build_object(
    'status', 'completed',
    'operationCode', v_op.operation_code,
    'mosqueName', v_op.mosque_name,
    'signerName', v_signer_name,
    'signerRole', v_signer_role,
    'signedAt', v_now,
    'linkClosed', true
  );
END;
$$;

-- ============================================================================
-- 3. Strict Execute Grants (masajid_runtime ONLY)
-- ============================================================================

REVOKE ALL ON FUNCTION app.inv_public_get_esign_session(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.inv_public_submit_esign(
  text, text, text, text, text, text, jsonb, jsonb, text, text, text
) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION app.inv_public_get_esign_session(text) TO masajid_runtime;
GRANT EXECUTE ON FUNCTION app.inv_public_submit_esign(
  text, text, text, text, text, text, jsonb, jsonb, text, text, text
) TO masajid_runtime;
