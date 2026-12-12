SET LOCAL ROLE masajid_owner;

-- Phase 8: Defect resolutions (with before/after photo roles), saved & form signatures,
-- and user preferences (automatic field photo watermark toggle).
-- Preserves migrations 001-010 unchanged, enforces PostgreSQL RLS, blocks hard DELETE
-- for masajid_runtime, and records full audit trails.

-- 1. Extend app.attachments with photo_role ('general' | 'before' | 'after')
--    so before/after repair comparisons remain strongly typed and immutable after upload.
ALTER TABLE app.attachments
 ADD COLUMN photo_role text NOT NULL DEFAULT 'general'
  CHECK (photo_role IN ('general', 'before', 'after'));

CREATE OR REPLACE FUNCTION internal.validate_attachment_target() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
 obs_visit_id uuid;
 sub_visit_id uuid;
 sub_archived timestamptz;
BEGIN
 IF TG_OP = 'INSERT' THEN
  IF NEW.scope_type = 'observation' THEN
   IF NEW.observation_id IS NULL THEN
    RAISE EXCEPTION 'Observation target required' USING ERRCODE = '23514';
   END IF;
   SELECT visit_id INTO obs_visit_id FROM app.observations WHERE project_id = NEW.project_id AND id = NEW.observation_id;
   IF obs_visit_id IS NULL THEN
    RAISE EXCEPTION 'Observation not found in project' USING ERRCODE = '23503';
   END IF;
   IF NEW.visit_id IS NULL THEN
    NEW.visit_id := obs_visit_id;
   ELSIF NEW.visit_id <> obs_visit_id THEN
    RAISE EXCEPTION 'Attachment visit must match observation visit' USING ERRCODE = '23514';
   END IF;
  ELSIF NEW.scope_type = 'visit' THEN
   IF NEW.observation_id IS NOT NULL OR NEW.visit_id IS NULL THEN
    RAISE EXCEPTION 'Visit attachment must target a visit only' USING ERRCODE = '23514';
   END IF;
  ELSIF NEW.scope_type IN ('form_field', 'form_submission') THEN
   IF NEW.form_submission_id IS NULL THEN
    RAISE EXCEPTION 'Form submission target required' USING ERRCODE = '23514';
   END IF;
   SELECT visit_id, archived_at INTO sub_visit_id, sub_archived
    FROM app.engineering_form_submissions
    WHERE project_id = NEW.project_id AND id = NEW.form_submission_id;
   IF NOT FOUND OR sub_archived IS NOT NULL THEN
    RAISE EXCEPTION 'Form submission not found in project' USING ERRCODE = '23503';
   END IF;
   IF NEW.visit_id IS NULL THEN
    NEW.visit_id := sub_visit_id;
   ELSIF sub_visit_id IS NOT NULL AND NEW.visit_id <> sub_visit_id THEN
    RAISE EXCEPTION 'Attachment visit must match form submission visit' USING ERRCODE = '23514';
   END IF;
  END IF;
 ELSE
  IF NEW.scope_type IS DISTINCT FROM OLD.scope_type
   OR NEW.visit_id IS DISTINCT FROM OLD.visit_id
   OR NEW.observation_id IS DISTINCT FROM OLD.observation_id
   OR NEW.form_submission_id IS DISTINCT FROM OLD.form_submission_id
   OR NEW.form_field_key IS DISTINCT FROM OLD.form_field_key
   OR NEW.form_context_key IS DISTINCT FROM OLD.form_context_key
   OR NEW.photo_role IS DISTINCT FROM OLD.photo_role
   OR NEW.storage_key IS DISTINCT FROM OLD.storage_key
   OR NEW.media_type IS DISTINCT FROM OLD.media_type
   OR NEW.byte_size IS DISTINCT FROM OLD.byte_size
   OR NEW.original_filename IS DISTINCT FROM OLD.original_filename
   OR NEW.client_request_id IS DISTINCT FROM OLD.client_request_id THEN
   RAISE EXCEPTION 'Immutable attachment identity or storage metadata' USING ERRCODE = '23514';
  END IF;
 END IF;
 RETURN NEW;
END $$;

