-- Migration 020: Form Automatic Ownership, Post-Approval Locking, Ownership Management,
-- Rafid Transfer Markers (Forms & Daily Visits), and Strict Trash Guards.
-- Strictly append-only within the reserved core/projects range (001-399):
-- preserves migrations 001-019 untouched and grants ZERO table-level DELETE to masajid_runtime.

SET LOCAL ROLE masajid_owner;

-- 1. Ownership, locking, approval, and Rafid transfer columns on app.engineering_form_submissions
ALTER TABLE app.engineering_form_submissions
 ADD COLUMN IF NOT EXISTS owner_user_id uuid REFERENCES app.users(id),
 ADD COLUMN IF NOT EXISTS owner_name text NOT NULL DEFAULT '',
 ADD COLUMN IF NOT EXISTS claimed_at timestamptz,
 ADD COLUMN IF NOT EXISTS is_locked boolean NOT NULL DEFAULT false,
 ADD COLUMN IF NOT EXISTS approved_by uuid REFERENCES app.users(id),
 ADD COLUMN IF NOT EXISTS approved_by_name text NOT NULL DEFAULT '',
 ADD COLUMN IF NOT EXISTS approved_at timestamptz,
 ADD COLUMN IF NOT EXISTS rafid_transferred_at timestamptz,
 ADD COLUMN IF NOT EXISTS rafid_transferred_by uuid REFERENCES app.users(id),
 ADD COLUMN IF NOT EXISTS rafid_transferred_by_name text NOT NULL DEFAULT '';

CREATE INDEX IF NOT EXISTS eng_submissions_owner_idx
 ON app.engineering_form_submissions(project_id, owner_user_id)
 WHERE archived_at IS NULL;

-- Safe backfill for existing submissions:
-- Existing saved submissions keep their creator as owner; already-completed ones become locked & approved.
UPDATE app.engineering_form_submissions
SET owner_user_id = created_by,
    owner_name = created_by_name,
    claimed_at = created_at
WHERE owner_user_id IS NULL;

UPDATE app.engineering_form_submissions
SET is_locked = true,
    approved_by = COALESCE(approved_by, created_by),
    approved_by_name = CASE WHEN approved_by_name = '' THEN created_by_name ELSE approved_by_name END,
    approved_at = COALESCE(approved_at, updated_at)
WHERE status = 'completed' AND is_locked = false;

-- 2. Department manager helper for projects module
CREATE OR REPLACE FUNCTION internal.is_projects_dept_manager() RETURNS boolean
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
 SELECT internal.active_user()
  AND internal.account_type() = 'internal'
  AND (
   internal.has_role('system_admin')
   OR internal.has_module_access('projects', 'dept_manager')
  )
$$;

-- 3. Update internal.edits_form_submission(s):
--    - Locked submissions cannot be edited by anyone until unlocked.
--    - Viewers (and external accounts) cannot edit.
--    - Unlocked drafts can be edited by dept_manager/system_admin, OR by a project member/manager
--      when unowned (owner_user_id IS NULL) or owned by the actor (owner_user_id = internal.actor()).
CREATE OR REPLACE FUNCTION internal.edits_form_submission(s uuid) RETURNS boolean
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
 SELECT internal.active_user()
  AND internal.account_type() = 'internal'
  AND internal.has_module_access('projects', 'supervisor')
  AND EXISTS(
   SELECT 1 FROM app.engineering_form_submissions sub
   WHERE sub.id = s
     AND sub.archived_at IS NULL
     AND sub.is_locked = false
     AND (
      internal.is_projects_dept_manager()
      OR (
       (internal.manages(sub.project_id) OR internal.member_of(sub.project_id))
       AND (sub.owner_user_id IS NULL OR sub.owner_user_id = internal.actor())
      )
     )
  )
$$;

-- 4. Form ownership & lock management RPCs (all audited in app.audit_events)

