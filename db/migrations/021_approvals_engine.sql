-- Unified Core Approvals & Direct PDF/Image Signing Engine (projects / inventory / management)
-- Core migration range 001-399 (append-only). Zero hard DELETE grants for masajid_runtime.

-- 1. Core tables
CREATE TABLE app.approval_requests (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 module_key text NOT NULL CHECK (module_key IN ('projects', 'inventory', 'management')),
 project_id uuid REFERENCES app.projects(id),
 title text NOT NULL CHECK (length(trim(title)) BETWEEN 1 AND 240),
 description text NOT NULL DEFAULT '' CHECK (length(description) <= 4000),
 status text NOT NULL DEFAULT 'pending' CHECK (status IN ('draft', 'pending', 'approved', 'returned', 'rejected')),
 source_storage_key text NOT NULL CHECK (length(trim(source_storage_key)) BETWEEN 1 AND 255),
 source_media_type text NOT NULL CHECK (source_media_type IN ('application/pdf', 'image/png', 'image/jpeg', 'image/webp')),
 source_filename text NOT NULL CHECK (length(trim(source_filename)) BETWEEN 1 AND 255),
 source_byte_size integer NOT NULL CHECK (source_byte_size > 0 AND source_byte_size <= 20971520),
 page_count integer NOT NULL DEFAULT 1 CHECK (page_count >= 1 AND page_count <= 200),
 stamped_storage_key text CHECK (stamped_storage_key IS NULL OR length(trim(stamped_storage_key)) BETWEEN 1 AND 255),
 append_signature_page boolean NOT NULL DEFAULT false,
 verification_code text UNIQUE CHECK (verification_code IS NULL OR length(trim(verification_code)) BETWEEN 6 AND 64),
 locked_at timestamptz,
 return_reason text CHECK (return_reason IS NULL OR length(return_reason) <= 2000),
 rejection_reason text CHECK (rejection_reason IS NULL OR length(rejection_reason) <= 2000),
 cycle_number integer NOT NULL DEFAULT 1 CHECK (cycle_number >= 1),
 created_by uuid NOT NULL DEFAULT internal.actor() REFERENCES app.users(id),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 archived_at timestamptz
);

CREATE INDEX approval_requests_module_status_idx
 ON app.approval_requests(module_key, status, created_at DESC)
 WHERE archived_at IS NULL;

CREATE INDEX approval_requests_created_by_idx
 ON app.approval_requests(created_by, created_at DESC)
 WHERE archived_at IS NULL;

CREATE INDEX approval_requests_project_idx
 ON app.approval_requests(project_id)
 WHERE project_id IS NOT NULL AND archived_at IS NULL;

CREATE TABLE app.approval_steps (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 request_id uuid NOT NULL REFERENCES app.approval_requests(id),
 cycle_number integer NOT NULL DEFAULT 1 CHECK (cycle_number >= 1),
 step_order integer NOT NULL CHECK (step_order >= 1 AND step_order <= 20),
 signer_user_id uuid NOT NULL REFERENCES app.users(id),
 signer_role_label text NOT NULL DEFAULT '' CHECK (length(signer_role_label) <= 120),
 status text NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'active', 'approved', 'returned', 'rejected', 'invalidated')),
 coord_page integer NOT NULL DEFAULT 1 CHECK (coord_page >= 1 AND coord_page <= 200),
 coord_x_pct numeric(6,2) NOT NULL DEFAULT 10 CHECK (coord_x_pct >= 0 AND coord_x_pct <= 100),
 coord_y_pct numeric(6,2) NOT NULL DEFAULT 80 CHECK (coord_y_pct >= 0 AND coord_y_pct <= 100),
 box_w_pct numeric(6,2) NOT NULL DEFAULT 24 CHECK (box_w_pct > 0 AND box_w_pct <= 100),
 box_h_pct numeric(6,2) NOT NULL DEFAULT 12 CHECK (box_h_pct > 0 AND box_h_pct <= 100),
 signature_storage_key text CHECK (signature_storage_key IS NULL OR length(trim(signature_storage_key)) BETWEEN 1 AND 255),
 signature_source text CHECK (signature_source IS NULL OR signature_source IN ('saved', 'live')),
 action_note text CHECK (action_note IS NULL OR length(action_note) <= 2000),
 acted_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE (request_id, cycle_number, step_order)
);

