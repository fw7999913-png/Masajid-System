-- Migration 015: Unified Soft Delete (archived_at + deleted_by + deleted_by_name) & Trash Bin
-- Append-only migration: zero changes to 001-014, zero hard DELETE grants for masajid_runtime.
-- Any active authenticated user (system_admin, supervisor, or employee) may soft-delete and restore
-- across the 11 project-module entity scopes with full audit trail in app.audit_events.
-- Strictly blocks deleting mosques with active projects and strictly protects the 41 system form templates.

SET LOCAL ROLE masajid_owner;

-- 1. Add missing archived_at columns to core project-module tables
ALTER TABLE app.projects
 ADD COLUMN IF NOT EXISTS archived_at timestamptz,
 ADD COLUMN IF NOT EXISTS deleted_by uuid REFERENCES app.users(id),
 ADD COLUMN IF NOT EXISTS deleted_by_name text;

ALTER TABLE app.mosque_files
 ADD COLUMN IF NOT EXISTS archived_at timestamptz,
 ADD COLUMN IF NOT EXISTS deleted_by uuid REFERENCES app.users(id),
 ADD COLUMN IF NOT EXISTS deleted_by_name text;

ALTER TABLE app.visits
 ADD COLUMN IF NOT EXISTS archived_at timestamptz,
 ADD COLUMN IF NOT EXISTS deleted_by uuid REFERENCES app.users(id),
 ADD COLUMN IF NOT EXISTS deleted_by_name text;

-- 2. Add deleted_by + deleted_by_name columns to tables that already have archived_at
ALTER TABLE app.project_documents
 ADD COLUMN IF NOT EXISTS deleted_by uuid REFERENCES app.users(id),
 ADD COLUMN IF NOT EXISTS deleted_by_name text;

ALTER TABLE app.engineering_form_submissions
 ADD COLUMN IF NOT EXISTS deleted_by uuid REFERENCES app.users(id),
 ADD COLUMN IF NOT EXISTS deleted_by_name text;

ALTER TABLE app.project_issues
 ADD COLUMN IF NOT EXISTS deleted_by uuid REFERENCES app.users(id),
 ADD COLUMN IF NOT EXISTS deleted_by_name text;

ALTER TABLE app.lessons_learned
 ADD COLUMN IF NOT EXISTS deleted_by uuid REFERENCES app.users(id),
 ADD COLUMN IF NOT EXISTS deleted_by_name text;

ALTER TABLE app.attachments
 ADD COLUMN IF NOT EXISTS deleted_by uuid REFERENCES app.users(id),
 ADD COLUMN IF NOT EXISTS deleted_by_name text;

ALTER TABLE app.observations
 ADD COLUMN IF NOT EXISTS deleted_by uuid REFERENCES app.users(id),
 ADD COLUMN IF NOT EXISTS deleted_by_name text;

ALTER TABLE app.measurements
 ADD COLUMN IF NOT EXISTS deleted_by uuid REFERENCES app.users(id),
 ADD COLUMN IF NOT EXISTS deleted_by_name text;

ALTER TABLE app.quantity_items
 ADD COLUMN IF NOT EXISTS deleted_by uuid REFERENCES app.users(id),
 ADD COLUMN IF NOT EXISTS deleted_by_name text;

ALTER TABLE app.notebook_notes
 ADD COLUMN IF NOT EXISTS deleted_by uuid REFERENCES app.users(id),
 ADD COLUMN IF NOT EXISTS deleted_by_name text;

ALTER TABLE app.notebook_attachments
 ADD COLUMN IF NOT EXISTS deleted_by uuid REFERENCES app.users(id),
 ADD COLUMN IF NOT EXISTS deleted_by_name text;

-- 3. Helpful partial indexes for active and trash lookups
CREATE INDEX IF NOT EXISTS projects_active_idx ON app.projects(name, id) WHERE archived_at IS NULL;
CREATE INDEX IF NOT EXISTS projects_trash_idx ON app.projects(archived_at DESC) WHERE archived_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS mosque_files_active_idx ON app.mosque_files(workspace_id, name) WHERE archived_at IS NULL;
CREATE INDEX IF NOT EXISTS visits_active_idx ON app.visits(project_id, occurred_at DESC) WHERE archived_at IS NULL;

