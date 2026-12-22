-- Strictly additive & idempotent migration for:
-- 1. Notebook (project-scoped & association-wide notes + media attachments)
-- 2. Project Documents & Contracts Vault (PDF/Office/Image with tags & pinning)
-- 3. Project Issues & Lessons Learned (+ Association-wide Lessons Bank)
-- Preserves migrations 001-013 unchanged, enforces PostgreSQL RLS,
-- blocks hard DELETE for masajid_runtime (soft-archive only), and records full audit trails.
SET LOCAL ROLE masajid_owner;

-- 1. Notebook Notes (project_id IS NULL => Association-wide general notebook)
CREATE TABLE IF NOT EXISTS app.notebook_notes (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 project_id uuid REFERENCES app.projects(id),
 title text NOT NULL DEFAULT '' CHECK (length(title) <= 200),
 body text NOT NULL DEFAULT '' CHECK (length(body) <= 20000),
 pinned boolean NOT NULL DEFAULT false,
 created_by uuid NOT NULL DEFAULT internal.actor() REFERENCES app.users(id),
 created_by_name text NOT NULL DEFAULT '',
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 archived_at timestamptz,
 CONSTRAINT notebook_notes_content_chk CHECK (
  length(btrim(title)) > 0 OR length(btrim(body)) > 0
 )
);

CREATE INDEX IF NOT EXISTS notebook_notes_project_active_idx
 ON app.notebook_notes(project_id, pinned DESC, updated_at DESC)
 WHERE archived_at IS NULL AND project_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS notebook_notes_general_active_idx
 ON app.notebook_notes(pinned DESC, updated_at DESC)
 WHERE archived_at IS NULL AND project_id IS NULL;

CREATE OR REPLACE FUNCTION internal.edits_notebook_note(n uuid) RETURNS boolean
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
 SELECT EXISTS(
  SELECT 1 FROM app.notebook_notes
  WHERE id = n
   AND (
    (project_id IS NOT NULL AND (internal.manages(project_id) OR (created_by = internal.actor() AND internal.member_of(project_id))))
    OR (project_id IS NULL AND internal.active_user() AND (created_by = internal.actor() OR internal.has_role('system_admin')))
   )
 )
$$;
GRANT EXECUTE ON FUNCTION internal.edits_notebook_note(uuid) TO masajid_runtime;

CREATE OR REPLACE FUNCTION internal.protect_notebook_note() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
 IF TG_OP = 'UPDATE' THEN
  IF NEW.project_id IS DISTINCT FROM OLD.project_id THEN
   RAISE EXCEPTION 'Immutable notebook note project scope' USING ERRCODE = '23514';
  END IF;
 END IF;
 NEW.updated_at := clock_timestamp();
 RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS notebook_notes_creator ON app.notebook_notes;
CREATE TRIGGER notebook_notes_creator
 BEFORE INSERT OR UPDATE ON app.notebook_notes
 FOR EACH ROW EXECUTE FUNCTION internal.creator_snapshot();

DROP TRIGGER IF EXISTS notebook_notes_protect ON app.notebook_notes;
CREATE TRIGGER notebook_notes_protect
 BEFORE INSERT OR UPDATE ON app.notebook_notes
 FOR EACH ROW EXECUTE FUNCTION internal.protect_notebook_note();

DROP TRIGGER IF EXISTS audit_change ON app.notebook_notes;
CREATE TRIGGER audit_change
 AFTER INSERT OR UPDATE OR DELETE ON app.notebook_notes
 FOR EACH ROW EXECUTE FUNCTION internal.audit_change();

ALTER TABLE app.notebook_notes ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS notebook_notes_read ON app.notebook_notes;
CREATE POLICY notebook_notes_read ON app.notebook_notes FOR SELECT USING (
 (project_id IS NOT NULL AND internal.can_read(project_id))
 OR (project_id IS NULL AND internal.active_user())
);

DROP POLICY IF EXISTS notebook_notes_insert ON app.notebook_notes;
CREATE POLICY notebook_notes_insert ON app.notebook_notes FOR INSERT WITH CHECK (
 created_by = internal.actor()
 AND (
  (project_id IS NOT NULL AND internal.member_of(project_id))
  OR (project_id IS NULL AND internal.active_user())
 )
);

DROP POLICY IF EXISTS notebook_notes_update ON app.notebook_notes;
CREATE POLICY notebook_notes_update ON app.notebook_notes FOR UPDATE USING (
 internal.edits_notebook_note(id)
) WITH CHECK (
 internal.edits_notebook_note(id)
);

