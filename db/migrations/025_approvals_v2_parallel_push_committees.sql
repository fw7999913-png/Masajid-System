-- Migration 025: Approvals Engine v2 (Parallel/Sequential Routing, Saved Committees,
-- Fixed Forms Registry, High-DPI Signature Studio Metadata, Job Titles, Admin Soft-Delete, & Web Push).
-- Strictly append-only within core/projects range (001-399), idempotent, zero DELETE grants to masajid_runtime.

SET LOCAL ROLE masajid_owner;

-- 1. Parallel / Sequential routing mode on app.approval_requests
--    Existing requests retain 'sequential' for 100% backward compatibility.
ALTER TABLE app.approval_requests
 ADD COLUMN IF NOT EXISTS routing_mode text NOT NULL DEFAULT 'sequential';

DO $$
BEGIN
 IF NOT EXISTS (
  SELECT 1 FROM pg_constraint WHERE conname = 'approval_requests_routing_mode_chk'
 ) THEN
  ALTER TABLE app.approval_requests
   ADD CONSTRAINT approval_requests_routing_mode_chk
   CHECK (routing_mode IN ('parallel', 'sequential'));
 END IF;
END $$;

-- 2. Allow system_admin to soft-archive (archived_at ONLY) even locked test/cancelled requests,
--    while keeping all document/status/stamp columns permanently immutable after lock.
CREATE OR REPLACE FUNCTION internal.stamp_approval_request() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
 IF TG_OP = 'UPDATE' THEN
  IF OLD.locked_at IS NOT NULL THEN
   IF internal.has_role('system_admin')
      AND OLD.archived_at IS NULL
      AND NEW.archived_at IS NOT NULL
      AND NEW.module_key IS NOT DISTINCT FROM OLD.module_key
      AND NEW.project_id IS NOT DISTINCT FROM OLD.project_id
      AND NEW.title IS NOT DISTINCT FROM OLD.title
      AND NEW.description IS NOT DISTINCT FROM OLD.description
      AND NEW.status IS NOT DISTINCT FROM OLD.status
      AND NEW.routing_mode IS NOT DISTINCT FROM OLD.routing_mode
      AND NEW.source_storage_key IS NOT DISTINCT FROM OLD.source_storage_key
      AND NEW.stamped_storage_key IS NOT DISTINCT FROM OLD.stamped_storage_key
      AND NEW.locked_at IS NOT DISTINCT FROM OLD.locked_at
      AND NEW.verification_code IS NOT DISTINCT FROM OLD.verification_code
      AND NEW.cycle_number IS NOT DISTINCT FROM OLD.cycle_number
      AND NEW.created_by IS NOT DISTINCT FROM OLD.created_by THEN
    NEW.updated_at := clock_timestamp();
    RETURN NEW;
   END IF;
   RAISE EXCEPTION 'Approval request is permanently locked' USING ERRCODE = '23514';
  END IF;
  IF NEW.created_by IS DISTINCT FROM OLD.created_by THEN
   RAISE EXCEPTION 'Immutable approval creator' USING ERRCODE = '23514';
  END IF;
  IF NEW.module_key IS DISTINCT FROM OLD.module_key THEN
   RAISE EXCEPTION 'Immutable approval module_key' USING ERRCODE = '23514';
  END IF;
 END IF;
 NEW.updated_at := clock_timestamp();
 RETURN NEW;
END $$;

DROP POLICY IF EXISTS approval_requests_update ON app.approval_requests;
CREATE POLICY approval_requests_update ON app.approval_requests FOR UPDATE USING (
 internal.is_internal_active_user()
 AND (
  (
   locked_at IS NULL
   AND (
    internal.has_role('system_admin')
    OR internal.has_module_access(module_key, 'dept_manager')
    OR created_by = internal.actor()
    OR internal.is_active_approval_signer(id)
   )
  )
  OR internal.has_role('system_admin')
 )
) WITH CHECK (
 internal.is_internal_active_user()
 AND (
  internal.has_role('system_admin')
  OR internal.has_module_access(module_key, 'dept_manager')
  OR created_by = internal.actor()
  OR internal.is_approval_signer(id)
 )
);

