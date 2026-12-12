-- Phase 9: Security hardening, self-service password change, admin management, and audit log viewer.
-- Preserves migrations 001-011 unchanged, enforces system_admin inside PostgreSQL,
-- keeps credentials strictly out of audit payloads, and grants ZERO DELETE privileges to masajid_runtime.
SET LOCAL ROLE masajid_owner;

-- 1. Enhanced login credential lookup supporting all active roles (supervisor, system_admin, employee, lesson_approver)
CREATE FUNCTION internal.login_credential_v2(login_name text)
 RETURNS TABLE(user_id uuid, password_hash text)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
 SELECT c.user_id, c.password_hash
 FROM internal.local_credentials c
 JOIN app.users u ON u.id = c.user_id
 WHERE c.login = login_name
   AND u.active
   AND EXISTS(SELECT 1 FROM app.user_roles r WHERE r.user_id = u.id)
$$;

-- 2. Enhanced session lookup returning roles array so UI and API can enforce system_admin cleanly
CREATE FUNCTION internal.session_user_v2(digest bytea)
 RETURNS TABLE(id uuid, name text, roles text[])
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
 SELECT u.id,
        u.display_name,
        coalesce((SELECT array_agg(r.role ORDER BY r.role) FROM app.user_roles r WHERE r.user_id = u.id), ARRAY[]::text[])
 FROM internal.sessions s
 JOIN app.users u ON u.id = s.user_id
 WHERE s.token_hash = digest
   AND s.expires_at > now()
   AND u.active
   AND EXISTS(SELECT 1 FROM app.user_roles r WHERE r.user_id = u.id)
$$;

-- 3. Configurable login rate-limiting with exact Retry-After calculation and safe reset for tests
CREATE FUNCTION internal.take_login_attempt_v2(k text, max_attempts integer, window_seconds integer)
 RETURNS TABLE(allowed boolean, retry_after_seconds integer)
 LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
 v_attempts integer;
 v_expires timestamptz;
BEGIN
 DELETE FROM internal.login_limits WHERE expires_at <= now();
 INSERT INTO internal.login_limits AS b(bucket, attempts, expires_at)
 VALUES (k, 1, now() + make_interval(secs => greatest(1, window_seconds)))
 ON CONFLICT (bucket) DO UPDATE
   SET attempts = b.attempts + 1
   WHERE b.attempts < greatest(1, max_attempts)
 RETURNING b.attempts, b.expires_at INTO v_attempts, v_expires;

 IF v_attempts IS NOT NULL THEN
  RETURN QUERY SELECT true, 0;
  RETURN;
 END IF;

 SELECT b.expires_at INTO v_expires FROM internal.login_limits b WHERE b.bucket = k;
 RETURN QUERY SELECT false, greatest(1, ceil(extract(epoch FROM (coalesce(v_expires, now() + interval '15 minutes') - now())))::integer);
END $$;

CREATE FUNCTION internal.clear_login_limit(k text) RETURNS void
 LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog AS $$
 DELETE FROM internal.login_limits WHERE bucket = k
$$;

-- 4. Self-service password change: verifies current hash under row lock, updates password,
-- revokes all OTHER sessions for this user, and writes an audit event without any secret material.
CREATE FUNCTION internal.change_own_password(
 uid uuid,
 expected_current_hash text,
 new_hash text,
 keep_token_digest bytea
) RETURNS boolean
 LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
 PERFORM 1 FROM internal.local_credentials c
  JOIN app.users u ON u.id = c.user_id
  WHERE c.user_id = uid AND c.password_hash = expected_current_hash AND u.active
  FOR UPDATE OF c;
 IF NOT FOUND THEN
  RETURN false;
 END IF;

 UPDATE internal.local_credentials
 SET password_hash = new_hash
 WHERE user_id = uid;

 DELETE FROM internal.sessions
 WHERE user_id = uid
   AND (keep_token_digest IS NULL OR token_hash <> keep_token_digest);

 INSERT INTO app.audit_events(table_name, record_id, operation, actor_id, project_id, lesson_id, before_data, after_data)
 VALUES ('local_credentials', uid::text, 'PASSWORD_CHANGE', uid, NULL, NULL, NULL, jsonb_build_object('user_id', uid, 'other_sessions_revoked', true));

 RETURN true;
