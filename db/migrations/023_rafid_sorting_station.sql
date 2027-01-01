-- Migration 023: Rafid Sorting Station (Multi-section photos, primary section, starring, exclusion,
-- sort_status, visit rafid_status/rafid_exported_at, and internal follow-up resolution status).
-- Strictly append-only within core/projects range (001-399).
-- Preserves migrations 001-022 untouched, enforces PostgreSQL RLS, grants ZERO DELETE to masajid_runtime.

SET LOCAL ROLE masajid_owner;

-- 1. Extend app.attachments with sorting & multi-section metadata (100% backward compatible)
ALTER TABLE app.attachments
 ADD COLUMN IF NOT EXISTS sections text[] NOT NULL DEFAULT ARRAY[]::text[],
 ADD COLUMN IF NOT EXISTS primary_section text,
 ADD COLUMN IF NOT EXISTS is_starred boolean NOT NULL DEFAULT false,
 ADD COLUMN IF NOT EXISTS is_excluded boolean NOT NULL DEFAULT false,
 ADD COLUMN IF NOT EXISTS sort_status text NOT NULL DEFAULT 'pending',
 ADD COLUMN IF NOT EXISTS internal_status text NOT NULL DEFAULT 'open';

DO $$
BEGIN
 IF NOT EXISTS (
  SELECT 1 FROM pg_constraint WHERE conname = 'attachments_sort_status_chk'
 ) THEN
  ALTER TABLE app.attachments
   ADD CONSTRAINT attachments_sort_status_chk CHECK (sort_status IN ('pending', 'sorted'));
 END IF;
 IF NOT EXISTS (
  SELECT 1 FROM pg_constraint WHERE conname = 'attachments_internal_status_chk'
 ) THEN
  ALTER TABLE app.attachments
   ADD CONSTRAINT attachments_internal_status_chk CHECK (internal_status IN ('open', 'resolved'));
 END IF;
END $$;

CREATE INDEX IF NOT EXISTS attachments_project_sort_idx
 ON app.attachments (project_id, sort_status)
 WHERE archived_at IS NULL AND scope_type IN ('visit', 'observation');

-- 2. Extend app.visits with explicit Rafid export tracking & internal follow-up status
ALTER TABLE app.visits
 ADD COLUMN IF NOT EXISTS rafid_status text NOT NULL DEFAULT 'new',
 ADD COLUMN IF NOT EXISTS rafid_exported_at timestamptz,
 ADD COLUMN IF NOT EXISTS internal_status text NOT NULL DEFAULT 'open';

DO $$
BEGIN
 IF NOT EXISTS (
  SELECT 1 FROM pg_constraint WHERE conname = 'visits_rafid_status_chk'
 ) THEN
  ALTER TABLE app.visits
   ADD CONSTRAINT visits_rafid_status_chk CHECK (rafid_status IN ('new', 'exported'));
 END IF;
 IF NOT EXISTS (
  SELECT 1 FROM pg_constraint WHERE conname = 'visits_internal_status_chk'
 ) THEN
  ALTER TABLE app.visits
   ADD CONSTRAINT visits_internal_status_chk CHECK (internal_status IN ('open', 'resolved'));
 END IF;
END $$;

CREATE INDEX IF NOT EXISTS visits_project_rafid_idx
 ON app.visits (project_id, rafid_status, occurred_at DESC)
 WHERE archived_at IS NULL;

-- 3. Backfill existing visits' rafid_status & rafid_exported_at from MASAJID_DAILY_V2 JSON safely
DO $$
DECLARE
 rec record;
 v_prefix constant text := 'MASAJID_DAILY_V2:';
 v_json jsonb;
 v_status text;
 v_uploaded_at timestamptz;
BEGIN
 FOR rec IN
  SELECT id, follow_up_actions, updated_at
  FROM app.visits
  WHERE follow_up_actions LIKE 'MASAJID_DAILY_V2:%'
 LOOP
  BEGIN
   v_json := substr(rec.follow_up_actions, length(v_prefix) + 1)::jsonb;
   v_status := v_json ->> 'rafidStatus';
   IF v_status = 'uploaded' THEN
    BEGIN
     v_uploaded_at := NULLIF(v_json ->> 'rafidUploadedAt', '')::timestamptz;
    EXCEPTION WHEN others THEN
     v_uploaded_at := rec.updated_at;
    END;
    UPDATE app.visits
     SET rafid_status = 'exported',
         rafid_exported_at = COALESCE(v_uploaded_at, rec.updated_at)
     WHERE id = rec.id AND rafid_status <> 'exported';
   END IF;
  EXCEPTION WHEN others THEN
   -- Skip malformed legacy text safely
   CONTINUE;
  END;
 END LOOP;
END $$;

-- 4. Backfill existing visit attachments' sections, primary_section, and sort_status from photoSections
DO $$
DECLARE
 rec record;
 v_prefix constant text := 'MASAJID_DAILY_V2:';
 v_json jsonb;
 v_att_id text;
 v_sec_arr jsonb;
 v_sections text[];
 v_primary text;
 v_sort text;
