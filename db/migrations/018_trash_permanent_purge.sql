-- Migration 018: Permanent purge of trashed items (admin "empty trash" + automatic retention purge).
-- Strictly append-only: preserves migrations 001-017 unchanged and grants NO table-level DELETE
-- to masajid_runtime. Permanent deletion is possible only through the SECURITY DEFINER RPCs below.
-- Every RPC returns the storage keys of the rows it removed so the server can unlink the files
-- from disk after COMMIT (a missing file never fails the purge).
SET LOCAL ROLE masajid_owner;

-- Audit history must outlive the rows it describes: drop the FK from audit_events to projects so a
-- purged project (and the AFTER DELETE audit row written for it) does not violate referential integrity.
DO $$
DECLARE v_name text;
BEGIN
 FOR v_name IN
  SELECT c.conname FROM pg_constraint c
  WHERE c.conrelid = 'app.audit_events'::regclass AND c.contype = 'f'
   AND c.confrelid = 'app.projects'::regclass
 LOOP
  EXECUTE format('ALTER TABLE app.audit_events DROP CONSTRAINT %I', v_name);
 END LOOP;
END $$;

-- Recursively deletes one row and everything that references it (children first),
-- collecting every storage_key / photo_storage_key encountered. Returns true when the row existed.
CREATE OR REPLACE FUNCTION internal.purge_row(
 p_table regclass,
 p_id uuid,
 INOUT p_keys text[],
 p_depth integer DEFAULT 0,
 OUT p_deleted boolean
) LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
 v_row jsonb;
 v_fk record;
 v_where text;
 v_child_id uuid;
 v_has_id boolean;
 v_count bigint;
BEGIN
 p_deleted := false;
 IF p_depth > 12 THEN
  RAISE EXCEPTION 'PURGE_DEPTH_EXCEEDED' USING ERRCODE = '54001';
 END IF;

 EXECUTE format('SELECT to_jsonb(t) FROM %s t WHERE t.id = $1', p_table) INTO v_row USING p_id;
 IF v_row IS NULL THEN
  RETURN;
 END IF;

 IF v_row ->> 'storage_key' IS NOT NULL THEN p_keys := p_keys || (v_row ->> 'storage_key'); END IF;
 IF v_row ->> 'photo_storage_key' IS NOT NULL THEN p_keys := p_keys || (v_row ->> 'photo_storage_key'); END IF;

 FOR v_fk IN
  SELECT c.conrelid, c.conkey, c.confkey
  FROM pg_constraint c
  WHERE c.contype = 'f' AND c.confrelid = p_table AND c.conrelid <> p_table
 LOOP
  SELECT string_agg(
    format('%I::text = %L', a_child.attname, v_row ->> a_parent.attname), ' AND ' ORDER BY k.ord)
   INTO v_where
  FROM unnest(v_fk.conkey, v_fk.confkey) WITH ORDINALITY AS k(child_att, parent_att, ord)
  JOIN pg_attribute a_child ON a_child.attrelid = v_fk.conrelid AND a_child.attnum = k.child_att
  JOIN pg_attribute a_parent ON a_parent.attrelid = p_table AND a_parent.attnum = k.parent_att;

  SELECT EXISTS (
   SELECT 1 FROM pg_attribute a
   WHERE a.attrelid = v_fk.conrelid AND a.attname = 'id' AND NOT a.attisdropped
  ) INTO v_has_id;

  IF v_has_id THEN
   FOR v_child_id IN EXECUTE format('SELECT id FROM %s WHERE %s', v_fk.conrelid::regclass, v_where) LOOP
    SELECT r.p_keys INTO p_keys FROM internal.purge_row(v_fk.conrelid, v_child_id, p_keys, p_depth + 1) r;
   END LOOP;
  ELSE
   EXECUTE format('DELETE FROM %s WHERE %s', v_fk.conrelid::regclass, v_where);
  END IF;
 END LOOP;

 EXECUTE format('DELETE FROM %s WHERE id = $1', p_table) USING p_id;
 GET DIAGNOSTICS v_count = ROW_COUNT;
 p_deleted := v_count = 1;
END $$;

CREATE OR REPLACE FUNCTION internal.trash_entity_table(p_entity_type text)
 RETURNS regclass LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
 SELECT (CASE p_entity_type
  WHEN 'project' THEN 'app.projects'
  WHEN 'mosque' THEN 'app.mosque_files'
  WHEN 'visit' THEN 'app.visits'
  WHEN 'document' THEN 'app.project_documents'
  WHEN 'form_submission' THEN 'app.engineering_form_submissions'
  WHEN 'issue' THEN 'app.project_issues'
  WHEN 'lesson' THEN 'app.lessons_learned'
  WHEN 'attachment' THEN 'app.attachments'
  WHEN 'observation' THEN 'app.observations'
  WHEN 'measurement' THEN 'app.measurements'
  WHEN 'quantity_item' THEN 'app.quantity_items'
  WHEN 'notebook_note' THEN 'app.notebook_notes'
  WHEN 'notebook_attachment' THEN 'app.notebook_attachments'
 END)::regclass