GRANT SELECT, INSERT, UPDATE ON app.notebook_notes TO masajid_runtime;

-- 2. Notebook Attachments (images & reference files attached to a notebook note)
CREATE TABLE IF NOT EXISTS app.notebook_attachments (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 note_id uuid NOT NULL REFERENCES app.notebook_notes(id),
 project_id uuid REFERENCES app.projects(id),
 storage_key text NOT NULL UNIQUE CHECK (storage_key ~ '^[a-z0-9/_-]{16,160}\.[a-z0-9]{2,5}$'),
 media_type text NOT NULL CHECK (media_type IN (
  'image/jpeg', 'image/png', 'image/webp',
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
 )),
 byte_size integer NOT NULL CHECK (byte_size > 0 AND byte_size <= 20971520),
 original_filename text CHECK (original_filename IS NULL OR length(btrim(original_filename)) BETWEEN 1 AND 255),
 created_by uuid NOT NULL DEFAULT internal.actor() REFERENCES app.users(id),
 created_by_name text NOT NULL DEFAULT '',
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 archived_at timestamptz
);

CREATE INDEX IF NOT EXISTS notebook_attachments_note_active_idx
 ON app.notebook_attachments(note_id, created_at ASC)
 WHERE archived_at IS NULL;

CREATE OR REPLACE FUNCTION internal.validate_notebook_attachment() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
 note_project_id uuid;
 note_archived timestamptz;
BEGIN
 IF TG_OP = 'INSERT' THEN
  SELECT project_id, archived_at INTO note_project_id, note_archived
   FROM app.notebook_notes WHERE id = NEW.note_id;
  IF NOT FOUND OR note_archived IS NOT NULL THEN
   RAISE EXCEPTION 'Notebook note not found' USING ERRCODE = '23503';
  END IF;
  NEW.project_id := note_project_id;
 ELSE
  IF NEW.note_id IS DISTINCT FROM OLD.note_id
   OR NEW.project_id IS DISTINCT FROM OLD.project_id
   OR NEW.storage_key IS DISTINCT FROM OLD.storage_key
   OR NEW.media_type IS DISTINCT FROM OLD.media_type
   OR NEW.byte_size IS DISTINCT FROM OLD.byte_size
   OR NEW.original_filename IS DISTINCT FROM OLD.original_filename THEN
   RAISE EXCEPTION 'Immutable notebook attachment metadata' USING ERRCODE = '23514';
  END IF;
 END IF;
 RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS notebook_attachments_creator ON app.notebook_attachments;
CREATE TRIGGER notebook_attachments_creator
 BEFORE INSERT OR UPDATE ON app.notebook_attachments
 FOR EACH ROW EXECUTE FUNCTION internal.creator_snapshot();

DROP TRIGGER IF EXISTS notebook_attachments_validate ON app.notebook_attachments;
CREATE TRIGGER notebook_attachments_validate
 BEFORE INSERT OR UPDATE ON app.notebook_attachments
 FOR EACH ROW EXECUTE FUNCTION internal.validate_notebook_attachment();

DROP TRIGGER IF EXISTS audit_change ON app.notebook_attachments;
CREATE TRIGGER audit_change
 AFTER INSERT OR UPDATE OR DELETE ON app.notebook_attachments
 FOR EACH ROW EXECUTE FUNCTION internal.audit_change();

ALTER TABLE app.notebook_attachments ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS notebook_attachments_read ON app.notebook_attachments;
CREATE POLICY notebook_attachments_read ON app.notebook_attachments FOR SELECT USING (
 (project_id IS NOT NULL AND internal.can_read(project_id))
 OR (project_id IS NULL AND internal.active_user())
);

DROP POLICY IF EXISTS notebook_attachments_insert ON app.notebook_attachments;
CREATE POLICY notebook_attachments_insert ON app.notebook_attachments FOR INSERT WITH CHECK (
 created_by = internal.actor() AND internal.edits_notebook_note(note_id)
);

DROP POLICY IF EXISTS notebook_attachments_update ON app.notebook_attachments;
CREATE POLICY notebook_attachments_update ON app.notebook_attachments FOR UPDATE USING (
 internal.edits_notebook_note(note_id)
) WITH CHECK (
 internal.edits_notebook_note(note_id)
);

GRANT SELECT, INSERT, UPDATE ON app.notebook_attachments TO masajid_runtime;

