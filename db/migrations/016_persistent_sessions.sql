-- Migration 016: Persistent 90-day sessions with silent sliding expiration renewal.
-- Append-only migration: zero changes to 001-015, zero DELETE grants to masajid_runtime.
-- Sessions default to 90 days (7,776,000 seconds) and silently renew on active use
-- once more than 24 hours have elapsed since the previous renewal (or < 89 days remain).
-- Sessions still terminate immediately upon manual logout, password change/reset, or admin deactivation.
SET LOCAL ROLE masajid_owner;

ALTER TABLE internal.sessions
 ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now(),
 ADD COLUMN IF NOT EXISTS last_renewed_at timestamptz NOT NULL DEFAULT now();

CREATE OR REPLACE FUNCTION internal.open_session_v2(
 uid uuid,
 verified_hash text,
 digest bytea,
 account_bucket text,
 ttl_seconds integer DEFAULT 7776000
) RETURNS boolean
 LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
 v_ttl integer := greatest(60, least(31536000, coalesce(ttl_seconds, 7776000)));
 v_now timestamptz := now();
BEGIN
 PERFORM 1
 FROM internal.local_credentials c
 JOIN app.users u ON u.id = c.user_id
 WHERE c.user_id = uid
   AND c.password_hash = verified_hash
   AND u.active
 FOR UPDATE OF c;
 IF NOT FOUND THEN
  RETURN false;
 END IF;

 DELETE FROM internal.sessions WHERE expires_at <= v_now;
 UPDATE internal.login_limits
  SET attempts = greatest(0, attempts - 1)
  WHERE bucket = account_bucket;

 INSERT INTO internal.sessions(token_hash, user_id, expires_at, created_at, last_renewed_at)
 VALUES (digest, uid, v_now + make_interval(secs => v_ttl), v_now, v_now);

 RETURN true;
END $$;

CREATE OR REPLACE FUNCTION internal.session_user_v3(
 digest bytea,
 ttl_seconds integer DEFAULT 7776000,
 renew_threshold_seconds integer DEFAULT 86400
) RETURNS TABLE(
 id uuid,
 name text,
 roles text[],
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
 v_expires timestamptz;
 v_last_renewed timestamptz;
 v_should_renew boolean := false;
 v_new_expires timestamptz;
BEGIN
 SELECT
  u.id,
  u.display_name,
  coalesce((SELECT array_agg(r.role ORDER BY r.role) FROM app.user_roles r WHERE r.user_id = u.id), ARRAY[]::text[]),
  s.expires_at,
  coalesce(s.last_renewed_at, s.created_at, v_now)
 INTO v_uid, v_name, v_roles, v_expires, v_last_renewed
 FROM internal.sessions s
 JOIN app.users u ON u.id = s.user_id
 WHERE s.token_hash = digest
   AND s.expires_at > v_now
   AND u.active
   AND EXISTS(SELECT 1 FROM app.user_roles r WHERE r.user_id = u.id);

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
  RETURN QUERY SELECT v_uid, v_name, v_roles, true, v_new_expires;
 ELSE
  RETURN QUERY SELECT v_uid, v_name, v_roles, false, v_expires;
 END IF;
END $$;

GRANT EXECUTE ON FUNCTION
 internal.open_session_v2(uuid, text, bytea, text, integer),
 internal.session_user_v3(bytea, integer, integer)
TO masajid_runtime;