$$;

-- Purges every trashed row older than p_min_age_days (0 = the whole trash).
CREATE OR REPLACE FUNCTION internal.purge_trash(p_min_age_days integer)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
 v_type text;
 v_table regclass;
 v_id uuid;
 v_keys text[] := ARRAY[]::text[];
 v_purged integer := 0;
 v_res record;
BEGIN
 FOREACH v_type IN ARRAY ARRAY[
  'notebook_attachment','attachment','document','lesson','measurement','observation',
  'quantity_item','issue','form_submission','notebook_note','visit','project','mosque'
 ] LOOP
  v_table := internal.trash_entity_table(v_type);
  FOR v_id IN EXECUTE format(
   'SELECT id FROM %s WHERE archived_at IS NOT NULL AND archived_at <= now() - make_interval(days => $1)',
   v_table) USING greatest(p_min_age_days, 0)
  LOOP
   IF v_type = 'mosque' AND EXISTS (
    SELECT 1 FROM app.project_mosque_links l
    JOIN app.projects p ON p.id = l.project_id
    WHERE l.mosque_file_id = v_id AND p.archived_at IS NULL
   ) THEN
    CONTINUE;
   END IF;
   SELECT * INTO v_res FROM internal.purge_row(v_table, v_id, v_keys, 0);
   v_keys := v_res.p_keys;
   IF v_res.p_deleted THEN v_purged := v_purged + 1; END IF;
  END LOOP;
 END LOOP;
 RETURN jsonb_build_object('purged', v_purged, 'storageKeys', to_jsonb(v_keys));
END $$;

-- Admin only: permanently delete one trashed item.
CREATE OR REPLACE FUNCTION app.purge_trash_entity(p_entity_type text, p_entity_id uuid)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
 v_table regclass;
 v_archived timestamptz;
 v_exists bigint;
 v_keys text[] := ARRAY[]::text[];
 v_res record;
BEGIN
 IF NOT internal.has_role('system_admin') THEN
  RAISE EXCEPTION 'ADMIN_REQUIRED' USING ERRCODE = '42501';
 END IF;
 v_table := internal.trash_entity_table(p_entity_type);
 IF v_table IS NULL THEN
  RAISE EXCEPTION 'UNSUPPORTED_ENTITY_TYPE' USING ERRCODE = '22023';
 END IF;
 EXECUTE format('SELECT count(*) FROM %s WHERE id = $1', v_table) INTO v_exists USING p_entity_id;
 IF v_exists = 0 THEN
  RAISE EXCEPTION 'ENTITY_NOT_FOUND' USING ERRCODE = 'P0002';
 END IF;
 EXECUTE format('SELECT archived_at FROM %s WHERE id = $1', v_table) INTO v_archived USING p_entity_id;
 IF v_archived IS NULL THEN
  RAISE EXCEPTION 'NOT_IN_TRASH' USING ERRCODE = '22023';
 END IF;
 IF p_entity_type = 'mosque' AND EXISTS (
  SELECT 1 FROM app.project_mosque_links l
  JOIN app.projects p ON p.id = l.project_id
  WHERE l.mosque_file_id = p_entity_id AND p.archived_at IS NULL
 ) THEN
  RAISE EXCEPTION 'MOSQUE_HAS_ACTIVE_PROJECTS' USING ERRCODE = '23503';
 END IF;
 SELECT * INTO v_res FROM internal.purge_row(v_table, p_entity_id, v_keys, 0);
 RETURN jsonb_build_object('purged', CASE WHEN v_res.p_deleted THEN 1 ELSE 0 END, 'storageKeys', to_jsonb(v_res.p_keys));
END $$;

-- Admin only: empty the whole trash.
CREATE OR REPLACE FUNCTION app.purge_all_trash()
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
 IF NOT internal.has_role('system_admin') THEN
  RAISE EXCEPTION 'ADMIN_REQUIRED' USING ERRCODE = '42501';
 END IF;
 RETURN internal.purge_trash(0);
END $$;

-- Scheduled retention purge (no human actor). Never purges anything younger than 1 day.
CREATE OR REPLACE FUNCTION app.purge_expired_trash(p_retention_days integer)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
 IF p_retention_days IS NULL OR p_retention_days < 1 THEN
  RAISE EXCEPTION 'INVALID_RETENTION_DAYS' USING ERRCODE = '22023';
 END IF;
 RETURN internal.purge_trash(p_retention_days);
END $$;

REVOKE ALL ON FUNCTION internal.purge_row(regclass, uuid, text[], integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION internal.purge_trash(integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION internal.trash_entity_table(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.purge_trash_entity(text, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.purge_all_trash() FROM PUBLIC;
REVOKE ALL ON FUNCTION app.purge_expired_trash(integer) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION
 app.purge_trash_entity(text, uuid),
 app.purge_all_trash(),
 app.purge_expired_trash(integer)
TO masajid_runtime;