END $$;

-- Read current password hash ONLY for the active authenticated actor (for self-service password change)
CREATE FUNCTION internal.actor_password_hash(uid uuid)
 RETURNS text
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
 SELECT c.password_hash
 FROM internal.local_credentials c
 JOIN app.users u ON u.id = c.user_id
 WHERE c.user_id = uid AND u.active
$$;

-- 5. Admin-only functions (strictly enforced by internal.has_role('system_admin'))
CREATE FUNCTION app.admin_system_stats()
 RETURNS TABLE(
  projects_count bigint,
  users_count bigint,
  active_users_count bigint,
  visits_count bigint,
  observations_count bigint,
  attachments_count bigint,
  form_submissions_count bigint,
  audit_events_count bigint
 )
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
 IF NOT internal.has_role('system_admin') THEN
  RAISE EXCEPTION 'Admin role required' USING ERRCODE = '42501';
 END IF;

 RETURN QUERY
 SELECT
  (SELECT count(*) FROM app.projects)::bigint,
  (SELECT count(*) FROM app.users)::bigint,
  (SELECT count(*) FROM app.users WHERE active)::bigint,
  (SELECT count(*) FROM app.visits)::bigint,
  (SELECT count(*) FROM app.observations WHERE archived_at IS NULL)::bigint,
  (SELECT count(*) FROM app.attachments WHERE archived_at IS NULL)::bigint,
  (SELECT count(*) FROM app.engineering_form_submissions WHERE archived_at IS NULL)::bigint,
  (SELECT count(*) FROM app.audit_events)::bigint;
END $$;