-- 3. Project Documents & Contracts Vault
CREATE TABLE IF NOT EXISTS app.project_documents (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 project_id uuid NOT NULL REFERENCES app.projects(id),
 title text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 200),
 category text NOT NULL DEFAULT 'other' CHECK (category IN ('contract', 'plans', 'permits', 'boq', 'minutes', 'other')),
 notes text NOT NULL DEFAULT '' CHECK (length(notes) <= 2000),
 pinned boolean NOT NULL DEFAULT false,
 storage_key text NOT NULL UNIQUE CHECK (storage_key ~ '^[a-z0-9/_-]{16,160}\.[a-z0-9]{2,5}$'),
 media_type text NOT NULL CHECK (media_type IN (
  'image/jpeg', 'image/png', 'image/webp',
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
 )),
 byte_size integer NOT NULL CHECK (byte_size > 0 AND byte_size <= 20971520),
 original_filename text CHECK (original_filename IS NULL OR length(btrim(original_filename)) BETWEEN 1 AND 255),
 created_by uuid NOT NULL DEFAULT internal.actor() REFERENCES app.users(id),
 created_by_name text NOT NULL DEFAULT '',
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 archived_at timestamptz
);

CREATE INDEX IF NOT EXISTS project_documents_project_active_idx
 ON app.project_documents(project_id, pinned DESC, updated_at DESC)
 WHERE archived_at IS NULL;

CREATE OR REPLACE FUNCTION internal.edits_project_document(d uuid) RETURNS boolean
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
 SELECT EXISTS(
  SELECT 1 FROM app.project_documents
  WHERE id = d
   AND (internal.manages(project_id) OR (created_by = internal.actor() AND internal.member_of(project_id)))
 )
$$;
GRANT EXECUTE ON FUNCTION internal.edits_project_document(uuid) TO masajid_runtime;

CREATE OR REPLACE FUNCTION internal.protect_project_document() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
 IF TG_OP = 'UPDATE' THEN
  IF NEW.project_id IS DISTINCT FROM OLD.project_id
   OR NEW.storage_key IS DISTINCT FROM OLD.storage_key
   OR NEW.media_type IS DISTINCT FROM OLD.media_type
   OR NEW.byte_size IS DISTINCT FROM OLD.byte_size
   OR NEW.original_filename IS DISTINCT FROM OLD.original_filename THEN
   RAISE EXCEPTION 'Immutable project document storage metadata' USING ERRCODE = '23514';
  END IF;
 END IF;
 NEW.updated_at := clock_timestamp();
 RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS project_documents_creator ON app.project_documents;
CREATE TRIGGER project_documents_creator
 BEFORE INSERT OR UPDATE ON app.project_documents
 FOR EACH ROW EXECUTE FUNCTION internal.creator_snapshot();

DROP TRIGGER IF EXISTS project_documents_protect ON app.project_documents;
CREATE TRIGGER project_documents_protect
 BEFORE INSERT OR UPDATE ON app.project_documents
 FOR EACH ROW EXECUTE FUNCTION internal.protect_project_document();

DROP TRIGGER IF EXISTS audit_change ON app.project_documents;
CREATE TRIGGER audit_change
 AFTER INSERT OR UPDATE OR DELETE ON app.project_documents
 FOR EACH ROW EXECUTE FUNCTION internal.audit_change();

ALTER TABLE app.project_documents ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS project_documents_read ON app.project_documents;
CREATE POLICY project_documents_read ON app.project_documents FOR SELECT USING (
 internal.can_read(project_id)
);

DROP POLICY IF EXISTS project_documents_insert ON app.project_documents;
CREATE POLICY project_documents_insert ON app.project_documents FOR INSERT WITH CHECK (
 created_by = internal.actor() AND internal.member_of(project_id)
);

DROP POLICY IF EXISTS project_documents_update ON app.project_documents;
CREATE POLICY project_documents_update ON app.project_documents FOR UPDATE USING (
 internal.edits_project_document(id)
) WITH CHECK (
 internal.edits_project_document(id)
);

GRANT SELECT, INSERT, UPDATE ON app.project_documents TO masajid_runtime;

