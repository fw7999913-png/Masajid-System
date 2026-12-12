SET LOCAL ROLE masajid_owner;

-- Phase 4: Daily follow-up fields, idempotency keys, visit-level & item-level photos,
-- soft-archiving for attachments, and lookup indexes for future reporting/sync.

INSERT INTO app.observation_categories(code, label) VALUES
 ('followup', 'متابعة يومية'),
 ('electrical', 'كهرباء'),
 ('plumbing', 'سباكة')
ON CONFLICT (code) DO NOTHING;

ALTER TABLE app.visits
 ADD COLUMN follow_up_actions text NOT NULL DEFAULT '' CHECK (length(follow_up_actions) <= 10000),
 ADD COLUMN client_request_id uuid;

CREATE UNIQUE INDEX visits_client_req_uidx
 ON app.visits(project_id, created_by, client_request_id)
 WHERE client_request_id IS NOT NULL;
CREATE INDEX visits_project_occurred_idx ON app.visits(project_id, occurred_at DESC, id);
CREATE INDEX visits_project_updated_idx ON app.visits(project_id, updated_at DESC);

ALTER TABLE app.observations
 ADD COLUMN notes text NOT NULL DEFAULT '' CHECK (length(notes) <= 10000),
 ADD COLUMN client_request_id uuid;

CREATE UNIQUE INDEX observations_client_req_uidx
 ON app.observations(project_id, visit_id, created_by, client_request_id)
 WHERE client_request_id IS NOT NULL;
CREATE INDEX observations_project_updated_idx ON app.observations(project_id, updated_at DESC);

ALTER TABLE app.attachments
 ADD COLUMN visit_id uuid,
 ADD COLUMN scope_type text NOT NULL DEFAULT 'observation' CHECK (scope_type IN ('observation', 'visit')),
 ADD COLUMN original_filename text CHECK (original_filename IS NULL OR length(btrim(original_filename)) BETWEEN 1 AND 255),
 ADD COLUMN caption text CHECK (caption IS NULL OR length(caption) <= 300),
 ADD COLUMN archived_at timestamptz,
 ADD COLUMN client_request_id uuid;

UPDATE app.attachments AS a
 SET visit_id = o.visit_id
 FROM app.observations o
 WHERE o.project_id = a.project_id AND o.id = a.observation_id AND a.visit_id IS NULL;

ALTER TABLE app.attachments
 ALTER COLUMN visit_id SET NOT NULL,
 ALTER COLUMN observation_id DROP NOT NULL,
 ADD CONSTRAINT attachments_visit_fkey FOREIGN KEY (project_id, visit_id) REFERENCES app.visits(project_id, id),
 ADD CONSTRAINT attachments_scope_target_chk CHECK (
  (scope_type = 'observation' AND observation_id IS NOT NULL)
  OR (scope_type = 'visit' AND observation_id IS NULL)
 );

CREATE UNIQUE INDEX attachments_client_req_uidx
 ON app.attachments(project_id, created_by, client_request_id)
 WHERE client_request_id IS NOT NULL;
CREATE INDEX attachments_visit_active_idx
 ON app.attachments(visit_id, created_at)
 WHERE archived_at IS NULL;
CREATE INDEX attachments_obs_active_idx
 ON app.attachments(observation_id, created_at)
 WHERE archived_at IS NULL AND observation_id IS NOT NULL;

CREATE FUNCTION internal.edits_visit(v uuid) RETURNS boolean
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
 SELECT EXISTS(
  SELECT 1 FROM app.visits
  WHERE id = v AND (internal.manages(project_id) OR (created_by = internal.actor() AND internal.member_of(project_id)))
 )
$$;
GRANT EXECUTE ON FUNCTION internal.edits_visit(uuid) TO masajid_runtime;

CREATE FUNCTION internal.validate_attachment_target() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE obs_visit_id uuid;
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
  END IF;
 ELSE
  IF NEW.scope_type IS DISTINCT FROM OLD.scope_type
   OR NEW.visit_id IS DISTINCT FROM OLD.visit_id
   OR NEW.observation_id IS DISTINCT FROM OLD.observation_id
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

CREATE TRIGGER validate_attachment_target
 BEFORE INSERT OR UPDATE ON app.attachments
 FOR EACH ROW EXECUTE FUNCTION internal.validate_attachment_target();

DROP POLICY parent_insert ON app.attachments;
DROP POLICY parent_update ON app.attachments;

CREATE POLICY attachments_insert ON app.attachments FOR INSERT WITH CHECK (
 created_by = internal.actor() AND (
  (scope_type = 'observation' AND observation_id IS NOT NULL AND internal.edits_observation(observation_id))
  OR (scope_type = 'visit' AND observation_id IS NULL AND visit_id IS NOT NULL AND internal.edits_visit(visit_id))
 )
);

CREATE POLICY attachments_update ON app.attachments FOR UPDATE USING (
 (scope_type = 'observation' AND observation_id IS NOT NULL AND internal.edits_observation(observation_id))
 OR (scope_type = 'visit' AND observation_id IS NULL AND visit_id IS NOT NULL AND internal.edits_visit(visit_id))
) WITH CHECK (
 (scope_type = 'observation' AND observation_id IS NOT NULL AND internal.edits_observation(observation_id))
 OR (scope_type = 'visit' AND observation_id IS NULL AND visit_id IS NOT NULL AND internal.edits_visit(visit_id))
);
