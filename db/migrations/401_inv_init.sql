-- Inventory Module (inv_) — Initial Isolated Schema, RLS, Grants & Base Seed
-- Scope: 400-699 (Inventory only). Does NOT touch core/auth/projects tables or prior migrations.

SET LOCAL ROLE masajid_owner;

-- ============================================================================
-- 1. Helper Trigger Function (isolated to inv_)
-- ============================================================================

CREATE OR REPLACE FUNCTION internal.inv_touch_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog
AS $$
BEGIN
  NEW.updated_at := clock_timestamp();
  RETURN NEW;
END;
$$;

-- ============================================================================
-- 2. Tables (app.inv_*)
-- ============================================================================

-- 2.1 Fiscal Years
CREATE TABLE IF NOT EXISTS app.inv_years (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  year_number integer NOT NULL UNIQUE CHECK (year_number BETWEEN 2000 AND 2200),
  is_closed boolean NOT NULL DEFAULT false,
  closed_at timestamptz NULL,
  closed_by uuid NULL REFERENCES app.users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (
    (is_closed = false AND closed_at IS NULL AND closed_by IS NULL)
    OR (is_closed = true AND closed_at IS NOT NULL)
  )
);

-- 2.2 Categories (6 fixed inventory sections)
CREATE TABLE IF NOT EXISTS app.inv_categories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE CHECK (length(btrim(code)) BETWEEN 1 AND 64),
  name_ar text NOT NULL CHECK (length(btrim(name_ar)) BETWEEN 1 AND 200),
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- 2.3 Inventory Items (per fiscal year & category)
CREATE TABLE IF NOT EXISTS app.inv_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  year_id uuid NOT NULL REFERENCES app.inv_years(id),
  category_id uuid NOT NULL REFERENCES app.inv_categories(id),
  item_code text NULL,
  name_ar text NOT NULL CHECK (length(btrim(name_ar)) BETWEEN 1 AND 300),
  sub_group text NULL,
  unit text NOT NULL DEFAULT 'عدد' CHECK (length(btrim(unit)) BETWEEN 1 AND 64),
  opening_balance numeric(12, 2) NOT NULL DEFAULT 0
    CHECK (opening_balance >= 0 AND opening_balance < 'Infinity'::numeric),
  supplied_qty numeric(12, 2) NOT NULL DEFAULT 0
    CHECK (supplied_qty >= 0 AND supplied_qty < 'Infinity'::numeric),
  dispensed_qty numeric(12, 2) NOT NULL DEFAULT 0
    CHECK (dispensed_qty >= 0 AND dispensed_qty < 'Infinity'::numeric),
  adjustment_qty numeric(12, 2) NOT NULL DEFAULT 0
    CHECK (adjustment_qty > '-Infinity'::numeric AND adjustment_qty < 'Infinity'::numeric),
  notes text NULL,
  sort_order integer NOT NULL DEFAULT 0,
  is_active boolean NOT NULL DEFAULT true,
  deleted_at timestamptz NULL,
  deleted_by uuid NULL REFERENCES app.users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- 2.4 Inventory Operations (dispense / supply)
CREATE TABLE IF NOT EXISTS app.inv_operations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  operation_code text NOT NULL UNIQUE CHECK (length(btrim(operation_code)) BETWEEN 1 AND 64),
  year_id uuid NOT NULL REFERENCES app.inv_years(id),
  op_type text NOT NULL CHECK (op_type IN ('dispense', 'supply')),
  dispense_scope text NULL CHECK (dispense_scope IN ('internal', 'external')),
  status text NOT NULL CHECK (
    status IN (
      'pending_approval',
      'pending_edit_approval',
      'awaiting_receipt',
      'completed',
      'rejected'
    )
  ),
  mosque_name text NULL,
  district text NULL,
  imam_name text NULL,
  imam_phone text NULL,
  deliverer_name text NULL,
  receiver_name text NULL,
  receiver_id_number text NULL,
  registry_number text NULL,
  operation_date date NULL,
  notes text NULL,
  form_template_key text NULL,
  created_by uuid NULL DEFAULT internal.actor() REFERENCES app.users(id),
  approved_by uuid NULL REFERENCES app.users(id),
  approved_at timestamptz NULL,
  received_confirmed_by uuid NULL REFERENCES app.users(id),
  received_confirmed_at timestamptz NULL,
  receipt_method text NULL CHECK (
    receipt_method IN ('manual_attachment', 'electronic_direct', 'electronic_qr')
  ),
  rejection_reason text NULL,
  deleted_at timestamptz NULL,
  deleted_by uuid NULL REFERENCES app.users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- 2.5 Operation Line Items (registered item or custom external item)