-- 2. Defect Resolutions (tracks resolution of observations and form needs_fix items).
CREATE TABLE app.defect_resolutions (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 project_id uuid NOT NULL REFERENCES app.projects(id),
 source_type text NOT NULL CHECK (source_type IN ('observation', 'form_field')),
 observation_id uuid,
 form_submission_id uuid,
 form_context_key text CHECK (form_context_key IS NULL OR form_context_key ~ '^[a-zA-Z0-9_-]{1,64}$'),
 form_field_key text CHECK (form_field_key IS NULL OR form_field_key ~ '^[a-z][a-z0-9_]{0,63}$'),
 status text NOT NULL DEFAULT 'resolved' CHECK (status IN ('open', 'resolved')),
 resolution_notes text NOT NULL DEFAULT '' CHECK (length(resolution_notes) <= 5000),
 resolved_by uuid NOT NULL DEFAULT internal.actor() REFERENCES app.users(id),
 resolved_by_name text NOT NULL DEFAULT '',
 resolved_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 created_by uuid NOT NULL DEFAULT internal.actor() REFERENCES app.users(id),
 created_by_name text NOT NULL DEFAULT '',
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 archived_at timestamptz,
 CONSTRAINT defect_res_obs_fkey FOREIGN KEY (project_id, observation_id) REFERENCES app.observations(project_id, id),
 CONSTRAINT defect_res_sub_fkey FOREIGN KEY (project_id, form_submission_id) REFERENCES app.engineering_form_submissions(project_id, id),
 CONSTRAINT defect_res_target_chk CHECK (
  (source_type = 'observation' AND observation_id IS NOT NULL AND form_submission_id IS NULL AND form_context_key IS NULL AND form_field_key IS NULL)
  OR (source_type = 'form_field' AND observation_id IS NULL AND form_submission_id IS NOT NULL AND form_context_key IS NOT NULL AND form_field_key IS NOT NULL)
 )
);

CREATE UNIQUE INDEX defect_res_obs_active_uidx
 ON app.defect_resolutions(project_id, observation_id)
 WHERE source_type = 'observation' AND archived_at IS NULL;

CREATE UNIQUE INDEX defect_res_form_active_uidx
 ON app.defect_resolutions(project_id, form_submission_id, form_context_key, form_field_key)
 WHERE source_type = 'form_field' AND archived_at IS NULL;

CREATE INDEX defect_res_project_updated_idx
 ON app.defect_resolutions(project_id, updated_at DESC)
 WHERE archived_at IS NULL;

CREATE FUNCTION internal.stamp_defect_resolution() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE captured text;
BEGIN
 SELECT display_name INTO captured FROM app.users WHERE id = NEW.resolved_by;
 IF captured IS NULL THEN RAISE EXCEPTION 'Resolver not found' USING ERRCODE = '23503'; END IF;
 NEW.resolved_by_name := captured;
 IF TG_OP = 'UPDATE' THEN
  IF NEW.project_id IS DISTINCT FROM OLD.project_id
   OR NEW.source_type IS DISTINCT FROM OLD.source_type
   OR NEW.observation_id IS DISTINCT FROM OLD.observation_id
   OR NEW.form_submission_id IS DISTINCT FROM OLD.form_submission_id
   OR NEW.form_context_key IS DISTINCT FROM OLD.form_context_key
   OR NEW.form_field_key IS DISTINCT FROM OLD.form_field_key THEN
   RAISE EXCEPTION 'Immutable defect target' USING ERRCODE = '23514';
  END IF;
  IF NEW.status = 'resolved' AND (OLD.status <> 'resolved' OR NEW.resolution_notes IS DISTINCT FROM OLD.resolution_notes) THEN
   NEW.resolved_at := clock_timestamp();
  END IF;
 END IF;
 NEW.updated_at := clock_timestamp();
 RETURN NEW;
END $$;

CREATE TRIGGER defect_res_creator
 BEFORE INSERT OR UPDATE ON app.defect_resolutions
 FOR EACH ROW EXECUTE FUNCTION internal.creator_snapshot();

CREATE TRIGGER defect_res_stamp
 BEFORE INSERT OR UPDATE ON app.defect_resolutions
 FOR EACH ROW EXECUTE FUNCTION internal.stamp_defect_resolution();

CREATE TRIGGER audit_change
 AFTER INSERT OR UPDATE OR DELETE ON app.defect_resolutions
 FOR EACH ROW EXECUTE FUNCTION internal.audit_change();

ALTER TABLE app.defect_resolutions ENABLE ROW LEVEL SECURITY;

CREATE POLICY defect_res_read ON app.defect_resolutions FOR SELECT USING (
 internal.can_read(project_id)
);