CREATE INDEX approval_steps_request_cycle_idx
 ON app.approval_steps(request_id, cycle_number, step_order);

CREATE INDEX approval_steps_active_signer_idx
 ON app.approval_steps(signer_user_id, status)
 WHERE status = 'active';

CREATE TABLE app.approval_templates (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 module_key text NOT NULL CHECK (module_key IN ('projects', 'inventory', 'management')),
 name text NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 180),
 append_signature_page boolean NOT NULL DEFAULT false,
 slots_json jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(slots_json) = 'array' AND length(slots_json::text) <= 32768),
 created_by uuid NOT NULL DEFAULT internal.actor() REFERENCES app.users(id),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 archived_at timestamptz
);

CREATE INDEX approval_templates_module_idx
 ON app.approval_templates(module_key, created_at DESC)
 WHERE archived_at IS NULL;

-- 2. SECURITY DEFINER authorization helpers (prevent RLS recursion and enforce external-account isolation)
CREATE FUNCTION internal.is_internal_active_user() RETURNS boolean
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
 SELECT internal.active_user() AND internal.account_type() = 'internal'
$$;

CREATE FUNCTION internal.is_approval_signer(p_request_id uuid) RETURNS boolean
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
 SELECT internal.is_internal_active_user()
  AND EXISTS(
   SELECT 1 FROM app.approval_steps s
   WHERE s.request_id = p_request_id
     AND s.signer_user_id = internal.actor()
  )
$$;

CREATE FUNCTION internal.is_active_approval_signer(p_request_id uuid) RETURNS boolean
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
 SELECT internal.is_internal_active_user()
  AND EXISTS(
   SELECT 1 FROM app.approval_steps s
   WHERE s.request_id = p_request_id
     AND s.signer_user_id = internal.actor()
     AND s.status = 'active'
  )
$$;

CREATE FUNCTION internal.can_read_approval_request(p_request_id uuid) RETURNS boolean
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
 SELECT internal.is_internal_active_user()
  AND EXISTS(
   SELECT 1 FROM app.approval_requests r
   WHERE r.id = p_request_id
     AND (
      internal.has_role('system_admin')
      OR r.created_by = internal.actor()
      OR internal.has_module_access(r.module_key, 'dept_manager')
      OR internal.has_module_access(r.module_key, 'viewer')
      OR internal.is_approval_signer(r.id)
     )
  )
$$;

CREATE FUNCTION internal.can_manage_approval_request(p_request_id uuid) RETURNS boolean
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
 SELECT internal.is_internal_active_user()
  AND EXISTS(
   SELECT 1 FROM app.approval_requests r
   WHERE r.id = p_request_id
     AND r.locked_at IS NULL
     AND (
      internal.has_role('system_admin')
      OR internal.has_module_access(r.module_key, 'dept_manager')
      OR (r.created_by = internal.actor() AND internal.has_module_access(r.module_key, 'supervisor'))
     )
  )
$$;

