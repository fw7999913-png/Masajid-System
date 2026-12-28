-- Inventory Module (inv_) — Isolated User Roles & Permissions Mapping
-- Scope: 400-699 (Inventory only). Does NOT modify core/auth/projects tables or prior migrations.

SET LOCAL ROLE masajid_owner;

-- ============================================================================
-- 1. Inventory User Roles Table (app.inv_user_roles)
-- ============================================================================

CREATE TABLE IF NOT EXISTS app.inv_user_roles (
  user_id uuid PRIMARY KEY REFERENCES app.users(id),
  inv_role text NOT NULL CHECK (inv_role IN ('manager', 'full_access', 'keeper')),
  is_active boolean NOT NULL DEFAULT true,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NULL REFERENCES app.users(id)
);

-- Maintain updated_at via the isolated inv_ trigger function from 401_inv_init.sql
DROP TRIGGER IF EXISTS inv_user_roles_touch_updated_at ON app.inv_user_roles;
CREATE TRIGGER inv_user_roles_touch_updated_at
  BEFORE UPDATE ON app.inv_user_roles
  FOR EACH ROW
  EXECUTE FUNCTION internal.inv_touch_updated_at();

-- Partial index for active role lookups
CREATE INDEX IF NOT EXISTS idx_inv_user_roles_active_role
  ON app.inv_user_roles (inv_role)
  WHERE is_active = true;

-- ============================================================================
-- 2. Row Level Security (RLS) & Runtime Role Grants (NO DELETE)
-- ============================================================================

ALTER TABLE app.inv_user_roles ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS inv_active_select ON app.inv_user_roles;
CREATE POLICY inv_active_select
  ON app.inv_user_roles
  FOR SELECT
  USING (internal.active_user());

DROP POLICY IF EXISTS inv_active_insert ON app.inv_user_roles;
CREATE POLICY inv_active_insert
  ON app.inv_user_roles
  FOR INSERT
  WITH CHECK (internal.active_user());

DROP POLICY IF EXISTS inv_active_update ON app.inv_user_roles;
CREATE POLICY inv_active_update
  ON app.inv_user_roles
  FOR UPDATE
  USING (internal.active_user())
  WITH CHECK (internal.active_user());

GRANT SELECT, INSERT, UPDATE ON app.inv_user_roles TO masajid_runtime;
REVOKE DELETE ON app.inv_user_roles FROM masajid_runtime;

-- ============================================================================
-- 3. Safe Idempotent Initial Role Assignment (for existing active app.users)
-- ============================================================================

WITH normalized_users AS (
  SELECT
    u.id,
    regexp_replace(
      regexp_replace(
        translate(
          regexp_replace(btrim(u.display_name), E'[\u064B-\u065F\u0670\u0640]', '', 'g'),
          'أإآٱةى',
          'ااااهي'
        ),
        '\s+',
        ' ',
        'g'
      ),
      '(^|\s)عبد\s+',
      '\1عبد',
      'g'
    ) AS norm_name
  FROM app.users u
  WHERE u.active = true
)
INSERT INTO app.inv_user_roles (user_id, inv_role, is_active)
SELECT
  nu.id,
  CASE nu.norm_name
    WHEN 'عبدالرحمن سليمان الدويش' THEN 'manager'
    WHEN 'محمد الترجمي' THEN 'full_access'
    WHEN 'احمد المغذوي' THEN 'keeper'
    WHEN 'احمد عبدالعزيز الرحيلي' THEN 'keeper'
    WHEN 'فيصل عبدالله الحازمي' THEN 'keeper'
    WHEN 'خالد هلال العلوي' THEN 'keeper'
    WHEN 'مشعل هديبان السهلي' THEN 'keeper'
  END AS inv_role,
  true
FROM normalized_users nu
WHERE nu.norm_name IN (
  'عبدالرحمن سليمان الدويش',
  'محمد الترجمي',
  'احمد المغذوي',
  'احمد عبدالعزيز الرحيلي',
  'فيصل عبدالله الحازمي',
  'خالد هلال العلوي',
  'مشعل هديبان السهلي'
)
ON CONFLICT (user_id) DO NOTHING;
