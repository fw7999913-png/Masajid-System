-- Migration 022: Official Association Stamp (CEO-exclusive) & Frameless Signature Stamp Preferences
-- Strictly append-only within the reserved core/projects range (001-399).
-- Preserves migrations 001-021 untouched, enforces RLS, grants ZERO DELETE privileges to masajid_runtime.

-- 0. Reconcile ownership of any app/internal objects (e.g. created by 021_approvals_engine.sql
--    which omitted SET LOCAL ROLE masajid_owner) before switching to masajid_owner.
DO $$
DECLARE
  rec record;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'masajid_owner') THEN
    RETURN;
  END IF;

  FOR rec IN
    SELECT n.nspname
    FROM pg_namespace n
    JOIN pg_roles r ON r.oid = n.nspowner
    WHERE n.nspname IN ('app', 'internal')
      AND r.rolname <> 'masajid_owner'
  LOOP
    EXECUTE format('ALTER SCHEMA %I OWNER TO masajid_owner', rec.nspname);
  END LOOP;

  FOR rec IN
    SELECT n.nspname, c.relname, c.relkind
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    JOIN pg_roles r ON r.oid = c.relowner
    WHERE n.nspname IN ('app', 'internal')
      AND c.relkind IN ('r', 'p', 'v', 'm', 'S')
      AND r.rolname <> 'masajid_owner'
  LOOP
    IF rec.relkind IN ('r', 'p') THEN
      EXECUTE format('ALTER TABLE %I.%I OWNER TO masajid_owner', rec.nspname, rec.relname);
    ELSIF rec.relkind = 'v' THEN
      EXECUTE format('ALTER VIEW %I.%I OWNER TO masajid_owner', rec.nspname, rec.relname);
    ELSIF rec.relkind = 'm' THEN
      EXECUTE format('ALTER MATERIALIZED VIEW %I.%I OWNER TO masajid_owner', rec.nspname, rec.relname);
    ELSIF rec.relkind = 'S' THEN
      EXECUTE format('ALTER SEQUENCE %I.%I OWNER TO masajid_owner', rec.nspname, rec.relname);
    END IF;
  END LOOP;

  FOR rec IN
    SELECT n.nspname, p.proname, p.prokind, pg_get_function_identity_arguments(p.oid) AS args
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    JOIN pg_roles r ON r.oid = p.proowner
    WHERE n.nspname IN ('app', 'internal')
      AND p.prokind IN ('f', 'p')
      AND r.rolname <> 'masajid_owner'
  LOOP
    IF rec.prokind = 'p' THEN
      EXECUTE format('ALTER PROCEDURE %I.%I(%s) OWNER TO masajid_owner', rec.nspname, rec.proname, rec.args);
      IF rec.nspname = 'internal' THEN
        EXECUTE format('REVOKE EXECUTE ON PROCEDURE %I.%I(%s) FROM PUBLIC', rec.nspname, rec.proname, rec.args);
      END IF;
    ELSE
      EXECUTE format('ALTER FUNCTION %I.%I(%s) OWNER TO masajid_owner', rec.nspname, rec.proname, rec.args);
      IF rec.nspname = 'internal' THEN
        EXECUTE format('REVOKE EXECUTE ON FUNCTION %I.%I(%s) FROM PUBLIC', rec.nspname, rec.proname, rec.args);
      END IF;
    END IF;
  END LOOP;
END $$;

SET LOCAL ROLE masajid_owner;

-- 1. CEO Official Stamp flag on app.users (strictly false for external accounts)
ALTER TABLE app.users
 ADD COLUMN IF NOT EXISTS can_apply_official_stamp boolean NOT NULL DEFAULT false;

-- 2. Approval step stamp preferences (default: pure transparent signature ink only; CEO official stamp optional)
ALTER TABLE app.approval_steps
 ADD COLUMN IF NOT EXISTS show_stamp_meta boolean NOT NULL DEFAULT false,
 ADD COLUMN IF NOT EXISTS apply_official_stamp boolean NOT NULL DEFAULT false;