-- Unlock a locked/approved form (dept_manager / system_admin only)
CREATE OR REPLACE FUNCTION app.unlock_form_submission(p_project_id uuid, p_submission_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
 v_actor uuid := internal.actor();
 v_affected integer := 0;
BEGIN
 IF NOT internal.is_projects_dept_manager() THEN
  RAISE EXCEPTION 'DEPT_MANAGER_REQUIRED' USING ERRCODE = '42501';
 END IF;

 UPDATE app.engineering_form_submissions
  SET is_locked = false,
      status = 'draft'
  WHERE project_id = p_project_id
    AND id = p_submission_id
    AND archived_at IS NULL;
 GET DIAGNOSTICS v_affected = ROW_COUNT;

 IF v_affected <> 1 THEN
  RETURN false;
 END IF;

 INSERT INTO app.audit_events(table_name, record_id, operation, actor_id, project_id, after_data)
 VALUES (
  'engineering_form_submissions',
  p_submission_id::text,
  'FORM_UNLOCK',
  v_actor,
  p_project_id,
  jsonb_build_object('isLocked', false, 'status', 'draft')
 );

 RETURN true;
END $$;

-- Release form ownership (clears owner_user_id -> available for any supervisor to claim)
-- Allowed for dept_manager / system_admin, OR for the current owner if the draft is unlocked.
CREATE OR REPLACE FUNCTION app.release_form_submission(p_project_id uuid, p_submission_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
 v_actor uuid := internal.actor();
 v_is_mgr boolean := internal.is_projects_dept_manager();
 v_owner uuid;
 v_locked boolean;
BEGIN
 IF NOT internal.active_user() OR internal.account_type() <> 'internal' THEN
  RAISE EXCEPTION 'Active internal user required' USING ERRCODE = '42501';
 END IF;

 SELECT owner_user_id, is_locked INTO v_owner, v_locked
 FROM app.engineering_form_submissions
 WHERE project_id = p_project_id AND id = p_submission_id AND archived_at IS NULL
 FOR UPDATE;

 IF NOT FOUND THEN
  RETURN false;
 END IF;

 IF v_locked AND NOT v_is_mgr THEN
  RAISE EXCEPTION 'FORM_LOCKED' USING ERRCODE = '42501';
 END IF;

 IF NOT v_is_mgr AND (v_owner IS NULL OR v_owner <> v_actor) THEN
  RAISE EXCEPTION 'FORM_OWNED_BY_OTHER' USING ERRCODE = '42501';
 END IF;

 UPDATE app.engineering_form_submissions
  SET owner_user_id = NULL,
      owner_name = '',
      claimed_at = NULL
  WHERE project_id = p_project_id AND id = p_submission_id AND archived_at IS NULL;

 INSERT INTO app.audit_events(table_name, record_id, operation, actor_id, project_id, after_data)
 VALUES (
  'engineering_form_submissions',
  p_submission_id::text,
  'FORM_RELEASE',
  v_actor,
  p_project_id,
  jsonb_build_object('previousOwnerId', v_owner, 'ownerUserId', NULL)
 );

 RETURN true;
END $$;

-- Transfer form ownership to another active internal user (dept_manager / system_admin only)
CREATE OR REPLACE FUNCTION app.transfer_form_submission(
 p_project_id uuid,
 p_submission_id uuid,
 p_new_owner_id uuid
) RETURNS boolean
 LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
 v_actor uuid := internal.actor();
 v_new_name text;
 v_prev_owner uuid;
BEGIN
 IF NOT internal.is_projects_dept_manager() THEN
  RAISE EXCEPTION 'DEPT_MANAGER_REQUIRED' USING ERRCODE = '42501';
 END IF;

 SELECT display_name INTO v_new_name
 FROM app.users
 WHERE id = p_new_owner_id AND active AND account_type = 'internal';
 IF v_new_name IS NULL THEN
  RAISE EXCEPTION 'Target owner must be an active internal user' USING ERRCODE = '23514';
 END IF;

 SELECT owner_user_id INTO v_prev_owner
 FROM app.engineering_form_submissions
 WHERE project_id = p_project_id AND id = p_submission_id AND archived_at IS NULL
 FOR UPDATE;
 IF NOT FOUND THEN
  RETURN false;
 END IF;

 UPDATE app.engineering_form_submissions
  SET owner_user_id = p_new_owner_id,
      owner_name = v_new_name,
      claimed_at = clock_timestamp()
  WHERE project_id = p_project_id AND id = p_submission_id AND archived_at IS NULL;

 INSERT INTO app.audit_events(table_name, record_id, operation, actor_id, project_id, after_data)
 VALUES (
  'engineering_form_submissions',
  p_submission_id::text,
  'FORM_TRANSFER',
  v_actor,
  p_project_id,
  jsonb_build_object(
   'previousOwnerId', v_prev_owner,
   'newOwnerId', p_new_owner_id,
   'newOwnerName', v_new_name
  )
 );

 RETURN true;
END $$;

-- 5. Narrow Rafid Transfer Markers (accessible to viewer, supervisor, dept_manager, system_admin)

-- Mark/unmark an approved form submission as transferred to Rafid (touches ONLY rafid_transferred_* columns)
CREATE OR REPLACE FUNCTION app.set_form_rafid_transferred(
 p_project_id uuid,
 p_submission_id uuid,
 p_transferred boolean
) RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
 v_actor uuid := internal.actor();
 v_actor_name text;
 v_status text;
 v_now timestamptz := clock_timestamp();
BEGIN
 IF NOT internal.can_read(p_project_id) OR NOT internal.has_module_access('projects', 'viewer') THEN
  RAISE EXCEPTION 'Permission denied' USING ERRCODE = '42501';
 END IF;

 SELECT status INTO v_status
 FROM app.engineering_form_submissions
 WHERE project_id = p_project_id AND id = p_submission_id AND archived_at IS NULL
 FOR UPDATE;
 IF NOT FOUND THEN
  RAISE EXCEPTION 'ENTITY_NOT_FOUND' USING ERRCODE = 'P0002';
 END IF;
 IF v_status <> 'completed' THEN
  RAISE EXCEPTION 'FORM_NOT_APPROVED' USING ERRCODE = '23514';
 END IF;

 SELECT display_name INTO v_actor_name FROM app.users WHERE id = v_actor;
 v_actor_name := coalesce(v_actor_name, '');

 IF p_transferred THEN
  UPDATE app.engineering_form_submissions
   SET rafid_transferred_at = v_now,
       rafid_transferred_by = v_actor,
       rafid_transferred_by_name = v_actor_name
   WHERE project_id = p_project_id AND id = p_submission_id AND archived_at IS NULL;
 ELSE
  UPDATE app.engineering_form_submissions
   SET rafid_transferred_at = NULL,
       rafid_transferred_by = NULL,
       rafid_transferred_by_name = ''
   WHERE project_id = p_project_id AND id = p_submission_id AND archived_at IS NULL;
 END IF;

 INSERT INTO app.audit_events(table_name, record_id, operation, actor_id, project_id, after_data)
 VALUES (
  'engineering_form_submissions',
  p_submission_id::text,
  'FORM_RAFID_MARK',
  v_actor,
  p_project_id,
  jsonb_build_object(
   'transferred', p_transferred,
   'transferredAt', CASE WHEN p_transferred THEN v_now ELSE NULL END,
   'transferredBy', CASE WHEN p_transferred THEN v_actor ELSE NULL END,
   'transferredByName', CASE WHEN p_transferred THEN v_actor_name ELSE '' END
  )
 );

 RETURN jsonb_build_object(
  'transferred', p_transferred,
  'rafidTransferredAt', CASE WHEN p_transferred THEN v_now ELSE NULL END,
  'rafidTransferredBy', CASE WHEN p_transferred THEN v_actor ELSE NULL END,
  'rafidTransferredByName', CASE WHEN p_transferred THEN v_actor_name ELSE '' END
 );
END $$;

-- Mark/unmark a daily visit as uploaded to Rafid (viewer-safe: mutates ONLY rafidStatus/rafidUploadedAt)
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
BEGIN
 IF NOT internal.can_read(p_project_id) OR NOT internal.has_module_access('projects', 'viewer') THEN
  RAISE EXCEPTION 'Permission denied' USING ERRCODE = '42501';
 END IF;
 IF p_status NOT IN ('pending', 'uploaded') THEN
  RAISE EXCEPTION 'Invalid rafid status' USING ERRCODE = '23514';
 END IF;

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
  SET follow_up_actions = v_updated_raw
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
   'rafidUploadedAt', CASE WHEN p_status = 'uploaded' THEN v_now ELSE NULL END
  )
 );

 RETURN jsonb_build_object(
  'visitId', p_visit_id,
  'rafidStatus', p_status,
  'rafidUploadedAt', CASE WHEN p_status = 'uploaded' THEN v_now ELSE NULL END
 );