-- 3. Optional saved job_title on app.user_preferences + v2 internal signers resolver
ALTER TABLE app.user_preferences
 ADD COLUMN IF NOT EXISTS job_title text NOT NULL DEFAULT '';

DO $$
BEGIN
 IF NOT EXISTS (
  SELECT 1 FROM pg_constraint WHERE conname = 'user_preferences_job_title_chk'
 ) THEN
  ALTER TABLE app.user_preferences
   ADD CONSTRAINT user_preferences_job_title_chk CHECK (length(job_title) <= 120);
 END IF;
END $$;

CREATE OR REPLACE FUNCTION internal.list_approval_signers_v2() RETURNS TABLE(
 id uuid,
 display_name text,
 is_system_admin boolean,
 can_apply_official_stamp boolean,
 module_access jsonb,
 job_title text
)
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
 IF NOT internal.is_internal_active_user() THEN
  RAISE EXCEPTION 'Forbidden' USING ERRCODE = '42501';
 END IF;

 RETURN QUERY
 SELECT
  u.id,
  u.display_name,
  EXISTS(SELECT 1 FROM app.user_roles r WHERE r.user_id = u.id AND r.role = 'system_admin') AS is_system_admin,
  (u.can_apply_official_stamp = true) AS can_apply_official_stamp,
  internal.user_module_access_json(u.id) AS module_access,
  COALESCE(
   NULLIF(btrim(p.job_title), ''),
   CASE
    WHEN u.can_apply_official_stamp = true THEN 'المدير التنفيذي'
    WHEN EXISTS(SELECT 1 FROM app.user_roles r WHERE r.user_id = u.id AND r.role = 'system_admin') THEN 'مدير النظام'
    WHEN EXISTS(SELECT 1 FROM app.user_module_permissions mp WHERE mp.user_id = u.id AND mp.access_level = 'dept_manager') THEN 'مدير القسم'
    WHEN EXISTS(SELECT 1 FROM app.user_roles r WHERE r.user_id = u.id AND r.role = 'supervisor') THEN 'مشرف ميداني'
    ELSE 'موظف الجمعية'
   END
  ) AS job_title
 FROM app.users u
 LEFT JOIN app.user_preferences p ON p.user_id = u.id
 WHERE u.active = true
   AND u.account_type = 'internal'
 ORDER BY u.display_name ASC;
END $$;

REVOKE EXECUTE ON FUNCTION internal.list_approval_signers_v2() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION internal.list_approval_signers_v2() TO masajid_runtime;

-- 4. Optional High-DPI Signature Studio metadata on app.user_signatures
ALTER TABLE app.user_signatures
 ADD COLUMN IF NOT EXISTS ink_color text,
 ADD COLUMN IF NOT EXISTS stroke_width text,
 ADD COLUMN IF NOT EXISTS source_mode text;

-- 5. Saved Committees (app.approval_committees) for 1-tap signer group recall
CREATE TABLE IF NOT EXISTS app.approval_committees (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 module_key text NOT NULL CHECK (module_key IN ('projects', 'inventory', 'management')),
 name text NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 180),
 routing_mode text NOT NULL DEFAULT 'parallel' CHECK (routing_mode IN ('parallel', 'sequential')),
 members_json jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(members_json) = 'array' AND length(members_json::text) <= 16384),
 created_by uuid NOT NULL DEFAULT internal.actor() REFERENCES app.users(id),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 archived_at timestamptz
);

CREATE INDEX IF NOT EXISTS approval_committees_module_idx
 ON app.approval_committees(module_key, created_at DESC)
 WHERE archived_at IS NULL;