-- 4. Project Issues (manual issues + resolution tracking for daily visit contractorDefects)
CREATE TABLE IF NOT EXISTS app.project_issues (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 project_id uuid NOT NULL REFERENCES app.projects(id),
 source_type text NOT NULL DEFAULT 'manual' CHECK (source_type IN ('manual', 'daily_visit')),
 source_visit_id uuid,
 discipline text NOT NULL DEFAULT 'general' CHECK (discipline IN (
  'plastering', 'insulation', 'plumbing', 'concrete', 'electrical', 'finishing', 'general'
 )),
 title text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 240),
 description text NOT NULL DEFAULT '' CHECK (length(description) <= 10000),
 status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved')),
 resolution_notes text NOT NULL DEFAULT '' CHECK (length(resolution_notes) <= 5000),
 resolved_by uuid REFERENCES app.users(id),
 resolved_by_name text,
 resolved_at timestamptz,
 photo_storage_key text UNIQUE CHECK (photo_storage_key IS NULL OR photo_storage_key ~ '^[a-z0-9/_-]{16,160}\.[a-z0-9]{2,5}$'),
 photo_media_type text CHECK (photo_media_type IS NULL OR photo_media_type IN ('image/jpeg', 'image/png', 'image/webp')),
 photo_byte_size integer CHECK (photo_byte_size IS NULL OR (photo_byte_size > 0 AND photo_byte_size <= 10485760)),
 photo_original_filename text CHECK (photo_original_filename IS NULL OR length(btrim(photo_original_filename)) BETWEEN 1 AND 255),
 created_by uuid NOT NULL DEFAULT internal.actor() REFERENCES app.users(id),
 created_by_name text NOT NULL DEFAULT '',
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 archived_at timestamptz,
 CONSTRAINT project_issues_visit_fkey FOREIGN KEY (project_id, source_visit_id) REFERENCES app.visits(project_id, id),
 CONSTRAINT project_issues_source_chk CHECK (
  (source_type = 'manual' AND source_visit_id IS NULL)
  OR (source_type = 'daily_visit' AND source_visit_id IS NOT NULL)
 )
);

CREATE UNIQUE INDEX IF NOT EXISTS project_issues_visit_active_uidx
 ON app.project_issues(project_id, source_visit_id)
 WHERE source_type = 'daily_visit' AND archived_at IS NULL;

CREATE INDEX IF NOT EXISTS project_issues_project_active_idx
 ON app.project_issues(project_id, status, updated_at DESC)
 WHERE archived_at IS NULL;

CREATE OR REPLACE FUNCTION internal.edits_project_issue(i uuid) RETURNS boolean
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
 SELECT EXISTS(
  SELECT 1 FROM app.project_issues
  WHERE id = i
   AND (internal.manages(project_id) OR internal.member_of(project_id))
 )
$$;
GRANT EXECUTE ON FUNCTION internal.edits_project_issue(uuid) TO masajid_runtime;

CREATE OR REPLACE FUNCTION internal.stamp_project_issue() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
 resolver_name text;
BEGIN
 IF TG_OP = 'UPDATE' THEN
  IF NEW.project_id IS DISTINCT FROM OLD.project_id
   OR NEW.source_type IS DISTINCT FROM OLD.source_type
   OR NEW.source_visit_id IS DISTINCT FROM OLD.source_visit_id THEN
   RAISE EXCEPTION 'Immutable project issue identity' USING ERRCODE = '23514';
  END IF;
 END IF;
 IF NEW.status = 'resolved' THEN
  IF TG_OP = 'INSERT' OR OLD.status <> 'resolved' OR NEW.resolution_notes IS DISTINCT FROM OLD.resolution_notes THEN
   NEW.resolved_by := internal.actor();
   SELECT display_name INTO resolver_name FROM app.users WHERE id = NEW.resolved_by;
   NEW.resolved_by_name := coalesce(resolver_name, '');
   NEW.resolved_at := clock_timestamp();
  END IF;
 ELSE
  NEW.resolved_by := NULL;
  NEW.resolved_by_name := NULL;
  NEW.resolved_at := NULL;
 END IF;
 NEW.updated_at := clock_timestamp();
 RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS project_issues_creator ON app.project_issues;
CREATE TRIGGER project_issues_creator
 BEFORE INSERT OR UPDATE ON app.project_issues
 FOR EACH ROW EXECUTE FUNCTION internal.creator_snapshot();

DROP TRIGGER IF EXISTS project_issues_stamp ON app.project_issues;
CREATE TRIGGER project_issues_stamp
 BEFORE INSERT OR UPDATE ON app.project_issues
 FOR EACH ROW EXECUTE FUNCTION internal.stamp_project_issue();

DROP TRIGGER IF EXISTS audit_change ON app.project_issues;
CREATE TRIGGER audit_change
 AFTER INSERT OR UPDATE OR DELETE ON app.project_issues
 FOR EACH ROW EXECUTE FUNCTION internal.audit_change();

ALTER TABLE app.project_issues ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS project_issues_read ON app.project_issues;
CREATE POLICY project_issues_read ON app.project_issues FOR SELECT USING (
 internal.can_read(project_id)
);