BEGIN
 FOR rec IN
  SELECT id, project_id, follow_up_actions
  FROM app.visits
  WHERE follow_up_actions LIKE 'MASAJID_DAILY_V2:%'
 LOOP
  BEGIN
   v_json := substr(rec.follow_up_actions, length(v_prefix) + 1)::jsonb;
   IF jsonb_typeof(v_json -> 'photoSections') = 'object' THEN
    FOR v_att_id, v_sec_arr IN SELECT key, value FROM jsonb_each(v_json -> 'photoSections')
    LOOP
     IF jsonb_typeof(v_sec_arr) = 'array' THEN
      SELECT COALESCE(array_agg(elem), ARRAY[]::text[])
       INTO v_sections
       FROM jsonb_array_elements_text(v_sec_arr) AS elem
       WHERE btrim(elem) <> '';
      IF array_length(v_sections, 1) > 0 THEN
       v_primary := v_sections[1];
       IF v_sections = ARRAY['quick_shots']::text[] THEN
        v_sort := 'pending';
       ELSE
        v_sort := 'sorted';
       END IF;
       UPDATE app.attachments
        SET sections = v_sections,
            primary_section = v_primary,
            sort_status = v_sort
        WHERE project_id = rec.project_id
          AND id::text = v_att_id
          AND array_length(sections, 1) IS NULL;
      END IF;
     END IF;
    END LOOP;
   END IF;
  EXCEPTION WHEN others THEN
   CONTINUE;
  END;
 END LOOP;
END $$;

-- 5. Keep app.set_visit_rafid_status synchronized with app.visits.rafid_status & rafid_exported_at
CREATE OR REPLACE FUNCTION app.set_visit_rafid_status(
 p_project_id uuid,
 p_visit_id uuid,
 p_status text
) RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
 v_actor uuid := internal.actor();
 v_now timestamptz := clock_timestamp();
 v_raw text;
 v_prefix constant text := 'MASAJID_DAILY_V2:';
 v_json jsonb;
 v_updated_raw text;
 v_db_status text;
BEGIN
 IF NOT internal.can_read(p_project_id) OR NOT internal.has_module_access('projects', 'viewer') THEN
  RAISE EXCEPTION 'Permission denied' USING ERRCODE = '42501';
 END IF;
 IF p_status NOT IN ('pending', 'uploaded') THEN
  RAISE EXCEPTION 'Invalid rafid status' USING ERRCODE = '23514';
 END IF;

 v_db_status := CASE WHEN p_status = 'uploaded' THEN 'exported' ELSE 'new' END;

 SELECT follow_up_actions INTO v_raw
 FROM app.visits
 WHERE project_id = p_project_id AND id = p_visit_id AND archived_at IS NULL
 FOR UPDATE;
 IF NOT FOUND THEN
  RAISE EXCEPTION 'ENTITY_NOT_FOUND' USING ERRCODE = 'P0002';
 END IF;

 IF v_raw IS NOT NULL AND left(v_raw, length(v_prefix)) = v_prefix THEN
  v_json := substr(v_raw, length(v_prefix) + 1)::jsonb;
  v_json := jsonb_set(v_json, '{rafidStatus}', to_jsonb(p_status), true);
  v_json := jsonb_set(
   v_json,
   '{rafidUploadedAt}',
   CASE WHEN p_status = 'uploaded' THEN to_jsonb(v_now) ELSE 'null'::jsonb END,
   true
  );
  v_updated_raw := v_prefix || v_json::text;
 ELSE
  v_json := jsonb_build_object(
   'v', 2,
   'rafidStatus', p_status,
   'rafidUploadedAt', CASE WHEN p_status = 'uploaded' THEN v_now ELSE NULL END,
   'internalFollowUpNote', coalesce(v_raw, ''),
   'sections', '[]'::jsonb,
   'photoSections', '{}'::jsonb,
   'contractorDefects', jsonb_build_object(
    'sectionId', 'contractor_defects',
    'internalOnly', true,
    'excludeFromRafid', true,
    'notes', '',
    'attachmentIds', '[]'::jsonb,
    'recordedAt', v_now
   )
  );
  v_updated_raw := v_prefix || v_json::text;
 END IF;

 UPDATE app.visits
  SET follow_up_actions = v_updated_raw,
      rafid_status = v_db_status,
      rafid_exported_at = CASE WHEN p_status = 'uploaded' THEN v_now ELSE NULL END
  WHERE project_id = p_project_id AND id = p_visit_id AND archived_at IS NULL;

 INSERT INTO app.audit_events(table_name, record_id, operation, actor_id, project_id, after_data)
 VALUES (
  'visits',
  p_visit_id::text,
  'VISIT_RAFID_MARK',
  v_actor,
  p_project_id,
  jsonb_build_object(
   'rafidStatus', p_status,
   'rafidDbStatus', v_db_status,
   'rafidUploadedAt', CASE WHEN p_status = 'uploaded' THEN v_now ELSE NULL END
  )
 );

 RETURN jsonb_build_object(
  'visitId', p_visit_id,
  'rafidStatus', p_status,
  'rafidDbStatus', v_db_status,
  'rafidUploadedAt', CASE WHEN p_status = 'uploaded' THEN v_now ELSE NULL END
 );
END $$;

REVOKE ALL ON FUNCTION app.set_visit_rafid_status(uuid, uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.set_visit_rafid_status(uuid, uuid, text) TO masajid_runtime;