CREATE OR REPLACE FUNCTION internal.stamp_approval_committee() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
 IF TG_OP = 'UPDATE' AND NEW.created_by IS DISTINCT FROM OLD.created_by THEN
  RAISE EXCEPTION 'Immutable committee creator' USING ERRCODE = '23514';
 END IF;
 NEW.updated_at := clock_timestamp();
 RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS approval_committees_stamp ON app.approval_committees;
CREATE TRIGGER approval_committees_stamp
 BEFORE INSERT OR UPDATE ON app.approval_committees
 FOR EACH ROW EXECUTE FUNCTION internal.stamp_approval_committee();

DROP TRIGGER IF EXISTS audit_change ON app.approval_committees;
CREATE TRIGGER audit_change
 AFTER INSERT OR UPDATE OR DELETE ON app.approval_committees
 FOR EACH ROW EXECUTE FUNCTION internal.audit_change();

ALTER TABLE app.approval_committees ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS approval_committees_read ON app.approval_committees;
CREATE POLICY approval_committees_read ON app.approval_committees FOR SELECT USING (
 internal.is_internal_active_user()
 AND (
  internal.has_role('system_admin')
  OR internal.has_module_access(module_key, 'viewer')
 )
);

DROP POLICY IF EXISTS approval_committees_insert ON app.approval_committees;
CREATE POLICY approval_committees_insert ON app.approval_committees FOR INSERT WITH CHECK (
 internal.is_internal_active_user()
 AND created_by = internal.actor()
 AND (
  internal.has_role('system_admin')
  OR internal.has_module_access(module_key, 'supervisor')
 )
);

DROP POLICY IF EXISTS approval_committees_update ON app.approval_committees;
CREATE POLICY approval_committees_update ON app.approval_committees FOR UPDATE USING (
 internal.is_internal_active_user()
 AND (
  internal.has_role('system_admin')
  OR internal.has_module_access(module_key, 'dept_manager')
  OR (created_by = internal.actor() AND internal.has_module_access(module_key, 'supervisor'))
 )
) WITH CHECK (
 internal.is_internal_active_user()
 AND (
  internal.has_role('system_admin')
  OR internal.has_module_access(module_key, 'dept_manager')
  OR (created_by = internal.actor() AND internal.has_module_access(module_key, 'supervisor'))
 )
);

GRANT SELECT, INSERT, UPDATE ON app.approval_committees TO masajid_runtime;

-- 6. Fixed Forms Registry Architecture table (ready for official association templates later)
CREATE TABLE IF NOT EXISTS app.approval_fixed_forms (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 code text NOT NULL UNIQUE CHECK (length(trim(code)) BETWEEN 2 AND 80),
 module_key text NOT NULL CHECK (module_key IN ('projects', 'inventory', 'management')),
 title text NOT NULL CHECK (length(trim(title)) BETWEEN 1 AND 240),
 category text NOT NULL DEFAULT 'عام' CHECK (length(trim(category)) BETWEEN 1 AND 120),
 description text NOT NULL DEFAULT '' CHECK (length(description) <= 2000),
 default_routing_mode text NOT NULL DEFAULT 'parallel' CHECK (default_routing_mode IN ('parallel', 'sequential')),
 schema_json jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(schema_json) = 'object' AND length(schema_json::text) <= 65536),
 signature_presets_json jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(signature_presets_json) = 'array' AND length(signature_presets_json::text) <= 32768),
 is_active boolean NOT NULL DEFAULT true,
 sort_order integer NOT NULL DEFAULT 100,
 created_by uuid NOT NULL DEFAULT internal.actor() REFERENCES app.users(id),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 archived_at timestamptz
);

CREATE INDEX IF NOT EXISTS approval_fixed_forms_module_idx
 ON app.approval_fixed_forms(module_key, sort_order ASC, created_at DESC)
 WHERE archived_at IS NULL AND is_active = true;

CREATE OR REPLACE FUNCTION internal.stamp_approval_fixed_form() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
 IF TG_OP = 'UPDATE' AND NEW.created_by IS DISTINCT FROM OLD.created_by THEN
  RAISE EXCEPTION 'Immutable fixed form creator' USING ERRCODE = '23514';
 END IF;
 NEW.updated_at := clock_timestamp();
 RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS approval_fixed_forms_stamp ON app.approval_fixed_forms;
