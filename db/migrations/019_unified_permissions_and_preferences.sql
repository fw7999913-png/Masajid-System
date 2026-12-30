-- Migration 019: Unified Module Permissions, Account Type, Default Landing Module, and DB-backed Custom Labels.
-- Strictly append-only within the reserved core/projects range (001-399):
-- preserves migrations 001-018 untouched, enforces RLS, grants ZERO DELETE privileges to masajid_runtime,
-- and safely backfills all existing users so no account is locked out after migration.

SET LOCAL ROLE masajid_owner;

-- 1. Account type on app.users (prepares Batch 4 contractor/consultant isolation)
ALTER TABLE app.users
 ADD COLUMN IF NOT EXISTS account_type text NOT NULL DEFAULT 'internal'
  CHECK (account_type IN ('internal', 'contractor', 'consultant'));

-- 2. Unified per-module access levels (projects / inventory / management)
CREATE TABLE app.user_module_permissions (
 user_id uuid NOT NULL REFERENCES app.users(id),
 module_key text NOT NULL CHECK (module_key IN ('projects', 'inventory', 'management')),
 access_level text NOT NULL DEFAULT 'hidden' CHECK (access_level IN ('hidden', 'viewer', 'supervisor', 'dept_manager')),
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY (user_id, module_key)
);

CREATE INDEX user_module_permissions_module_idx
 ON app.user_module_permissions(module_key, access_level);

CREATE FUNCTION internal.stamp_user_module_permissions() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
 IF TG_OP = 'UPDATE' AND (NEW.user_id IS DISTINCT FROM OLD.user_id OR NEW.module_key IS DISTINCT FROM OLD.module_key) THEN
  RAISE EXCEPTION 'Immutable module permission identity' USING ERRCODE = '23514';
 END IF;
 NEW.updated_at := clock_timestamp();
 RETURN NEW;
END $$;

CREATE TRIGGER user_module_permissions_stamp
 BEFORE INSERT OR UPDATE ON app.user_module_permissions
 FOR EACH ROW EXECUTE FUNCTION internal.stamp_user_module_permissions();

CREATE TRIGGER audit_change
 AFTER INSERT OR UPDATE OR DELETE ON app.user_module_permissions
 FOR EACH ROW EXECUTE FUNCTION internal.audit_change();

ALTER TABLE app.user_module_permissions ENABLE ROW LEVEL SECURITY;

CREATE POLICY user_module_permissions_read ON app.user_module_permissions FOR SELECT USING (
 internal.active_user() AND (user_id = internal.actor() OR internal.has_role('system_admin'))
);

GRANT SELECT ON app.user_module_permissions TO masajid_runtime;

-- 3. Extend app.user_preferences with default_landing_module and DB-backed custom_labels
ALTER TABLE app.user_preferences
 ADD COLUMN IF NOT EXISTS default_landing_module text NOT NULL DEFAULT 'projects'
  CHECK (default_landing_module IN ('portal', 'projects', 'inventory', 'management')),
 ADD COLUMN IF NOT EXISTS custom_labels jsonb NOT NULL DEFAULT '{}'::jsonb
  CHECK (jsonb_typeof(custom_labels) = 'object' AND length(custom_labels::text) <= 65536);

-- 4. Safe Backfill for all existing users:
--    - system_admin -> dept_manager on all 3 modules (projects, inventory, management)
--    - other existing users (supervisor / employee) -> supervisor on projects, hidden on inventory & management
INSERT INTO app.user_module_permissions(user_id, module_key, access_level)
SELECT
 u.id,
 m.module_key,
 CASE
  WHEN EXISTS (SELECT 1 FROM app.user_roles r WHERE r.user_id = u.id AND r.role = 'system_admin') THEN 'dept_manager'
  WHEN m.module_key = 'projects' THEN 'supervisor'
  ELSE 'hidden'
 END
FROM app.users u
CROSS JOIN (VALUES ('projects'), ('inventory'), ('management')) AS m(module_key)
ON CONFLICT (user_id, module_key) DO NOTHING;

-- 5. Helper functions for PostgreSQL RLS and central authorization
CREATE FUNCTION internal.account_type() RETURNS text
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
 SELECT coalesce(
  (SELECT u.account_type FROM app.users u WHERE u.id = internal.actor() AND u.active),
  'contractor'
 )