-- Helper: list active internal users eligible to be assigned as signers (strictly excludes contractor/consultant)
CREATE FUNCTION internal.list_approval_signers() RETURNS TABLE(
 id uuid,
 display_name text,
 is_system_admin boolean,
 module_access jsonb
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
  internal.user_module_access_json(u.id) AS module_access
 FROM app.users u
 WHERE u.active = true
   AND u.account_type = 'internal'
 ORDER BY u.display_name ASC;
END $$;

-- Helper: verify an approval request by its QR verification code (for internal active users)
CREATE FUNCTION internal.verify_approval_code(p_code text) RETURNS TABLE(
 id uuid,
 module_key text,
 title text,
 status text,
 verification_code text,
 locked_at timestamptz,
 created_by_name text,
 signers_summary jsonb
)
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
 IF NOT internal.is_internal_active_user() THEN
  RAISE EXCEPTION 'Forbidden' USING ERRCODE = '42501';
 END IF;

 RETURN QUERY
 SELECT
  r.id,
  r.module_key,
  r.title,
  r.status,
  r.verification_code,
  r.locked_at,
  u.display_name AS created_by_name,
  coalesce((
   SELECT jsonb_agg(
    jsonb_build_object(
     'stepOrder', s.step_order,
     'signerName', su.display_name,
     'signerRoleLabel', s.signer_role_label,
     'status', s.status,
     'actedAt', s.acted_at
    ) ORDER BY s.step_order ASC
   )
   FROM app.approval_steps s
   JOIN app.users su ON su.id = s.signer_user_id
   WHERE s.request_id = r.id
     AND s.cycle_number = r.cycle_number
     AND s.status = 'approved'
  ), '[]'::jsonb) AS signers_summary
 FROM app.approval_requests r
 JOIN app.users u ON u.id = r.created_by
 WHERE r.verification_code = p_code
   AND r.archived_at IS NULL
   AND r.locked_at IS NOT NULL;
END $$;

-- 3. Integrity & immutability triggers
CREATE FUNCTION internal.stamp_approval_request() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
 IF TG_OP = 'UPDATE' THEN
  IF OLD.locked_at IS NOT NULL THEN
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

CREATE TRIGGER approval_requests_stamp
 BEFORE INSERT OR UPDATE ON app.approval_requests
 FOR EACH ROW EXECUTE FUNCTION internal.stamp_approval_request();

CREATE TRIGGER audit_change
 AFTER INSERT OR UPDATE OR DELETE ON app.approval_requests
 FOR EACH ROW EXECUTE FUNCTION internal.audit_change();

CREATE FUNCTION internal.stamp_approval_step() RETURNS trigger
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

 IF TG_OP = 'UPDATE' AND NEW.request_id IS DISTINCT FROM OLD.request_id THEN
  RAISE EXCEPTION 'Immutable step request_id' USING ERRCODE = '23514';
 END IF;

 NEW.updated_at := clock_timestamp();
 RETURN NEW;
END $$;

CREATE TRIGGER approval_steps_stamp
 BEFORE INSERT OR UPDATE ON app.approval_steps
 FOR EACH ROW EXECUTE FUNCTION internal.stamp_approval_step();

CREATE TRIGGER audit_change
 AFTER INSERT OR UPDATE OR DELETE ON app.approval_steps
 FOR EACH ROW EXECUTE FUNCTION internal.audit_change();

CREATE FUNCTION internal.stamp_approval_template() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
 IF TG_OP = 'UPDATE' AND NEW.created_by IS DISTINCT FROM OLD.created_by THEN
  RAISE EXCEPTION 'Immutable template creator' USING ERRCODE = '23514';
 END IF;
 NEW.updated_at := clock_timestamp();
 RETURN NEW;
END $$;

CREATE TRIGGER approval_templates_stamp
 BEFORE INSERT OR UPDATE ON app.approval_templates
 FOR EACH ROW EXECUTE FUNCTION internal.stamp_approval_template();

CREATE TRIGGER audit_change
 AFTER INSERT OR UPDATE OR DELETE ON app.approval_templates
 FOR EACH ROW EXECUTE FUNCTION internal.audit_change();

-- 4. Row-Level Security (RLS)
ALTER TABLE app.approval_requests ENABLE ROW LEVEL SECURITY;

CREATE POLICY approval_requests_read ON app.approval_requests FOR SELECT USING (
 internal.is_internal_active_user()
 AND (
  internal.has_role('system_admin')
  OR created_by = internal.actor()
  OR internal.has_module_access(module_key, 'dept_manager')
  OR internal.has_module_access(module_key, 'viewer')
  OR internal.is_approval_signer(id)
 )
);

CREATE POLICY approval_requests_insert ON app.approval_requests FOR INSERT WITH CHECK (
 internal.is_internal_active_user()
 AND created_by = internal.actor()
 AND (
  internal.has_role('system_admin')
  OR internal.has_module_access(module_key, 'supervisor')
 )
);

CREATE POLICY approval_requests_update ON app.approval_requests FOR UPDATE USING (
 internal.is_internal_active_user()
 AND locked_at IS NULL
 AND (
  internal.has_role('system_admin')
  OR internal.has_module_access(module_key, 'dept_manager')
  OR (created_by = internal.actor() AND internal.has_module_access(module_key, 'supervisor'))
  OR internal.is_active_approval_signer(id)
 )
) WITH CHECK (
 internal.is_internal_active_user()
 AND (
  internal.has_role('system_admin')
  OR internal.has_module_access(module_key, 'dept_manager')
  OR (created_by = internal.actor() AND internal.has_module_access(module_key, 'supervisor'))
  OR internal.is_approval_signer(id)
 )
);

ALTER TABLE app.approval_steps ENABLE ROW LEVEL SECURITY;

CREATE POLICY approval_steps_read ON app.approval_steps FOR SELECT USING (
 internal.can_read_approval_request(request_id)
);

CREATE POLICY approval_steps_insert ON app.approval_steps FOR INSERT WITH CHECK (
 internal.can_manage_approval_request(request_id)
);

CREATE POLICY approval_steps_update ON app.approval_steps FOR UPDATE USING (
 internal.can_manage_approval_request(request_id)
 OR internal.is_active_approval_signer(request_id)
) WITH CHECK (
 internal.can_manage_approval_request(request_id)
 OR internal.is_approval_signer(request_id)
);

ALTER TABLE app.approval_templates ENABLE ROW LEVEL SECURITY;

CREATE POLICY approval_templates_read ON app.approval_templates FOR SELECT USING (
 internal.is_internal_active_user()
 AND (
  internal.has_role('system_admin')
  OR internal.has_module_access(module_key, 'viewer')
 )
);

CREATE POLICY approval_templates_insert ON app.approval_templates FOR INSERT WITH CHECK (
 internal.is_internal_active_user()
 AND created_by = internal.actor()
 AND (
  internal.has_role('system_admin')
  OR internal.has_module_access(module_key, 'supervisor')
 )
);

CREATE POLICY approval_templates_update ON app.approval_templates FOR UPDATE USING (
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

-- 5. Grants (strictly NO DELETE grant for masajid_runtime)
GRANT SELECT, INSERT, UPDATE ON app.approval_requests TO masajid_runtime;
GRANT SELECT, INSERT, UPDATE ON app.approval_steps TO masajid_runtime;
GRANT SELECT, INSERT, UPDATE ON app.approval_templates TO masajid_runtime;
GRANT EXECUTE ON FUNCTION internal.is_internal_active_user() TO masajid_runtime;
GRANT EXECUTE ON FUNCTION internal.is_approval_signer(uuid) TO masajid_runtime;
GRANT EXECUTE ON FUNCTION internal.is_active_approval_signer(uuid) TO masajid_runtime;
GRANT EXECUTE ON FUNCTION internal.can_read_approval_request(uuid) TO masajid_runtime;
GRANT EXECUTE ON FUNCTION internal.can_manage_approval_request(uuid) TO masajid_runtime;
GRANT EXECUTE ON FUNCTION internal.list_approval_signers() TO masajid_runtime;
GRANT EXECUTE ON FUNCTION internal.verify_approval_code(text) TO masajid_runtime;