CREATE TRIGGER approval_fixed_forms_stamp
 BEFORE INSERT OR UPDATE ON app.approval_fixed_forms
 FOR EACH ROW EXECUTE FUNCTION internal.stamp_approval_fixed_form();

DROP TRIGGER IF EXISTS audit_change ON app.approval_fixed_forms;
CREATE TRIGGER audit_change
 AFTER INSERT OR UPDATE OR DELETE ON app.approval_fixed_forms
 FOR EACH ROW EXECUTE FUNCTION internal.audit_change();

ALTER TABLE app.approval_fixed_forms ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS approval_fixed_forms_read ON app.approval_fixed_forms;
CREATE POLICY approval_fixed_forms_read ON app.approval_fixed_forms FOR SELECT USING (
 internal.is_internal_active_user()
 AND (
  internal.has_role('system_admin')
  OR internal.has_module_access(module_key, 'viewer')
 )
);

DROP POLICY IF EXISTS approval_fixed_forms_insert ON app.approval_fixed_forms;
CREATE POLICY approval_fixed_forms_insert ON app.approval_fixed_forms FOR INSERT WITH CHECK (
 internal.is_internal_active_user()
 AND created_by = internal.actor()
 AND (
  internal.has_role('system_admin')
  OR internal.has_module_access(module_key, 'dept_manager')
 )
);

DROP POLICY IF EXISTS approval_fixed_forms_update ON app.approval_fixed_forms;
CREATE POLICY approval_fixed_forms_update ON app.approval_fixed_forms FOR UPDATE USING (
 internal.is_internal_active_user()
 AND (
  internal.has_role('system_admin')
  OR internal.has_module_access(module_key, 'dept_manager')
 )
) WITH CHECK (
 internal.is_internal_active_user()
 AND (
  internal.has_role('system_admin')
  OR internal.has_module_access(module_key, 'dept_manager')
 )
);

GRANT SELECT, INSERT, UPDATE ON app.approval_fixed_forms TO masajid_runtime;