$$;

CREATE FUNCTION internal.module_level_rank(p_level text) RETURNS integer
 LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
 SELECT CASE p_level
  WHEN 'dept_manager' THEN 3
  WHEN 'supervisor' THEN 2
  WHEN 'viewer' THEN 1
  ELSE 0
 END
$$;

CREATE FUNCTION internal.user_module_access_json(p_user_id uuid) RETURNS jsonb
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
 v_account_type text;
 v_active boolean;
 v_has_rows boolean;
 v_is_admin boolean;
 v_is_sup_or_emp boolean;
 v_projects text := 'hidden';
 v_inventory text := 'hidden';
 v_management text := 'hidden';
BEGIN
 SELECT u.account_type, u.active INTO v_account_type, v_active
 FROM app.users u
 WHERE u.id = p_user_id;

 IF NOT FOUND OR NOT v_active OR v_account_type <> 'internal' THEN
  RETURN jsonb_build_object('projects', 'hidden', 'inventory', 'hidden', 'management', 'hidden');
 END IF;

 SELECT EXISTS(SELECT 1 FROM app.user_module_permissions mp WHERE mp.user_id = p_user_id) INTO v_has_rows;

 IF v_has_rows THEN
  SELECT coalesce((SELECT access_level FROM app.user_module_permissions WHERE user_id = p_user_id AND module_key = 'projects'), 'hidden') INTO v_projects;
  SELECT coalesce((SELECT access_level FROM app.user_module_permissions WHERE user_id = p_user_id AND module_key = 'inventory'), 'hidden') INTO v_inventory;
  SELECT coalesce((SELECT access_level FROM app.user_module_permissions WHERE user_id = p_user_id AND module_key = 'management'), 'hidden') INTO v_management;
 ELSE
  SELECT EXISTS(SELECT 1 FROM app.user_roles r WHERE r.user_id = p_user_id AND r.role = 'system_admin') INTO v_is_admin;
  IF v_is_admin THEN
   v_projects := 'dept_manager';
   v_inventory := 'dept_manager';
   v_management := 'dept_manager';
  ELSE
   SELECT EXISTS(SELECT 1 FROM app.user_roles r WHERE r.user_id = p_user_id AND r.role IN ('supervisor', 'employee')) INTO v_is_sup_or_emp;
   IF v_is_sup_or_emp THEN
    v_projects := 'supervisor';
   END IF;
  END IF;
 END IF;

 RETURN jsonb_build_object(
  'projects', v_projects,
  'inventory', v_inventory,
  'management', v_management
 );
END $$;

CREATE FUNCTION internal.module_level(p_module text) RETURNS text
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
 SELECT coalesce(
  internal.user_module_access_json(internal.actor()) ->> p_module,
  'hidden'
 )
$$;

CREATE FUNCTION internal.has_module_access(p_module text, p_min_level text DEFAULT 'viewer') RETURNS boolean
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
 SELECT internal.active_user()
  AND internal.account_type() = 'internal'
  AND internal.module_level_rank(p_min_level) > 0
  AND internal.module_level_rank(internal.module_level(p_module)) >= internal.module_level_rank(p_min_level)
$$;

-- Update internal.can_read(p) to honor account_type = 'internal' and explicit projects module level
-- while preserving unassigned-employee isolation for legacy fixtures without user_module_permissions rows.
CREATE OR REPLACE FUNCTION internal.can_read(p uuid) RETURNS boolean
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
 SELECT internal.active_user()
  AND internal.account_type() = 'internal'
  AND EXISTS(SELECT 1 FROM app.projects WHERE id = p)
  AND (
   CASE
    WHEN EXISTS(SELECT 1 FROM app.user_module_permissions mp WHERE mp.user_id = internal.actor() AND mp.module_key = 'projects') THEN
     EXISTS(
      SELECT 1 FROM app.user_module_permissions mp
      WHERE mp.user_id = internal.actor()
        AND mp.module_key = 'projects'
        AND mp.access_level IN ('viewer', 'supervisor', 'dept_manager')
     )
    ELSE
     (internal.has_role('supervisor') OR internal.member_of(p))
   END
  )
$$;