-- 3. Single-row Official Association Stamp asset table (transparent PNG/WebP managed by CEO or system_admin)
CREATE TABLE IF NOT EXISTS app.organization_stamps (
 stamp_key text PRIMARY KEY DEFAULT 'official_association_stamp'
  CHECK (stamp_key = 'official_association_stamp'),
 storage_key text NOT NULL CHECK (length(trim(storage_key)) BETWEEN 1 AND 255),
 media_type text NOT NULL CHECK (media_type IN ('image/png', 'image/webp')),
 original_filename text NOT NULL CHECK (length(trim(original_filename)) BETWEEN 1 AND 255),
 byte_size integer NOT NULL CHECK (byte_size > 0 AND byte_size <= 5242880),
 updated_by uuid NOT NULL DEFAULT internal.actor() REFERENCES app.users(id),
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 archived_at timestamptz
);

CREATE OR REPLACE FUNCTION internal.can_apply_official_stamp() RETURNS boolean
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
 SELECT internal.is_internal_active_user()
  AND EXISTS(
   SELECT 1 FROM app.users u
   WHERE u.id = internal.actor()
     AND u.active = true
     AND u.account_type = 'internal'
     AND u.can_apply_official_stamp = true
  )
$$;

CREATE OR REPLACE FUNCTION internal.stamp_organization_stamp() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
 NEW.updated_by := internal.actor();
 NEW.updated_at := clock_timestamp();
 RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS organization_stamps_stamp ON app.organization_stamps;
CREATE TRIGGER organization_stamps_stamp
 BEFORE INSERT OR UPDATE ON app.organization_stamps
 FOR EACH ROW EXECUTE FUNCTION internal.stamp_organization_stamp();

DROP TRIGGER IF EXISTS audit_change ON app.organization_stamps;
CREATE TRIGGER audit_change
 AFTER INSERT OR UPDATE OR DELETE ON app.organization_stamps
 FOR EACH ROW EXECUTE FUNCTION internal.audit_change();

ALTER TABLE app.organization_stamps ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS organization_stamps_read ON app.organization_stamps;
CREATE POLICY organization_stamps_read ON app.organization_stamps FOR SELECT USING (
 internal.is_internal_active_user()
);

DROP POLICY IF EXISTS organization_stamps_insert ON app.organization_stamps;
CREATE POLICY organization_stamps_insert ON app.organization_stamps FOR INSERT WITH CHECK (
 internal.is_internal_active_user()
 AND (internal.has_role('system_admin') OR internal.can_apply_official_stamp())
);

DROP POLICY IF EXISTS organization_stamps_update ON app.organization_stamps;
CREATE POLICY organization_stamps_update ON app.organization_stamps FOR UPDATE USING (
 internal.is_internal_active_user()
 AND (internal.has_role('system_admin') OR internal.can_apply_official_stamp())
) WITH CHECK (
 internal.is_internal_active_user()
 AND (internal.has_role('system_admin') OR internal.can_apply_official_stamp())
);

-- 4. Defense-in-depth trigger on app.approval_steps: prevent non-CEO from setting apply_official_stamp = true
CREATE OR REPLACE FUNCTION internal.stamp_approval_step() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
 v_locked timestamptz;
 v_signer_active boolean;
 v_signer_type text;
