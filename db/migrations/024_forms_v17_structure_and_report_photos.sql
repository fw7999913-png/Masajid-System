-- Migration 024: Project-scoped V17 Engineering Form Structure Customization & Selective Propagation Support.
-- Strictly append-only within core/projects range (001-399).
-- Preserves migrations 001-023 untouched, enforces PostgreSQL RLS, grants ZERO DELETE to masajid_runtime.

SET LOCAL ROLE masajid_owner;

-- 1. Add project-scoped v17_customization JSONB column to app.project_form_customizations
--    so free structure edits (title, sections, items, ordering, additions, soft removals)
--    persist per project/mosque independently of the master 41-form catalog and propagate
--    selectively to other projects without touching locked/approved forms.
ALTER TABLE app.project_form_customizations
 ADD COLUMN IF NOT EXISTS v17_customization jsonb NULL;

DO $$
BEGIN
 IF NOT EXISTS (
  SELECT 1 FROM pg_constraint WHERE conname = 'project_form_cust_v17_chk'
 ) THEN
  ALTER TABLE app.project_form_customizations
   ADD CONSTRAINT project_form_cust_v17_chk CHECK (
    v17_customization IS NULL
    OR (
     jsonb_typeof(v17_customization) = 'object'
     AND length(v17_customization::text) <= 65536
    )
   );
 END IF;
END $$;

-- 2. Update RLS write policies on app.project_form_customizations so assigned project supervisors,
--    project managers, and projects dept_managers/system_admins can save project-scoped form
--    structure customizations, while strictly blocking viewers and external accounts.
DROP POLICY IF EXISTS project_cust_insert ON app.project_form_customizations;
CREATE POLICY project_cust_insert ON app.project_form_customizations FOR INSERT WITH CHECK (
 updated_by = internal.actor()
 AND internal.active_user()
 AND internal.account_type() = 'internal'
 AND internal.has_module_access('projects', 'supervisor')
 AND (
  internal.is_projects_dept_manager()
  OR internal.manages(project_id)
  OR internal.member_of(project_id)
 )
);

DROP POLICY IF EXISTS project_cust_update ON app.project_form_customizations;
CREATE POLICY project_cust_update ON app.project_form_customizations FOR UPDATE USING (
 internal.active_user()
 AND internal.account_type() = 'internal'
 AND internal.has_module_access('projects', 'supervisor')
 AND (
  internal.is_projects_dept_manager()
  OR internal.manages(project_id)
  OR internal.member_of(project_id)
 )
) WITH CHECK (
 updated_by = internal.actor()
 AND internal.active_user()
 AND internal.account_type() = 'internal'
 AND internal.has_module_access('projects', 'supervisor')
 AND (
  internal.is_projects_dept_manager()
  OR internal.manages(project_id)
  OR internal.member_of(project_id)
 )
);

-- 3. Helpful index for fast lookup of locked submissions per template when computing propagation targets
CREATE INDEX IF NOT EXISTS eng_submissions_template_lock_idx
 ON app.engineering_form_submissions(template_id, project_id)
 WHERE archived_at IS NULL;