CREATE POLICY defect_res_insert ON app.defect_resolutions FOR INSERT WITH CHECK (
 created_by = internal.actor()
 AND resolved_by = internal.actor()
 AND (
  (source_type = 'observation' AND internal.edits_observation(observation_id))
  OR (source_type = 'form_field' AND internal.edits_form_submission(form_submission_id))
 )
);

CREATE POLICY defect_res_update ON app.defect_resolutions FOR UPDATE USING (
 (source_type = 'observation' AND internal.edits_observation(observation_id))
 OR (source_type = 'form_field' AND internal.edits_form_submission(form_submission_id))
) WITH CHECK (
 resolved_by = internal.actor()
 AND (
  (source_type = 'observation' AND internal.edits_observation(observation_id))
  OR (source_type = 'form_field' AND internal.edits_form_submission(form_submission_id))
 )
);

GRANT SELECT, INSERT, UPDATE ON app.defect_resolutions TO masajid_runtime;

-- 3. Saved Personal User Signatures (private to owning user via RLS).
CREATE TABLE app.user_signatures (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 user_id uuid NOT NULL DEFAULT internal.actor() REFERENCES app.users(id),
 storage_key text NOT NULL UNIQUE CHECK (storage_key ~ '^[a-z0-9/_-]{16,160}\.[a-z0-9]{2,5}$'),
 media_type text NOT NULL CHECK (media_type IN ('image/jpeg', 'image/png', 'image/webp')),
 byte_size integer NOT NULL CHECK (byte_size > 0 AND byte_size <= 2097152),
 original_filename text CHECK (original_filename IS NULL OR length(btrim(original_filename)) BETWEEN 1 AND 255),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 archived_at timestamptz
);

CREATE UNIQUE INDEX user_signatures_active_uidx
 ON app.user_signatures(user_id)
 WHERE archived_at IS NULL;

CREATE FUNCTION internal.protect_user_signature() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
 IF NEW.user_id IS DISTINCT FROM OLD.user_id
  OR NEW.storage_key IS DISTINCT FROM OLD.storage_key
  OR NEW.media_type IS DISTINCT FROM OLD.media_type
  OR NEW.byte_size IS DISTINCT FROM OLD.byte_size
  OR NEW.original_filename IS DISTINCT FROM OLD.original_filename
  OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
  RAISE EXCEPTION 'Immutable user signature metadata' USING ERRCODE = '23514';
 END IF;
 RETURN NEW;
END $$;

CREATE TRIGGER user_signatures_protect
 BEFORE UPDATE ON app.user_signatures
 FOR EACH ROW EXECUTE FUNCTION internal.protect_user_signature();

CREATE TRIGGER audit_change
 AFTER INSERT OR UPDATE OR DELETE ON app.user_signatures
 FOR EACH ROW EXECUTE FUNCTION internal.audit_change();

ALTER TABLE app.user_signatures ENABLE ROW LEVEL SECURITY;

CREATE POLICY user_signatures_read ON app.user_signatures FOR SELECT USING (
 internal.active_user() AND user_id = internal.actor()
);
CREATE POLICY user_signatures_insert ON app.user_signatures FOR INSERT WITH CHECK (
 internal.active_user() AND user_id = internal.actor()
);
CREATE POLICY user_signatures_update ON app.user_signatures FOR UPDATE USING (
 internal.active_user() AND user_id = internal.actor()
) WITH CHECK (
 internal.active_user() AND user_id = internal.actor()
);

GRANT SELECT, INSERT, UPDATE ON app.user_signatures TO masajid_runtime;

-- 4. Historical Form Submission Signatures (immutable snapshot copied at approval time).
CREATE TABLE app.form_signatures (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 project_id uuid NOT NULL REFERENCES app.projects(id),
 form_submission_id uuid NOT NULL,
 signer_role text NOT NULL DEFAULT 'supervisor' CHECK (signer_role IN ('supervisor', 'contractor', 'imam', 'project_manager', 'other')),
 signer_name text NOT NULL CHECK (length(btrim(signer_name)) BETWEEN 1 AND 120),
 signer_title text NOT NULL DEFAULT '' CHECK (length(signer_title) <= 120),
 source_kind text NOT NULL CHECK (source_kind IN ('saved', 'drawn')),
 storage_key text NOT NULL UNIQUE CHECK (storage_key ~ '^[a-z0-9/_-]{16,160}\.[a-z0-9]{2,5}$'),
 media_type text NOT NULL CHECK (media_type IN ('image/jpeg', 'image/png', 'image/webp')),
 byte_size integer NOT NULL CHECK (byte_size > 0 AND byte_size <= 2097152),
 created_by uuid NOT NULL DEFAULT internal.actor() REFERENCES app.users(id),
 created_by_name text NOT NULL DEFAULT '',
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 archived_at timestamptz,
 CONSTRAINT form_signatures_sub_fkey FOREIGN KEY (project_id, form_submission_id) REFERENCES app.engineering_form_submissions(project_id, id)
);