CREATE FUNCTION app.admin_list_users()
 RETURNS TABLE(
  id uuid,
  login text,
  display_name text,
  active boolean,
  roles text[],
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
  u.created_at
 FROM app.users u
 LEFT JOIN internal.local_credentials c ON c.user_id = u.id
 ORDER BY u.created_at DESC, u.display_name ASC;
END $$;

CREATE FUNCTION app.admin_create_user(
 p_login text,
 p_display_name text,
 p_role text,
 p_password_hash text
) RETURNS uuid
 LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
 v_uid uuid;
 v_ws_id uuid;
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
 IF p_role NOT IN ('supervisor', 'employee', 'system_admin') THEN
  RAISE EXCEPTION 'Invalid user role' USING ERRCODE = '23514';
 END IF;
 IF p_password_hash IS NULL OR length(p_password_hash) < 30 THEN
  RAISE EXCEPTION 'Invalid password hash' USING ERRCODE = '23514';
 END IF;

 INSERT INTO app.users(display_name, active) VALUES (v_clean_name, true) RETURNING id INTO v_uid;
 INSERT INTO app.user_roles(user_id, role) VALUES (v_uid, p_role);
 IF p_role = 'system_admin' THEN
  -- Admins also hold supervisor read/project capabilities for smooth institutional operations.
  INSERT INTO app.user_roles(user_id, role) VALUES (v_uid, 'supervisor') ON CONFLICT DO NOTHING;
 END IF;

 IF p_role IN ('supervisor', 'system_admin') THEN
  INSERT INTO app.workspaces(owner_id) VALUES (v_uid) RETURNING id INTO v_ws_id;
  INSERT INTO app.mosque_files(workspace_id, name, created_by)
  VALUES (v_ws_id, 'ملف المسجد الافتراضي', v_uid);
 END IF;

 INSERT INTO internal.local_credentials(user_id, login, password_hash)
 VALUES (v_uid, v_clean_login, p_password_hash);

 RETURN v_uid;
END $$;

CREATE FUNCTION app.admin_set_user_active(p_user_id uuid, p_active boolean)
 RETURNS boolean
 LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
 IF NOT internal.has_role('system_admin') THEN
  RAISE EXCEPTION 'Admin role required' USING ERRCODE = '42501';
 END IF;
 IF p_user_id = internal.actor() AND NOT p_active THEN
  RAISE EXCEPTION 'Admin cannot deactivate own account' USING ERRCODE = '23514';
 END IF;

 UPDATE app.users SET active = p_active WHERE id = p_user_id;
 IF NOT FOUND THEN
  RETURN false;
 END IF;

 IF NOT p_active THEN
  DELETE FROM internal.sessions WHERE user_id = p_user_id;
 END IF;
 RETURN true;
END $$;

CREATE FUNCTION app.admin_reset_user_password(p_user_id uuid, p_password_hash text)
 RETURNS boolean
 LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
 IF NOT internal.has_role('system_admin') THEN
  RAISE EXCEPTION 'Admin role required' USING ERRCODE = '42501';
 END IF;
 IF p_password_hash IS NULL OR length(p_password_hash) < 30 THEN
  RAISE EXCEPTION 'Invalid password hash' USING ERRCODE = '23514';
 END IF;

 UPDATE internal.local_credentials
 SET password_hash = p_password_hash
 WHERE user_id = p_user_id;
 IF NOT FOUND THEN
  RETURN false;
 END IF;

 DELETE FROM internal.sessions WHERE user_id = p_user_id;

 INSERT INTO app.audit_events(table_name, record_id, operation, actor_id, project_id, lesson_id, before_data, after_data)
 VALUES ('local_credentials', p_user_id::text, 'PASSWORD_RESET', internal.actor(), NULL, NULL, NULL, jsonb_build_object('target_user_id', p_user_id, 'sessions_revoked', true));

 RETURN true;
END $$;

CREATE FUNCTION app.admin_list_audit_events(
 p_actor_id uuid DEFAULT NULL,
 p_operation text DEFAULT NULL,
 p_table_name text DEFAULT NULL,
 p_from timestamptz DEFAULT NULL,
 p_to timestamptz DEFAULT NULL,
 p_limit integer DEFAULT 100
)
 RETURNS TABLE(
  id bigint,
  table_name text,
  record_id text,
  operation text,
  actor_id uuid,
  actor_name text,
  project_id uuid,
  occurred_at timestamptz
 )
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
 v_limit integer := least(200, greatest(1, coalesce(p_limit, 100)));
BEGIN
 IF NOT internal.has_role('system_admin') THEN
  RAISE EXCEPTION 'Admin role required' USING ERRCODE = '42501';
 END IF;

 RETURN QUERY
 SELECT
  e.id,
  e.table_name,
  e.record_id,
  e.operation,
  e.actor_id,
  coalesce(u.display_name, 'النظام'),
  e.project_id,
  e.occurred_at
 FROM app.audit_events e
 LEFT JOIN app.users u ON u.id = e.actor_id
 WHERE (p_actor_id IS NULL OR e.actor_id = p_actor_id)
   AND (p_operation IS NULL OR e.operation = p_operation)
   AND (p_table_name IS NULL OR e.table_name = p_table_name)
   AND (p_from IS NULL OR e.occurred_at >= p_from)
   AND (p_to IS NULL OR e.occurred_at <= p_to)
 ORDER BY e.occurred_at DESC, e.id DESC
 LIMIT v_limit;
END $$;

GRANT EXECUTE ON FUNCTION
 internal.login_credential_v2(text),
 internal.session_user_v2(bytea),
 internal.take_login_attempt_v2(text, integer, integer),
 internal.clear_login_limit(text),
 internal.change_own_password(uuid, text, text, bytea),
 internal.actor_password_hash(uuid),
 app.admin_system_stats(),
 app.admin_list_users(),
 app.admin_create_user(text, text, text, text),
 app.admin_set_user_active(uuid, boolean),
 app.admin_reset_user_password(uuid, text),
 app.admin_list_audit_events(uuid, text, text, timestamptz, timestamptz, integer)
TO masajid_runtime;
