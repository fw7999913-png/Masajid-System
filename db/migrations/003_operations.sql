SET LOCAL ROLE masajid_owner;
CREATE FUNCTION app.create_user(display_name text, roles text[]) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE uid uuid;
BEGIN
 IF NOT internal.has_role('system_admin') THEN RAISE EXCEPTION 'Administrator required' USING ERRCODE='42501'; END IF;
 IF cardinality(roles)=0 OR roles IS NULL THEN RAISE EXCEPTION 'Role required' USING ERRCODE='23514'; END IF;
 INSERT INTO app.users(display_name) VALUES(display_name) RETURNING id INTO uid;
 INSERT INTO app.user_roles SELECT uid,r FROM (SELECT DISTINCT unnest(roles) r) s;
 IF 'supervisor'=ANY(roles) THEN INSERT INTO app.workspaces(owner_id) VALUES(uid); END IF;
 RETURN uid;
END $$;
CREATE FUNCTION app.create_project(title text, project_kind text, mosque_ids uuid[], manager_ids uuid[]) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE pid uuid; mid uuid;
BEGIN
 IF NOT internal.has_role('supervisor') THEN RAISE EXCEPTION 'Supervisor required' USING ERRCODE='42501'; END IF;
 IF manager_ids IS NULL OR mosque_ids IS NULL OR cardinality(mosque_ids)=0 OR NOT coalesce(internal.actor()=ANY(manager_ids),false) THEN RAISE EXCEPTION 'Creator and mosque file required' USING ERRCODE='23514'; END IF;
 IF cardinality(manager_ids)<>(SELECT count(DISTINCT m) FROM unnest(manager_ids) m) OR cardinality(mosque_ids)<>(SELECT count(DISTINCT m) FROM unnest(mosque_ids) m) THEN RAISE EXCEPTION 'Duplicate participant or link' USING ERRCODE='23505'; END IF;
 IF (project_kind='independent' AND cardinality(manager_ids)<>1) OR (project_kind='shared' AND cardinality(manager_ids)<2) THEN RAISE EXCEPTION 'Invalid project supervision' USING ERRCODE='23514'; END IF;
 FOREACH mid IN ARRAY manager_ids LOOP
  IF NOT EXISTS(SELECT 1 FROM app.users u JOIN app.user_roles r ON r.user_id=u.id WHERE u.id=mid AND u.active AND r.role='supervisor') THEN RAISE EXCEPTION 'Active supervisor required' USING ERRCODE='23514'; END IF;
  IF NOT EXISTS(SELECT 1 FROM app.mosque_files mf JOIN app.workspaces w ON w.id=mf.workspace_id WHERE mf.id=ANY(mosque_ids) AND w.owner_id=mid) THEN RAISE EXCEPTION 'Each supervisor needs their own mosque file link' USING ERRCODE='23514'; END IF;
 END LOOP;
 IF EXISTS(SELECT 1 FROM unnest(mosque_ids) m WHERE NOT EXISTS(SELECT 1 FROM app.mosque_files mf JOIN app.workspaces w ON w.id=mf.workspace_id WHERE mf.id=m AND w.owner_id=ANY(manager_ids))) THEN RAISE EXCEPTION 'Invalid mosque link' USING ERRCODE='23514'; END IF;
 INSERT INTO app.projects(name,kind,primary_supervisor_id) VALUES(title,project_kind,internal.actor()) RETURNING id INTO pid;
 INSERT INTO app.project_memberships(project_id,user_id,role) SELECT pid,m,'responsible' FROM unnest(manager_ids) m;
 INSERT INTO app.project_mosque_links SELECT pid,m FROM unnest(mosque_ids) m;
 RETURN pid;