-- 6. Session resolver v4 returning account_type, module_access, and default_landing_module
CREATE FUNCTION internal.session_user_v4(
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
  s.expires_at,
  coalesce(s.last_renewed_at, s.created_at, v_now)
 INTO v_uid, v_name, v_roles, v_account_type, v_landing, v_expires, v_last_renewed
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
  RETURN QUERY SELECT v_uid, v_name, v_roles, v_account_type, internal.user_module_access_json(v_uid), v_landing, true, v_new_expires;
 ELSE
  RETURN QUERY SELECT v_uid, v_name, v_roles, v_account_type, internal.user_module_access_json(v_uid), v_landing, false, v_expires;
 END IF;
END $$;

-- 7. Admin RPCs for unified access management
CREATE FUNCTION app.admin_list_users_v2()
 RETURNS TABLE(
  id uuid,
  login text,
  display_name text,
  active boolean,
  roles text[],
  account_type text,
  module_access jsonb,
  default_landing_module text,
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
  u.created_at
 FROM app.users u
 LEFT JOIN internal.local_credentials c ON c.user_id = u.id
 ORDER BY u.created_at DESC, u.display_name ASC;
END $$;

CREATE FUNCTION internal.apply_user_access_profile(
 p_user_id uuid,
 p_account_type text,
 p_is_system_admin boolean,
 p_projects_level text,
 p_inventory_level text,
 p_management_level text,
 p_default_landing_module text
) RETURNS void
 LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
 v_effective_admin boolean := p_is_system_admin;
 v_proj text := p_projects_level;
 v_inv text := p_inventory_level;
 v_mgmt text := p_management_level;
 v_landing text := coalesce(nullif(btrim(p_default_landing_module), ''), 'projects');
 v_ws_id uuid;
BEGIN
 IF p_account_type NOT IN ('internal', 'contractor', 'consultant') THEN
  RAISE EXCEPTION 'Invalid account type' USING ERRCODE = '23514';
 END IF;
 IF v_proj NOT IN ('hidden', 'viewer', 'supervisor', 'dept_manager')
  OR v_inv NOT IN ('hidden', 'viewer', 'supervisor', 'dept_manager')
  OR v_mgmt NOT IN ('hidden', 'viewer', 'supervisor', 'dept_manager') THEN
  RAISE EXCEPTION 'Invalid module access level' USING ERRCODE = '23514';
 END IF;
 IF v_landing NOT IN ('portal', 'projects', 'inventory', 'management') THEN
  RAISE EXCEPTION 'Invalid default landing module' USING ERRCODE = '23514';
 END IF;

 -- External accounts (contractor / consultant) can never hold system_admin or internal module access.
 IF p_account_type <> 'internal' THEN
  v_effective_admin := false;
  v_proj := 'hidden';
  v_inv := 'hidden';
  v_mgmt := 'hidden';
  v_landing := 'portal';
 END IF;

 UPDATE app.users SET account_type = p_account_type WHERE id = p_user_id;

 INSERT INTO app.user_module_permissions(user_id, module_key, access_level)
 VALUES
  (p_user_id, 'projects', v_proj),
  (p_user_id, 'inventory', v_inv),
  (p_user_id, 'management', v_mgmt)
 ON CONFLICT (user_id, module_key) DO UPDATE
  SET access_level = EXCLUDED.access_level;

 INSERT INTO app.user_preferences(user_id, watermark_enabled, default_landing_module)
 VALUES (p_user_id, true, v_landing)
 ON CONFLICT (user_id) DO UPDATE
  SET default_landing_module = EXCLUDED.default_landing_module;

 -- Synchronize app.user_roles for backward compatibility with existing RLS policies.
 DELETE FROM app.user_roles
 WHERE user_id = p_user_id AND role IN ('supervisor', 'employee', 'system_admin');

 IF v_effective_admin THEN
  INSERT INTO app.user_roles(user_id, role) VALUES (p_user_id, 'system_admin') ON CONFLICT DO NOTHING;
  INSERT INTO app.user_roles(user_id, role) VALUES (p_user_id, 'supervisor') ON CONFLICT DO NOTHING;
 ELSIF p_account_type = 'internal' AND v_proj IN ('supervisor', 'dept_manager') THEN
  INSERT INTO app.user_roles(user_id, role) VALUES (p_user_id, 'supervisor') ON CONFLICT DO NOTHING;
 ELSE
  INSERT INTO app.user_roles(user_id, role) VALUES (p_user_id, 'employee') ON CONFLICT DO NOTHING;
 END IF;

 IF v_effective_admin OR (p_account_type = 'internal' AND v_proj IN ('supervisor', 'dept_manager')) THEN
  SELECT id INTO v_ws_id FROM app.workspaces WHERE owner_id = p_user_id;
  IF v_ws_id IS NULL THEN
   INSERT INTO app.workspaces(owner_id) VALUES (p_user_id) RETURNING id INTO v_ws_id;
  END IF;
  IF NOT EXISTS(SELECT 1 FROM app.mosque_files WHERE workspace_id = v_ws_id) THEN
   INSERT INTO app.mosque_files(workspace_id, name, created_by)
   VALUES (v_ws_id, 'ملف المسجد الافتراضي', p_user_id);
  END IF;
 END IF;
END $$;

CREATE FUNCTION app.admin_set_user_access(
 p_user_id uuid,
 p_account_type text,
 p_is_system_admin boolean,
 p_projects_level text,
 p_inventory_level text,
 p_management_level text,
 p_default_landing_module text DEFAULT 'projects'
) RETURNS boolean
 LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
 IF NOT internal.has_role('system_admin') THEN
  RAISE EXCEPTION 'Admin role required' USING ERRCODE = '42501';
 END IF;
 IF p_user_id = internal.actor() AND (NOT p_is_system_admin OR p_account_type <> 'internal') THEN
  RAISE EXCEPTION 'Admin cannot remove own admin role' USING ERRCODE = '23514';
 END IF;
 IF NOT EXISTS(SELECT 1 FROM app.users WHERE id = p_user_id) THEN
  RETURN false;
 END IF;

 PERFORM internal.apply_user_access_profile(
  p_user_id,
  p_account_type,
  p_is_system_admin,
  p_projects_level,
  p_inventory_level,
  p_management_level,
  p_default_landing_module
 );

 RETURN true;
END $$;

CREATE FUNCTION app.admin_create_user_v2(
 p_login text,
 p_display_name text,
 p_password_hash text,
 p_account_type text DEFAULT 'internal',
 p_is_system_admin boolean DEFAULT false,
 p_projects_level text DEFAULT 'supervisor',
 p_inventory_level text DEFAULT 'hidden',
 p_management_level text DEFAULT 'hidden',
 p_default_landing_module text DEFAULT 'projects'
) RETURNS uuid
 LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
 v_uid uuid;
 v_clean_login text := lower(btrim(p_login));
 v_clean_name text := btrim(p_display_name);
BEGIN
 IF NOT internal.has_role('system_admin') THEN
  RAISE EXCEPTION 'Admin role required' USING ERRCODE = '42501';
 END IF;
 IF v_clean_login !~ '^[a-z0-9][a-z0-9._-]{2,63}$' THEN
  RAISE EXCEPTION 'Invalid login format' USING ERRCODE = '23514';
 END IF;
 IF length(v_clean_name) NOT BETWEEN 1 AND 120 THEN
  RAISE EXCEPTION 'Invalid display name' USING ERRCODE = '23514';
 END IF;
 IF p_password_hash IS NULL OR length(p_password_hash) < 30 THEN
  RAISE EXCEPTION 'Invalid password hash' USING ERRCODE = '23514';
 END IF;

 INSERT INTO app.users(display_name, active, account_type)
 VALUES (v_clean_name, true, p_account_type)
 RETURNING id INTO v_uid;

 PERFORM internal.apply_user_access_profile(
  v_uid,
  p_account_type,
  p_is_system_admin,
  p_projects_level,
  p_inventory_level,
  p_management_level,
  p_default_landing_module
 );

 INSERT INTO internal.local_credentials(user_id, login, password_hash)
 VALUES (v_uid, v_clean_login, p_password_hash);

 RETURN v_uid;
END $$;

-- Keep legacy app.admin_set_user_role in sync with user_module_permissions
CREATE OR REPLACE FUNCTION app.admin_set_user_role(p_user_id uuid, p_role text)
 RETURNS boolean
 LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
 v_ws_id uuid;
 v_inv text;
 v_mgmt text;
BEGIN
 IF NOT internal.has_role('system_admin') THEN
  RAISE EXCEPTION 'Admin role required' USING ERRCODE = '42501';
 END IF;
 IF p_role NOT IN ('supervisor', 'employee', 'system_admin') THEN
  RAISE EXCEPTION 'Invalid user role' USING ERRCODE = '23514';
 END IF;
 IF p_user_id = internal.actor() AND p_role <> 'system_admin' THEN
  RAISE EXCEPTION 'Admin cannot remove own admin role' USING ERRCODE = '23514';
 END IF;
 IF NOT EXISTS(SELECT 1 FROM app.users WHERE id = p_user_id) THEN
  RETURN false;
 END IF;

 DELETE FROM app.user_roles
 WHERE user_id = p_user_id AND role IN ('supervisor', 'employee', 'system_admin');

 INSERT INTO app.user_roles(user_id, role) VALUES (p_user_id, p_role) ON CONFLICT DO NOTHING;
 IF p_role = 'system_admin' THEN
  INSERT INTO app.user_roles(user_id, role) VALUES (p_user_id, 'supervisor') ON CONFLICT DO NOTHING;
 END IF;

 IF p_role IN ('supervisor', 'system_admin') THEN
  SELECT id INTO v_ws_id FROM app.workspaces WHERE owner_id = p_user_id;
  IF v_ws_id IS NULL THEN
   INSERT INTO app.workspaces(owner_id) VALUES (p_user_id) RETURNING id INTO v_ws_id;
  END IF;
  IF NOT EXISTS(SELECT 1 FROM app.mosque_files WHERE workspace_id = v_ws_id) THEN
   INSERT INTO app.mosque_files(workspace_id, name, created_by)
   VALUES (v_ws_id, 'ملف المسجد الافتراضي', p_user_id);
  END IF;
 END IF;

 IF p_role = 'system_admin' THEN
  INSERT INTO app.user_module_permissions(user_id, module_key, access_level)
  VALUES
   (p_user_id, 'projects', 'dept_manager'),
   (p_user_id, 'inventory', 'dept_manager'),
   (p_user_id, 'management', 'dept_manager')
  ON CONFLICT (user_id, module_key) DO UPDATE SET access_level = EXCLUDED.access_level;
 ELSE
  SELECT coalesce((SELECT access_level FROM app.user_module_permissions WHERE user_id = p_user_id AND module_key = 'inventory'), 'hidden') INTO v_inv;
  SELECT coalesce((SELECT access_level FROM app.user_module_permissions WHERE user_id = p_user_id AND module_key = 'management'), 'hidden') INTO v_mgmt;
  INSERT INTO app.user_module_permissions(user_id, module_key, access_level)
  VALUES
   (p_user_id, 'projects', CASE WHEN p_role = 'supervisor' THEN 'supervisor' ELSE 'viewer' END),
   (p_user_id, 'inventory', v_inv),
   (p_user_id, 'management', v_mgmt)
  ON CONFLICT (user_id, module_key) DO UPDATE SET access_level = EXCLUDED.access_level;
 END IF;

 RETURN true;
END $$;

REVOKE ALL ON FUNCTION internal.account_type() FROM PUBLIC;
REVOKE ALL ON FUNCTION internal.module_level_rank(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION internal.user_module_access_json(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION internal.module_level(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION internal.has_module_access(text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION internal.session_user_v4(bytea, integer, integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION internal.apply_user_access_profile(uuid, text, boolean, text, text, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.admin_list_users_v2() FROM PUBLIC;
REVOKE ALL ON FUNCTION app.admin_set_user_access(uuid, text, boolean, text, text, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.admin_create_user_v2(text, text, text, text, boolean, text, text, text, text) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION
 internal.account_type(),
 internal.module_level_rank(text),
 internal.user_module_access_json(uuid),
 internal.module_level(text),
 internal.has_module_access(text, text),
 internal.session_user_v4(bytea, integer, integer),
 app.admin_list_users_v2(),
 app.admin_set_user_access(uuid, text, boolean, text, text, text, text),
 app.admin_create_user_v2(text, text, text, text, boolean, text, text, text, text)
TO masajid_runtime;