BEGIN
 SELECT locked_at INTO v_locked FROM app.approval_requests WHERE id = NEW.request_id;
 IF v_locked IS NOT NULL THEN
  RAISE EXCEPTION 'Parent approval request is permanently locked' USING ERRCODE = '23514';
 END IF;

 IF TG_OP = 'INSERT' OR NEW.signer_user_id IS DISTINCT FROM OLD.signer_user_id THEN
  SELECT active, account_type INTO v_signer_active, v_signer_type
  FROM app.users WHERE id = NEW.signer_user_id;
  IF NOT FOUND OR NOT v_signer_active OR v_signer_type <> 'internal' THEN
   RAISE EXCEPTION 'Signer must be an active internal user' USING ERRCODE = '23514';
  END IF;
 END IF;

 IF NEW.apply_official_stamp = true AND (TG_OP = 'INSERT' OR OLD.apply_official_stamp IS DISTINCT FROM true) THEN
  IF NOT internal.can_apply_official_stamp() THEN
   RAISE EXCEPTION 'Official association stamp is restricted to CEO account' USING ERRCODE = '42501';
  END IF;
 END IF;

 IF TG_OP = 'UPDATE' AND NEW.request_id IS DISTINCT FROM OLD.request_id THEN
  RAISE EXCEPTION 'Immutable step request_id' USING ERRCODE = '23514';
 END IF;

 NEW.updated_at := clock_timestamp();
 RETURN NEW;
END $$;

-- 5. Session resolver v5 returning can_apply_official_stamp alongside v4 fields
CREATE OR REPLACE FUNCTION internal.session_user_v5(
 digest bytea,
 ttl_seconds integer DEFAULT 7776000,
 renew_threshold_seconds integer DEFAULT 86400
) RETURNS TABLE(
 id uuid,
 name text,
 roles text[],
 account_type text,
 module_access jsonb,
 default_landing_module text,
 can_apply_official_stamp boolean,
 renewed boolean,
 expires_at timestamptz
)
 LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
 v_ttl integer := greatest(60, least(31536000, coalesce(ttl_seconds, 7776000)));
 v_threshold integer := greatest(1, least(v_ttl, coalesce(renew_threshold_seconds, 86400)));
 v_now timestamptz := now();
 v_uid uuid;
 v_name text;
 v_roles text[];
 v_account_type text;
 v_landing text;
 v_ceo_stamp boolean := false;
 v_expires timestamptz;
 v_last_renewed timestamptz;
 v_should_renew boolean := false;
 v_new_expires timestamptz;
BEGIN
 SELECT
  u.id,
  u.display_name,
  coalesce((SELECT array_agg(r.role ORDER BY r.role) FROM app.user_roles r WHERE r.user_id = u.id), ARRAY[]::text[]),
  u.account_type,
  coalesce((SELECT p.default_landing_module FROM app.user_preferences p WHERE p.user_id = u.id), 'projects'),
  (u.account_type = 'internal' AND u.can_apply_official_stamp = true),
  s.expires_at,
  coalesce(s.last_renewed_at, s.created_at, v_now)
 INTO v_uid, v_name, v_roles, v_account_type, v_landing, v_ceo_stamp, v_expires, v_last_renewed
 FROM internal.sessions s
 JOIN app.users u ON u.id = s.user_id
 WHERE s.token_hash = digest
   AND s.expires_at > v_now
   AND u.active
   AND (EXISTS(SELECT 1 FROM app.user_roles r WHERE r.user_id = u.id) OR u.account_type <> 'internal');

 IF NOT FOUND THEN
  RETURN;
 END IF;

 v_should_renew :=
  (v_last_renewed <= v_now - make_interval(secs => v_threshold))
  OR (v_expires <= v_now + make_interval(secs => greatest(0, v_ttl - v_threshold)));

 IF v_should_renew THEN
  v_new_expires := v_now + make_interval(secs => v_ttl);
  UPDATE internal.sessions
   SET expires_at = v_new_expires,
       last_renewed_at = v_now
   WHERE token_hash = digest;
  RETURN QUERY SELECT v_uid, v_name, v_roles, v_account_type, internal.user_module_access_json(v_uid), v_landing, v_ceo_stamp, true, v_new_expires;
 ELSE
  RETURN QUERY SELECT v_uid, v_name, v_roles, v_account_type, internal.user_module_access_json(v_uid), v_landing, v_ceo_stamp, false, v_expires;
 END IF;
END $$;

