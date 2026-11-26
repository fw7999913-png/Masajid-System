SET LOCAL ROLE masajid_owner;
CREATE FUNCTION internal.active_user() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT EXISTS(SELECT 1 FROM app.users WHERE id=internal.actor() AND active)
$$;
CREATE FUNCTION internal.has_role(wanted text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT internal.active_user() AND EXISTS(SELECT 1 FROM app.user_roles WHERE user_id=internal.actor() AND role=wanted)
$$;
CREATE FUNCTION internal.member_of(p uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT internal.active_user() AND EXISTS(SELECT 1 FROM app.project_memberships WHERE project_id=p AND user_id=internal.actor() AND ended_at IS NULL AND starts_at<=now())
$$;
CREATE FUNCTION internal.manages(p uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT internal.active_user() AND EXISTS(SELECT 1 FROM app.project_memberships WHERE project_id=p AND user_id=internal.actor() AND role='responsible' AND ended_at IS NULL AND starts_at<=now())
$$;
CREATE FUNCTION internal.can_read(p uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT internal.active_user() AND EXISTS(SELECT 1 FROM app.projects WHERE id=p) AND (internal.has_role('supervisor') OR internal.member_of(p))
$$;
CREATE FUNCTION internal.edits_observation(o uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT EXISTS(SELECT 1 FROM app.observations WHERE id=o AND (internal.manages(project_id) OR (created_by=internal.actor() AND internal.member_of(project_id))))
$$;
CREATE FUNCTION internal.owns_lesson(l uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT internal.active_user() AND EXISTS(SELECT 1 FROM app.lessons WHERE id=l AND created_by=internal.actor())
$$;
CREATE FUNCTION internal.published_version(v uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT EXISTS(SELECT 1 FROM app.lesson_approvals WHERE version_id=v AND revoked_at IS NULL)
$$;
CREATE FUNCTION internal.reads_lesson(l uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT internal.active_user() AND (internal.owns_lesson(l) OR internal.has_role('lesson_approver') OR EXISTS(SELECT 1 FROM app.lesson_versions WHERE lesson_id=l AND internal.published_version(id)))
$$;
CREATE FUNCTION internal.version_was_approved(v uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT EXISTS(SELECT 1 FROM app.lesson_approvals WHERE version_id=v)
$$;
CREATE FUNCTION internal.validate_memberships() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE p uuid; k text; n integer;
BEGIN
 IF TG_TABLE_NAME='projects' THEN p:=(coalesce(to_jsonb(NEW),to_jsonb(OLD))->>'id')::uuid; ELSE p:=(coalesce(to_jsonb(NEW),to_jsonb(OLD))->>'project_id')::uuid; END IF;
 SELECT kind INTO k FROM app.projects WHERE id=p;
 IF k IS NULL THEN RETURN NULL; END IF;
 SELECT count(*) INTO n FROM app.project_memberships WHERE project_id=p AND role='responsible' AND ended_at IS NULL;
 IF (k='independent' AND n<>1) OR (k='shared' AND n<1) THEN RAISE EXCEPTION 'Invalid responsible supervisor count' USING ERRCODE='23514'; END IF;
 IF EXISTS(SELECT 1 FROM app.project_memberships m WHERE m.project_id=p AND m.role='responsible' AND m.ended_at IS NULL
  AND NOT EXISTS(SELECT 1 FROM app.user_roles r WHERE r.user_id=m.user_id AND r.role='supervisor')) THEN
  RAISE EXCEPTION 'Responsible member must be a supervisor' USING ERRCODE='23514'; END IF;
 IF NOT EXISTS(SELECT 1 FROM app.project_memberships m JOIN app.projects pr ON pr.id=m.project_id WHERE pr.id=p AND m.user_id=pr.primary_supervisor_id AND m.role='responsible' AND m.ended_at IS NULL) THEN RAISE EXCEPTION 'Primary supervisor must be responsible' USING ERRCODE='23514'; END IF;
 IF NOT EXISTS(SELECT 1 FROM app.project_mosque_links WHERE project_id=p) THEN RAISE EXCEPTION 'Project needs a mosque link' USING ERRCODE='23514'; END IF;
 RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER project_members_valid AFTER INSERT OR UPDATE ON app.projects DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION internal.validate_memberships();
CREATE CONSTRAINT TRIGGER membership_count_valid AFTER INSERT OR UPDATE OR DELETE ON app.project_memberships DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION internal.validate_memberships();
CREATE CONSTRAINT TRIGGER project_link_valid AFTER INSERT OR UPDATE OR DELETE ON app.project_mosque_links DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION internal.validate_memberships();
CREATE FUNCTION internal.protect_record() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE key text;
BEGIN
 IF TG_OP='INSERT' THEN
  IF to_jsonb(NEW) ? 'created_at' THEN NEW:=jsonb_populate_record(NEW,jsonb_build_object('created_at',now())); END IF;
 ELSE
  FOREACH key IN ARRAY ARRAY['id','created_by','created_at','project_id'] || TG_ARGV LOOP
   IF to_jsonb(NEW)->key IS DISTINCT FROM to_jsonb(OLD)->key THEN RAISE EXCEPTION 'Immutable field: %',key USING ERRCODE='23514'; END IF;
  END LOOP;
 END IF;
 IF to_jsonb(NEW) ? 'updated_at' THEN NEW:=jsonb_populate_record(NEW,jsonb_build_object('updated_at',clock_timestamp())); END IF;
 RETURN NEW;
END $$;
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['mosque_files','projects','visits','observations','attachments','measurements','quantity_items','cost_items','tasks','lessons','lesson_versions','form_templates','form_versions','form_submissions'] LOOP
 EXECUTE format('CREATE TRIGGER protect_record BEFORE INSERT OR UPDATE ON app.%I FOR EACH ROW EXECUTE FUNCTION internal.protect_record()',t);
 END LOOP;
END $$;
CREATE FUNCTION internal.protect_parent() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE k text;
BEGIN
 FOREACH k IN ARRAY TG_ARGV LOOP
  IF to_jsonb(NEW)->k IS DISTINCT FROM to_jsonb(OLD)->k THEN RAISE EXCEPTION 'Immutable relationship: %',k USING ERRCODE='23514'; END IF;
 END LOOP; RETURN NEW;
END $$;
CREATE TRIGGER protect_visit BEFORE UPDATE ON app.observations FOR EACH ROW EXECUTE FUNCTION internal.protect_parent('visit_id');
CREATE TRIGGER protect_workspace BEFORE UPDATE ON app.mosque_files FOR EACH ROW EXECUTE FUNCTION internal.protect_parent('workspace_id');
CREATE TRIGGER protect_quantity_measurement BEFORE UPDATE ON app.quantity_items FOR EACH ROW EXECUTE FUNCTION internal.protect_parent('unit','measurement_id');
CREATE TRIGGER protect_cost_quantity BEFORE UPDATE ON app.cost_items FOR EACH ROW EXECUTE FUNCTION internal.protect_parent('quantity_id','currency','kind');
CREATE TRIGGER protect_task_observation BEFORE UPDATE ON app.tasks FOR EACH ROW EXECUTE FUNCTION internal.protect_parent('observation_id');
CREATE TRIGGER protect_lesson BEFORE UPDATE ON app.lesson_versions FOR EACH ROW EXECUTE FUNCTION internal.protect_parent('lesson_id','revision');
CREATE TRIGGER protect_form_submission BEFORE UPDATE ON app.form_submissions FOR EACH ROW EXECUTE FUNCTION internal.protect_parent('version_id','observation_id');
CREATE FUNCTION internal.validate_child() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE fields jsonb; f record; v jsonb;
BEGIN
 IF TG_TABLE_NAME IN ('attachments','measurements') THEN
  IF TG_OP='UPDATE' AND NEW.observation_id<>OLD.observation_id THEN RAISE EXCEPTION 'Immutable observation' USING ERRCODE='23514'; END IF;
 END IF;
 IF TG_TABLE_NAME='tasks' THEN
 IF NEW.assignee_id IS NOT NULL AND NOT EXISTS(
  SELECT 1 FROM app.project_memberships m JOIN app.users u ON u.id=m.user_id WHERE m.project_id=NEW.project_id AND m.user_id=NEW.assignee_id AND m.ended_at IS NULL AND m.starts_at<=now() AND u.active
 ) THEN RAISE EXCEPTION 'Assignee must be an active project member' USING ERRCODE='23514'; END IF;
 END IF;
 IF TG_TABLE_NAME='lesson_versions' THEN
  IF TG_OP='UPDATE' AND internal.version_was_approved(OLD.id) THEN RAISE EXCEPTION 'Approved versions are immutable' USING ERRCODE='23514'; END IF;
 END IF;
 IF TG_TABLE_NAME='form_submissions' THEN
  SELECT fv.fields INTO fields FROM app.form_versions fv WHERE fv.id=NEW.version_id;
  IF fields IS NULL THEN RETURN NEW; END IF; -- FK reports a missing version.
  IF EXISTS(SELECT 1 FROM jsonb_object_keys(NEW.values) k WHERE NOT fields ? k) THEN RAISE EXCEPTION 'Unknown custom field' USING ERRCODE='23514'; END IF;
  FOR f IN SELECT * FROM jsonb_each(fields) LOOP
   v:=NEW.values->f.key;
   IF (v IS NULL OR v='null') AND (f.value->>'required')::boolean THEN RAISE EXCEPTION 'Missing required custom field' USING ERRCODE='23514'; END IF;
   IF v IS NOT NULL AND v<>'null' AND jsonb_typeof(v)<>(CASE f.value->>'type' WHEN 'text' THEN 'string' ELSE f.value->>'type' END) THEN RAISE EXCEPTION 'Invalid custom field type' USING ERRCODE='23514'; END IF;
  END LOOP;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER validate_attachment BEFORE UPDATE ON app.attachments FOR EACH ROW EXECUTE FUNCTION internal.validate_child();
CREATE TRIGGER validate_measurement BEFORE UPDATE ON app.measurements FOR EACH ROW EXECUTE FUNCTION internal.validate_child();
CREATE TRIGGER validate_assignee BEFORE INSERT OR UPDATE ON app.tasks FOR EACH ROW EXECUTE FUNCTION internal.validate_child();
CREATE TRIGGER freeze_approved BEFORE UPDATE ON app.lesson_versions FOR EACH ROW EXECUTE FUNCTION internal.validate_child();
CREATE TRIGGER validate_values BEFORE INSERT OR UPDATE ON app.form_submissions FOR EACH ROW EXECUTE FUNCTION internal.validate_child();
-- PostgreSQL numeric accepts NaN; reject it as well as infinities, not just negative numbers.
DO $$ DECLARE r record; BEGIN
 FOR r IN SELECT table_name,column_name FROM information_schema.columns WHERE table_schema='app' AND data_type='numeric' LOOP
 EXECUTE format('ALTER TABLE app.%I ADD CHECK (%I IS NULL OR (%I>=0 AND %I < ''Infinity''::numeric))',r.table_name,r.column_name,r.column_name,r.column_name);
 END LOOP;
END $$;
CREATE FUNCTION internal.audit_change() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE row_data jsonb; previous jsonb; lid uuid; pid uuid;
BEGIN
 IF TG_OP<>'DELETE' THEN row_data:=to_jsonb(NEW); END IF;
 IF TG_OP<>'INSERT' THEN previous:=to_jsonb(OLD); END IF;
 pid:=(coalesce(row_data,previous)->>'project_id')::uuid;
 IF TG_TABLE_NAME='projects' THEN pid:=(coalesce(row_data,previous)->>'id')::uuid; END IF;
 IF TG_TABLE_NAME='lessons' THEN lid:=(coalesce(row_data,previous)->>'id')::uuid;
 ELSIF TG_TABLE_NAME='lesson_versions' THEN lid:=(coalesce(row_data,previous)->>'lesson_id')::uuid;
 ELSIF TG_TABLE_NAME='lesson_approvals' THEN SELECT lesson_id INTO lid FROM app.lesson_versions WHERE id=(coalesce(row_data,previous)->>'version_id')::uuid; END IF;
 INSERT INTO app.audit_events(table_name,record_id,operation,actor_id,project_id,lesson_id,before_data,after_data)
 VALUES(TG_TABLE_NAME,coalesce(coalesce(row_data,previous)->>'id',coalesce(row_data,previous)::text),TG_OP,internal.actor(),pid,lid,previous,row_data);
 RETURN NULL;
END $$;
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['users','user_roles','workspaces','mosque_files','projects','project_memberships','project_mosque_links','visits','observations','attachments','measurements','quantity_items','quantity_observation_links','cost_items','tasks','lessons','lesson_versions','lesson_approvals','project_transfers','form_templates','form_versions','form_submissions'] LOOP
 EXECUTE format('CREATE TRIGGER audit_change AFTER INSERT OR UPDATE OR DELETE ON app.%I FOR EACH ROW EXECUTE FUNCTION internal.audit_change()',t);
 END LOOP;
END $$;
GRANT USAGE ON SCHEMA app,internal TO masajid_runtime;
GRANT EXECUTE ON FUNCTION internal.actor(),internal.active_user(),internal.has_role(text),internal.member_of(uuid),internal.manages(uuid),internal.can_read(uuid),internal.edits_observation(uuid),internal.owns_lesson(uuid),internal.published_version(uuid),internal.reads_lesson(uuid),internal.version_was_approved(uuid),internal.valid_fields(jsonb) TO masajid_runtime;
DO $$ DECLARE t text; BEGIN
 FOR t IN SELECT tablename FROM pg_tables WHERE schemaname='app' LOOP EXECUTE format('ALTER TABLE app.%I ENABLE ROW LEVEL SECURITY',t); END LOOP;
END $$;
CREATE POLICY read_users ON app.users FOR SELECT USING(internal.active_user());
CREATE POLICY read_roles ON app.user_roles FOR SELECT USING(internal.active_user() AND (user_id=internal.actor() OR internal.has_role('system_admin')));
CREATE POLICY read_workspace ON app.workspaces FOR SELECT USING(internal.has_role('supervisor') OR (internal.active_user() AND owner_id=internal.actor()));
CREATE POLICY read_files ON app.mosque_files FOR SELECT USING(internal.has_role('supervisor') OR EXISTS(SELECT 1 FROM app.workspaces WHERE id=workspace_id AND owner_id=internal.actor()));
CREATE POLICY insert_files ON app.mosque_files FOR INSERT WITH CHECK(internal.has_role('supervisor') AND created_by=internal.actor() AND EXISTS(SELECT 1 FROM app.workspaces WHERE id=workspace_id AND owner_id=internal.actor()));
CREATE POLICY update_files ON app.mosque_files FOR UPDATE USING(internal.has_role('supervisor') AND EXISTS(SELECT 1 FROM app.workspaces WHERE id=workspace_id AND owner_id=internal.actor())) WITH CHECK(internal.has_role('supervisor') AND EXISTS(SELECT 1 FROM app.workspaces WHERE id=workspace_id AND owner_id=internal.actor()));
CREATE POLICY read_project ON app.projects FOR SELECT USING(internal.can_read(id));
CREATE POLICY update_project ON app.projects FOR UPDATE USING(internal.manages(id)) WITH CHECK(internal.manages(id));
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['project_memberships','project_mosque_links','visits','observations','attachments','measurements','quantity_items','quantity_observation_links','cost_items','tasks','form_templates','form_versions','form_submissions','project_transfers'] LOOP
 EXECUTE format('CREATE POLICY project_read ON app.%I FOR SELECT USING(internal.can_read(project_id))',t);
 END LOOP;
 FOREACH t IN ARRAY ARRAY['visits','observations'] LOOP
 EXECUTE format('CREATE POLICY project_insert ON app.%I FOR INSERT WITH CHECK(internal.member_of(project_id) AND created_by=internal.actor())',t);
 EXECUTE format('CREATE POLICY project_update ON app.%I FOR UPDATE USING(internal.manages(project_id) OR (created_by=internal.actor() AND internal.member_of(project_id))) WITH CHECK(internal.manages(project_id) OR (created_by=internal.actor() AND internal.member_of(project_id)))',t);
 END LOOP;
 FOREACH t IN ARRAY ARRAY['attachments','measurements','form_submissions'] LOOP
 EXECUTE format('CREATE POLICY parent_insert ON app.%I FOR INSERT WITH CHECK(created_by=internal.actor() AND internal.edits_observation(observation_id))',t);
 EXECUTE format('CREATE POLICY parent_update ON app.%I FOR UPDATE USING(internal.edits_observation(observation_id)) WITH CHECK(internal.edits_observation(observation_id))',t);
 END LOOP;
 FOREACH t IN ARRAY ARRAY['quantity_items','cost_items','tasks','form_templates'] LOOP
 EXECUTE format('CREATE POLICY manager_insert ON app.%I FOR INSERT WITH CHECK(created_by=internal.actor() AND internal.manages(project_id))',t);
 EXECUTE format('CREATE POLICY manager_update ON app.%I FOR UPDATE USING(internal.manages(project_id)) WITH CHECK(internal.manages(project_id))',t);
 END LOOP;
END $$;
CREATE POLICY insert_quantity_link ON app.quantity_observation_links FOR INSERT WITH CHECK(internal.manages(project_id));
CREATE POLICY insert_form_version ON app.form_versions FOR INSERT WITH CHECK(created_by=internal.actor() AND internal.manages(project_id));
CREATE POLICY read_lesson ON app.lessons FOR SELECT USING(internal.active_user() AND (created_by=internal.actor() OR internal.has_role('lesson_approver') OR internal.reads_lesson(id)));
CREATE POLICY insert_lesson ON app.lessons FOR INSERT WITH CHECK(internal.active_user() AND created_by=internal.actor() AND (project_id IS NULL OR internal.member_of(project_id)));
CREATE POLICY read_version ON app.lesson_versions FOR SELECT USING(internal.active_user() AND (internal.owns_lesson(lesson_id) OR internal.has_role('lesson_approver') OR internal.published_version(id)));
CREATE POLICY insert_version ON app.lesson_versions FOR INSERT WITH CHECK(internal.owns_lesson(lesson_id) AND created_by=internal.actor());
CREATE POLICY update_draft ON app.lesson_versions FOR UPDATE USING(internal.owns_lesson(lesson_id) AND NOT internal.version_was_approved(id)) WITH CHECK(internal.owns_lesson(lesson_id) AND NOT internal.version_was_approved(id));
CREATE POLICY read_approval ON app.lesson_approvals FOR SELECT USING(internal.active_user() AND (revoked_at IS NULL OR internal.has_role('lesson_approver') OR EXISTS(SELECT 1 FROM app.lesson_versions v WHERE v.id=version_id AND internal.owns_lesson(v.lesson_id))));
CREATE POLICY read_audit ON app.audit_events FOR SELECT USING(internal.active_user() AND (
 (lesson_id IS NOT NULL AND (internal.owns_lesson(lesson_id) OR internal.has_role('lesson_approver')))
 OR (lesson_id IS NULL AND ((project_id IS NOT NULL AND internal.manages(project_id)) OR internal.has_role('system_admin')))
));
GRANT SELECT ON app.users,app.user_roles,app.workspaces,app.mosque_files,app.projects,app.project_memberships,app.project_mosque_links,app.observation_categories,app.visits,app.observations,app.attachments,app.measurements,app.quantity_items,app.quantity_observation_links,app.cost_items,app.tasks,app.lessons,app.lesson_versions,app.lesson_approvals,app.project_transfers,app.form_templates,app.form_versions,app.form_submissions,app.audit_events TO masajid_runtime;
CREATE POLICY read_categories ON app.observation_categories FOR SELECT USING(internal.active_user());
GRANT INSERT,UPDATE ON app.mosque_files,app.visits,app.observations,app.attachments,app.measurements,app.quantity_items,app.cost_items,app.tasks,app.form_templates,app.form_submissions,app.lesson_versions TO masajid_runtime;
GRANT INSERT ON app.lessons,app.form_versions,app.quantity_observation_links TO masajid_runtime;
GRANT UPDATE(name,status) ON app.projects TO masajid_runtime;
-- No DELETE, no role/identity write, no membership write, no audit mutation.
