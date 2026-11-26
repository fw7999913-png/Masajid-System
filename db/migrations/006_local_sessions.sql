-- Credentials and bearer-token digests are outside the project schema and its audit logs.
SET LOCAL ROLE masajid_owner;
CREATE TABLE internal.local_credentials (
 user_id uuid PRIMARY KEY REFERENCES app.users(id),
 login text UNIQUE NOT NULL CHECK (login ~ '^[a-z0-9][a-z0-9._-]{2,63}$'),
 password_hash text NOT NULL
);
CREATE TABLE internal.sessions (
 token_hash bytea PRIMARY KEY CHECK (octet_length(token_hash)=32),
 user_id uuid NOT NULL REFERENCES internal.local_credentials(user_id),
 expires_at timestamptz NOT NULL
);
CREATE INDEX ON internal.sessions(expires_at);
CREATE INDEX ON internal.sessions(user_id);
CREATE TABLE internal.login_limits (
 bucket text PRIMARY KEY, attempts integer NOT NULL, expires_at timestamptz NOT NULL
);
CREATE INDEX ON internal.login_limits(expires_at);

CREATE FUNCTION internal.take_login_attempt(k text, max_attempts integer) RETURNS boolean
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE count_used integer;
BEGIN
 DELETE FROM internal.login_limits WHERE expires_at <= now();
 INSERT INTO internal.login_limits AS b VALUES(k,1,now()+interval '15 minutes')
 ON CONFLICT(bucket) DO UPDATE SET attempts=b.attempts+1 WHERE b.attempts<max_attempts
 RETURNING attempts INTO count_used;
 RETURN count_used IS NOT NULL;
END $$;

CREATE FUNCTION internal.login_credential(login_name text)
 RETURNS TABLE(user_id uuid, password_hash text) LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT c.user_id,c.password_hash FROM internal.local_credentials c
 JOIN app.users u ON u.id=c.user_id JOIN app.user_roles r ON r.user_id=u.id AND r.role='supervisor'
 WHERE c.login=login_name AND u.active
$$;
-- Check the verified hash again under a lock to serialize issuance with password rotation.
CREATE FUNCTION internal.open_session(uid uuid, verified_hash text, digest bytea, account_bucket text) RETURNS boolean
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 PERFORM 1 FROM internal.local_credentials WHERE user_id=uid AND password_hash=verified_hash FOR UPDATE;
 IF NOT FOUND THEN RETURN false; END IF;
 DELETE FROM internal.sessions WHERE expires_at<=now();
 UPDATE internal.login_limits SET attempts=greatest(0,attempts-1) WHERE bucket=account_bucket;
 INSERT INTO internal.sessions VALUES(digest,uid,now()+interval '8 hours');
 RETURN true;
END $$;
CREATE FUNCTION internal.session_user(digest bytea) RETURNS TABLE(id uuid,name text)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT u.id,u.display_name FROM internal.sessions s JOIN app.users u ON u.id=s.user_id
 JOIN app.user_roles r ON r.user_id=u.id AND r.role='supervisor'
 WHERE s.token_hash=digest AND s.expires_at>now() AND u.active
$$;
CREATE FUNCTION internal.close_session(digest bytea) RETURNS void
 LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$
 DELETE FROM internal.sessions WHERE token_hash=digest
$$;
GRANT EXECUTE ON FUNCTION internal.take_login_attempt(text,integer),internal.login_credential(text),
 internal.open_session(uuid,text,bytea,text),internal.session_user(bytea),internal.close_session(bytea) TO masajid_runtime;

-- The creation form needs only selectable files, their owners and labels.
CREATE FUNCTION app.project_file_choices()
 RETURNS TABLE(id uuid, name text, "ownerId" uuid, "ownerName" text)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT f.id,f.name,u.id,u.display_name FROM app.mosque_files f
 JOIN app.workspaces w ON w.id=f.workspace_id JOIN app.users u ON u.id=w.owner_id
 JOIN app.user_roles r ON r.user_id=u.id AND r.role='supervisor'
 WHERE u.active AND internal.has_role('supervisor') ORDER BY u.display_name,u.id,f.name,f.id
$$;
GRANT EXECUTE ON FUNCTION app.project_file_choices() TO masajid_runtime;