END $$;
CREATE FUNCTION app.assign_member(p uuid, member_id uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 PERFORM 1 FROM app.projects WHERE id=p FOR UPDATE;
 IF NOT internal.manages(p) THEN RAISE EXCEPTION 'Responsible supervisor required' USING ERRCODE='42501'; END IF;
 IF NOT EXISTS(SELECT 1 FROM app.users WHERE id=member_id AND active) THEN RAISE EXCEPTION 'Active user required' USING ERRCODE='23514'; END IF;
 INSERT INTO app.project_memberships(project_id,user_id,role) VALUES(p,member_id,'member');
END $$;
CREATE FUNCTION app.transfer_project(p uuid, target_id uuid, transfer_reason text, target_mosque_id uuid, convert_to_shared boolean DEFAULT false) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE previous uuid; k text;
BEGIN
 IF NOT internal.has_role('system_admin') THEN RAISE EXCEPTION 'Administrator required' USING ERRCODE='42501'; END IF;
 SELECT primary_supervisor_id,kind INTO previous,k FROM app.projects WHERE id=p FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Project not found' USING ERRCODE='P0002'; END IF;
 IF previous=target_id THEN RAISE EXCEPTION 'Different target required' USING ERRCODE='23514'; END IF;
 IF NOT EXISTS(SELECT 1 FROM app.users u JOIN app.user_roles r ON r.user_id=u.id WHERE u.id=target_id AND u.active AND r.role='supervisor') THEN RAISE EXCEPTION 'Active supervisor required' USING ERRCODE='23514'; END IF;
 IF NOT EXISTS(SELECT 1 FROM app.mosque_files mf JOIN app.workspaces w ON w.id=mf.workspace_id WHERE mf.id=target_mosque_id AND w.owner_id=target_id) THEN RAISE EXCEPTION 'Target supervisor mosque file required' USING ERRCODE='23514'; END IF;
 IF k='independent' AND convert_to_shared IS DISTINCT FROM true THEN RAISE EXCEPTION 'Explicit shared conversion required to retain previous supervisor' USING ERRCODE='23514'; END IF;
 INSERT INTO app.project_memberships(project_id,user_id,role) VALUES(p,target_id,'responsible')
 ON CONFLICT(project_id,user_id) WHERE ended_at IS NULL DO UPDATE SET role='responsible';
 INSERT INTO app.project_mosque_links(project_id,mosque_file_id) VALUES(p,target_mosque_id) ON CONFLICT DO NOTHING;
 UPDATE app.projects SET primary_supervisor_id=target_id,kind=CASE WHEN k='independent' THEN 'shared' ELSE k END WHERE id=p;
 INSERT INTO app.project_transfers(project_id,from_user_id,to_user_id,reason,performed_by) VALUES(p,previous,target_id,transfer_reason,internal.actor());
END $$;
CREATE FUNCTION app.end_assignment(p uuid, target_id uuid, reason text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF NOT internal.has_role('system_admin') THEN RAISE EXCEPTION 'Administrator required' USING ERRCODE='42501'; END IF;
 PERFORM 1 FROM app.projects WHERE id=p FOR UPDATE;
 IF length(btrim(reason)) NOT BETWEEN 1 AND 1000 OR reason IS NULL THEN RAISE EXCEPTION 'Reason required' USING ERRCODE='23514'; END IF;
 IF EXISTS(SELECT 1 FROM app.projects WHERE id=p AND primary_supervisor_id=target_id) THEN RAISE EXCEPTION 'Transfer primary responsibility first' USING ERRCODE='23514'; END IF;
 UPDATE app.project_memberships SET ended_at=clock_timestamp() WHERE project_id=p AND user_id=target_id AND ended_at IS NULL;
 IF NOT FOUND THEN RAISE EXCEPTION 'Active assignment not found' USING ERRCODE='P0002'; END IF;
 INSERT INTO app.audit_events(table_name,record_id,operation,actor_id,project_id,after_data) VALUES('project_memberships',target_id::text,'END_ASSIGNMENT',internal.actor(),p,jsonb_build_object('reason',reason));
END $$;
CREATE FUNCTION app.approve_lesson(v uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE author uuid;
BEGIN
 IF NOT internal.has_role('lesson_approver') THEN RAISE EXCEPTION 'Approver required' USING ERRCODE='42501'; END IF;
 SELECT l.created_by INTO author FROM app.lesson_versions lv JOIN app.lessons l ON l.id=lv.lesson_id WHERE lv.id=v FOR UPDATE OF lv;
 IF NOT FOUND THEN RAISE EXCEPTION 'Version not found' USING ERRCODE='P0002'; END IF;
 IF author=internal.actor() THEN RAISE EXCEPTION 'Independent approver required' USING ERRCODE='42501'; END IF;
 INSERT INTO app.lesson_approvals(version_id,approved_by) VALUES(v,internal.actor());
END $$;
CREATE FUNCTION app.revoke_lesson(v uuid, reason text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF NOT internal.has_role('lesson_approver') THEN RAISE EXCEPTION 'Approver required' USING ERRCODE='42501'; END IF;
 UPDATE app.lesson_approvals SET revoked_at=clock_timestamp(),revoke_reason=reason WHERE version_id=v AND revoked_at IS NULL;
 IF NOT FOUND THEN RAISE EXCEPTION 'Published version not found' USING ERRCODE='P0002'; END IF;
END $$;
GRANT EXECUTE ON FUNCTION app.create_user(text,text[]),app.create_project(text,text,uuid[],uuid[]),app.assign_member(uuid,uuid),app.transfer_project(uuid,uuid,text,uuid,boolean),app.end_assignment(uuid,uuid,text),app.approve_lesson(uuid),app.revoke_lesson(uuid,text) TO masajid_runtime;
CREATE VIEW app.measurement_results WITH (security_invoker=true) AS
 SELECT m.*, CASE method WHEN 'length' THEN length WHEN 'area' THEN length*width WHEN 'volume' THEN length*width*height WHEN 'count' THEN item_count END AS computed_quantity FROM app.measurements m;
CREATE VIEW app.resolved_quantities WITH (security_invoker=true) AS
 SELECT q.*,coalesce(q.quantity,m.computed_quantity) AS resolved_quantity FROM app.quantity_items q LEFT JOIN app.measurement_results m ON m.project_id=q.project_id AND m.id=q.measurement_id;
CREATE VIEW app.cost_item_amounts WITH (security_invoker=true) AS
 SELECT c.*,q.resolved_quantity,c.unit_price*q.resolved_quantity AS amount FROM app.cost_items c JOIN app.resolved_quantities q ON q.project_id=c.project_id AND q.id=c.quantity_id;
CREATE VIEW app.project_cost_totals WITH (security_invoker=true) AS
 SELECT project_id,currency,kind,count(*) AS item_count,count(*) FILTER(WHERE amount IS NULL) AS unknown_count,
 sum(amount) AS known_subtotal,CASE WHEN count(*) FILTER(WHERE amount IS NULL)=0 THEN sum(amount) END AS total
 FROM app.cost_item_amounts GROUP BY project_id,currency,kind;
GRANT SELECT ON app.measurement_results,app.resolved_quantities,app.cost_item_amounts,app.project_cost_totals TO masajid_runtime;