-- 4. Exclude soft-deleted mosque files from project creation choices
CREATE OR REPLACE FUNCTION app.project_file_choices()
 RETURNS TABLE(id uuid, name text, "ownerId" uuid, "ownerName" text)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
 SELECT f.id, f.name, u.id, u.display_name
 FROM app.mosque_files f
 JOIN app.workspaces w ON w.id = f.workspace_id
 JOIN app.users u ON u.id = w.owner_id
 JOIN app.user_roles r ON r.user_id = u.id AND r.role = 'supervisor'
 WHERE u.active
  AND f.archived_at IS NULL
  AND internal.has_role('supervisor')
 ORDER BY u.display_name, u.id, f.name, f.id
$$;
GRANT EXECUTE ON FUNCTION app.project_file_choices() TO masajid_runtime;

-- 5. Unified Soft Delete RPC (SECURITY DEFINER; open to any active authenticated user; zero hard DELETE)
CREATE OR REPLACE FUNCTION app.soft_delete_entity(p_entity_type text, p_entity_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
 v_actor uuid := internal.actor();
 v_actor_name text;
 v_now timestamptz := clock_timestamp();
 v_project_id uuid := NULL;
 v_table_name text;
 v_affected integer := 0;
BEGIN
 IF NOT internal.active_user() THEN
  RAISE EXCEPTION 'Active user required' USING ERRCODE = '42501';
 END IF;

 IF p_entity_type IN ('form_template', 'engineering_form_template', 'engineering_form_templates') THEN
  RAISE EXCEPTION 'SYSTEM_TEMPLATE_PROTECTED' USING ERRCODE = '42501';
 END IF;

 SELECT display_name INTO v_actor_name FROM app.users WHERE id = v_actor;
 v_actor_name := coalesce(v_actor_name, '');

 CASE p_entity_type
  WHEN 'project' THEN
   v_table_name := 'projects';
   v_project_id := p_entity_id;
   UPDATE app.projects
    SET archived_at = v_now, deleted_by = v_actor, deleted_by_name = v_actor_name
    WHERE id = p_entity_id AND archived_at IS NULL;
   GET DIAGNOSTICS v_affected = ROW_COUNT;

  WHEN 'mosque' THEN
   v_table_name := 'mosque_files';
   IF EXISTS (
    SELECT 1 FROM app.project_mosque_links l
    JOIN app.projects p ON p.id = l.project_id
    WHERE l.mosque_file_id = p_entity_id AND p.archived_at IS NULL
   ) THEN
    RAISE EXCEPTION 'MOSQUE_HAS_ACTIVE_PROJECTS' USING ERRCODE = '23514';
   END IF;
   UPDATE app.mosque_files
    SET archived_at = v_now, deleted_by = v_actor, deleted_by_name = v_actor_name
    WHERE id = p_entity_id AND archived_at IS NULL;
   GET DIAGNOSTICS v_affected = ROW_COUNT;

  WHEN 'visit' THEN
   v_table_name := 'visits';
   UPDATE app.visits
    SET archived_at = v_now, deleted_by = v_actor, deleted_by_name = v_actor_name
    WHERE id = p_entity_id AND archived_at IS NULL
    RETURNING project_id INTO v_project_id;
   GET DIAGNOSTICS v_affected = ROW_COUNT;

  WHEN 'document' THEN
   v_table_name := 'project_documents';
   UPDATE app.project_documents
    SET archived_at = v_now, deleted_by = v_actor, deleted_by_name = v_actor_name
    WHERE id = p_entity_id AND archived_at IS NULL
    RETURNING project_id INTO v_project_id;
   GET DIAGNOSTICS v_affected = ROW_COUNT;

  WHEN 'form_submission' THEN
   v_table_name := 'engineering_form_submissions';
   UPDATE app.engineering_form_submissions
    SET archived_at = v_now, deleted_by = v_actor, deleted_by_name = v_actor_name
    WHERE id = p_entity_id AND archived_at IS NULL
    RETURNING project_id INTO v_project_id;
   GET DIAGNOSTICS v_affected = ROW_COUNT;

  WHEN 'issue' THEN
   v_table_name := 'project_issues';
   UPDATE app.project_issues
    SET archived_at = v_now, deleted_by = v_actor, deleted_by_name = v_actor_name
    WHERE id = p_entity_id AND archived_at IS NULL
    RETURNING project_id INTO v_project_id;
   GET DIAGNOSTICS v_affected = ROW_COUNT;

  WHEN 'lesson' THEN
   v_table_name := 'lessons_learned';
   UPDATE app.lessons_learned
    SET archived_at = v_now, deleted_by = v_actor, deleted_by_name = v_actor_name
    WHERE id = p_entity_id AND archived_at IS NULL
    RETURNING source_project_id INTO v_project_id;
   GET DIAGNOSTICS v_affected = ROW_COUNT;

  WHEN 'attachment' THEN
   v_table_name := 'attachments';
   UPDATE app.attachments
    SET archived_at = v_now, deleted_by = v_actor, deleted_by_name = v_actor_name
    WHERE id = p_entity_id AND archived_at IS NULL
    RETURNING project_id INTO v_project_id;
   GET DIAGNOSTICS v_affected = ROW_COUNT;

  WHEN 'observation' THEN
   v_table_name := 'observations';
   UPDATE app.observations
    SET archived_at = v_now, deleted_by = v_actor, deleted_by_name = v_actor_name
    WHERE id = p_entity_id AND archived_at IS NULL
    RETURNING project_id INTO v_project_id;
   GET DIAGNOSTICS v_affected = ROW_COUNT;

  WHEN 'measurement' THEN
   v_table_name := 'measurements';
   UPDATE app.measurements
    SET archived_at = v_now, deleted_by = v_actor, deleted_by_name = v_actor_name
    WHERE id = p_entity_id AND archived_at IS NULL
    RETURNING project_id INTO v_project_id;
   GET DIAGNOSTICS v_affected = ROW_COUNT;

  WHEN 'quantity_item' THEN
   v_table_name := 'quantity_items';
   UPDATE app.quantity_items
    SET archived_at = v_now, deleted_by = v_actor, deleted_by_name = v_actor_name
    WHERE id = p_entity_id AND archived_at IS NULL
    RETURNING project_id INTO v_project_id;
   GET DIAGNOSTICS v_affected = ROW_COUNT;

  WHEN 'notebook_note' THEN
   v_table_name := 'notebook_notes';
   UPDATE app.notebook_notes
    SET archived_at = v_now, deleted_by = v_actor, deleted_by_name = v_actor_name
    WHERE id = p_entity_id AND archived_at IS NULL
    RETURNING project_id INTO v_project_id;
   GET DIAGNOSTICS v_affected = ROW_COUNT;

  WHEN 'notebook_attachment' THEN
   v_table_name := 'notebook_attachments';
   UPDATE app.notebook_attachments
    SET archived_at = v_now, deleted_by = v_actor, deleted_by_name = v_actor_name
    WHERE id = p_entity_id AND archived_at IS NULL
    RETURNING project_id INTO v_project_id;
   GET DIAGNOSTICS v_affected = ROW_COUNT;

  ELSE
   RAISE EXCEPTION 'UNSUPPORTED_ENTITY_TYPE' USING ERRCODE = '22023';
 END CASE;

 IF v_affected <> 1 THEN
  RAISE EXCEPTION 'ENTITY_NOT_FOUND' USING ERRCODE = 'P0002';
 END IF;

 INSERT INTO app.audit_events(table_name, record_id, operation, actor_id, project_id, after_data)
 VALUES (
  v_table_name,
  p_entity_id::text,
  'SOFT_DELETE',
  v_actor,
  v_project_id,
  jsonb_build_object(
   'entityType', p_entity_type,
   'deletedAt', v_now,
   'deletedBy', v_actor,
   'deletedByName', v_actor_name
  )
 );

 RETURN jsonb_build_object(
  'deleted', true,
  'entityType', p_entity_type,
  'entityId', p_entity_id,
  'deletedAt', v_now,
  'deletedBy', v_actor,
  'deletedByName', v_actor_name
 );
END $$;

-- 6. Unified Restore RPC with hierarchical parent check & optional parent restore
CREATE OR REPLACE FUNCTION app.restore_entity(
 p_entity_type text,
 p_entity_id uuid,
 p_restore_parent boolean DEFAULT false
)
 RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
 v_actor uuid := internal.actor();
 v_actor_name text;
 v_now timestamptz := clock_timestamp();
 v_project_id uuid := NULL;
 v_visit_id uuid := NULL;
 v_note_id uuid := NULL;
 v_table_name text;
 v_affected integer := 0;
 v_restored_parent boolean := false;
BEGIN
 IF NOT internal.active_user() THEN
  RAISE EXCEPTION 'Active user required' USING ERRCODE = '42501';
 END IF;

 SELECT display_name INTO v_actor_name FROM app.users WHERE id = v_actor;
 v_actor_name := coalesce(v_actor_name, '');

 -- Look up parent references before restoring
 CASE p_entity_type
  WHEN 'project' THEN
   v_table_name := 'projects';
   v_project_id := p_entity_id;
  WHEN 'mosque' THEN
   v_table_name := 'mosque_files';
  WHEN 'visit' THEN
   v_table_name := 'visits';
   SELECT project_id INTO v_project_id FROM app.visits WHERE id = p_entity_id AND archived_at IS NOT NULL;
  WHEN 'document' THEN
   v_table_name := 'project_documents';
   SELECT project_id INTO v_project_id FROM app.project_documents WHERE id = p_entity_id AND archived_at IS NOT NULL;
  WHEN 'form_submission' THEN
   v_table_name := 'engineering_form_submissions';
   SELECT project_id INTO v_project_id FROM app.engineering_form_submissions WHERE id = p_entity_id AND archived_at IS NOT NULL;
  WHEN 'issue' THEN
   v_table_name := 'project_issues';
   SELECT project_id INTO v_project_id FROM app.project_issues WHERE id = p_entity_id AND archived_at IS NOT NULL;
  WHEN 'lesson' THEN
   v_table_name := 'lessons_learned';
   SELECT source_project_id INTO v_project_id FROM app.lessons_learned WHERE id = p_entity_id AND archived_at IS NOT NULL;
  WHEN 'attachment' THEN
   v_table_name := 'attachments';
   SELECT project_id, visit_id INTO v_project_id, v_visit_id FROM app.attachments WHERE id = p_entity_id AND archived_at IS NOT NULL;
  WHEN 'observation' THEN
   v_table_name := 'observations';
   SELECT project_id, visit_id INTO v_project_id, v_visit_id FROM app.observations WHERE id = p_entity_id AND archived_at IS NOT NULL;
  WHEN 'measurement' THEN
   v_table_name := 'measurements';
   SELECT project_id INTO v_project_id FROM app.measurements WHERE id = p_entity_id AND archived_at IS NOT NULL;
  WHEN 'quantity_item' THEN
   v_table_name := 'quantity_items';
   SELECT project_id INTO v_project_id FROM app.quantity_items WHERE id = p_entity_id AND archived_at IS NOT NULL;
  WHEN 'notebook_note' THEN
   v_table_name := 'notebook_notes';
   SELECT project_id INTO v_project_id FROM app.notebook_notes WHERE id = p_entity_id AND archived_at IS NOT NULL;
  WHEN 'notebook_attachment' THEN
   v_table_name := 'notebook_attachments';
   SELECT project_id, note_id INTO v_project_id, v_note_id FROM app.notebook_attachments WHERE id = p_entity_id AND archived_at IS NOT NULL;
  ELSE
   RAISE EXCEPTION 'UNSUPPORTED_ENTITY_TYPE' USING ERRCODE = '22023';
 END CASE;

 -- Enforce hierarchical parent check for project-scoped children (lessons are association-wide so independent)
 IF p_entity_type NOT IN ('project', 'mosque', 'lesson') AND v_project_id IS NOT NULL THEN
  IF EXISTS (SELECT 1 FROM app.projects WHERE id = v_project_id AND archived_at IS NOT NULL) THEN
   IF NOT p_restore_parent THEN
    RAISE EXCEPTION 'PARENT_PROJECT_DELETED' USING ERRCODE = '23514';
   END IF;
   UPDATE app.projects
    SET archived_at = NULL, deleted_by = NULL, deleted_by_name = NULL
    WHERE id = v_project_id AND archived_at IS NOT NULL;
   INSERT INTO app.audit_events(table_name, record_id, operation, actor_id, project_id, after_data)
   VALUES (
    'projects',
    v_project_id::text,
    'RESTORE',
    v_actor,
    v_project_id,
    jsonb_build_object('entityType', 'project', 'restoredAt', v_now, 'restoredBy', v_actor, 'restoredByName', v_actor_name, 'viaChildRestore', true)
   );
   v_restored_parent := true;
  END IF;
 END IF;

 IF v_visit_id IS NOT NULL THEN
  IF EXISTS (SELECT 1 FROM app.visits WHERE id = v_visit_id AND archived_at IS NOT NULL) THEN
   IF NOT p_restore_parent THEN
    RAISE EXCEPTION 'PARENT_VISIT_DELETED' USING ERRCODE = '23514';
   END IF;
   UPDATE app.visits
    SET archived_at = NULL, deleted_by = NULL, deleted_by_name = NULL
    WHERE id = v_visit_id AND archived_at IS NOT NULL;
   INSERT INTO app.audit_events(table_name, record_id, operation, actor_id, project_id, after_data)
   VALUES (
    'visits',
    v_visit_id::text,
    'RESTORE',
    v_actor,
    v_project_id,
    jsonb_build_object('entityType', 'visit', 'restoredAt', v_now, 'restoredBy', v_actor, 'restoredByName', v_actor_name, 'viaChildRestore', true)
   );
   v_restored_parent := true;
  END IF;
 END IF;

 IF v_note_id IS NOT NULL THEN
  IF EXISTS (SELECT 1 FROM app.notebook_notes WHERE id = v_note_id AND archived_at IS NOT NULL) THEN
   IF NOT p_restore_parent THEN
    RAISE EXCEPTION 'PARENT_NOTE_DELETED' USING ERRCODE = '23514';
   END IF;
   UPDATE app.notebook_notes
    SET archived_at = NULL, deleted_by = NULL, deleted_by_name = NULL
    WHERE id = v_note_id AND archived_at IS NOT NULL;
   INSERT INTO app.audit_events(table_name, record_id, operation, actor_id, project_id, after_data)
   VALUES (
    'notebook_notes',
    v_note_id::text,
    'RESTORE',
    v_actor,
    v_project_id,
    jsonb_build_object('entityType', 'notebook_note', 'restoredAt', v_now, 'restoredBy', v_actor, 'restoredByName', v_actor_name, 'viaChildRestore', true)
   );
   v_restored_parent := true;
  END IF;
 END IF;

 -- Restore the target entity
 EXECUTE format(
  'UPDATE app.%I SET archived_at = NULL, deleted_by = NULL, deleted_by_name = NULL WHERE id = $1 AND archived_at IS NOT NULL',
  v_table_name
 ) USING p_entity_id;
 GET DIAGNOSTICS v_affected = ROW_COUNT;

 IF v_affected <> 1 THEN
  RAISE EXCEPTION 'ENTITY_NOT_FOUND' USING ERRCODE = 'P0002';
 END IF;

 INSERT INTO app.audit_events(table_name, record_id, operation, actor_id, project_id, after_data)
 VALUES (
  v_table_name,
  p_entity_id::text,
  'RESTORE',
  v_actor,
  v_project_id,
  jsonb_build_object(
   'entityType', p_entity_type,
   'restoredAt', v_now,
   'restoredBy', v_actor,
   'restoredByName', v_actor_name,
   'restoredParent', v_restored_parent
  )
 );

 RETURN jsonb_build_object(
  'restored', true,
  'entityType', p_entity_type,
  'entityId', p_entity_id,
  'restoredParent', v_restored_parent
 );
END $$;

-- 7. Unified Trash Listing RPC (SECURITY DEFINER; accessible to any active authenticated user)
CREATE OR REPLACE FUNCTION app.list_trash()
 RETURNS TABLE(
  "entityType" text,
  "entityId" uuid,
  title text,
  subtitle text,
  "projectId" uuid,
  "projectName" text,
  "parentDeleted" boolean,
  "parentDeletedLabel" text,
  "deletedAt" timestamptz,
  "deletedBy" uuid,
  "deletedByName" text
 )
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
 IF NOT internal.active_user() THEN
  RAISE EXCEPTION 'Active user required' USING ERRCODE = '42501';
 END IF;

 RETURN QUERY
 SELECT * FROM (
  -- 1. Projects
  SELECT
   'project'::text AS "entityType",
   p.id AS "entityId",
   p.name AS title,
   coalesce(
    (SELECT mf.name FROM app.project_mosque_links l JOIN app.mosque_files mf ON mf.id = l.mosque_file_id WHERE l.project_id = p.id LIMIT 1),
    ''
   ) AS subtitle,
   p.id AS "projectId",
   p.name AS "projectName",
   false AS "parentDeleted",
   ''::text AS "parentDeletedLabel",
   p.archived_at AS "deletedAt",
   p.deleted_by AS "deletedBy",
   coalesce(nullif(p.deleted_by_name, ''), u.display_name, '') AS "deletedByName"
  FROM app.projects p
  LEFT JOIN app.users u ON u.id = p.deleted_by
  WHERE p.archived_at IS NOT NULL

  UNION ALL
  -- 2. Mosque files
  SELECT
   'mosque'::text,
   mf.id,
   mf.name,
   coalesce(mf.location, ''),
   NULL::uuid,
   ''::text,
   false,
   ''::text,
   mf.archived_at,
   mf.deleted_by,
   coalesce(nullif(mf.deleted_by_name, ''), u.display_name, '')
  FROM app.mosque_files mf
  LEFT JOIN app.users u ON u.id = mf.deleted_by
  WHERE mf.archived_at IS NOT NULL

  UNION ALL
  -- 3. Visits / Daily follow-up sessions
  SELECT
   'visit'::text,
   v.id,
   'زيارة ميدانية — ' || to_char(v.occurred_at AT TIME ZONE 'Asia/Riyadh', 'YYYY/MM/DD HH24:MI'),
   left(coalesce(v.notes, ''), 120),
   v.project_id,
   coalesce(p.name, ''),
   (p.archived_at IS NOT NULL),
   CASE WHEN p.archived_at IS NOT NULL THEN 'المشروع الأب محذوف: ' || coalesce(p.name, '') ELSE '' END,
   v.archived_at,
   v.deleted_by,
   coalesce(nullif(v.deleted_by_name, ''), u.display_name, '')
  FROM app.visits v
  LEFT JOIN app.projects p ON p.id = v.project_id
  LEFT JOIN app.users u ON u.id = v.deleted_by
  WHERE v.archived_at IS NOT NULL

  UNION ALL
  -- 4. Project Documents Vault
  SELECT
   'document'::text,
   d.id,
   d.title,
   coalesce(d.original_filename, ''),
   d.project_id,
   coalesce(p.name, ''),
   (p.archived_at IS NOT NULL),
   CASE WHEN p.archived_at IS NOT NULL THEN 'المشروع الأب محذوف: ' || coalesce(p.name, '') ELSE '' END,
   d.archived_at,
   d.deleted_by,
   coalesce(nullif(d.deleted_by_name, ''), u.display_name, '')
  FROM app.project_documents d
  LEFT JOIN app.projects p ON p.id = d.project_id
  LEFT JOIN app.users u ON u.id = d.deleted_by
  WHERE d.archived_at IS NOT NULL

  UNION ALL
  -- 5. Engineering Form Submissions (NEVER templates)
  SELECT
   'form_submission'::text,
   s.id,
   coalesce(nullif(btrim(s.title), ''), s.template_code || ' — ' || s.template_title),
   s.template_code || ' · ' || coalesce(s.stage_name, ''),
   s.project_id,
   coalesce(p.name, ''),
   (p.archived_at IS NOT NULL),
   CASE WHEN p.archived_at IS NOT NULL THEN 'المشروع الأب محذوف: ' || coalesce(p.name, '') ELSE '' END,
   s.archived_at,
   s.deleted_by,
   coalesce(nullif(s.deleted_by_name, ''), u.display_name, '')
  FROM app.engineering_form_submissions s
  LEFT JOIN app.projects p ON p.id = s.project_id
  LEFT JOIN app.users u ON u.id = s.deleted_by
  WHERE s.archived_at IS NOT NULL

  UNION ALL
  -- 6. Project Issues / Contractor Defects
  SELECT
   'issue'::text,
   i.id,
   i.title,
   left(coalesce(i.description, ''), 120),
   i.project_id,
   coalesce(p.name, ''),
   (p.archived_at IS NOT NULL),
   CASE WHEN p.archived_at IS NOT NULL THEN 'المشروع الأب محذوف: ' || coalesce(p.name, '') ELSE '' END,
   i.archived_at,
   i.deleted_by,
   coalesce(nullif(i.deleted_by_name, ''), u.display_name, '')
  FROM app.project_issues i
  LEFT JOIN app.projects p ON p.id = i.project_id
  LEFT JOIN app.users u ON u.id = i.deleted_by
  WHERE i.archived_at IS NOT NULL

  UNION ALL
  -- 7. Association Lessons Learned Bank
  SELECT
   'lesson'::text,
   l.id,
   l.title,
   coalesce(l.source_mosque_name, l.source_project_name, ''),
   l.source_project_id,
   coalesce(l.source_project_name, ''),
   false,
   ''::text,
   l.archived_at,
   l.deleted_by,
   coalesce(nullif(l.deleted_by_name, ''), u.display_name, '')
  FROM app.lessons_learned l
  LEFT JOIN app.users u ON u.id = l.deleted_by
  WHERE l.archived_at IS NOT NULL

  UNION ALL
  -- 8. Daily Follow-Up / Visit / Observation Photos
  SELECT
   'attachment'::text,
   a.id,
   coalesce(nullif(btrim(a.caption), ''), nullif(btrim(a.original_filename), ''), 'صورة ميدانية'),
   coalesce(a.original_filename, ''),
   a.project_id,
   coalesce(p.name, ''),
   (p.archived_at IS NOT NULL OR v.archived_at IS NOT NULL),
   CASE
    WHEN p.archived_at IS NOT NULL THEN 'المشروع الأب محذوف: ' || coalesce(p.name, '')
    WHEN v.archived_at IS NOT NULL THEN 'الزيارة الأب محذوفة'
    ELSE ''
   END,
   a.archived_at,
   a.deleted_by,
   coalesce(nullif(a.deleted_by_name, ''), u.display_name, '')
  FROM app.attachments a
  LEFT JOIN app.projects p ON p.id = a.project_id
  LEFT JOIN app.visits v ON v.id = a.visit_id
  LEFT JOIN app.users u ON u.id = a.deleted_by
  WHERE a.archived_at IS NOT NULL

  UNION ALL
  -- 9. Field Observations
  SELECT
   'observation'::text,
   o.id,
   left(o.description, 120),
   coalesce(o.location, ''),
   o.project_id,
   coalesce(p.name, ''),
   (p.archived_at IS NOT NULL OR v.archived_at IS NOT NULL),
   CASE
    WHEN p.archived_at IS NOT NULL THEN 'المشروع الأب محذوف: ' || coalesce(p.name, '')
    WHEN v.archived_at IS NOT NULL THEN 'الزيارة الأب محذوفة'
    ELSE ''
   END,
   o.archived_at,
   o.deleted_by,
   coalesce(nullif(o.deleted_by_name, ''), u.display_name, '')
  FROM app.observations o
  LEFT JOIN app.projects p ON p.id = o.project_id
  LEFT JOIN app.visits v ON v.id = o.visit_id
  LEFT JOIN app.users u ON u.id = o.deleted_by
  WHERE o.archived_at IS NOT NULL

  UNION ALL
  -- 10a. Measurements
  SELECT
   'measurement'::text,
   m.id,
   coalesce(nullif(btrim(m.label), ''), 'مقاس (' || m.method || ')'),
   left(coalesce(m.notes, ''), 100),
   m.project_id,
   coalesce(p.name, ''),
   (p.archived_at IS NOT NULL),
   CASE WHEN p.archived_at IS NOT NULL THEN 'المشروع الأب محذوف: ' || coalesce(p.name, '') ELSE '' END,
   m.archived_at,
   m.deleted_by,
   coalesce(nullif(m.deleted_by_name, ''), u.display_name, '')
  FROM app.measurements m
  LEFT JOIN app.projects p ON p.id = m.project_id
  LEFT JOIN app.users u ON u.id = m.deleted_by
  WHERE m.archived_at IS NOT NULL

  UNION ALL
  -- 10b. Quantity Items
  SELECT
   'quantity_item'::text,
   q.id,
   q.description,
   q.item_key || ' · ' || q.unit,
   q.project_id,
   coalesce(p.name, ''),
   (p.archived_at IS NOT NULL),
   CASE WHEN p.archived_at IS NOT NULL THEN 'المشروع الأب محذوف: ' || coalesce(p.name, '') ELSE '' END,
   q.archived_at,
   q.deleted_by,
   coalesce(nullif(q.deleted_by_name, ''), u.display_name, '')
  FROM app.quantity_items q
  LEFT JOIN app.projects p ON p.id = q.project_id
  LEFT JOIN app.users u ON u.id = q.deleted_by
  WHERE q.archived_at IS NOT NULL

  UNION ALL
  -- 11a. Notebook Notes
  SELECT
   'notebook_note'::text,
   n.id,
   coalesce(nullif(btrim(n.title), ''), left(n.body, 80), 'ملاحظة كشكول'),
   left(coalesce(n.body, ''), 120),
   n.project_id,
   coalesce(p.name, 'الكشكول العام'),
   (n.project_id IS NOT NULL AND p.archived_at IS NOT NULL),
   CASE WHEN n.project_id IS NOT NULL AND p.archived_at IS NOT NULL THEN 'المشروع الأب محذوف: ' || coalesce(p.name, '') ELSE '' END,
   n.archived_at,
   n.deleted_by,
   coalesce(nullif(n.deleted_by_name, ''), u.display_name, '')
  FROM app.notebook_notes n
  LEFT JOIN app.projects p ON p.id = n.project_id
  LEFT JOIN app.users u ON u.id = n.deleted_by
  WHERE n.archived_at IS NOT NULL

  UNION ALL
  -- 11b. Notebook Attachments
  SELECT
   'notebook_attachment'::text,
   na.id,
   coalesce(nullif(btrim(na.original_filename), ''), 'مرفق كشكول'),
   coalesce(n.title, ''),
   na.project_id,
   coalesce(p.name, 'الكشكول العام'),
   ((na.project_id IS NOT NULL AND p.archived_at IS NOT NULL) OR n.archived_at IS NOT NULL),
   CASE
    WHEN na.project_id IS NOT NULL AND p.archived_at IS NOT NULL THEN 'المشروع الأب محذوف: ' || coalesce(p.name, '')
    WHEN n.archived_at IS NOT NULL THEN 'الملاحظة الأب محذوفة'
    ELSE ''
   END,
   na.archived_at,
   na.deleted_by,
   coalesce(nullif(na.deleted_by_name, ''), u.display_name, '')
  FROM app.notebook_attachments na
  LEFT JOIN app.notebook_notes n ON n.id = na.note_id
  LEFT JOIN app.projects p ON p.id = na.project_id
  LEFT JOIN app.users u ON u.id = na.deleted_by
  WHERE na.archived_at IS NOT NULL
 ) AS unified_trash
 ORDER BY "deletedAt" DESC;
END $$;

GRANT EXECUTE ON FUNCTION
 app.soft_delete_entity(text, uuid),
 app.restore_entity(text, uuid, boolean),
 app.list_trash()
TO masajid_runtime;