DROP POLICY IF EXISTS project_issues_insert ON app.project_issues;
CREATE POLICY project_issues_insert ON app.project_issues FOR INSERT WITH CHECK (
 created_by = internal.actor() AND internal.member_of(project_id)
);

DROP POLICY IF EXISTS project_issues_update ON app.project_issues;
CREATE POLICY project_issues_update ON app.project_issues FOR UPDATE USING (
 internal.edits_project_issue(id)
) WITH CHECK (
 internal.edits_project_issue(id)
);

GRANT SELECT, INSERT, UPDATE ON app.project_issues TO masajid_runtime;

-- 5. Association-wide Lessons Learned Bank (published immediately on save; editable & soft-archivable)
CREATE TABLE IF NOT EXISTS app.lessons_learned (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 source_project_id uuid REFERENCES app.projects(id),
 source_project_name text NOT NULL DEFAULT '' CHECK (length(source_project_name) <= 200),
 source_mosque_name text NOT NULL DEFAULT '' CHECK (length(source_mosque_name) <= 200),
 source_issue_id uuid REFERENCES app.project_issues(id),
 discipline text NOT NULL DEFAULT 'general' CHECK (discipline IN (
  'plastering', 'insulation', 'plumbing', 'concrete', 'electrical', 'finishing', 'general'
 )),
 title text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 240),
 mistake_summary text NOT NULL CHECK (length(btrim(mistake_summary)) BETWEEN 1 AND 5000),
 prevention_tip text NOT NULL CHECK (length(btrim(prevention_tip)) BETWEEN 1 AND 5000),
 created_by uuid NOT NULL DEFAULT internal.actor() REFERENCES app.users(id),
 created_by_name text NOT NULL DEFAULT '',
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 archived_at timestamptz
);

CREATE INDEX IF NOT EXISTS lessons_learned_active_idx
 ON app.lessons_learned(discipline, updated_at DESC)
 WHERE archived_at IS NULL;

CREATE INDEX IF NOT EXISTS lessons_learned_issue_idx
 ON app.lessons_learned(source_issue_id)
 WHERE archived_at IS NULL AND source_issue_id IS NOT NULL;

CREATE OR REPLACE FUNCTION internal.edits_lesson_learned(l uuid) RETURNS boolean
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
 SELECT EXISTS(
  SELECT 1 FROM app.lessons_learned
  WHERE id = l
   AND internal.active_user()
   AND (created_by = internal.actor() OR internal.has_role('system_admin'))
 )
$$;
GRANT EXECUTE ON FUNCTION internal.edits_lesson_learned(uuid) TO masajid_runtime;

CREATE OR REPLACE FUNCTION internal.stamp_lesson_learned() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
 NEW.updated_at := clock_timestamp();
 RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS lessons_learned_creator ON app.lessons_learned;
CREATE TRIGGER lessons_learned_creator
 BEFORE INSERT OR UPDATE ON app.lessons_learned
 FOR EACH ROW EXECUTE FUNCTION internal.creator_snapshot();

DROP TRIGGER IF EXISTS lessons_learned_stamp ON app.lessons_learned;
CREATE TRIGGER lessons_learned_stamp
 BEFORE INSERT OR UPDATE ON app.lessons_learned
 FOR EACH ROW EXECUTE FUNCTION internal.stamp_lesson_learned();

DROP TRIGGER IF EXISTS audit_change ON app.lessons_learned;
CREATE TRIGGER audit_change
 AFTER INSERT OR UPDATE OR DELETE ON app.lessons_learned
 FOR EACH ROW EXECUTE FUNCTION internal.audit_change();

ALTER TABLE app.lessons_learned ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS lessons_learned_read ON app.lessons_learned;
CREATE POLICY lessons_learned_read ON app.lessons_learned FOR SELECT USING (
 internal.active_user()
);

DROP POLICY IF EXISTS lessons_learned_insert ON app.lessons_learned;
CREATE POLICY lessons_learned_insert ON app.lessons_learned FOR INSERT WITH CHECK (
 created_by = internal.actor()
 AND internal.active_user()
 AND (source_project_id IS NULL OR internal.can_read(source_project_id))
);

DROP POLICY IF EXISTS lessons_learned_update ON app.lessons_learned;
CREATE POLICY lessons_learned_update ON app.lessons_learned FOR UPDATE USING (
 internal.edits_lesson_learned(id)
) WITH CHECK (
 internal.edits_lesson_learned(id)
);

GRANT SELECT, INSERT, UPDATE ON app.lessons_learned TO masajid_runtime;