CREATE INDEX form_signatures_sub_active_idx
 ON app.form_signatures(project_id, form_submission_id, created_at)
 WHERE archived_at IS NULL;

CREATE FUNCTION internal.protect_form_signature() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
 IF NEW.project_id IS DISTINCT FROM OLD.project_id
  OR NEW.form_submission_id IS DISTINCT FROM OLD.form_submission_id
  OR NEW.signer_role IS DISTINCT FROM OLD.signer_role
  OR NEW.signer_name IS DISTINCT FROM OLD.signer_name
  OR NEW.signer_title IS DISTINCT FROM OLD.signer_title
  OR NEW.source_kind IS DISTINCT FROM OLD.source_kind
  OR NEW.storage_key IS DISTINCT FROM OLD.storage_key
  OR NEW.media_type IS DISTINCT FROM OLD.media_type
  OR NEW.byte_size IS DISTINCT FROM OLD.byte_size THEN
  RAISE EXCEPTION 'Immutable form signature record' USING ERRCODE = '23514';
 END IF;
 RETURN NEW;
END $$;

CREATE TRIGGER form_signatures_creator
 BEFORE INSERT OR UPDATE ON app.form_signatures
 FOR EACH ROW EXECUTE FUNCTION internal.creator_snapshot();

CREATE TRIGGER form_signatures_protect
 BEFORE UPDATE ON app.form_signatures
 FOR EACH ROW EXECUTE FUNCTION internal.protect_form_signature();

CREATE TRIGGER audit_change
 AFTER INSERT OR UPDATE OR DELETE ON app.form_signatures
 FOR EACH ROW EXECUTE FUNCTION internal.audit_change();

ALTER TABLE app.form_signatures ENABLE ROW LEVEL SECURITY;

CREATE POLICY form_signatures_read ON app.form_signatures FOR SELECT USING (
 internal.can_read(project_id)
);
CREATE POLICY form_signatures_insert ON app.form_signatures FOR INSERT WITH CHECK (
 created_by = internal.actor() AND internal.edits_form_submission(form_submission_id)
);
CREATE POLICY form_signatures_update ON app.form_signatures FOR UPDATE USING (
 internal.edits_form_submission(form_submission_id)
) WITH CHECK (
 internal.edits_form_submission(form_submission_id)
);

GRANT SELECT, INSERT, UPDATE ON app.form_signatures TO masajid_runtime;

-- 5. User Preferences (automatic photo watermark toggle — enabled by default).
CREATE TABLE app.user_preferences (
 user_id uuid PRIMARY KEY DEFAULT internal.actor() REFERENCES app.users(id),
 watermark_enabled boolean NOT NULL DEFAULT true,
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE FUNCTION internal.stamp_user_preferences() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
 IF TG_OP = 'UPDATE' AND NEW.user_id IS DISTINCT FROM OLD.user_id THEN
  RAISE EXCEPTION 'Immutable user preference owner' USING ERRCODE = '23514';
 END IF;
 NEW.updated_at := clock_timestamp();
 RETURN NEW;
END $$;

CREATE TRIGGER user_preferences_stamp
 BEFORE INSERT OR UPDATE ON app.user_preferences
 FOR EACH ROW EXECUTE FUNCTION internal.stamp_user_preferences();

CREATE TRIGGER audit_change
 AFTER INSERT OR UPDATE OR DELETE ON app.user_preferences
 FOR EACH ROW EXECUTE FUNCTION internal.audit_change();

ALTER TABLE app.user_preferences ENABLE ROW LEVEL SECURITY;

CREATE POLICY user_preferences_read ON app.user_preferences FOR SELECT USING (
 internal.active_user() AND user_id = internal.actor()
);
CREATE POLICY user_preferences_insert ON app.user_preferences FOR INSERT WITH CHECK (
 internal.active_user() AND user_id = internal.actor()
);
CREATE POLICY user_preferences_update ON app.user_preferences FOR UPDATE USING (
 internal.active_user() AND user_id = internal.actor()
) WITH CHECK (
 internal.active_user() AND user_id = internal.actor()
);

GRANT SELECT, INSERT, UPDATE ON app.user_preferences TO masajid_runtime;