CREATE TABLE IF NOT EXISTS app.inv_operation_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  operation_id uuid NOT NULL REFERENCES app.inv_operations(id) ON DELETE CASCADE,
  item_id uuid NULL REFERENCES app.inv_items(id),
  category_id uuid NULL REFERENCES app.inv_categories(id),
  custom_item_name text NULL,
  quantity numeric(12, 2) NOT NULL
    CHECK (quantity > 0 AND quantity < 'Infinity'::numeric),
  unit text NOT NULL DEFAULT 'عدد' CHECK (length(btrim(unit)) BETWEEN 1 AND 64),
  notes text NULL,
  sort_order integer NOT NULL DEFAULT 0,
  deleted_at timestamptz NULL,
  deleted_by uuid NULL REFERENCES app.users(id),
  CHECK (
    item_id IS NOT NULL
    OR (custom_item_name IS NOT NULL AND length(btrim(custom_item_name)) > 0)
  )
);

-- 2.6 Operation Attachments (Railway persistent storage relative paths)
CREATE TABLE IF NOT EXISTS app.inv_attachments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  operation_id uuid NOT NULL REFERENCES app.inv_operations(id) ON DELETE CASCADE,
  attachment_type text NOT NULL CHECK (
    attachment_type IN ('supply_doc', 'request_doc', 'signed_receipt')
  ),
  file_name text NOT NULL CHECK (length(btrim(file_name)) BETWEEN 1 AND 500),
  file_path text NOT NULL CHECK (
    length(btrim(file_path)) BETWEEN 1 AND 1000
    AND file_path !~ '(\.\.|://)'
  ),
  mime_type text NULL,
  file_size integer NULL CHECK (file_size IS NULL OR file_size >= 0),
  uploaded_by uuid NULL DEFAULT internal.actor() REFERENCES app.users(id),
  deleted_at timestamptz NULL,
  deleted_by uuid NULL REFERENCES app.users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);

-- 2.7 Electronic Signature Tokens (direct / QR signing)
CREATE TABLE IF NOT EXISTS app.inv_esign_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  operation_id uuid NOT NULL REFERENCES app.inv_operations(id) ON DELETE CASCADE,
  token text NOT NULL UNIQUE CHECK (length(btrim(token)) >= 16),
  expires_at timestamptz NOT NULL,
  used_at timestamptz NULL,
  is_revoked boolean NOT NULL DEFAULT false,
  signer_name text NULL,
  signer_phone text NULL,
  signer_role text NULL,
  signature_data text NULL,
  signed_ip text NULL,
  signed_at timestamptz NULL,
  deleted_at timestamptz NULL,
  deleted_by uuid NULL REFERENCES app.users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);

-- 2.8 Beneficiary Satisfaction Surveys (1 active survey per operation)
CREATE TABLE IF NOT EXISTS app.inv_surveys (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  operation_id uuid NOT NULL REFERENCES app.inv_operations(id) ON DELETE CASCADE,
  year_id uuid NOT NULL REFERENCES app.inv_years(id),
  submission_source text NOT NULL CHECK (
    submission_source IN ('staff_entry', 'imam_direct', 'imam_qr')
  ),
  initiatives jsonb NOT NULL DEFAULT '[]'::jsonb
    CHECK (jsonb_typeof(initiatives) = 'array'),
  answers jsonb NOT NULL
    CHECK (jsonb_typeof(answers) = 'object'),
  suggestions text NULL,
  admin_message text NULL,
  news_channel text NULL,
  respondent_name text NULL,
  respondent_phone text NULL,
  submitted_by uuid NULL REFERENCES app.users(id),
  deleted_at timestamptz NULL,
  deleted_by uuid NULL REFERENCES app.users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);

