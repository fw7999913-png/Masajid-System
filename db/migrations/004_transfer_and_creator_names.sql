SET LOCAL ROLE masajid_owner;
-- Existing names are backfilled from the current account; past names cannot be recovered.
CREATE FUNCTION internal.creator_snapshot() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE captured text;
BEGIN
 IF TG_OP='INSERT' THEN
  SELECT display_name INTO captured FROM app.users WHERE id=NEW.created_by;
  IF captured IS NULL THEN RAISE EXCEPTION 'Creator not found' USING ERRCODE='23503'; END IF;
  NEW:=jsonb_populate_record(NEW,jsonb_build_object('created_by_name',captured));
 ELSIF NEW.created_by_name IS DISTINCT FROM OLD.created_by_name THEN
  RAISE EXCEPTION 'Creator name snapshot is immutable' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['mosque_files','projects','visits','observations','attachments','measurements','quantity_items','cost_items','tasks','lessons','lesson_versions','form_templates','form_versions','form_submissions'] LOOP
  EXECUTE format('ALTER TABLE app.%I ADD COLUMN created_by_name text',t);
  EXECUTE format('UPDATE app.%I AS record SET created_by_name=u.display_name FROM app.users u WHERE u.id=record.created_by',t);
  EXECUTE format('ALTER TABLE app.%I ALTER COLUMN created_by_name SET NOT NULL',t);
  EXECUTE format('CREATE TRIGGER creator_snapshot BEFORE INSERT OR UPDATE ON app.%I FOR EACH ROW EXECUTE FUNCTION internal.creator_snapshot()',t);
 END LOOP;
END $$;
-- Addition of a co-supervisor preserves all existing memberships and the primary supervisor.
CREATE FUNCTION app.add_co_supervisor(p uuid, target_id uuid, target_mosque_id uuid, convert_to_shared boolean DEFAULT false) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE k text;
BEGIN
 SELECT kind INTO k FROM app.projects WHERE id=p FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Project not found' USING ERRCODE='P0002'; END IF;
 IF NOT internal.manages(p) THEN RAISE EXCEPTION 'Responsible supervisor required' USING ERRCODE='42501'; END IF;
 IF NOT EXISTS(SELECT 1 FROM app.users u JOIN app.user_roles r ON r.user_id=u.id WHERE u.id=target_id AND u.active AND r.role='supervisor') THEN RAISE EXCEPTION 'Active supervisor required' USING ERRCODE='23514'; END IF;
 IF NOT EXISTS(SELECT 1 FROM app.mosque_files mf JOIN app.workspaces w ON w.id=mf.workspace_id WHERE mf.id=target_mosque_id AND w.owner_id=target_id) THEN RAISE EXCEPTION 'Target supervisor mosque file required' USING ERRCODE='23514'; END IF;
 IF k='independent' AND convert_to_shared IS DISTINCT FROM true THEN RAISE EXCEPTION 'Explicit shared conversion required' USING ERRCODE='23514'; END IF;
 INSERT INTO app.project_memberships(project_id,user_id,role) VALUES(p,target_id,'responsible')
 ON CONFLICT(project_id,user_id) WHERE ended_at IS NULL DO UPDATE SET role='responsible';
 INSERT INTO app.project_mosque_links VALUES(p,target_mosque_id) ON CONFLICT DO NOTHING;
 IF k='independent' THEN UPDATE app.projects SET kind='shared' WHERE id=p; END IF;
END $$;
GRANT EXECUTE ON FUNCTION app.add_co_supervisor(uuid,uuid,uuid,boolean) TO masajid_runtime;
-- A transfer ends the prior responsible assignment; other independent grants are not altered.
CREATE OR REPLACE FUNCTION app.transfer_project(p uuid, target_id uuid, transfer_reason text, target_mosque_id uuid, convert_to_shared boolean DEFAULT false) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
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