-- 6. Admin RPC upgrades (v3 list/create, v2 access) preserving v2/v1 backward compatibility
CREATE OR REPLACE FUNCTION app.admin_list_users_v3()
 RETURNS TABLE(
  id uuid,
  login text,
  display_name text,
  active boolean,
  roles text[],
  account_type text,
  module_access jsonb,
  default_landing_module text,
  can_apply_official_stamp boolean,
  created_at timestamptz
 )
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
 IF NOT internal.has_role('system_admin') THEN
  RAISE EXCEPTION 'Admin role required' USING ERRCODE = '42501';
 END IF;

 RETURN QUERY
 SELECT
  u.id,
  c.login,
  u.display_name,
  u.active,
  coalesce((SELECT array_agg(r.role ORDER BY r.role) FROM app.user_roles r WHERE r.user_id = u.id), ARRAY[]::text[]),
  u.account_type,
  internal.user_module_access_json(u.id),
  coalesce((SELECT p.default_landing_module FROM app.user_preferences p WHERE p.user_id = u.id), 'projects'),
  (u.account_type = 'internal' AND u.can_apply_official_stamp = true),
  u.created_at
 FROM app.users u
 LEFT JOIN internal.local_credentials c ON c.user_id = u.id
 ORDER BY u.created_at DESC, u.display_name ASC;
END $$;

CREATE OR REPLACE FUNCTION app.admin_set_user_access_v2(
 p_user_id uuid,
 p_account_type text,
 p_is_system_admin boolean,
 p_projects_level text,
 p_inventory_level text,
 p_management_level text,
 p_default_landing_module text DEFAULT 'projects',
 p_can_apply_official_stamp boolean DEFAULT false
) RETURNS boolean
 LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
 v_ok boolean;
BEGIN
 v_ok := app.admin_set_user_access(
  p_user_id,
  p_account_type,
  p_is_system_admin,
  p_projects_level,
  p_inventory_level,
  p_management_level,
  p_default_landing_module
 );
 IF NOT v_ok THEN
  RETURN false;
 END IF;

 UPDATE app.users
  SET can_apply_official_stamp = (p_account_type = 'internal' AND coalesce(p_can_apply_official_stamp, false))
  WHERE id = p_user_id;

 RETURN true;
END $$;

CREATE OR REPLACE FUNCTION app.admin_create_user_v3(
 p_login text,
 p_display_name text,
 p_password_hash text,
 p_account_type text DEFAULT 'internal',
 p_is_system_admin boolean DEFAULT false,
 p_projects_level text DEFAULT 'supervisor',
 p_inventory_level text DEFAULT 'hidden',
 p_management_level text DEFAULT 'hidden',
 p_default_landing_module text DEFAULT 'projects',
 p_can_apply_official_stamp boolean DEFAULT false
) RETURNS uuid
 LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
 v_uid uuid;
BEGIN
 v_uid := app.admin_create_user_v2(
  p_login,
  p_display_name,
  p_password_hash,
  p_account_type,
  p_is_system_admin,
  p_projects_level,
  p_inventory_level,
  p_management_level,
  p_default_landing_module
 );

 UPDATE app.users
  SET can_apply_official_stamp = (p_account_type = 'internal' AND coalesce(p_can_apply_official_stamp, false))
  WHERE id = v_uid;

 RETURN v_uid;
END $$;

-- 7. Grants (strictly NO DELETE grant for masajid_runtime)
GRANT SELECT, INSERT, UPDATE ON app.organization_stamps TO masajid_runtime;
GRANT EXECUTE ON FUNCTION internal.can_apply_official_stamp() TO masajid_runtime;
GRANT EXECUTE ON FUNCTION internal.session_user_v5(bytea, integer, integer) TO masajid_runtime;
GRANT EXECUTE ON FUNCTION app.admin_list_users_v3() TO masajid_runtime;
GRANT EXECUTE ON FUNCTION app.admin_set_user_access_v2(uuid, text, boolean, text, text, text, text, boolean) TO masajid_runtime;
GRANT EXECUTE ON FUNCTION app.admin_create_user_v3(text, text, text, text, boolean, text, text, text, text, boolean) TO masajid_runtime;