-- 2.9 Stock Adjustments Log (deficit / surplus)
CREATE TABLE IF NOT EXISTS app.inv_stock_adjustments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  year_id uuid NOT NULL REFERENCES app.inv_years(id),
  item_id uuid NOT NULL REFERENCES app.inv_items(id),
  delta_qty numeric(12, 2) NOT NULL
    CHECK (delta_qty <> 0 AND delta_qty > '-Infinity'::numeric AND delta_qty < 'Infinity'::numeric),
  reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 1 AND 2000),
  created_by uuid NULL DEFAULT internal.actor() REFERENCES app.users(id),
  deleted_at timestamptz NULL,
  deleted_by uuid NULL REFERENCES app.users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);

-- 2.10 Inventory Audit Logs (append-only)
CREATE TABLE IF NOT EXISTS app.inv_audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  entity_type text NOT NULL CHECK (length(btrim(entity_type)) BETWEEN 1 AND 100),
  entity_id text NOT NULL CHECK (length(btrim(entity_id)) BETWEEN 1 AND 128),
  action text NOT NULL CHECK (length(btrim(action)) BETWEEN 1 AND 100),
  actor_id uuid NULL REFERENCES app.users(id),
  actor_name text NULL,
  actor_role text NULL,
  details jsonb NOT NULL DEFAULT '{}'::jsonb
    CHECK (jsonb_typeof(details) = 'object'),
  created_at timestamptz NOT NULL DEFAULT now()
);

-- ============================================================================
-- 3. Triggers (updated_at maintenance)
-- ============================================================================

DROP TRIGGER IF EXISTS inv_items_touch_updated_at ON app.inv_items;
CREATE TRIGGER inv_items_touch_updated_at
  BEFORE UPDATE ON app.inv_items
  FOR EACH ROW
  EXECUTE FUNCTION internal.inv_touch_updated_at();

DROP TRIGGER IF EXISTS inv_operations_touch_updated_at ON app.inv_operations;
CREATE TRIGGER inv_operations_touch_updated_at
  BEFORE UPDATE ON app.inv_operations
  FOR EACH ROW
  EXECUTE FUNCTION internal.inv_touch_updated_at();

-- ============================================================================
-- 4. Indexes
-- ============================================================================

CREATE INDEX IF NOT EXISTS idx_inv_items_year_id
  ON app.inv_items (year_id);

CREATE INDEX IF NOT EXISTS idx_inv_items_category_id
  ON app.inv_items (category_id);

CREATE INDEX IF NOT EXISTS idx_inv_items_year_category_sort
  ON app.inv_items (year_id, category_id, sort_order)
  WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_inv_operations_year_id
  ON app.inv_operations (year_id);

CREATE INDEX IF NOT EXISTS idx_inv_operations_status
  ON app.inv_operations (status);

CREATE INDEX IF NOT EXISTS idx_inv_operations_year_status_active
  ON app.inv_operations (year_id, status)
  WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_inv_operation_items_operation_id
  ON app.inv_operation_items (operation_id);

CREATE INDEX IF NOT EXISTS idx_inv_operation_items_item_id
  ON app.inv_operation_items (item_id);

CREATE INDEX IF NOT EXISTS idx_inv_operation_items_category_id
  ON app.inv_operation_items (category_id);

CREATE INDEX IF NOT EXISTS idx_inv_attachments_operation_id
  ON app.inv_attachments (operation_id);

CREATE INDEX IF NOT EXISTS idx_inv_esign_tokens_operation_id
  ON app.inv_esign_tokens (operation_id);

CREATE INDEX IF NOT EXISTS idx_inv_esign_tokens_active_token
  ON app.inv_esign_tokens (token)
  WHERE deleted_at IS NULL AND is_revoked = false AND used_at IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_inv_surveys_operation_active
  ON app.inv_surveys (operation_id)
  WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_inv_surveys_year_id
  ON app.inv_surveys (year_id);

CREATE INDEX IF NOT EXISTS idx_inv_stock_adjustments_year_id
  ON app.inv_stock_adjustments (year_id);