END $$;

-- 6. Tighten Trash Bin RPCs (soft delete, list, restore, purge)

-- Soft delete:
--   - Blocked completely for viewer / external accounts (VIEWER_FORBIDDEN)
--   - Locked forms cannot be deleted by anyone (FORM_LOCKED)
--   - Forms owned by another user cannot be deleted except by dept_manager / system_admin (FORM_OWNED_BY_OTHER)
--   - Supervisors can delete only their own unlocked items; dept_manager / system_admin can delete unlocked items
CREATE OR REPLACE FUNCTION app.soft_delete_entity(p_entity_type text, p_entity_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
 v_actor uuid := internal.actor();
 v_actor_name text;
 v_is_mgr boolean := internal.is_projects_dept_manager();
 v_now timestamptz := clock_timestamp();
 v_project_id uuid := NULL;
 v_table_name text;
 v_affected integer := 0;
 v_owner uuid;
 v_created_by uuid;
 v_locked boolean;
BEGIN
 IF NOT internal.active_user() OR internal.account_type() <> 'internal' THEN
  RAISE EXCEPTION 'VIEWER_FORBIDDEN' USING ERRCODE = '42501';
 END IF;
 IF NOT internal.has_module_access('projects', 'supervisor') THEN
  RAISE EXCEPTION 'VIEWER_FORBIDDEN' USING ERRCODE = '42501';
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
   SELECT created_by INTO v_created_by FROM app.projects WHERE id = p_entity_id AND archived_at IS NULL;
   IF FOUND AND NOT v_is_mgr AND v_created_by <> v_actor THEN
    RAISE EXCEPTION 'OWNERSHIP_REQUIRED' USING ERRCODE = '42501';
   END IF;
   UPDATE app.projects
    SET archived_at = v_now, deleted_by = v_actor, deleted_by_name = v_actor_name
    WHERE id = p_entity_id AND archived_at IS NULL;
   GET DIAGNOSTICS v_affected = ROW_COUNT;

  WHEN 'mosque' THEN
   v_table_name := 'mosque_files';
   SELECT created_by INTO v_created_by FROM app.mosque_files WHERE id = p_entity_id AND archived_at IS NULL;
   IF FOUND AND NOT v_is_mgr AND v_created_by <> v_actor THEN
    RAISE EXCEPTION 'OWNERSHIP_REQUIRED' USING ERRCODE = '42501';
   END IF;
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
   SELECT created_by INTO v_created_by FROM app.visits WHERE id = p_entity_id AND archived_at IS NULL;
   IF FOUND AND NOT v_is_mgr AND v_created_by <> v_actor THEN
    RAISE EXCEPTION 'OWNERSHIP_REQUIRED' USING ERRCODE = '42501';
   END IF;
   UPDATE app.visits
    SET archived_at = v_now, deleted_by = v_actor, deleted_by_name = v_actor_name
    WHERE id = p_entity_id AND archived_at IS NULL
    RETURNING project_id INTO v_project_id;
   GET DIAGNOSTICS v_affected = ROW_COUNT;

  WHEN 'document' THEN
   v_table_name := 'project_documents';
   SELECT created_by INTO v_created_by FROM app.project_documents WHERE id = p_entity_id AND archived_at IS NULL;
   IF FOUND AND NOT v_is_mgr AND v_created_by <> v_actor THEN
    RAISE EXCEPTION 'OWNERSHIP_REQUIRED' USING ERRCODE = '42501';
   END IF;
   UPDATE app.project_documents
    SET archived_at = v_now, deleted_by = v_actor, deleted_by_name = v_actor_name
    WHERE id = p_entity_id AND archived_at IS NULL
    RETURNING project_id INTO v_project_id;
   GET DIAGNOSTICS v_affected = ROW_COUNT;

  WHEN 'form_submission' THEN
   v_table_name := 'engineering_form_submissions';
   SELECT owner_user_id, created_by, is_locked
   INTO v_owner, v_created_by, v_locked
   FROM app.engineering_form_submissions
   WHERE id = p_entity_id AND archived_at IS NULL;
   IF FOUND THEN
    IF v_locked THEN
     RAISE EXCEPTION 'FORM_LOCKED' USING ERRCODE = '42501';
    END IF;
    IF NOT v_is_mgr AND COALESCE(v_owner, v_created_by) <> v_actor THEN
     RAISE EXCEPTION 'FORM_OWNED_BY_OTHER' USING ERRCODE = '42501';
    END IF;
   END IF;
   UPDATE app.engineering_form_submissions
    SET archived_at = v_now, deleted_by = v_actor, deleted_by_name = v_actor_name
    WHERE id = p_entity_id AND archived_at IS NULL
    RETURNING project_id INTO v_project_id;
   GET DIAGNOSTICS v_affected = ROW_COUNT;

  WHEN 'issue' THEN
   v_table_name := 'project_issues';
   SELECT created_by INTO v_created_by FROM app.project_issues WHERE id = p_entity_id AND archived_at IS NULL;
   IF FOUND AND NOT v_is_mgr AND v_created_by <> v_actor THEN
    RAISE EXCEPTION 'OWNERSHIP_REQUIRED' USING ERRCODE = '42501';
   END IF;
   UPDATE app.project_issues
    SET archived_at = v_now, deleted_by = v_actor, deleted_by_name = v_actor_name
    WHERE id = p_entity_id AND archived_at IS NULL
    RETURNING project_id INTO v_project_id;
   GET DIAGNOSTICS v_affected = ROW_COUNT;

  WHEN 'lesson' THEN
   v_table_name := 'lessons_learned';
   SELECT created_by INTO v_created_by FROM app.lessons_learned WHERE id = p_entity_id AND archived_at IS NULL;
   IF FOUND AND NOT v_is_mgr AND v_created_by <> v_actor THEN
    RAISE EXCEPTION 'OWNERSHIP_REQUIRED' USING ERRCODE = '42501';
   END IF;
   UPDATE app.lessons_learned
    SET archived_at = v_now, deleted_by = v_actor, deleted_by_name = v_actor_name
    WHERE id = p_entity_id AND archived_at IS NULL
    RETURNING source_project_id INTO v_project_id;
   GET DIAGNOSTICS v_affected = ROW_COUNT;

  WHEN 'attachment' THEN
   v_table_name := 'attachments';
   SELECT created_by INTO v_created_by FROM app.attachments WHERE id = p_entity_id AND archived_at IS NULL;
   IF FOUND AND NOT v_is_mgr AND v_created_by <> v_actor THEN
    RAISE EXCEPTION 'OWNERSHIP_REQUIRED' USING ERRCODE = '42501';
   END IF;
   UPDATE app.attachments
    SET archived_at = v_now, deleted_by = v_actor, deleted_by_name = v_actor_name
    WHERE id = p_entity_id AND archived_at IS NULL
    RETURNING project_id INTO v_project_id;
   GET DIAGNOSTICS v_affected = ROW_COUNT;

  WHEN 'observation' THEN
   v_table_name := 'observations';
   SELECT created_by INTO v_created_by FROM app.observations WHERE id = p_entity_id AND archived_at IS NULL;
   IF FOUND AND NOT v_is_mgr AND v_created_by <> v_actor THEN
    RAISE EXCEPTION 'OWNERSHIP_REQUIRED' USING ERRCODE = '42501';
   END IF;
   UPDATE app.observations
    SET archived_at = v_now, deleted_by = v_actor, deleted_by_name = v_actor_name
    WHERE id = p_entity_id AND archived_at IS NULL
    RETURNING project_id INTO v_project_id;
   GET DIAGNOSTICS v_affected = ROW_COUNT;

  WHEN 'measurement' THEN
   v_table_name := 'measurements';
   SELECT created_by INTO v_created_by FROM app.measurements WHERE id = p_entity_id AND archived_at IS NULL;
   IF FOUND AND NOT v_is_mgr AND v_created_by <> v_actor THEN
    RAISE EXCEPTION 'OWNERSHIP_REQUIRED' USING ERRCODE = '42501';
   END IF;
   UPDATE app.measurements
    SET archived_at = v_now, deleted_by = v_actor, deleted_by_name = v_actor_name
    WHERE id = p_entity_id AND archived_at IS NULL
    RETURNING project_id INTO v_project_id;
   GET DIAGNOSTICS v_affected = ROW_COUNT;

  WHEN 'quantity_item' THEN
   v_table_name := 'quantity_items';
   SELECT created_by INTO v_created_by FROM app.quantity_items WHERE id = p_entity_id AND archived_at IS NULL;
   IF FOUND AND NOT v_is_mgr AND v_created_by <> v_actor THEN
    RAISE EXCEPTION 'OWNERSHIP_REQUIRED' USING ERRCODE = '42501';
   END IF;
   UPDATE app.quantity_items
    SET archived_at = v_now, deleted_by = v_actor, deleted_by_name = v_actor_name
    WHERE id = p_entity_id AND archived_at IS NULL
    RETURNING project_id INTO v_project_id;
   GET DIAGNOSTICS v_affected = ROW_COUNT;

  WHEN 'notebook_note' THEN
   v_table_name := 'notebook_notes';
   SELECT created_by INTO v_created_by FROM app.notebook_notes WHERE id = p_entity_id AND archived_at IS NULL;
   IF FOUND AND NOT v_is_mgr AND v_created_by <> v_actor THEN
    RAISE EXCEPTION 'OWNERSHIP_REQUIRED' USING ERRCODE = '42501';
   END IF;
   UPDATE app.notebook_notes
    SET archived_at = v_now, deleted_by = v_actor, deleted_by_name = v_actor_name
    WHERE id = p_entity_id AND archived_at IS NULL
    RETURNING project_id INTO v_project_id;
   GET DIAGNOSTICS v_affected = ROW_COUNT;

  WHEN 'notebook_attachment' THEN
   v_table_name := 'notebook_attachments';
   SELECT created_by INTO v_created_by FROM app.notebook_attachments WHERE id = p_entity_id AND archived_at IS NULL;
   IF FOUND AND NOT v_is_mgr AND v_created_by <> v_actor THEN
    RAISE EXCEPTION 'OWNERSHIP_REQUIRED' USING ERRCODE = '42501';
   END IF;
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

-- Restore: strictly restricted to dept_manager / system_admin
CREATE OR REPLACE FUNCTION app.restore_entity(
 p_entity_type text,
 p_entity_id uuid,
 p_restore_parent boolean DEFAULT false
) RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
 v_actor uuid := internal.actor();
 v_now timestamptz := clock_timestamp();
 v_project_id uuid := NULL;
 v_visit_id uuid := NULL;
 v_note_id uuid := NULL;
 v_table_name text;
 v_affected integer := 0;
 v_parent_restored boolean := false;
BEGIN
 IF NOT internal.active_user() OR internal.account_type() <> 'internal' THEN
  RAISE EXCEPTION 'VIEWER_FORBIDDEN' USING ERRCODE = '42501';
 END IF;
 IF NOT internal.has_module_access('projects', 'supervisor') THEN
  RAISE EXCEPTION 'VIEWER_FORBIDDEN' USING ERRCODE = '42501';
 END IF;
 IF NOT internal.is_projects_dept_manager() THEN
  RAISE EXCEPTION 'DEPT_MANAGER_REQUIRED' USING ERRCODE = '42501';
 END IF;

 CASE p_entity_type
  WHEN 'project' THEN
   v_table_name := 'projects';
   v_project_id := p_entity_id;
   UPDATE app.projects SET archived_at = NULL, deleted_by = NULL, deleted_by_name = NULL
    WHERE id = p_entity_id AND archived_at IS NOT NULL;
   GET DIAGNOSTICS v_affected = ROW_COUNT;

  WHEN 'mosque' THEN
   v_table_name := 'mosque_files';
   UPDATE app.mosque_files SET archived_at = NULL, deleted_by = NULL, deleted_by_name = NULL
    WHERE id = p_entity_id AND archived_at IS NOT NULL;
   GET DIAGNOSTICS v_affected = ROW_COUNT;

  WHEN 'visit' THEN
   v_table_name := 'visits';
   SELECT project_id INTO v_project_id FROM app.visits WHERE id = p_entity_id AND archived_at IS NOT NULL;
   IF NOT FOUND THEN RAISE EXCEPTION 'ENTITY_NOT_FOUND' USING ERRCODE = 'P0002'; END IF;
   IF EXISTS (SELECT 1 FROM app.projects WHERE id = v_project_id AND archived_at IS NOT NULL) THEN
    IF NOT p_restore_parent THEN RAISE EXCEPTION 'PARENT_PROJECT_DELETED' USING ERRCODE = '23514'; END IF;
    UPDATE app.projects SET archived_at = NULL, deleted_by = NULL, deleted_by_name = NULL WHERE id = v_project_id;
    v_parent_restored := true;
   END IF;
   UPDATE app.visits SET archived_at = NULL, deleted_by = NULL, deleted_by_name = NULL
    WHERE id = p_entity_id AND archived_at IS NOT NULL;
   GET DIAGNOSTICS v_affected = ROW_COUNT;

  WHEN 'document' THEN
   v_table_name := 'project_documents';
   SELECT project_id INTO v_project_id FROM app.project_documents WHERE id = p_entity_id AND archived_at IS NOT NULL;
   IF NOT FOUND THEN RAISE EXCEPTION 'ENTITY_NOT_FOUND' USING ERRCODE = 'P0002'; END IF;
   IF EXISTS (SELECT 1 FROM app.projects WHERE id = v_project_id AND archived_at IS NOT NULL) THEN
    IF NOT p_restore_parent THEN RAISE EXCEPTION 'PARENT_PROJECT_DELETED' USING ERRCODE = '23514'; END IF;
    UPDATE app.projects SET archived_at = NULL, deleted_by = NULL, deleted_by_name = NULL WHERE id = v_project_id;
    v_parent_restored := true;
   END IF;
   UPDATE app.project_documents SET archived_at = NULL, deleted_by = NULL, deleted_by_name = NULL
    WHERE id = p_entity_id AND archived_at IS NOT NULL;
   GET DIAGNOSTICS v_affected = ROW_COUNT;

  WHEN 'form_submission' THEN
   v_table_name := 'engineering_form_submissions';
   SELECT project_id INTO v_project_id FROM app.engineering_form_submissions WHERE id = p_entity_id AND archived_at IS NOT NULL;
   IF NOT FOUND THEN RAISE EXCEPTION 'ENTITY_NOT_FOUND' USING ERRCODE = 'P0002'; END IF;
   IF EXISTS (SELECT 1 FROM app.projects WHERE id = v_project_id AND archived_at IS NOT NULL) THEN
    IF NOT p_restore_parent THEN RAISE EXCEPTION 'PARENT_PROJECT_DELETED' USING ERRCODE = '23514'; END IF;
    UPDATE app.projects SET archived_at = NULL, deleted_by = NULL, deleted_by_name = NULL WHERE id = v_project_id;
    v_parent_restored := true;
   END IF;
   UPDATE app.engineering_form_submissions SET archived_at = NULL, deleted_by = NULL, deleted_by_name = NULL
    WHERE id = p_entity_id AND archived_at IS NOT NULL;
   GET DIAGNOSTICS v_affected = ROW_COUNT;

  WHEN 'issue' THEN
   v_table_name := 'project_issues';
   SELECT project_id INTO v_project_id FROM app.project_issues WHERE id = p_entity_id AND archived_at IS NOT NULL;
   IF NOT FOUND THEN RAISE EXCEPTION 'ENTITY_NOT_FOUND' USING ERRCODE = 'P0002'; END IF;
   IF EXISTS (SELECT 1 FROM app.projects WHERE id = v_project_id AND archived_at IS NOT NULL) THEN
    IF NOT p_restore_parent THEN RAISE EXCEPTION 'PARENT_PROJECT_DELETED' USING ERRCODE = '23514'; END IF;
    UPDATE app.projects SET archived_at = NULL, deleted_by = NULL, deleted_by_name = NULL WHERE id = v_project_id;
    v_parent_restored := true;
   END IF;
   UPDATE app.project_issues SET archived_at = NULL, deleted_by = NULL, deleted_by_name = NULL
    WHERE id = p_entity_id AND archived_at IS NOT NULL;
   GET DIAGNOSTICS v_affected = ROW_COUNT;

  WHEN 'lesson' THEN
   v_table_name := 'lessons_learned';
   UPDATE app.lessons_learned SET archived_at = NULL, deleted_by = NULL, deleted_by_name = NULL
    WHERE id = p_entity_id AND archived_at IS NOT NULL
    RETURNING source_project_id INTO v_project_id;
   GET DIAGNOSTICS v_affected = ROW_COUNT;

  WHEN 'attachment' THEN
   v_table_name := 'attachments';
   SELECT project_id, visit_id INTO v_project_id, v_visit_id FROM app.attachments WHERE id = p_entity_id AND archived_at IS NOT NULL;
   IF NOT FOUND THEN RAISE EXCEPTION 'ENTITY_NOT_FOUND' USING ERRCODE = 'P0002'; END IF;
   IF EXISTS (SELECT 1 FROM app.projects WHERE id = v_project_id AND archived_at IS NOT NULL) THEN
    IF NOT p_restore_parent THEN RAISE EXCEPTION 'PARENT_PROJECT_DELETED' USING ERRCODE = '23514'; END IF;
    UPDATE app.projects SET archived_at = NULL, deleted_by = NULL, deleted_by_name = NULL WHERE id = v_project_id;
    v_parent_restored := true;
   END IF;
   IF v_visit_id IS NOT NULL AND EXISTS (SELECT 1 FROM app.visits WHERE id = v_visit_id AND archived_at IS NOT NULL) THEN
    IF NOT p_restore_parent THEN RAISE EXCEPTION 'PARENT_VISIT_DELETED' USING ERRCODE = '23514'; END IF;
    UPDATE app.visits SET archived_at = NULL, deleted_by = NULL, deleted_by_name = NULL WHERE id = v_visit_id;
    v_parent_restored := true;
   END IF;
   UPDATE app.attachments SET archived_at = NULL, deleted_by = NULL, deleted_by_name = NULL
    WHERE id = p_entity_id AND archived_at IS NOT NULL;
   GET DIAGNOSTICS v_affected = ROW_COUNT;

  WHEN 'observation' THEN
   v_table_name := 'observations';
   SELECT project_id, visit_id INTO v_project_id, v_visit_id FROM app.observations WHERE id = p_entity_id AND archived_at IS NOT NULL;
   IF NOT FOUND THEN RAISE EXCEPTION 'ENTITY_NOT_FOUND' USING ERRCODE = 'P0002'; END IF;
   IF EXISTS (SELECT 1 FROM app.projects WHERE id = v_project_id AND archived_at IS NOT NULL) THEN
    IF NOT p_restore_parent THEN RAISE EXCEPTION 'PARENT_PROJECT_DELETED' USING ERRCODE = '23514'; END IF;
    UPDATE app.projects SET archived_at = NULL, deleted_by = NULL, deleted_by_name = NULL WHERE id = v_project_id;
    v_parent_restored := true;
   END IF;
   IF EXISTS (SELECT 1 FROM app.visits WHERE id = v_visit_id AND archived_at IS NOT NULL) THEN
    IF NOT p_restore_parent THEN RAISE EXCEPTION 'PARENT_VISIT_DELETED' USING ERRCODE = '23514'; END IF;
    UPDATE app.visits SET archived_at = NULL, deleted_by = NULL, deleted_by_name = NULL WHERE id = v_visit_id;
    v_parent_restored := true;
   END IF;
   UPDATE app.observations SET archived_at = NULL, deleted_by = NULL, deleted_by_name = NULL
    WHERE id = p_entity_id AND archived_at IS NOT NULL;
   GET DIAGNOSTICS v_affected = ROW_COUNT;

  WHEN 'measurement' THEN
   v_table_name := 'measurements';
   SELECT project_id INTO v_project_id FROM app.measurements WHERE id = p_entity_id AND archived_at IS NOT NULL;
   IF NOT FOUND THEN RAISE EXCEPTION 'ENTITY_NOT_FOUND' USING ERRCODE = 'P0002'; END IF;
   IF EXISTS (SELECT 1 FROM app.projects WHERE id = v_project_id AND archived_at IS NOT NULL) THEN
    IF NOT p_restore_parent THEN RAISE EXCEPTION 'PARENT_PROJECT_DELETED' USING ERRCODE = '23514'; END IF;
    UPDATE app.projects SET archived_at = NULL, deleted_by = NULL, deleted_by_name = NULL WHERE id = v_project_id;
    v_parent_restored := true;
   END IF;
   UPDATE app.measurements SET archived_at = NULL, deleted_by = NULL, deleted_by_name = NULL
    WHERE id = p_entity_id AND archived_at IS NOT NULL;
   GET DIAGNOSTICS v_affected = ROW_COUNT;

  WHEN 'quantity_item' THEN
   v_table_name := 'quantity_items';
   SELECT project_id INTO v_project_id FROM app.quantity_items WHERE id = p_entity_id AND archived_at IS NOT NULL;
   IF NOT FOUND THEN RAISE EXCEPTION 'ENTITY_NOT_FOUND' USING ERRCODE = 'P0002'; END IF;
   IF EXISTS (SELECT 1 FROM app.projects WHERE id = v_project_id AND archived_at IS NOT NULL) THEN
    IF NOT p_restore_parent THEN RAISE EXCEPTION 'PARENT_PROJECT_DELETED' USING ERRCODE = '23514'; END IF;
    UPDATE app.projects SET archived_at = NULL, deleted_by = NULL, deleted_by_name = NULL WHERE id = v_project_id;
    v_parent_restored := true;
   END IF;
   UPDATE app.quantity_items SET archived_at = NULL, deleted_by = NULL, deleted_by_name = NULL
    WHERE id = p_entity_id AND archived_at IS NOT NULL;
   GET DIAGNOSTICS v_affected = ROW_COUNT;

  WHEN 'notebook_note' THEN
   v_table_name := 'notebook_notes';
   SELECT project_id INTO v_project_id FROM app.notebook_notes WHERE id = p_entity_id AND archived_at IS NOT NULL;
   IF NOT FOUND THEN RAISE EXCEPTION 'ENTITY_NOT_FOUND' USING ERRCODE = 'P0002'; END IF;
   IF v_project_id IS NOT NULL AND EXISTS (SELECT 1 FROM app.projects WHERE id = v_project_id AND archived_at IS NOT NULL) THEN
    IF NOT p_restore_parent THEN RAISE EXCEPTION 'PARENT_PROJECT_DELETED' USING ERRCODE = '23514'; END IF;
    UPDATE app.projects SET archived_at = NULL, deleted_by = NULL, deleted_by_name = NULL WHERE id = v_project_id;
    v_parent_restored := true;
   END IF;
   UPDATE app.notebook_notes SET archived_at = NULL, deleted_by = NULL, deleted_by_name = NULL
    WHERE id = p_entity_id AND archived_at IS NOT NULL;
   GET DIAGNOSTICS v_affected = ROW_COUNT;

  WHEN 'notebook_attachment' THEN
   v_table_name := 'notebook_attachments';
   SELECT project_id, note_id INTO v_project_id, v_note_id FROM app.notebook_attachments WHERE id = p_entity_id AND archived_at IS NOT NULL;
   IF NOT FOUND THEN RAISE EXCEPTION 'ENTITY_NOT_FOUND' USING ERRCODE = 'P0002'; END IF;
   IF v_project_id IS NOT NULL AND EXISTS (SELECT 1 FROM app.projects WHERE id = v_project_id AND archived_at IS NOT NULL) THEN
    IF NOT p_restore_parent THEN RAISE EXCEPTION 'PARENT_PROJECT_DELETED' USING ERRCODE = '23514'; END IF;
    UPDATE app.projects SET archived_at = NULL, deleted_by = NULL, deleted_by_name = NULL WHERE id = v_project_id;
    v_parent_restored := true;
   END IF;
   IF EXISTS (SELECT 1 FROM app.notebook_notes WHERE id = v_note_id AND archived_at IS NOT NULL) THEN
    IF NOT p_restore_parent THEN RAISE EXCEPTION 'PARENT_NOTE_DELETED' USING ERRCODE = '23514'; END IF;
    UPDATE app.notebook_notes SET archived_at = NULL, deleted_by = NULL, deleted_by_name = NULL WHERE id = v_note_id;
    v_parent_restored := true;
   END IF;
   UPDATE app.notebook_attachments SET archived_at = NULL, deleted_by = NULL, deleted_by_name = NULL
    WHERE id = p_entity_id AND archived_at IS NOT NULL;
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
  'RESTORE',
  v_actor,
  v_project_id,
  jsonb_build_object(
   'entityType', p_entity_type,
   'restoredAt', v_now,
   'parentRestored', v_parent_restored
  )
 );

 RETURN jsonb_build_object(
  'restored', true,
  'entityType', p_entity_type,
  'entityId', p_entity_id,
  'parentRestored', v_parent_restored
 );
