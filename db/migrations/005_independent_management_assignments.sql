SET LOCAL ROLE masajid_owner;
-- A distinct, audited authorization survives transfer until explicitly revoked.
CREATE TABLE app.project_management_assignments (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), project_id uuid NOT NULL REFERENCES app.projects(id),
 user_id uuid NOT NULL REFERENCES app.users(id), granted_by uuid NOT NULL REFERENCES app.users(id),
 reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 1 AND 1000),
 granted_at timestamptz NOT NULL DEFAULT clock_timestamp(), revoked_at timestamptz,
 revoked_by uuid REFERENCES app.users(id), revoke_reason text,
 CHECK((revoked_at IS NULL AND revoked_by IS NULL AND revoke_reason IS NULL) OR
       (revoked_at IS NOT NULL AND revoked_by IS NOT NULL AND length(btrim(revoke_reason)) BETWEEN 1 AND 1000))
);
CREATE UNIQUE INDEX one_active_management_assignment ON app.project_management_assignments(project_id,user_id) WHERE revoked_at IS NULL;
CREATE INDEX management_assignment_lookup ON app.project_management_assignments(user_id,project_id) WHERE revoked_at IS NULL;
ALTER TABLE app.project_management_assignments ENABLE ROW LEVEL SECURITY;
CREATE OR REPLACE FUNCTION internal.manages(p uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT internal.active_user() AND (
 EXISTS(SELECT 1 FROM app.project_memberships WHERE project_id=p AND user_id=internal.actor() AND role='responsible' AND ended_at IS NULL AND starts_at<=now())
 OR (internal.has_role('supervisor') AND EXISTS(SELECT 1 FROM app.project_management_assignments WHERE project_id=p AND user_id=internal.actor() AND revoked_at IS NULL)))
$$;
CREATE OR REPLACE FUNCTION internal.member_of(p uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT internal.active_user() AND (EXISTS(SELECT 1 FROM app.project_memberships WHERE project_id=p AND user_id=internal.actor() AND ended_at IS NULL AND starts_at<=now()) OR internal.manages(p))
$$;
CREATE POLICY read_management_assignments ON app.project_management_assignments FOR SELECT USING(internal.active_user() AND (internal.has_role('system_admin') OR internal.manages(project_id) OR user_id=internal.actor()));
GRANT SELECT ON app.project_management_assignments TO masajid_runtime;
CREATE TRIGGER audit_change AFTER INSERT OR UPDATE ON app.project_management_assignments FOR EACH ROW EXECUTE FUNCTION internal.audit_change();
CREATE FUNCTION app.grant_project_management(p uuid, target uuid, grant_reason text) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE assignment_id uuid;
BEGIN
 IF NOT internal.has_role('system_admin') THEN RAISE EXCEPTION 'Administrator required' USING ERRCODE='42501'; END IF;
 PERFORM 1 FROM app.projects WHERE id=p FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Project not found' USING ERRCODE='P0002'; END IF;
 IF NOT EXISTS(SELECT 1 FROM app.users u JOIN app.user_roles r ON r.user_id=u.id WHERE u.id=target AND u.active AND r.role='supervisor') THEN RAISE EXCEPTION 'Active supervisor required' USING ERRCODE='23514'; END IF;
 INSERT INTO app.project_management_assignments(project_id,user_id,granted_by,reason) VALUES(p,target,internal.actor(),grant_reason) RETURNING id INTO assignment_id;
 RETURN assignment_id;
END $$;
CREATE FUNCTION app.revoke_project_management(assignment_id uuid, p_reason text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF NOT internal.has_role('system_admin') THEN RAISE EXCEPTION 'Administrator required' USING ERRCODE='42501'; END IF;
 IF p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 1 AND 1000 THEN RAISE EXCEPTION 'Reason required' USING ERRCODE='23514'; END IF;
 UPDATE app.project_management_assignments SET revoked_at=clock_timestamp(),revoked_by=internal.actor(),revoke_reason=p_reason WHERE id=assignment_id AND revoked_at IS NULL;
 IF NOT FOUND THEN RAISE EXCEPTION 'Active assignment not found' USING ERRCODE='P0002'; END IF;
END $$;
GRANT EXECUTE ON FUNCTION app.grant_project_management(uuid,uuid,text),app.revoke_project_management(uuid,text) TO masajid_runtime;
