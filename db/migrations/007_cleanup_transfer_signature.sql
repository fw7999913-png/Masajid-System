SET LOCAL ROLE masajid_owner;
-- Replace the legacy 5-argument transfer_project signature (unused convert_to_shared
-- default) with a clean 4-argument signature. Existing project_mosque_links rows
-- remain untouched on transfer to preserve historical links.
REVOKE EXECUTE ON FUNCTION app.transfer_project(uuid,uuid,text,uuid,boolean) FROM masajid_runtime, PUBLIC;
DROP FUNCTION app.transfer_project(uuid,uuid,text,uuid,boolean);
CREATE FUNCTION app.transfer_project(p uuid, target_id uuid, transfer_reason text, target_mosque_id uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE previous uuid;
BEGIN
 IF NOT internal.has_role('system_admin') THEN RAISE EXCEPTION 'Administrator required' USING ERRCODE='42501'; END IF;
 SELECT primary_supervisor_id INTO previous FROM app.projects WHERE id=p FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Project not found' USING ERRCODE='P0002'; END IF;
 IF previous=target_id THEN RAISE EXCEPTION 'Different target required' USING ERRCODE='23514'; END IF;
 IF NOT EXISTS(SELECT 1 FROM app.users u JOIN app.user_roles r ON r.user_id=u.id WHERE u.id=target_id AND u.active AND r.role='supervisor') THEN RAISE EXCEPTION 'Active supervisor required' USING ERRCODE='23514'; END IF;
 IF NOT EXISTS(SELECT 1 FROM app.mosque_files mf JOIN app.workspaces w ON w.id=mf.workspace_id WHERE mf.id=target_mosque_id AND w.owner_id=target_id) THEN RAISE EXCEPTION 'Target supervisor mosque file required' USING ERRCODE='23514'; END IF;
 INSERT INTO app.project_memberships(project_id,user_id,role) VALUES(p,target_id,'responsible') ON CONFLICT(project_id,user_id) WHERE ended_at IS NULL DO UPDATE SET role='responsible';
 INSERT INTO app.project_mosque_links VALUES(p,target_mosque_id) ON CONFLICT DO NOTHING;
 UPDATE app.projects SET primary_supervisor_id=target_id WHERE id=p;
 UPDATE app.project_memberships SET ended_at=clock_timestamp() WHERE project_id=p AND user_id=previous AND role='responsible' AND ended_at IS NULL;
 INSERT INTO app.project_transfers(project_id,from_user_id,to_user_id,reason,performed_by) VALUES(p,previous,target_id,transfer_reason,internal.actor());
END $$;
GRANT EXECUTE ON FUNCTION app.transfer_project(uuid,uuid,text,uuid) TO masajid_runtime;
