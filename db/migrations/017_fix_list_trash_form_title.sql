-- Migration 017: Fix app.list_trash() form_submission title lookup (42703: s.template_title)
-- Strictly append-only: preserves migrations 001-016 unchanged, zero DELETE grants for masajid_runtime.
-- Joins app.engineering_form_templates (t.title) when s.title is blank.
SET LOCAL ROLE masajid_owner;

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
   coalesce(
    nullif(btrim(s.title), ''),
    CASE
     WHEN coalesce(t.title, '') <> '' THEN s.template_code || ' — ' || t.title
     ELSE s.template_code
    END
   ),
   s.template_code || ' · ' || coalesce(s.stage_name, ''),
   s.project_id,
   coalesce(p.name, ''),
   (p.archived_at IS NOT NULL),
   CASE WHEN p.archived_at IS NOT NULL THEN 'المشروع الأب محذوف: ' || coalesce(p.name, '') ELSE '' END,
   s.archived_at,
   s.deleted_by,
   coalesce(nullif(s.deleted_by_name, ''), u.display_name, '')
  FROM app.engineering_form_submissions s
  LEFT JOIN app.engineering_form_templates t ON t.id = s.template_id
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

GRANT EXECUTE ON FUNCTION app.list_trash() TO masajid_runtime;