END $$;

-- Permanent purge: allow dept_manager / system_admin
CREATE OR REPLACE FUNCTION app.purge_trash_entity(p_entity_type text, p_entity_id uuid)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
 v_table regclass;
 v_archived timestamptz;
 v_exists bigint;
 v_keys text[] := ARRAY[]::text[];
 v_res record;
BEGIN
 IF NOT internal.is_projects_dept_manager() THEN
  RAISE EXCEPTION 'DEPT_MANAGER_REQUIRED' USING ERRCODE = '42501';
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

CREATE OR REPLACE FUNCTION app.purge_all_trash()
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
 IF NOT internal.is_projects_dept_manager() THEN
  RAISE EXCEPTION 'DEPT_MANAGER_REQUIRED' USING ERRCODE = '42501';
 END IF;
 RETURN internal.purge_trash(0);
END $$;

REVOKE ALL ON FUNCTION internal.is_projects_dept_manager() FROM PUBLIC;
REVOKE ALL ON FUNCTION app.unlock_form_submission(uuid, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.release_form_submission(uuid, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.transfer_form_submission(uuid, uuid, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.set_form_rafid_transferred(uuid, uuid, boolean) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.set_visit_rafid_status(uuid, uuid, text) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION
 internal.is_projects_dept_manager(),
 app.unlock_form_submission(uuid, uuid),
 app.release_form_submission(uuid, uuid),
 app.transfer_form_submission(uuid, uuid, uuid),
 app.set_form_rafid_transferred(uuid, uuid, boolean),
 app.set_visit_rafid_status(uuid, uuid, text)
TO masajid_runtime;