-- 7. Web Push Notifications (Subscriptions + Auto-managed VAPID key storage)
CREATE TABLE IF NOT EXISTS internal.push_config (
 config_key text PRIMARY KEY CHECK (config_key = 'vapid_default'),
 public_key text NOT NULL CHECK (length(trim(public_key)) BETWEEN 32 AND 512),
 private_key_jwk jsonb NOT NULL CHECK (jsonb_typeof(private_key_jwk) = 'object'),
 subject text NOT NULL CHECK (length(trim(subject)) BETWEEN 3 AND 255),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE IF NOT EXISTS app.push_subscriptions (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 user_id uuid NOT NULL DEFAULT internal.actor() REFERENCES app.users(id),
 endpoint text NOT NULL CHECK (length(trim(endpoint)) BETWEEN 10 AND 2048),
 p256dh text NOT NULL CHECK (length(trim(p256dh)) BETWEEN 10 AND 512),
 auth text NOT NULL CHECK (length(trim(auth)) BETWEEN 8 AND 256),
 user_agent text NOT NULL DEFAULT '' CHECK (length(user_agent) <= 400),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 archived_at timestamptz
);

CREATE UNIQUE INDEX IF NOT EXISTS push_subscriptions_user_endpoint_uidx
 ON app.push_subscriptions(user_id, endpoint)
 WHERE archived_at IS NULL;

CREATE INDEX IF NOT EXISTS push_subscriptions_user_active_idx
 ON app.push_subscriptions(user_id)
 WHERE archived_at IS NULL;

CREATE OR REPLACE FUNCTION internal.stamp_push_subscription() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
 IF TG_OP = 'UPDATE' AND NEW.user_id IS DISTINCT FROM OLD.user_id THEN
  RAISE EXCEPTION 'Immutable push subscription owner' USING ERRCODE = '23514';
 END IF;
 NEW.updated_at := clock_timestamp();
 RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS push_subscriptions_stamp ON app.push_subscriptions;
CREATE TRIGGER push_subscriptions_stamp
 BEFORE INSERT OR UPDATE ON app.push_subscriptions
 FOR EACH ROW EXECUTE FUNCTION internal.stamp_push_subscription();

ALTER TABLE app.push_subscriptions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS push_subscriptions_read ON app.push_subscriptions;
CREATE POLICY push_subscriptions_read ON app.push_subscriptions FOR SELECT USING (
 internal.active_user() AND user_id = internal.actor()
);

DROP POLICY IF EXISTS push_subscriptions_insert ON app.push_subscriptions;
CREATE POLICY push_subscriptions_insert ON app.push_subscriptions FOR INSERT WITH CHECK (
 internal.active_user() AND user_id = internal.actor()
);

DROP POLICY IF EXISTS push_subscriptions_update ON app.push_subscriptions;
CREATE POLICY push_subscriptions_update ON app.push_subscriptions FOR UPDATE USING (
 internal.active_user() AND user_id = internal.actor()
) WITH CHECK (
 internal.active_user() AND user_id = internal.actor()
);

GRANT SELECT, INSERT, UPDATE ON app.push_subscriptions TO masajid_runtime;

CREATE OR REPLACE FUNCTION internal.get_or_init_push_vapid(
 p_public_key text,
 p_private_jwk jsonb,
 p_subject text
) RETURNS TABLE(
 public_key text,
 private_key_jwk jsonb,
 subject text
)
 LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
 IF NOT internal.active_user() THEN
  RAISE EXCEPTION 'Forbidden' USING ERRCODE = '42501';
 END IF;

 INSERT INTO internal.push_config(config_key, public_key, private_key_jwk, subject)
 VALUES ('vapid_default', p_public_key, p_private_jwk, p_subject)
 ON CONFLICT (config_key) DO NOTHING;

 RETURN QUERY
 SELECT c.public_key, c.private_key_jwk, c.subject
 FROM internal.push_config c
 WHERE c.config_key = 'vapid_default';
END $$;

CREATE OR REPLACE FUNCTION internal.list_user_push_subscriptions(p_user_ids uuid[])
 RETURNS TABLE(
  id uuid,
  user_id uuid,
  endpoint text,
  p256dh text,
  auth text
 )
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
 IF NOT internal.is_internal_active_user() THEN
  RAISE EXCEPTION 'Forbidden' USING ERRCODE = '42501';
 END IF;

 RETURN QUERY
 SELECT ps.id, ps.user_id, ps.endpoint, ps.p256dh, ps.auth
 FROM app.push_subscriptions ps
 JOIN app.users u ON u.id = ps.user_id
 WHERE ps.user_id = ANY(p_user_ids)
   AND ps.archived_at IS NULL
   AND u.active = true
   AND u.account_type = 'internal';
END $$;

CREATE OR REPLACE FUNCTION internal.deactivate_push_subscription(p_endpoint text) RETURNS void
 LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
 IF NOT internal.is_internal_active_user() THEN
  RAISE EXCEPTION 'Forbidden' USING ERRCODE = '42501';
 END IF;

 UPDATE app.push_subscriptions
 SET archived_at = clock_timestamp()
 WHERE endpoint = p_endpoint AND archived_at IS NULL;
END $$;

REVOKE EXECUTE ON FUNCTION internal.get_or_init_push_vapid(text, jsonb, text) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION internal.list_user_push_subscriptions(uuid[]) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION internal.deactivate_push_subscription(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION internal.get_or_init_push_vapid(text, jsonb, text) TO masajid_runtime;
GRANT EXECUTE ON FUNCTION internal.list_user_push_subscriptions(uuid[]) TO masajid_runtime;
GRANT EXECUTE ON FUNCTION internal.deactivate_push_subscription(text) TO masajid_runtime;