CREATE INDEX IF NOT EXISTS idx_inv_stock_adjustments_item_id
  ON app.inv_stock_adjustments (item_id);

CREATE INDEX IF NOT EXISTS idx_inv_audit_logs_entity
  ON app.inv_audit_logs (entity_type, entity_id);

CREATE INDEX IF NOT EXISTS idx_inv_audit_logs_created_at
  ON app.inv_audit_logs (created_at DESC);

-- ============================================================================
-- 5. Row Level Security (RLS) & Runtime Role Grants (NO DELETE)
-- ============================================================================

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'inv_years',
    'inv_categories',
    'inv_items',
    'inv_operations',
    'inv_operation_items',
    'inv_attachments',
    'inv_esign_tokens',
    'inv_surveys',
    'inv_stock_adjustments',
    'inv_audit_logs'
  ] LOOP
    EXECUTE format('ALTER TABLE app.%I ENABLE ROW LEVEL SECURITY', t);
  END LOOP;
END $$;

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'inv_years',
    'inv_categories',
    'inv_items',
    'inv_operations',
    'inv_operation_items',
    'inv_attachments',
    'inv_esign_tokens',
    'inv_surveys',
    'inv_stock_adjustments'
  ] LOOP
    EXECUTE format('DROP POLICY IF EXISTS inv_active_select ON app.%I', t);
    EXECUTE format('CREATE POLICY inv_active_select ON app.%I FOR SELECT USING (internal.active_user())', t);

    EXECUTE format('DROP POLICY IF EXISTS inv_active_insert ON app.%I', t);
    EXECUTE format('CREATE POLICY inv_active_insert ON app.%I FOR INSERT WITH CHECK (internal.active_user())', t);

    EXECUTE format('DROP POLICY IF EXISTS inv_active_update ON app.%I', t);
    EXECUTE format('CREATE POLICY inv_active_update ON app.%I FOR UPDATE USING (internal.active_user()) WITH CHECK (internal.active_user())', t);
  END LOOP;
END $$;

-- Audit logs: append-only (SELECT + INSERT only, never UPDATE/DELETE)
DROP POLICY IF EXISTS inv_audit_select ON app.inv_audit_logs;
CREATE POLICY inv_audit_select
  ON app.inv_audit_logs
  FOR SELECT
  USING (internal.active_user());

DROP POLICY IF EXISTS inv_audit_insert ON app.inv_audit_logs;
CREATE POLICY inv_audit_insert
  ON app.inv_audit_logs
  FOR INSERT
  WITH CHECK (internal.active_user());

-- Runtime grants: explicitly NO DELETE on any inv_ table, and NO UPDATE on inv_audit_logs
GRANT SELECT, INSERT, UPDATE ON
  app.inv_years,
  app.inv_categories,
  app.inv_items,
  app.inv_operations,
  app.inv_operation_items,
  app.inv_attachments,
  app.inv_esign_tokens,
  app.inv_surveys,
  app.inv_stock_adjustments
TO masajid_runtime;

GRANT SELECT, INSERT ON app.inv_audit_logs TO masajid_runtime;

REVOKE DELETE ON
  app.inv_years,
  app.inv_categories,
  app.inv_items,
  app.inv_operations,
  app.inv_operation_items,
  app.inv_attachments,
  app.inv_esign_tokens,
  app.inv_surveys,
  app.inv_stock_adjustments,
  app.inv_audit_logs
FROM masajid_runtime;

-- ============================================================================
-- 6. Safe Idempotent Base Seed (Year 2026 & 6 Categories Only)
-- ============================================================================

INSERT INTO app.inv_years (year_number, is_closed)
VALUES (2026, false)
ON CONFLICT (year_number) DO NOTHING;

INSERT INTO app.inv_categories (code, name_ar, sort_order)
VALUES
  ('quran', 'المصاحف والدواليب', 1),
  ('maintenance', 'أدوات الصيانة', 2),
  ('care', 'أدوات العناية', 3),
  ('fragrance', 'أجهزة وعطور أروماتك', 4),
  ('shattaf', 'الشطافات الحلزونية', 5),
  ('assets', 'موجودات الجمعية', 6)
ON CONFLICT (code) DO NOTHING;
