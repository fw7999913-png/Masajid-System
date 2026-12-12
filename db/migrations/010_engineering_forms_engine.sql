SET LOCAL ROLE masajid_owner;

-- Phase 6: Versioned Engineering Forms Engine (41 templates catalog), repeatable contexts,
-- project-level customization without data loss, and per-field / per-context photo attachments.

CREATE FUNCTION internal.valid_engineering_schema(schema_data jsonb) RETURNS boolean
 LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog AS $$
DECLARE
 sec jsonb;
 fld jsonb;
BEGIN
 IF jsonb_typeof(schema_data) IS DISTINCT FROM 'object'
  OR jsonb_typeof(schema_data->'sections') IS DISTINCT FROM 'array'
  OR jsonb_array_length(schema_data->'sections') < 1
  OR length(schema_data::text) > 100000 THEN
  RETURN false;
 END IF;
 FOR sec IN SELECT * FROM jsonb_array_elements(schema_data->'sections') LOOP
  IF jsonb_typeof(sec) IS DISTINCT FROM 'object'
   OR coalesce(sec->>'key', '') !~ '^[a-z][a-z0-9_]{0,63}$'
   OR length(btrim(coalesce(sec->>'title', ''))) = 0
   OR jsonb_typeof(sec->'repeatable') IS DISTINCT FROM 'boolean'
   OR jsonb_typeof(sec->'fields') IS DISTINCT FROM 'array'
   OR jsonb_array_length(sec->'fields') < 1 THEN
   RETURN false;
  END IF;
  FOR fld IN SELECT * FROM jsonb_array_elements(sec->'fields') LOOP
   IF jsonb_typeof(fld) IS DISTINCT FROM 'object'
    OR coalesce(fld->>'key', '') !~ '^[a-z][a-z0-9_]{0,63}$'
    OR length(btrim(coalesce(fld->>'label', ''))) = 0
    OR coalesce(fld->>'type', '') NOT IN ('status', 'text', 'textarea', 'number', 'boolean', 'select', 'date') THEN
    RETURN false;
   END IF;
  END LOOP;
 END LOOP;
 RETURN true;
END $$;
GRANT EXECUTE ON FUNCTION internal.valid_engineering_schema(jsonb) TO masajid_runtime;

CREATE TABLE app.engineering_form_templates (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 code text NOT NULL CHECK (code ~ '^[A-Z0-9_-]{2,32}$'),
 form_number integer NOT NULL CHECK (form_number BETWEEN 1 AND 999),
 title text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 200),
 category_code text NOT NULL CHECK (category_code IN ('prep_foundations', 'structure_masonry', 'mep_insulation', 'finishing')),
 category_label text NOT NULL CHECK (length(btrim(category_label)) BETWEEN 1 AND 100),
 description text NOT NULL DEFAULT '' CHECK (length(description) <= 1000),
 project_id uuid NULL REFERENCES app.projects(id),
 active_version integer NOT NULL DEFAULT 1 CHECK (active_version > 0),
 archived_at timestamptz,
 created_by uuid NULL REFERENCES app.users(id),
 created_by_name text NOT NULL DEFAULT 'النظام',
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX eng_templates_global_code_uidx
 ON app.engineering_form_templates(code)
 WHERE project_id IS NULL;
CREATE UNIQUE INDEX eng_templates_project_code_uidx
 ON app.engineering_form_templates(project_id, code)
 WHERE project_id IS NOT NULL;
CREATE INDEX eng_templates_category_idx
 ON app.engineering_form_templates(category_code, form_number)
 WHERE archived_at IS NULL;

CREATE TABLE app.engineering_form_template_versions (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 template_id uuid NOT NULL REFERENCES app.engineering_form_templates(id),
 version integer NOT NULL CHECK (version > 0),
 schema_snapshot jsonb NOT NULL CHECK (internal.valid_engineering_schema(schema_snapshot)),
 change_note text NOT NULL DEFAULT '' CHECK (length(change_note) <= 500),
 created_by uuid NULL REFERENCES app.users(id),
 created_by_name text NOT NULL DEFAULT 'النظام',
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE (template_id, version),
 UNIQUE (template_id, id)
);

CREATE TABLE app.project_form_customizations (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 project_id uuid NOT NULL REFERENCES app.projects(id),
 template_id uuid NOT NULL REFERENCES app.engineering_form_templates(id),
 hidden boolean NOT NULL DEFAULT false,
 hidden_section_keys jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(hidden_section_keys) = 'array'),
 section_order jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(section_order) = 'array'),
 hidden_field_keys jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(hidden_field_keys) = 'array'),
 field_label_overrides jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(field_label_overrides) = 'object'),
 custom_fields jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(custom_fields) = 'array' AND length(custom_fields::text) <= 32000),
 updated_by uuid NOT NULL DEFAULT internal.actor() REFERENCES app.users(id),
 updated_by_name text NOT NULL DEFAULT '',
 updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE (project_id, template_id)
);

CREATE INDEX project_form_cust_project_idx ON app.project_form_customizations(project_id);

CREATE TABLE app.engineering_form_submissions (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 project_id uuid NOT NULL REFERENCES app.projects(id),
 template_id uuid NOT NULL REFERENCES app.engineering_form_templates(id),
 template_code text NOT NULL CHECK (length(btrim(template_code)) BETWEEN 1 AND 32),
 template_version_id uuid NOT NULL,
 template_version integer NOT NULL CHECK (template_version > 0),
 visit_id uuid NULL,
 title text NOT NULL DEFAULT '' CHECK (length(title) <= 200),
 stage_name text NOT NULL DEFAULT '' CHECK (length(stage_name) <= 200),
 stage_start_date date NULL,
 stage_end_date date NULL,
 status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'completed')),
 payload jsonb NOT NULL DEFAULT '{"contexts":{}}'::jsonb CHECK (
  jsonb_typeof(payload) = 'object'
  AND jsonb_typeof(payload->'contexts') = 'object'
  AND length(payload::text) <= 131072
 ),
 general_notes text NOT NULL DEFAULT '' CHECK (length(general_notes) <= 10000),
 archived_at timestamptz,
 client_request_id uuid,
 created_by uuid NOT NULL DEFAULT internal.actor() REFERENCES app.users(id),
 created_by_name text NOT NULL DEFAULT '',
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE (project_id, id),
 FOREIGN KEY (template_id, template_version_id) REFERENCES app.engineering_form_template_versions(template_id, id),
 FOREIGN KEY (project_id, visit_id) REFERENCES app.visits(project_id, id)
);

CREATE UNIQUE INDEX eng_submissions_client_req_uidx
 ON app.engineering_form_submissions(project_id, created_by, client_request_id)
 WHERE client_request_id IS NOT NULL;
CREATE INDEX eng_submissions_project_code_updated_idx
 ON app.engineering_form_submissions(project_id, template_code, updated_at DESC);
CREATE INDEX eng_submissions_project_active_idx
 ON app.engineering_form_submissions(project_id, updated_at DESC)
 WHERE archived_at IS NULL;

-- Immutability, creator snapshots, and audit triggers.
CREATE FUNCTION internal.optional_creator_snapshot() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE captured text;
BEGIN
 IF TG_OP = 'INSERT' THEN
  IF NEW.created_by IS NOT NULL THEN
   SELECT display_name INTO captured FROM app.users WHERE id = NEW.created_by;
   IF captured IS NULL THEN RAISE EXCEPTION 'Creator not found' USING ERRCODE = '23503'; END IF;
   NEW := jsonb_populate_record(NEW, jsonb_build_object('created_by_name', captured));
  ELSE
   NEW := jsonb_populate_record(NEW, jsonb_build_object('created_by_name', 'النظام'));
  END IF;
 ELSIF NEW.created_by IS DISTINCT FROM OLD.created_by
  OR NEW.created_by_name IS DISTINCT FROM OLD.created_by_name
  OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
  RAISE EXCEPTION 'Immutable template identity' USING ERRCODE = '23514';
 END IF;
 IF to_jsonb(NEW) ? 'updated_at' THEN
  NEW := jsonb_populate_record(NEW, jsonb_build_object('updated_at', clock_timestamp()));
 END IF;
 RETURN NEW;
END $$;

CREATE FUNCTION internal.stamp_customization_actor() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE captured text;
BEGIN
 SELECT display_name INTO captured FROM app.users WHERE id = NEW.updated_by;
 IF captured IS NULL THEN RAISE EXCEPTION 'Actor not found' USING ERRCODE = '23503'; END IF;
 NEW.updated_by_name := captured;
 NEW.updated_at := clock_timestamp();
 IF TG_OP = 'UPDATE' AND (NEW.project_id IS DISTINCT FROM OLD.project_id OR NEW.template_id IS DISTINCT FROM OLD.template_id) THEN
  RAISE EXCEPTION 'Immutable customization key' USING ERRCODE = '23514';
 END IF;
 RETURN NEW;
END $$;

CREATE TRIGGER eng_templates_creator
 BEFORE INSERT OR UPDATE ON app.engineering_form_templates
 FOR EACH ROW EXECUTE FUNCTION internal.optional_creator_snapshot();

CREATE TRIGGER eng_versions_creator
 BEFORE INSERT OR UPDATE ON app.engineering_form_template_versions
 FOR EACH ROW EXECUTE FUNCTION internal.optional_creator_snapshot();

CREATE TRIGGER project_form_cust_actor
 BEFORE INSERT OR UPDATE ON app.project_form_customizations
 FOR EACH ROW EXECUTE FUNCTION internal.stamp_customization_actor();

CREATE TRIGGER eng_submissions_protect
 BEFORE INSERT OR UPDATE ON app.engineering_form_submissions
 FOR EACH ROW EXECUTE FUNCTION internal.protect_record('template_id', 'template_code', 'template_version_id', 'template_version');

CREATE TRIGGER eng_submissions_creator
 BEFORE INSERT OR UPDATE ON app.engineering_form_submissions
 FOR EACH ROW EXECUTE FUNCTION internal.creator_snapshot();

DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY[
  'engineering_form_templates',
  'engineering_form_template_versions',
  'project_form_customizations',
  'engineering_form_submissions'
 ] LOOP
  EXECUTE format('CREATE TRIGGER audit_change AFTER INSERT OR UPDATE OR DELETE ON app.%I FOR EACH ROW EXECUTE FUNCTION internal.audit_change()', t);
  EXECUTE format('ALTER TABLE app.%I ENABLE ROW LEVEL SECURITY', t);
 END LOOP;
END $$;

-- Helper function for form submission edit permissions (used by both submission & attachment RLS).
CREATE FUNCTION internal.edits_form_submission(s uuid) RETURNS boolean
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
 SELECT EXISTS(
  SELECT 1 FROM app.engineering_form_submissions
  WHERE id = s
   AND (internal.manages(project_id) OR (created_by = internal.actor() AND internal.member_of(project_id)))
 )
$$;
GRANT EXECUTE ON FUNCTION internal.edits_form_submission(uuid) TO masajid_runtime;

-- RLS policies for templates, versions, customizations, and submissions.
CREATE POLICY eng_templates_read ON app.engineering_form_templates FOR SELECT USING (
 internal.active_user() AND (project_id IS NULL OR internal.can_read(project_id))
);
CREATE POLICY eng_templates_insert ON app.engineering_form_templates FOR INSERT WITH CHECK (
 created_by = internal.actor() AND (
  (project_id IS NULL AND internal.has_role('system_admin'))
  OR (project_id IS NOT NULL AND internal.manages(project_id))
 )
);
CREATE POLICY eng_templates_update ON app.engineering_form_templates FOR UPDATE USING (
 (project_id IS NULL AND internal.has_role('system_admin'))
 OR (project_id IS NOT NULL AND internal.manages(project_id))
) WITH CHECK (
 (project_id IS NULL AND internal.has_role('system_admin'))
 OR (project_id IS NOT NULL AND internal.manages(project_id))
);

CREATE POLICY eng_versions_read ON app.engineering_form_template_versions FOR SELECT USING (
 EXISTS(
  SELECT 1 FROM app.engineering_form_templates t
  WHERE t.id = template_id AND internal.active_user() AND (t.project_id IS NULL OR internal.can_read(t.project_id))
 )
);
CREATE POLICY eng_versions_insert ON app.engineering_form_template_versions FOR INSERT WITH CHECK (
 created_by = internal.actor() AND EXISTS(
  SELECT 1 FROM app.engineering_form_templates t
  WHERE t.id = template_id AND (
   (t.project_id IS NULL AND internal.has_role('system_admin'))
   OR (t.project_id IS NOT NULL AND internal.manages(t.project_id))
  )
 )
);

CREATE POLICY project_cust_read ON app.project_form_customizations FOR SELECT USING (
 internal.can_read(project_id)
);
CREATE POLICY project_cust_insert ON app.project_form_customizations FOR INSERT WITH CHECK (
 updated_by = internal.actor() AND internal.manages(project_id)
);
CREATE POLICY project_cust_update ON app.project_form_customizations FOR UPDATE USING (
 internal.manages(project_id)
) WITH CHECK (
 updated_by = internal.actor() AND internal.manages(project_id)
);

CREATE POLICY eng_submissions_read ON app.engineering_form_submissions FOR SELECT USING (
 internal.can_read(project_id)
);
CREATE POLICY eng_submissions_insert ON app.engineering_form_submissions FOR INSERT WITH CHECK (
 created_by = internal.actor() AND internal.member_of(project_id)
);
CREATE POLICY eng_submissions_update ON app.engineering_form_submissions FOR UPDATE USING (
 internal.manages(project_id) OR (created_by = internal.actor() AND internal.member_of(project_id))
) WITH CHECK (
 internal.manages(project_id) OR (created_by = internal.actor() AND internal.member_of(project_id))
);

-- Grants for masajid_runtime (NO DELETE anywhere; template_versions is INSERT+SELECT immutable).
GRANT SELECT, INSERT, UPDATE ON app.engineering_form_templates, app.project_form_customizations, app.engineering_form_submissions TO masajid_runtime;
GRANT SELECT, INSERT ON app.engineering_form_template_versions TO masajid_runtime;

-- =========================================================================
-- Extend app.attachments for per-field / per-context and per-submission form photos
-- without modifying migration 008.
-- =========================================================================
ALTER TABLE app.attachments
 ALTER COLUMN visit_id DROP NOT NULL,
 ADD COLUMN form_submission_id uuid,
 ADD COLUMN form_field_key text CHECK (form_field_key IS NULL OR form_field_key ~ '^[a-z][a-z0-9_]{0,63}$'),
 ADD COLUMN form_context_key text CHECK (form_context_key IS NULL OR form_context_key ~ '^[a-zA-Z0-9_-]{1,64}$'),
 ADD CONSTRAINT attachments_form_submission_fkey FOREIGN KEY (project_id, form_submission_id) REFERENCES app.engineering_form_submissions(project_id, id);

ALTER TABLE app.attachments
 DROP CONSTRAINT attachments_scope_type_check,
 DROP CONSTRAINT attachments_scope_target_chk,
 ADD CONSTRAINT attachments_scope_type_check CHECK (scope_type IN ('observation', 'visit', 'form_field', 'form_submission')),
 ADD CONSTRAINT attachments_scope_target_chk CHECK (
  (scope_type = 'observation' AND visit_id IS NOT NULL AND observation_id IS NOT NULL AND form_submission_id IS NULL AND form_field_key IS NULL AND form_context_key IS NULL)
  OR (scope_type = 'visit' AND visit_id IS NOT NULL AND observation_id IS NULL AND form_submission_id IS NULL AND form_field_key IS NULL AND form_context_key IS NULL)
  OR (scope_type = 'form_field' AND observation_id IS NULL AND form_submission_id IS NOT NULL AND form_field_key IS NOT NULL AND form_context_key IS NOT NULL)
  OR (scope_type = 'form_submission' AND observation_id IS NULL AND form_submission_id IS NOT NULL AND form_field_key IS NULL AND form_context_key IS NULL)
 );

CREATE INDEX attachments_form_sub_active_idx
 ON app.attachments(form_submission_id, form_context_key, form_field_key, created_at)
 WHERE archived_at IS NULL AND form_submission_id IS NOT NULL;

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

DROP POLICY attachments_insert ON app.attachments;
DROP POLICY attachments_update ON app.attachments;

CREATE POLICY attachments_insert ON app.attachments FOR INSERT WITH CHECK (
 created_by = internal.actor() AND (
  (scope_type = 'observation' AND observation_id IS NOT NULL AND internal.edits_observation(observation_id))
  OR (scope_type = 'visit' AND observation_id IS NULL AND visit_id IS NOT NULL AND internal.edits_visit(visit_id))
  OR (scope_type IN ('form_field', 'form_submission') AND form_submission_id IS NOT NULL AND internal.edits_form_submission(form_submission_id))
 )
);

CREATE POLICY attachments_update ON app.attachments FOR UPDATE USING (
 (scope_type = 'observation' AND observation_id IS NOT NULL AND internal.edits_observation(observation_id))
 OR (scope_type = 'visit' AND observation_id IS NULL AND visit_id IS NOT NULL AND internal.edits_visit(visit_id))
 OR (scope_type IN ('form_field', 'form_submission') AND form_submission_id IS NOT NULL AND internal.edits_form_submission(form_submission_id))
) WITH CHECK (
 (scope_type = 'observation' AND observation_id IS NOT NULL AND internal.edits_observation(observation_id))
 OR (scope_type = 'visit' AND observation_id IS NULL AND visit_id IS NOT NULL AND internal.edits_visit(visit_id))
 OR (scope_type IN ('form_field', 'form_submission') AND form_submission_id IS NOT NULL AND internal.edits_form_submission(form_submission_id))
);

-- Seed the complete 41-form Engineering Inspection Catalog (v1 snapshots).
DO $seed$ DECLARE tid uuid; BEGIN
 INSERT INTO app.engineering_form_templates(code, form_number, title, category_code, category_label, description, active_version, created_by, created_by_name)
 VALUES('F01', 1, 'الحفر والردم', 'prep_foundations', 'التجهيز والأساسات', 'استلام مناسيب الحفر ونوع التربة وطبقات الردم واختبارات الدك.', 1, NULL, 'النظام')
 RETURNING id INTO tid;
 INSERT INTO app.engineering_form_template_versions(template_id, version, schema_snapshot, change_note, created_by, created_by_name)
 VALUES(tid, 1, $json${"sections":[{"key":"excavation_check","title":"استلام أعمال الحفر والمناسيب","repeatable":false,"fields":[{"key":"site_cleaning","label":"تنظيف الموقع وإزالة المخلفات","type":"status"},{"key":"boundaries_axes","label":"مطابقة الحدود والمحاور المساحية","type":"status"},{"key":"excavation_level","label":"مطابقة منسوب التأسيس بالمخطط","type":"status"},{"key":"bottom_leveling","label":"تسوية وتنظيف قاع الحفر","type":"status"},{"key":"side_safety","label":"تدعيم وسلامة جوانب الحفر","type":"status"},{"key":"excavation_depth_m","label":"عمق الحفر الفعلي","type":"number","unit":"م"},{"key":"soil_type","label":"وصف نوع التربة","type":"text","placeholder":"صخرية / رملية / ..."},{"key":"notes","label":"ملاحظات هندسية","type":"textarea","placeholder":"أضف أي ملاحظات أو متطلبات معالجة (اختياري)"}]},{"key":"backfill_layers","title":"طبقات الردم واختبار الدك (حسب الطبقة)","repeatable":true,"contextLabel":"طبقة الردم","defaultContexts":[{"contextKey":"layer_1","label":"الطبقة 1"}],"fields":[{"key":"material_approved","label":"مطابقة تربة الردم المعتمدة","type":"status"},{"key":"watering_ok","label":"الرش بالماء قبل الدك","type":"status"},{"key":"compaction_done","label":"الدمك بالرصاصة / الدكاك","type":"status"},{"key":"layer_thickness_cm","label":"سماكة الطبقة","type":"number","unit":"سم","placeholder":"25"},{"key":"compaction_ratio","label":"نسبة الدك المخبرية","type":"number","unit":"%","placeholder":"95"},{"key":"notes","label":"ملاحظات هندسية","type":"textarea","placeholder":"أضف أي ملاحظات أو متطلبات معالجة (اختياري)"}]}]}$json$::jsonb, 'الإصدار الأولي المعتمد ضمن كتالوج الـ 41 استمارة', NULL, 'النظام');
 INSERT INTO app.engineering_form_templates(code, form_number, title, category_code, category_label, description, active_version, created_by, created_by_name)
 VALUES('F02', 2, 'البيارات', 'prep_foundations', 'التجهيز والأساسات', 'فحص أبعاد البيارة ومبانيها واللياسة والغطاء الخرساني وربط المواسير.', 1, NULL, 'النظام')
 RETURNING id INTO tid;
 INSERT INTO app.engineering_form_template_versions(template_id, version, schema_snapshot, change_note, created_by, created_by_name)
 VALUES(tid, 1, $json${"sections":[{"key":"septic_dimensions","title":"الأبعاد والإنشاءات الأساسية","repeatable":false,"fields":[{"key":"excavation_ok","label":"استلام حفر البيارة والمنسوب","type":"status"},{"key":"base_slab_ok","label":"صبة القاعدة / النظافة","type":"status"},{"key":"walls_masonry","label":"بناء الجدران أو الصب الخرساني","type":"status"},{"key":"waterproofing","label":"العزل أو التغليف حسب التصميم","type":"status"},{"key":"pipe_inlet_slope","label":"ميول وربط ماسورة الصرف الداخلة","type":"status"},{"key":"manhole_cover","label":"صب السقف وتركيب فتحة التفتيش والغطاء","type":"status"},{"key":"length_m","label":"الطول الداخلي","type":"number","unit":"م"},{"key":"width_m","label":"العرض الداخلي","type":"number","unit":"م"},{"key":"depth_m","label":"العمق الصافي","type":"number","unit":"م"},{"key":"notes","label":"ملاحظات هندسية","type":"textarea","placeholder":"أضف أي ملاحظات أو متطلبات معالجة (اختياري)"}]}]}$json$::jsonb, 'الإصدار الأولي المعتمد ضمن كتالوج الـ 41 استمارة', NULL, 'النظام');
 INSERT INTO app.engineering_form_templates(code, form_number, title, category_code, category_label, description, active_version, created_by, created_by_name)
 VALUES('F03', 3, 'الخزان', 'prep_foundations', 'التجهيز والأساسات', 'استلام حفر وعزل وتسليح وصب واختبار تسرب خزان المياه الأرضي.', 1, NULL, 'النظام')
 RETURNING id INTO tid;
 INSERT INTO app.engineering_form_template_versions(template_id, version, schema_snapshot, change_note, created_by, created_by_name)
 VALUES(tid, 1, $json${"sections":[{"key":"tank_excavation_insulation","title":"الحفر وصبة النظافة والعزل الخارجي","repeatable":false,"fields":[{"key":"tank_excavation","label":"مطابقة أبعاد ومنسوب الحفر","type":"status"},{"key":"blinding_slab","label":"صبة النظافة السفلية","type":"status"},{"key":"protection_walls","label":"مباني الحماية الجانبية","type":"status"},{"key":"outer_waterproofing","label":"العزل المائي الخارجي (لفائف / بيتومين)","type":"status"},{"key":"protection_screed","label":"طبقة حماية العزل السفلية","type":"status"},{"key":"tank_length_m","label":"طول الخزان الداخلي","type":"number","unit":"م"},{"key":"tank_width_m","label":"عرض الخزان الداخلي","type":"number","unit":"م"},{"key":"tank_depth_m","label":"عمق الخزان الداخلي","type":"number","unit":"م"},{"key":"notes","label":"ملاحظات هندسية","type":"textarea","placeholder":"أضف أي ملاحظات أو متطلبات معالجة (اختياري)"}]},{"key":"tank_rebar_formwork","title":"التسليح والشدة والوترستوب","repeatable":false,"fields":[{"key":"raft_rebar","label":"تسليح اللبشة (الفرش والغطاء والكراسي)","type":"status"},{"key":"walls_rebar","label":"تسليح الجدران الرأسي والأفقي","type":"status"},{"key":"waterstop_installed","label":"تركيب شريط مانع التسرب (Waterstop)","type":"status"},{"key":"spacers_cover","label":"البسكوت والغطاء الخرساني","type":"status"},{"key":"sleeve_pipes","label":"تأسيس مواسير التغذية والتهوية والفائض","type":"status"},{"key":"top_slab_opening","label":"تسليح السقف وفتحة الصيانة المرتفعة","type":"status"},{"key":"notes","label":"ملاحظات هندسية","type":"textarea","placeholder":"أضف أي ملاحظات أو متطلبات معالجة (اختياري)"}]},{"key":"concrete_mixers","title":"قراءات الخرسانة واختبار الهبوط (حسب الخلاطة)","description":"كرّر القسم لكل خلاطة خرسانة لتسجيل وقت الوصول واختبار الهبوط ودرجة الحرارة.","repeatable":true,"contextLabel":"الخلاطة / الدفعة","defaultContexts":[{"contextKey":"mixer_1","label":"الخلاطة 1"}],"fields":[{"key":"delivery_ticket","label":"رقم الفسح / التذكرة","type":"text","placeholder":"مثال: 4521"},{"key":"slump_mm","label":"نتيجة اختبار الهبوط","type":"number","unit":"سم","placeholder":"مثال: 10"},{"key":"temp_c","label":"درجة حرارة الخرسانة","type":"number","unit":"°م","placeholder":"مثال: 28"},{"key":"strength_mpa","label":"إجهاد الخرسانة التصميمي","type":"number","unit":"ميجا باسكال","placeholder":"مثال: 30"},{"key":"vibrator_compaction","label":"الدمك بالهزاز الميكانيكي","type":"status"},{"key":"mixer_notes","label":"ملاحظات الخلاطة","type":"textarea","placeholder":"أضف أي ملاحظات أو متطلبات معالجة (اختياري)"}]},{"key":"tank_water_test","title":"العزل الداخلي واختبار المياه","repeatable":false,"fields":[{"key":"inner_plaster_cove","label":"رقبة الزجاجة واللياسة الداخلية","type":"status"},{"key":"inner_epoxy_cement","label":"العزل الإسمنتي / الإيبوكسي المعتمد للمياه","type":"status"},{"key":"leak_test_passed","label":"اختبار التعبئة وعدم وجود تسرب","type":"status"},{"key":"test_hours","label":"مدة اختبار التعبئة","type":"number","unit":"ساعة","placeholder":"48"},{"key":"notes","label":"ملاحظات هندسية","type":"textarea","placeholder":"أضف أي ملاحظات أو متطلبات معالجة (اختياري)"}]}]}$json$::jsonb, 'الإصدار الأولي المعتمد ضمن كتالوج الـ 41 استمارة', NULL, 'النظام');
 INSERT INTO app.engineering_form_templates(code, form_number, title, category_code, category_label, description, active_version, created_by, created_by_name)
 VALUES('F04', 4, 'صبة النظافة والقواعد – المنارة', 'prep_foundations', 'التجهيز والأساسات', 'استلام صبة النظافة والشدة والتسليح وأشاير قاعدة المنارة.', 1, NULL, 'النظام')
 RETURNING id INTO tid;
 INSERT INTO app.engineering_form_template_versions(template_id, version, schema_snapshot, change_note, created_by, created_by_name)
 VALUES(tid, 1, $json${"sections":[{"key":"minaret_blinding","title":"صبة النظافة والخنزيرة","repeatable":false,"fields":[{"key":"center_alignment","label":"توقيع مركز ومحاور المنارة","type":"status"},{"key":"blinding_thickness","label":"سماكة ومستوى صبة النظافة","type":"status"},{"key":"polyethylene_sheet","label":"فرش النايلون تحت القاعدة","type":"status"},{"key":"blinding_cm","label":"سماكة صبة النظافة","type":"number","unit":"سم","placeholder":"10"},{"key":"notes","label":"ملاحظات هندسية","type":"textarea","placeholder":"أضف أي ملاحظات أو متطلبات معالجة (اختياري)"}]},{"key":"minaret_footing_rebar","title":"الشدة الخشبية وتسليح قاعدة المنارة","repeatable":false,"fields":[{"key":"formwork_dimensions","label":"مطابقة أبعاد وارتفاع القاعدة","type":"status"},{"key":"bottom_top_mesh","label":"الشبكة السفلية والعلوية للحديد","type":"status"},{"key":"minaret_dowels","label":"أشاير رقبة المنارة وطول التماسك والكانات","type":"status"},{"key":"cover_spacers","label":"البسكوت والنظافة قبل الصب","type":"status"},{"key":"bitumen_isolation","label":"عزل القاعدة بالبيتومين بعد فك الشدة","type":"status"},{"key":"notes","label":"ملاحظات هندسية","type":"textarea","placeholder":"أضف أي ملاحظات أو متطلبات معالجة (اختياري)"}]},{"key":"concrete_mixers","title":"قراءات الخرسانة واختبار الهبوط (حسب الخلاطة)","description":"كرّر القسم لكل خلاطة خرسانة لتسجيل وقت الوصول واختبار الهبوط ودرجة الحرارة.","repeatable":true,"contextLabel":"الخلاطة / الدفعة","defaultContexts":[{"contextKey":"mixer_1","label":"الخلاطة 1"}],"fields":[{"key":"delivery_ticket","label":"رقم الفسح / التذكرة","type":"text","placeholder":"مثال: 4521"},{"key":"slump_mm","label":"نتيجة اختبار الهبوط","type":"number","unit":"سم","placeholder":"مثال: 10"},{"key":"temp_c","label":"درجة حرارة الخرسانة","type":"number","unit":"°م","placeholder":"مثال: 28"},{"key":"strength_mpa","label":"إجهاد الخرسانة التصميمي","type":"number","unit":"ميجا باسكال","placeholder":"مثال: 30"},{"key":"vibrator_compaction","label":"الدمك بالهزاز الميكانيكي","type":"status"},{"key":"mixer_notes","label":"ملاحظات الخلاطة","type":"textarea","placeholder":"أضف أي ملاحظات أو متطلبات معالجة (اختياري)"}]}]}$json$::jsonb, 'الإصدار الأولي المعتمد ضمن كتالوج الـ 41 استمارة', NULL, 'النظام');
 INSERT INTO app.engineering_form_templates(code, form_number, title, category_code, category_label, description, active_version, created_by, created_by_name)
 VALUES('F05', 5, 'الردم بعد صب القواعد', 'prep_foundations', 'التجهيز والأساسات', 'متابعة عزل القواعد والرقاب وطبقات الردم والدمك حتى منسوب الميدة.', 1, NULL, 'النظام')
 RETURNING id INTO tid;
 INSERT INTO app.engineering_form_template_versions(template_id, version, schema_snapshot, change_note, created_by, created_by_name)
 VALUES(tid, 1, $json${"sections":[{"key":"pre_backfill","title":"التجهيز والعزل قبل الردم","repeatable":false,"fields":[{"key":"curing_completed","label":"اكتمال مدة المعالجة المائية للقواعد","type":"status"},{"key":"bitumen_coats","label":"دهان القواعد والرقاب بالبيتومين (وجهان)","type":"status"},{"key":"debris_removed","label":"إزالة الأخشاب والمخلفات من الموقع","type":"status"},{"key":"notes","label":"ملاحظات هندسية","type":"textarea","placeholder":"أضف أي ملاحظات أو متطلبات معالجة (اختياري)"}]},{"key":"post_footing_layers","title":"طبقات الردم والدمك (حسب الطبقة)","repeatable":true,"contextLabel":"طبقة الردم","defaultContexts":[{"contextKey":"layer_1","label":"الطبقة 1"}],"fields":[{"key":"soil_clean","label":"خلو تربة الردم من الحجارة الكبيرة والأملاح","type":"status"},{"key":"water_spraying","label":"الغمر / الرش المناسب بالماء","type":"status"},{"key":"mechanical_compaction","label":"الدمك الميكانيكي حول الرقاب وبكامل المساحة","type":"status"},{"key":"layer_depth_cm","label":"سماكة الطبقة","type":"number","unit":"سم","placeholder":"25"},{"key":"compaction_pct","label":"نسبة الدك","type":"number","unit":"%"},{"key":"notes","label":"ملاحظات هندسية","type":"textarea","placeholder":"أضف أي ملاحظات أو متطلبات معالجة (اختياري)"}]}]}$json$::jsonb, 'الإصدار الأولي المعتمد ضمن كتالوج الـ 41 استمارة', NULL, 'النظام');
 INSERT INTO app.engineering_form_templates(code, form_number, title, category_code, category_label, description, active_version, created_by, created_by_name)
 VALUES('F06', 6, 'الميدة وصبة النظافة', 'prep_foundations', 'التجهيز والأساسات', 'استلام شدة وتسليح وصب الميدة وعزلها ومتابعة الرش لمدة 5 أيام.', 1, NULL, 'النظام')
 RETURNING id INTO tid;
 INSERT INTO app.engineering_form_template_versions(template_id, version, schema_snapshot, change_note, created_by, created_by_name)
 VALUES(tid, 1, $json${"sections":[{"key":"grade_beam_prep","title":"النظافة والشدة والتسليح","repeatable":false,"fields":[{"key":"blinding_under_beam","label":"صبة النظافة أسفل الميدة","type":"status"},{"key":"beam_axes_width","label":"مطابقة محاور وعرض وارتفاع الميدة","type":"status"},{"key":"top_bottom_steel","label":"الحديد العلوي والسفلي والإضافي","type":"status"},{"key":"stirrups_spacing","label":"الكانات وتكثيفها عند الأعمدة","type":"status"},{"key":"plumbing_sleeves","label":"تركيب جرابات وتأسيسات السباكة والكهرباء","type":"status"},{"key":"concrete_cover","label":"البسكوت والنظافة قبل الصب","type":"status"},{"key":"bitumen_after_strip","label":"العزل بالبيتومين بعد فك الأخشاب","type":"status"},{"key":"notes","label":"ملاحظات هندسية","type":"textarea","placeholder":"أضف أي ملاحظات أو متطلبات معالجة (اختياري)"}]},{"key":"concrete_mixers","title":"قراءات الخرسانة واختبار الهبوط (حسب الخلاطة)","description":"كرّر القسم لكل خلاطة خرسانة لتسجيل وقت الوصول واختبار الهبوط ودرجة الحرارة.","repeatable":true,"contextLabel":"الخلاطة / الدفعة","defaultContexts":[{"contextKey":"mixer_1","label":"الخلاطة 1"}],"fields":[{"key":"delivery_ticket","label":"رقم الفسح / التذكرة","type":"text","placeholder":"مثال: 4521"},{"key":"slump_mm","label":"نتيجة اختبار الهبوط","type":"number","unit":"سم","placeholder":"مثال: 10"},{"key":"temp_c","label":"درجة حرارة الخرسانة","type":"number","unit":"°م","placeholder":"مثال: 28"},{"key":"strength_mpa","label":"إجهاد الخرسانة التصميمي","type":"number","unit":"ميجا باسكال","placeholder":"مثال: 30"},{"key":"vibrator_compaction","label":"الدمك بالهزاز الميكانيكي","type":"status"},{"key":"mixer_notes","label":"ملاحظات الخلاطة","type":"textarea","placeholder":"أضف أي ملاحظات أو متطلبات معالجة (اختياري)"}]},{"key":"curing_days","title":"متابعة الرش المائي للميدة (5 أيام)","description":"سجل متابعة يومية مستقلة لكل يوم رش ومعالجة دون تداخل بين الأيام.","repeatable":true,"contextLabel":"يوم المتابعة","defaultContexts":[{"contextKey":"day_1","label":"اليوم 1"},{"contextKey":"day_2","label":"اليوم 2"},{"contextKey":"day_3","label":"اليوم 3"},{"contextKey":"day_4","label":"اليوم 4"},{"contextKey":"day_5","label":"اليوم 5"}],"fields":[{"key":"curing_date","label":"تاريخ اليوم","type":"date"},{"key":"morning_spray","label":"الرش الصباحي","type":"status"},{"key":"evening_spray","label":"الرش المسائي","type":"status"},{"key":"burlap_covered","label":"التغطية بالخيش / النايلون","type":"boolean"},{"key":"day_notes","label":"ملاحظات اليوم","type":"textarea","placeholder":"أضف أي ملاحظات أو متطلبات معالجة (اختياري)"}]}]}$json$::jsonb, 'الإصدار الأولي المعتمد ضمن كتالوج الـ 41 استمارة', NULL, 'النظام');
 INSERT INTO app.engineering_form_templates(code, form_number, title, category_code, category_label, description, active_version, created_by, created_by_name)
 VALUES('F07', 7, 'إنشاء المنارة', 'structure_masonry', 'الهيكل الإنشائي والمباني', 'متابعة مراحل إنشاء بدن المنارة والشرفة والقبة والهلال لكل مرحلة/منسوب.', 1, NULL, 'النظام')
 RETURNING id INTO tid;
 INSERT INTO app.engineering_form_template_versions(template_id, version, schema_snapshot, change_note, created_by, created_by_name)
 VALUES(tid, 1, $json${"sections":[{"key":"minaret_lifts","title":"مراحل صب وبناء المنارة (حسب المنسوب / المرحلة)","repeatable":true,"contextLabel":"المرحلة / المنسوب","defaultContexts":[{"contextKey":"lift_1","label":"المرحلة 1 (البدن السفلي)"}],"fields":[{"key":"verticality_check","label":"فحص الرأسية والشاقولية والمركزية","type":"status"},{"key":"rebar_laps_stirrups","label":"التسليح وأطوال التشريك والكانات","type":"status"},{"key":"formwork_bracing","label":"الشدة والتقويات والسقالات الآمنة","type":"status"},{"key":"electrical_conduits","label":"تأسيس مواسير الإنارة والصوتيات ومانعة الصواعق","type":"status"},{"key":"pour_finishing","label":"جودة الصب وخلوه من التعشيش","type":"status"},{"key":"lift_level_m","label":"منسوب المرحلة","type":"number","unit":"م"},{"key":"notes","label":"ملاحظات هندسية","type":"textarea","placeholder":"أضف أي ملاحظات أو متطلبات معالجة (اختياري)"}]},{"key":"minaret_top","title":"الشرفة والقبة والهلال","repeatable":false,"fields":[{"key":"balcony_slab","label":"استلام الشرفة وحاجز الأمان","type":"status"},{"key":"dome_crescent","label":"تركيب وتثبيت القبة والهلال","type":"status"},{"key":"lightning_rod_base","label":"قاعدة مانعة الصواعق والتأريض","type":"status"},{"key":"notes","label":"ملاحظات هندسية","type":"textarea","placeholder":"أضف أي ملاحظات أو متطلبات معالجة (اختياري)"}]}]}$json$::jsonb, 'الإصدار الأولي المعتمد ضمن كتالوج الـ 41 استمارة', NULL, 'النظام');
 INSERT INTO app.engineering_form_templates(code, form_number, title, category_code, category_label, description, active_version, created_by, created_by_name)
 VALUES('F08', 8, 'الأعمدة', 'structure_masonry', 'الهيكل الإنشائي والمباني', 'استلام حطاطات وتسليح ونجارة وصب الأعمدة ومتابعة الرش لمدة 7 أيام.', 1, NULL, 'النظام')
 RETURNING id INTO tid;
 INSERT INTO app.engineering_form_template_versions(template_id, version, schema_snapshot, change_note, created_by, created_by_name)
 VALUES(tid, 1, $json${"sections":[{"key":"columns_rebar_formwork","title":"الحطاطات والتسليح والنجارة","repeatable":false,"fields":[{"key":"axes_offset","label":"مراجعة الحطاطات والمحاور والتربيع","type":"status"},{"key":"bar_count_diameter","label":"عدد وأقطار أسياخ التسليح ومطابقة المخطط","type":"status"},{"key":"stirrups_confinement","label":"الكانات وتكثيفها في الثلث العلوي والسفلي","type":"status"},{"key":"spacers_cover","label":"البسكوت والغطاء الخرساني","type":"status"},{"key":"plumb_bracing","label":"الوزنية الرأسية والتدعيم والتقويات","type":"status"},{"key":"cleaning_windows","label":"نظافة قاع العمود قبل الصب","type":"status"},{"key":"post_strip_check","label":"سلامة الخرسانة وخلوها من التعشيش بعد الفك","type":"status"},{"key":"notes","label":"ملاحظات هندسية","type":"textarea","placeholder":"أضف أي ملاحظات أو متطلبات معالجة (اختياري)"}]},{"key":"concrete_mixers","title":"قراءات الخرسانة واختبار الهبوط (حسب الخلاطة)","description":"كرّر القسم لكل خلاطة خرسانة لتسجيل وقت الوصول واختبار الهبوط ودرجة الحرارة.","repeatable":true,"contextLabel":"الخلاطة / الدفعة","defaultContexts":[{"contextKey":"mixer_1","label":"الخلاطة 1"}],"fields":[{"key":"delivery_ticket","label":"رقم الفسح / التذكرة","type":"text","placeholder":"مثال: 4521"},{"key":"slump_mm","label":"نتيجة اختبار الهبوط","type":"number","unit":"سم","placeholder":"مثال: 10"},{"key":"temp_c","label":"درجة حرارة الخرسانة","type":"number","unit":"°م","placeholder":"مثال: 28"},{"key":"strength_mpa","label":"إجهاد الخرسانة التصميمي","type":"number","unit":"ميجا باسكال","placeholder":"مثال: 30"},{"key":"vibrator_compaction","label":"الدمك بالهزاز الميكانيكي","type":"status"},{"key":"mixer_notes","label":"ملاحظات الخلاطة","type":"textarea","placeholder":"أضف أي ملاحظات أو متطلبات معالجة (اختياري)"}]},{"key":"curing_days","title":"متابعة الرش والمعالجة المائية للأعمدة (7 أيام)","description":"سجل متابعة يومية مستقلة لكل يوم رش ومعالجة دون تداخل بين الأيام.","repeatable":true,"contextLabel":"يوم المتابعة","defaultContexts":[{"contextKey":"day_1","label":"اليوم 1"},{"contextKey":"day_2","label":"اليوم 2"},{"contextKey":"day_3","label":"اليوم 3"},{"contextKey":"day_4","label":"اليوم 4"},{"contextKey":"day_5","label":"اليوم 5"},{"contextKey":"day_6","label":"اليوم 6"},{"contextKey":"day_7","label":"اليوم 7"}],"fields":[{"key":"curing_date","label":"تاريخ اليوم","type":"date"},{"key":"morning_spray","label":"الرش الصباحي","type":"status"},{"key":"evening_spray","label":"الرش المسائي","type":"status"},{"key":"burlap_covered","label":"التغطية بالخيش / النايلون","type":"boolean"},{"key":"day_notes","label":"ملاحظات اليوم","type":"textarea","placeholder":"أضف أي ملاحظات أو متطلبات معالجة (اختياري)"}]}]}$json$::jsonb, 'الإصدار الأولي المعتمد ضمن كتالوج الـ 41 استمارة', NULL, 'النظام');
 INSERT INTO app.engineering_form_templates(code, form_number, title, category_code, category_label, description, active_version, created_by, created_by_name)
 VALUES('F09', 9, 'التسليح والتخشيبة والصب', 'structure_masonry', 'الهيكل الإنشائي والمباني', 'نموذج عام لاستلام الشدة الخشبية والتسليح والصب للعناصر الإنشائية.', 1, NULL, 'النظام')
 RETURNING id INTO tid;
 INSERT INTO app.engineering_form_template_versions(template_id, version, schema_snapshot, change_note, created_by, created_by_name)
 VALUES(tid, 1, $json${"sections":[{"key":"formwork_steel","title":"استلام التخشيبة والتسليح قبل الصب","repeatable":false,"fields":[{"key":"formwork_level","label":"مراجعة المناسيب والأبعاد والتربيع","type":"status"},{"key":"shoring_bracing","label":"كفاية الجكات والشدات والتقويات الجانبية","type":"status"},{"key":"rebar_compliance","label":"مطابقة التسليح للأقطار والأعداد والتوزيع","type":"status"},{"key":"ties_spacers","label":"التربيط والبسكوت والغطاء الخرساني","type":"status"},{"key":"mep_embeds","label":"مراجعة الفتحات وتأسيسات الكهرباء والسباكة والتكييف","type":"status"},{"key":"clean_before_pour","label":"تنظيف الشدة بالهواء / الماء قبل الصب","type":"status"},{"key":"element_name","label":"اسم العنصر الإنشائي","type":"text","placeholder":"مثال: كمرة المحراب / سقف المواضي"},{"key":"notes","label":"ملاحظات هندسية","type":"textarea","placeholder":"أضف أي ملاحظات أو متطلبات معالجة (اختياري)"}]},{"key":"concrete_mixers","title":"قراءات الخرسانة واختبار الهبوط (حسب الخلاطة)","description":"كرّر القسم لكل خلاطة خرسانة لتسجيل وقت الوصول واختبار الهبوط ودرجة الحرارة.","repeatable":true,"contextLabel":"الخلاطة / الدفعة","defaultContexts":[{"contextKey":"mixer_1","label":"الخلاطة 1"}],"fields":[{"key":"delivery_ticket","label":"رقم الفسح / التذكرة","type":"text","placeholder":"مثال: 4521"},{"key":"slump_mm","label":"نتيجة اختبار الهبوط","type":"number","unit":"سم","placeholder":"مثال: 10"},{"key":"temp_c","label":"درجة حرارة الخرسانة","type":"number","unit":"°م","placeholder":"مثال: 28"},{"key":"strength_mpa","label":"إجهاد الخرسانة التصميمي","type":"number","unit":"ميجا باسكال","placeholder":"مثال: 30"},{"key":"vibrator_compaction","label":"الدمك بالهزاز الميكانيكي","type":"status"},{"key":"mixer_notes","label":"ملاحظات الخلاطة","type":"textarea","placeholder":"أضف أي ملاحظات أو متطلبات معالجة (اختياري)"}]}]}$json$::jsonb, 'الإصدار الأولي المعتمد ضمن كتالوج الـ 41 استمارة', NULL, 'النظام');
 INSERT INTO app.engineering_form_templates(code, form_number, title, category_code, category_label, description, active_version, created_by, created_by_name)
 VALUES('F10', 10, 'السقف', 'structure_masonry', 'الهيكل الإنشائي والمباني', 'استلام نجارة وحدادة وتأسيسات وصب ومعالجة سقف المسجد أو الملحقات.', 1, NULL, 'النظام')
 RETURNING id INTO tid;
 INSERT INTO app.engineering_form_template_versions(template_id, version, schema_snapshot, change_note, created_by, created_by_name)
 VALUES(tid, 1, $json${"sections":[{"key":"slab_formwork","title":"النجارة والشدة المعدنية / الخشبية","repeatable":false,"fields":[{"key":"slab_level_height","label":"منسوب وارتفاع السقف الصافي","type":"status"},{"key":"beams_dimensions","label":"أبعاد وأعماق الكمرات الساقطة والمدفونة","type":"status"},{"key":"props_bracing","label":"الجكات والفرشات والتدعيم السفلي","type":"status"},{"key":"side_boards","label":"استقامة الداير وتقوية الجوانب","type":"status"},{"key":"notes","label":"ملاحظات هندسية","type":"textarea","placeholder":"أضف أي ملاحظات أو متطلبات معالجة (اختياري)"}]},{"key":"slab_rebar_mep","title":"التسليح وتأسيسات السقف","repeatable":false,"fields":[{"key":"beams_rebar","label":"تسليح الكمرات والكانات والتعليق","type":"status"},{"key":"ribs_blocks_mesh","label":"الهوردي / البلاطة المصمتة والشبكة العلوية","type":"status"},{"key":"electrical_boxes_pipes","label":"تمديدات مواسير الكهرباء وعلب الإنارة والمراوح","type":"status"},{"key":"hvac_plumbing_sleeves","label":"فتحات التكييف والسباكة ومزاريب الصرف","type":"status"},{"key":"cover_chairs","label":"الكراسي والبسكوت ونظافة السقف","type":"status"},{"key":"notes","label":"ملاحظات هندسية","type":"textarea","placeholder":"أضف أي ملاحظات أو متطلبات معالجة (اختياري)"}]},{"key":"concrete_mixers","title":"قراءات الخرسانة واختبار الهبوط (حسب الخلاطة)","description":"كرّر القسم لكل خلاطة خرسانة لتسجيل وقت الوصول واختبار الهبوط ودرجة الحرارة.","repeatable":true,"contextLabel":"الخلاطة / الدفعة","defaultContexts":[{"contextKey":"mixer_1","label":"الخلاطة 1"}],"fields":[{"key":"delivery_ticket","label":"رقم الفسح / التذكرة","type":"text","placeholder":"مثال: 4521"},{"key":"slump_mm","label":"نتيجة اختبار الهبوط","type":"number","unit":"سم","placeholder":"مثال: 10"},{"key":"temp_c","label":"درجة حرارة الخرسانة","type":"number","unit":"°م","placeholder":"مثال: 28"},{"key":"strength_mpa","label":"إجهاد الخرسانة التصميمي","type":"number","unit":"ميجا باسكال","placeholder":"مثال: 30"},{"key":"vibrator_compaction","label":"الدمك بالهزاز الميكانيكي","type":"status"},{"key":"mixer_notes","label":"ملاحظات الخلاطة","type":"textarea","placeholder":"أضف أي ملاحظات أو متطلبات معالجة (اختياري)"}]},{"key":"curing_days","title":"متابعة معالجة ورش السقف (7 أيام)","description":"سجل متابعة يومية مستقلة لكل يوم رش ومعالجة دون تداخل بين الأيام.","repeatable":true,"contextLabel":"يوم المتابعة","defaultContexts":[{"contextKey":"day_1","label":"اليوم 1"},{"contextKey":"day_2","label":"اليوم 2"},{"contextKey":"day_3","label":"اليوم 3"},{"contextKey":"day_4","label":"اليوم 4"},{"contextKey":"day_5","label":"اليوم 5"},{"contextKey":"day_6","label":"اليوم 6"},{"contextKey":"day_7","label":"اليوم 7"}],"fields":[{"key":"curing_date","label":"تاريخ اليوم","type":"date"},{"key":"morning_spray","label":"الرش الصباحي","type":"status"},{"key":"evening_spray","label":"الرش المسائي","type":"status"},{"key":"burlap_covered","label":"التغطية بالخيش / النايلون","type":"boolean"},{"key":"day_notes","label":"ملاحظات اليوم","type":"textarea","placeholder":"أضف أي ملاحظات أو متطلبات معالجة (اختياري)"}]}]}$json$::jsonb, 'الإصدار الأولي المعتمد ضمن كتالوج الـ 41 استمارة', NULL, 'النظام');
 INSERT INTO app.engineering_form_templates(code, form_number, title, category_code, category_label, description, active_version, created_by, created_by_name)
 VALUES('F11', 11, 'كمرة الربط فوق الشبابيك', 'structure_masonry', 'الهيكل الإنشائي والمباني', 'استلام منسوب وتسليح وصب كمرة الربط والعتب فوق فتحات النوافذ والأبواب.', 1, NULL, 'النظام')
 RETURNING id INTO tid;
 INSERT INTO app.engineering_form_template_versions(template_id, version, schema_snapshot, change_note, created_by, created_by_name)
 VALUES(tid, 1, $json${"sections":[{"key":"lintel_tie_beam","title":"الشدة والتسليح والصب","repeatable":false,"fields":[{"key":"window_sill_level","label":"توحيد منسوب أسفل الكمرة فوق جميع الفتحات","type":"status"},{"key":"bearing_length","label":"طول الركوب والارتكاز على المباني والأعمدة","type":"status"},{"key":"rebar_stirrups","label":"التسليح الرئيسي والكانات","type":"status"},{"key":"formwork_plumb","label":"وزن الجوانب والتقوية قبل الصب","type":"status"},{"key":"pouring_curing","label":"الصب والدمك والمعالجة المائية","type":"status"},{"key":"lintel_level_m","label":"منسوب كمرة الربط","type":"number","unit":"م"},{"key":"notes","label":"ملاحظات هندسية","type":"textarea","placeholder":"أضف أي ملاحظات أو متطلبات معالجة (اختياري)"}]}]}$json$::jsonb, 'الإصدار الأولي المعتمد ضمن كتالوج الـ 41 استمارة', NULL, 'النظام');
 INSERT INTO app.engineering_form_templates(code, form_number, title, category_code, category_label, description, active_version, created_by, created_by_name)
 VALUES('F12', 12, 'أعمال البناء – مسجد الحمراء', 'structure_masonry', 'الهيكل الإنشائي والمباني', 'استمارة استلام أعمال البناء والبلوك والزوايا والربط (وفق المرجع المعتمد دون تعميم مواصفات إلزامية).', 1, NULL, 'النظام')
 RETURNING id INTO tid;
 INSERT INTO app.engineering_form_template_versions(template_id, version, schema_snapshot, change_note, created_by, created_by_name)
 VALUES(tid, 1, $json${"sections":[{"key":"masonry_general","title":"تجهيز وبناء الجدران والبلوك","repeatable":false,"fields":[{"key":"block_type_approved","label":"مطابقة نوع ومقاس البلوك (معزول / عادي / بركاني)","type":"status"},{"key":"first_course_layout","label":"توقيع القدّة (أول مدماك) والتربيع والفتحات","type":"status"},{"key":"mortar_joints","label":"تعبئة العراميس الأفقية والرأسية (تكحيل)","type":"status"},{"key":"wall_plumb_level","label":"الشاقولية والاستقامة بالقدّة والميزان","type":"status"},{"key":"column_anchors","label":"زوايا الربط المجلفنة مع الأعمدة كل 3 مداميك","type":"status"},{"key":"curing_masonry","label":"رش المباني بالماء لمدة 3 أيام","type":"status"},{"key":"notes","label":"ملاحظات هندسية","type":"textarea","placeholder":"أضف أي ملاحظات أو متطلبات معالجة (اختياري)"}]}]}$json$::jsonb, 'الإصدار الأولي المعتمد ضمن كتالوج الـ 41 استمارة', NULL, 'النظام');
 INSERT INTO app.engineering_form_templates(code, form_number, title, category_code, category_label, description, active_version, created_by, created_by_name)
 VALUES('F13', 13, 'الطبانة', 'structure_masonry', 'الهيكل الإنشائي والمباني', 'استلام صب أو تركيب طبانة السترة والأسوار وميول تصريف المياه.', 1, NULL, 'النظام')
 RETURNING id INTO tid;
 INSERT INTO app.engineering_form_template_versions(template_id, version, schema_snapshot, change_note, created_by, created_by_name)
 VALUES(tid, 1, $json${"sections":[{"key":"coping_check","title":"استلام أعمال الطبانة","repeatable":false,"fields":[{"key":"coping_alignment","label":"استقامة وميزان الطبانة على كامل السترة","type":"status"},{"key":"inward_slope","label":"الميول للداخل لمنع تسيل المياه على الواجهة","type":"status"},{"key":"drip_groove","label":"وجود مجرى تقطير سفلي (فرزة مطر)","type":"status"},{"key":"joints_sealing","label":"معالجة الفواصل واللحامات والتشطيب النهائي","type":"status"},{"key":"notes","label":"ملاحظات هندسية","type":"textarea","placeholder":"أضف أي ملاحظات أو متطلبات معالجة (اختياري)"}]}]}$json$::jsonb, 'الإصدار الأولي المعتمد ضمن كتالوج الـ 41 استمارة', NULL, 'النظام');
 INSERT INTO app.engineering_form_templates(code, form_number, title, category_code, category_label, description, active_version, created_by, created_by_name)
 VALUES('F14', 14, 'مباني المسجد والسترة', 'structure_masonry', 'الهيكل الإنشائي والمباني', 'فحص مباني حوائط المسجد والمحراب والسترة العلوية وتثبيت العتب.', 1, NULL, 'النظام')
 RETURNING id INTO tid;
 INSERT INTO app.engineering_form_template_versions(template_id, version, schema_snapshot, change_note, created_by, created_by_name)
 VALUES(tid, 1, $json${"sections":[{"key":"mosque_walls_parapet","title":"مباني المسجد والسترة","repeatable":false,"fields":[{"key":"qibla_mihrab_axis","label":"ضبط اتجاه القبلة وتناظر المحراب","type":"status"},{"key":"insulated_outer_walls","label":"استخدام البلوك المعزول للجدران الخارجية","type":"status"},{"key":"parapet_height_bracing","label":"ارتفاع السترة العلوية والأعمدة الشمعية الداعمة","type":"status"},{"key":"door_window_openings","label":"أبعاد وتعامد فتحات الأبواب والنوافذ","type":"status"},{"key":"lintels_installed","label":"تركيب الأعتاب الخرسانية فوق الفتحات","type":"status"},{"key":"mortar_curing","label":"جودة المونة والتكحيل والرش بالماء","type":"status"},{"key":"parapet_height_m","label":"ارتفاع السترة","type":"number","unit":"م"},{"key":"notes","label":"ملاحظات هندسية","type":"textarea","placeholder":"أضف أي ملاحظات أو متطلبات معالجة (اختياري)"}]}]}$json$::jsonb, 'الإصدار الأولي المعتمد ضمن كتالوج الـ 41 استمارة', NULL, 'النظام');
 INSERT INTO app.engineering_form_templates(code, form_number, title, category_code, category_label, description, active_version, created_by, created_by_name)
 VALUES('F15', 15, 'أعمال الكهرباء', 'mep_insulation', 'التأسيسات والعزل', 'استلام التأسيسات والتمديدات واللوحات والتركيبات النهائية والاختبارات (4 أقسام).', 1, NULL, 'النظام')
 RETURNING id INTO tid;
 INSERT INTO app.engineering_form_template_versions(template_id, version, schema_snapshot, change_note, created_by, created_by_name)
 VALUES(tid, 1, $json${"sections":[{"key":"elec_conduits","title":"القسم 1: التأسيس والمواسير والعلب","repeatable":false,"fields":[{"key":"conduit_routing","label":"مسارات المواسير والالتزام بالمناسيب الرأسية والأفقية","type":"status"},{"key":"box_levels_plumb","label":"مناسيب ووزنية علب المفاتيح والأفياش","type":"status"},{"key":"separate_low_current","label":"فصل مواسير التيار الخفيف عن مواسير القوى","type":"status"},{"key":"pipe_protection","label":"حماية وتقفيل نهايات المواسير قبل اللياسة","type":"status"},{"key":"notes","label":"ملاحظات هندسية","type":"textarea","placeholder":"أضف أي ملاحظات أو متطلبات معالجة (اختياري)"}]},{"key":"elec_wiring","title":"القسم 2: سحب الأسلاك والكابلات","repeatable":false,"fields":[{"key":"cable_gauge_brand","label":"مطابقة مقاطع الأسلاك والكابلات والعلامة المعتمدة","type":"status"},{"key":"color_coding","label":"توحيد ألوان الأسلاك (فاز / نيوترال / أرضي)","type":"status"},{"key":"no_joints_in_pipe","label":"عدم وجود وصلات داخل المواسير","type":"status"},{"key":"earth_wire_all","label":"توصيل سلك التأريض لجميع الدوائر","type":"status"},{"key":"notes","label":"ملاحظات هندسية","type":"textarea","placeholder":"أضف أي ملاحظات أو متطلبات معالجة (اختياري)"}]},{"key":"elec_panels","title":"القسم 3: الطبلونات ولوحات التوزيع","repeatable":false,"fields":[{"key":"panel_location_height","label":"موقع وارتفاع لوحات التوزيع الرئيسية والفرعية","type":"status"},{"key":"breakers_rcd","label":"مطابقة سعة القواطع وقواطع التسرب الأرضي (ELCB/RCD)","type":"status"},{"key":"phase_balancing","label":"توزيع واتزان الأحمال على الفازات","type":"status"},{"key":"circuit_labeling","label":"تسمية وفهرسة جميع القواطع بالعربية","type":"status"},{"key":"notes","label":"ملاحظات هندسية","type":"textarea","placeholder":"أضف أي ملاحظات أو متطلبات معالجة (اختياري)"}]},{"key":"elec_fixtures_tests","title":"القسم 4: التركيبات النهائية والاختبارات","repeatable":false,"fields":[{"key":"lighting_uniformity","label":"تركيب وتشغيل كشافات الإنارة والنجف والمراوح","type":"status"},{"key":"switches_sockets_ok","label":"تثبيت واختبار المفاتيح والأفياش","type":"status"},{"key":"insulation_megger","label":"اختبار العزل والاستمرارية (Megger)","type":"status"},{"key":"load_operation_test","label":"اختبار التشغيل الكامل تحت الحمل","type":"status"},{"key":"insulation_mohm","label":"قراءة مقاومة العزل","type":"number","unit":"ميجا أوم"},{"key":"notes","label":"ملاحظات هندسية","type":"textarea","placeholder":"أضف أي ملاحظات أو متطلبات معالجة (اختياري)"}]}]}$json$::jsonb, 'الإصدار الأولي المعتمد ضمن كتالوج الـ 41 استمارة', NULL, 'النظام');
 INSERT INTO app.engineering_form_templates(code, form_number, title, category_code, category_label, description, active_version, created_by, created_by_name)
 VALUES('F16', 16, 'الأعمال الصحية', 'mep_insulation', 'التأسيسات والعزل', 'استلام تغذية المياه والصرف والميول واختبارات الضغط والتسرب حسب الموقع/دورة المياه.', 1, NULL, 'النظام')
 RETURNING id INTO tid;
 INSERT INTO app.engineering_form_template_versions(template_id, version, schema_snapshot, change_note, created_by, created_by_name)
 VALUES(tid, 1, $json${"sections":[{"key":"plumbing_zones","title":"التغذية والصرف والتركيبات (حسب المنطقة / دورة المياه)","repeatable":true,"contextLabel":"دورة المياه / منطقة السباكة","defaultContexts":[{"contextKey":"wc_1","label":"دورة مياه 1"}],"fields":[{"key":"supply_pipes_ppr","label":"تمديدات التغذية الحار والبارد ولحام المواسير","type":"status"},{"key":"drainage_slopes","label":"تمديدات الصرف والميول والصفايات والتهوية","type":"status"},{"key":"pressure_test_ok","label":"اختبار ضغط مواسير التغذية دون هبوط","type":"status"},{"key":"drain_flood_test","label":"اختبار تصريف المياه وعدم وجود تسرب","type":"status"},{"key":"fixtures_installation","label":"تركيب وتثبيت الخلاطات والمغاسل والكراسي والسخانات","type":"status"},{"key":"wudu_bench_valves","label":"مناسيب ومحابس مواضي المسجد","type":"status"},{"key":"pressure_bar","label":"ضغط الاختبار","type":"number","unit":"بار","placeholder":"10"},{"key":"notes","label":"ملاحظات هندسية","type":"textarea","placeholder":"أضف أي ملاحظات أو متطلبات معالجة (اختياري)"}]},{"key":"plumbing_pumps_roof","title":"المضخات والخزانات العلوية وغرف التفتيش","repeatable":false,"fields":[{"key":"pumps_pressure_switch","label":"تركيب واختبار المضخات والعوامات","type":"status"},{"key":"upper_tanks_connections","label":"توصيلات الخزانات العلوية والتهوية والفائض","type":"status"},{"key":"inspection_chambers","label":"غرف التفتيش وأغطيتها المحكمة","type":"status"},{"key":"notes","label":"ملاحظات هندسية","type":"textarea","placeholder":"أضف أي ملاحظات أو متطلبات معالجة (اختياري)"}]}]}$json$::jsonb, 'الإصدار الأولي المعتمد ضمن كتالوج الـ 41 استمارة', NULL, 'النظام');
 INSERT INTO app.engineering_form_templates(code, form_number, title, category_code, category_label, description, active_version, created_by, created_by_name)
 VALUES('F17', 17, 'التأريض والحماية من الصواعق', 'mep_insulation', 'التأسيسات والعزل', 'فحص شبكة التأريض وحفرة التأريض وقراءة المقاومة ومنظومة الصواعق للمنارة.', 1, NULL, 'النظام')
 RETURNING id INTO tid;
 INSERT INTO app.engineering_form_template_versions(template_id, version, schema_snapshot, change_note, created_by, created_by_name)
 VALUES(tid, 1, $json${"sections":[{"key":"earthing_lightning","title":"منظومة التأريض ومانعة الصواعق","repeatable":false,"fields":[{"key":"earth_pit_rod","label":"حفرة التأريض وقضيب النحاس ومواد التحسين","type":"status"},{"key":"copper_conductor","label":"مقطع وسلامة موصل النحاس والربط بالنحاسيات","type":"status"},{"key":"panel_earth_bus","label":"ربط نظام التأريض باللوحة الرئيسية","type":"status"},{"key":"minaret_air_terminal","label":"تثبيت مانعة الصواعق أعلى المنارة والنازل المعزول","type":"status"},{"key":"earth_resistance_ok","label":"قبول قراءة مقاومة التأريض","type":"status"},{"key":"earth_ohm","label":"قراءة مقاومة التأريض","type":"number","unit":"أوم","placeholder":"مثال: 1.8"},{"key":"notes","label":"ملاحظات هندسية","type":"textarea","placeholder":"أضف أي ملاحظات أو متطلبات معالجة (اختياري)"}]}]}$json$::jsonb, 'الإصدار الأولي المعتمد ضمن كتالوج الـ 41 استمارة', NULL, 'النظام');
 INSERT INTO app.engineering_form_templates(code, form_number, title, category_code, category_label, description, active_version, created_by, created_by_name)
 VALUES('F18', 18, 'التكييف والتهوية', 'mep_insulation', 'التأسيسات والعزل', 'استلام تأسيسات النحاس والصرف ومجاري الهواء والوحدات والتشغيل لكل وحدة تكييف.', 1, NULL, 'النظام')
 RETURNING id INTO tid;
 INSERT INTO app.engineering_form_template_versions(template_id, version, schema_snapshot, change_note, created_by, created_by_name)
 VALUES(tid, 1, $json${"sections":[{"key":"hvac_units","title":"فحص وحدات التكييف والتأسيس (حسب الوحدة / المنطقة)","repeatable":true,"contextLabel":"وحدة التكييف / المنطقة","defaultContexts":[{"contextKey":"ac_1","label":"مكيف الصحن 1"}],"fields":[{"key":"copper_insulation","label":"مواسير النحاس وسماكتها والعزل الحراري","type":"status"},{"key":"condensate_drain","label":"مواسير تصريف مياه التكييف وميولها واختبارها","type":"status"},{"key":"ducts_grilles","label":"مجاري الهواء (الدكت) والجريلات إن وجدت","type":"status"},{"key":"unit_mounting","label":"تثبيت الوحدة الداخلية والخارجية والقواعد المطاطية","type":"status"},{"key":"cooling_test","label":"اختبار التبريد ومستوى الصوت وعدم التسرب","type":"status"},{"key":"capacity_btu_ton","label":"السعة التبريدية","type":"number","unit":"طن"},{"key":"supply_temp_c","label":"درجة هواء التبريد","type":"number","unit":"°م"},{"key":"notes","label":"ملاحظات هندسية","type":"textarea","placeholder":"أضف أي ملاحظات أو متطلبات معالجة (اختياري)"}]},{"key":"ventilation_fans","title":"مراوح الشفط والتهوية","repeatable":false,"fields":[{"key":"wc_exhaust_fans","label":"تركيب وتشغيل مراوح شفط دورات المياه","type":"status"},{"key":"fresh_air_check","label":"تأكد من كفاءة التهوية وعدم ارتداد الروائح","type":"status"},{"key":"notes","label":"ملاحظات هندسية","type":"textarea","placeholder":"أضف أي ملاحظات أو متطلبات معالجة (اختياري)"}]}]}$json$::jsonb, 'الإصدار الأولي المعتمد ضمن كتالوج الـ 41 استمارة', NULL, 'النظام');
 INSERT INTO app.engineering_form_templates(code, form_number, title, category_code, category_label, description, active_version, created_by, created_by_name)
 VALUES('F19', 19, 'الصوتيات وكاميرات المراقبة', 'mep_insulation', 'التأسيسات والعزل', 'استلام تمديدات السماعات والمايكات والمكسر وكاميرات المراقبة وجهاز التسجيل.', 1, NULL, 'النظام')
 RETURNING id INTO tid;
 INSERT INTO app.engineering_form_template_versions(template_id, version, schema_snapshot, change_note, created_by, created_by_name)
 VALUES(tid, 1, $json${"sections":[{"key":"sound_system","title":"نظام الصوتيات","repeatable":false,"fields":[{"key":"speaker_cables","label":"تمديدات أسلاك السماعات الداخلية والخارجية (المنارة)","type":"status"},{"key":"indoor_speakers","label":"توزيع وتثبيت السماعات الداخلية وتوجيهها","type":"status"},{"key":"outdoor_horns","label":"تثبيت سماعات المنارة ومقاومتها للعوامل الجوية","type":"status"},{"key":"mixer_mics","label":"تركيب جهاز الصوت (المكسر) ومايكات المحراب والمنبر","type":"status"},{"key":"clarity_no_feedback","label":"اختبار نقاء الصوت وعدم وجود صدى أو صفير","type":"status"},{"key":"notes","label":"ملاحظات هندسية","type":"textarea","placeholder":"أضف أي ملاحظات أو متطلبات معالجة (اختياري)"}]},{"key":"cctv_system","title":"نظام كاميرات المراقبة","repeatable":false,"fields":[{"key":"cctv_cabling","label":"تمديدات الكاميرات (UTP/Coax) والكهرباء","type":"status"},{"key":"camera_angles","label":"تثبيت الكاميرات ومراجعة زوايا التغطية والخصوصية","type":"status"},{"key":"nvr_storage_test","label":"تشغيل جهاز التسجيل (NVR/DVR) ومراجعة التخزين","type":"status"},{"key":"notes","label":"ملاحظات هندسية","type":"textarea","placeholder":"أضف أي ملاحظات أو متطلبات معالجة (اختياري)"}]}]}$json$::jsonb, 'الإصدار الأولي المعتمد ضمن كتالوج الـ 41 استمارة', NULL, 'النظام');
 INSERT INTO app.engineering_form_templates(code, form_number, title, category_code, category_label, description, active_version, created_by, created_by_name)
 VALUES('F20', 20, 'عزل السطح المائي والحراري', 'mep_insulation', 'التأسيسات والعزل', 'استلام خرسانة الميول والعزل المائي والحراري واختبار الغمر للأسطح.', 1, NULL, 'النظام')
 RETURNING id INTO tid;
 INSERT INTO app.engineering_form_template_versions(template_id, version, schema_snapshot, change_note, created_by, created_by_name)
 VALUES(tid, 1, $json${"sections":[{"key":"roof_insulation","title":"طبقات العزل المائي والحراري","repeatable":false,"fields":[{"key":"surface_cleaning","label":"تنظيف السطح ومعالجة التعشيش ورقبة الزجاجة","type":"status"},{"key":"foam_slope_screed","label":"خرسانة الميول الرغوية باتجاه المزاريب","type":"status"},{"key":"primer_waterproof","label":"البرايمر والعزل المائي (لفائف / فوم) ورفع الوزرة","type":"status"},{"key":"thermal_boards","label":"ألواح العزل الحراري المعتمدة بسماكتها","type":"status"},{"key":"geotextile_layer","label":"طبقة الفلتر (جيوتكستايل) فوق العزل","type":"status"},{"key":"drain_outlets_sealed","label":"إحكام العزل حول المزاريب والفتحات","type":"status"},{"key":"flood_test_48h","label":"اختبار الغمر بالماء وعدم وجود تسرب أو رطوبة","type":"status"},{"key":"flood_test_hours","label":"مدة اختبار الغمر","type":"number","unit":"ساعة","placeholder":"48"},{"key":"notes","label":"ملاحظات هندسية","type":"textarea","placeholder":"أضف أي ملاحظات أو متطلبات معالجة (اختياري)"}]}]}$json$::jsonb, 'الإصدار الأولي المعتمد ضمن كتالوج الـ 41 استمارة', NULL, 'النظام');
 INSERT INTO app.engineering_form_templates(code, form_number, title, category_code, category_label, description, active_version, created_by, created_by_name)
 VALUES('F21', 21, 'اللياسة الداخلية والخارجية', 'finishing', 'التشطيبات', 'استلام الطرطشة والشبك والبؤج والأوتار واللياسة والزوايا والرش.', 1, NULL, 'النظام')
 RETURNING id INTO tid;
 INSERT INTO app.engineering_form_template_versions(template_id, version, schema_snapshot, change_note, created_by, created_by_name)
 VALUES(tid, 1, $json${"sections":[{"key":"plaster_prep","title":"التجهيز والطرطشة والبؤج","repeatable":false,"fields":[{"key":"wall_cleaning_wetting","label":"تنظيف الجدران ورشها قبل الطرطشة","type":"status"},{"key":"mesh_joints","label":"تركيب شبك الفايبر / المعدن بين الخرسانة والبلوك","type":"status"},{"key":"corner_beads","label":"تركيب زوايا اللياسة عند الأركان والفتحات","type":"status"},{"key":"spatter_dash","label":"جودة الطرطشة المسمارية والتغطية الكاملة","type":"status"},{"key":"dots_screed_plumb","label":"وزن البؤج والأوتار والتربيع","type":"status"},{"key":"notes","label":"ملاحظات هندسية","type":"textarea","placeholder":"أضف أي ملاحظات أو متطلبات معالجة (اختياري)"}]},{"key":"plaster_finish","title":"التلييس والاستلام النهائي","repeatable":false,"fields":[{"key":"surface_flatness","label":"استواء السطح بالقدّة الأفقية والرأسية","type":"status"},{"key":"thickness_uniform","label":"انتظام السماكة وخلوها من التطبيل والتشققات","type":"status"},{"key":"window_door_reveals","label":"ضبط حلقان وبطنيات الفتحات والعلب الكهربائية","type":"status"},{"key":"curing_3days","label":"الرش بالماء لمدة 3 أيام على الأقل","type":"status"},{"key":"notes","label":"ملاحظات هندسية","type":"textarea","placeholder":"أضف أي ملاحظات أو متطلبات معالجة (اختياري)"}]}]}$json$::jsonb, 'الإصدار الأولي المعتمد ضمن كتالوج الـ 41 استمارة', NULL, 'النظام');
 INSERT INTO app.engineering_form_templates(code, form_number, title, category_code, category_label, description, active_version, created_by, created_by_name)
 VALUES('F22', 22, 'اللياسة حسب المناطق', 'finishing', 'التشطيبات', 'مصفوفة متابعة اللياسة لكل منطقة أو غرفة (قاعة الصلاة، المصلى النسائي، غرف السكن...) بسياقات مستقلة.', 1, NULL, 'النظام')
 RETURNING id INTO tid;
 INSERT INTO app.engineering_form_template_versions(template_id, version, schema_snapshot, change_note, created_by, created_by_name)
 VALUES(tid, 1, $json${"sections":[{"key":"plaster_by_zone","title":"متابعة اللياسة لكل منطقة / غرفة","description":"أضف سياقًا لكل غرفة أو منطقة (حتى مع تشابه أسماء الغرف بين سكن الإمام والمؤذن).","repeatable":true,"contextLabel":"المنطقة / الغرفة","defaultContexts":[{"contextKey":"prayer_hall","label":"قاعة الصلاة الرئيسية"},{"contextKey":"imam_room_1","label":"سكن الإمام — غرفة 1"}],"fields":[{"key":"mesh_corners","label":"الشبك والزوايا","type":"status"},{"key":"spatter_dash","label":"الطرطشة المسمارية","type":"status"},{"key":"dots_leveling","label":"البؤج والأوتار والتربيع","type":"status"},{"key":"plaster_coat","label":"تنفيذ طبقة اللياسة والاستواء","type":"status"},{"key":"water_curing","label":"الرش والمعالجة المائية","type":"status"},{"key":"approx_area_m2","label":"المساحة التقريبية","type":"number","unit":"م²"},{"key":"notes","label":"ملاحظات هندسية","type":"textarea","placeholder":"أضف أي ملاحظات أو متطلبات معالجة (اختياري)"}]}]}$json$::jsonb, 'الإصدار الأولي المعتمد ضمن كتالوج الـ 41 استمارة', NULL, 'النظام');
 INSERT INTO app.engineering_form_templates(code, form_number, title, category_code, category_label, description, active_version, created_by, created_by_name)
 VALUES('F23', 23, 'الألمنيوم والشبابيك', 'finishing', 'التشطيبات', 'استلام مقاطع الألمنيوم والزجاج المزدوج والتثبيت والسيليكون والإكسسوارات.', 1, NULL, 'النظام')
 RETURNING id INTO tid;
 INSERT INTO app.engineering_form_template_versions(template_id, version, schema_snapshot, change_note, created_by, created_by_name)
 VALUES(tid, 1, $json${"sections":[{"key":"aluminum_windows","title":"فحص الشبابيك وقطاعات الألمنيوم (حسب الموقع / الواجهة)","repeatable":true,"contextLabel":"الواجهة / مجموعة النوافذ","defaultContexts":[{"contextKey":"front_facade","label":"الواجهة الرئيسية"}],"fields":[{"key":"profile_color_gauge","label":"مطابقة قطاع الألمنيوم وسماكته ولونه","type":"status"},{"key":"double_glazing","label":"الزجاج المزدوج والعزل الحراري والمطاط","type":"status"},{"key":"plumb_anchoring","label":"وزنية الإطار والتثبيت المحكم","type":"status"},{"key":"silicone_sealing","label":"إحكام السيليكون الخارجي والداخلي ضد الماء والغبار","type":"status"},{"key":"locks_screens","label":"سلامة الأقفال والمفصلات وشبك الحشرات","type":"status"},{"key":"notes","label":"ملاحظات هندسية","type":"textarea","placeholder":"أضف أي ملاحظات أو متطلبات معالجة (اختياري)"}]}]}$json$::jsonb, 'الإصدار الأولي المعتمد ضمن كتالوج الـ 41 استمارة', NULL, 'النظام');
 INSERT INTO app.engineering_form_templates(code, form_number, title, category_code, category_label, description, active_version, created_by, created_by_name)
 VALUES('F24', 24, 'الواجهات الخارجية', 'finishing', 'التشطيبات', 'استلام تكسية الواجهات الخارجية (حجر / بروفايل / جي آر سي) والميول والزخارف.', 1, NULL, 'النظام')
 RETURNING id INTO tid;
 INSERT INTO app.engineering_form_template_versions(template_id, version, schema_snapshot, change_note, created_by, created_by_name)
 VALUES(tid, 1, $json${"sections":[{"key":"exterior_facades","title":"فحص الواجهات الخارجية (حسب الجهة)","repeatable":true,"contextLabel":"جهة الواجهة","defaultContexts":[{"contextKey":"main_elevation","label":"الواجهة الأمامية"}],"fields":[{"key":"substrate_ready","label":"جهوزية واستواء السطح قبل التشطيب","type":"status"},{"key":"cladding_material","label":"مطابقة مواد الواجهة واللون والنقشة المعتمدة","type":"status"},{"key":"fixing_mechanical","label":"سلامة التثبيت الميكانيكي / اللاصق للكسوة","type":"status"},{"key":"joints_alignment","label":"استقامة الخطوط والفواصل والزوايا","type":"status"},{"key":"cleaning_sealant","label":"التنظيف وحماية السطح من الأمطار","type":"status"},{"key":"notes","label":"ملاحظات هندسية","type":"textarea","placeholder":"أضف أي ملاحظات أو متطلبات معالجة (اختياري)"}]}]}$json$::jsonb, 'الإصدار الأولي المعتمد ضمن كتالوج الـ 41 استمارة', NULL, 'النظام');
 INSERT INTO app.engineering_form_templates(code, form_number, title, category_code, category_label, description, active_version, created_by, created_by_name)
 VALUES('F25', 25, 'ألواح الطين', 'finishing', 'التشطيبات', 'استلام توريد وتثبيت وتشطيب ألواح الطين / التكسيات التراثية والزوايا.', 1, NULL, 'النظام')
 RETURNING id INTO tid;
 INSERT INTO app.engineering_form_template_versions(template_id, version, schema_snapshot, change_note, created_by, created_by_name)
 VALUES(tid, 1, $json${"sections":[{"key":"clay_panels","title":"توريد وتركيب ألواح الطين","repeatable":false,"fields":[{"key":"panels_approved","label":"مطابقة العينة المعتمدة واللون والسماكة","type":"status"},{"key":"surface_prep","label":"جهوزية الجدار ونظافته","type":"status"},{"key":"adhesive_fixing","label":"جودة اللصق والتثبيت وخلوها من الفراغات","type":"status"},{"key":"joints_finish","label":"تناسق الفواصل والزوايا والنظافة النهائية","type":"status"},{"key":"notes","label":"ملاحظات هندسية","type":"textarea","placeholder":"أضف أي ملاحظات أو متطلبات معالجة (اختياري)"}]}]}$json$::jsonb, 'الإصدار الأولي المعتمد ضمن كتالوج الـ 41 استمارة', NULL, 'النظام');
 INSERT INTO app.engineering_form_templates(code, form_number, title, category_code, category_label, description, active_version, created_by, created_by_name)
 VALUES('F26', 26, 'الأسقف الجبسية', 'finishing', 'التشطيبات', 'استلام الشاسيه المعدني وألواح الجبس المقاوم للرطوبة والفتحات والمعجون.', 1, NULL, 'النظام')
 RETURNING id INTO tid;
 INSERT INTO app.engineering_form_template_versions(template_id, version, schema_snapshot, change_note, created_by, created_by_name)
 VALUES(tid, 1, $json${"sections":[{"key":"gypsum_ceilings","title":"الأسقف الجبسية المستعارة (حسب المنطقة)","repeatable":true,"contextLabel":"منطقة السقف الجبسي","defaultContexts":[{"contextKey":"main_hall_ceiling","label":"سقف قاعة الصلاة"}],"fields":[{"key":"metal_grid_hangers","label":"توزيع التيش والجسور المعدنية وسماكتها","type":"status"},{"key":"mep_clearance","label":"مراجعة تمديدات الكهرباء والتكييف قبل التقفيل","type":"status"},{"key":"board_type_ok","label":"استخدام الألواح المناسبة (أخضر مقاوم للرطوبة للحمامات)","type":"status"},{"key":"level_shadow_gap","label":"استواء المنسوب وفتحات الإنارة والصيانة وفتحات التكييف","type":"status"},{"key":"tape_putty_sanding","label":"الشطرطون والمعجون والصنفرة دون تموجات","type":"status"},{"key":"notes","label":"ملاحظات هندسية","type":"textarea","placeholder":"أضف أي ملاحظات أو متطلبات معالجة (اختياري)"}]}]}$json$::jsonb, 'الإصدار الأولي المعتمد ضمن كتالوج الـ 41 استمارة', NULL, 'النظام');
 INSERT INTO app.engineering_form_templates(code, form_number, title, category_code, category_label, description, active_version, created_by, created_by_name)
 VALUES('F27', 27, 'بورسلان جدران الحمامات والمواضي', 'finishing', 'التشطيبات', 'استلام تركيب بورسلان حوائط دورات المياه والمواضي والزوايا والترويبة لكل دورة مياه.', 1, NULL, 'النظام')
 RETURNING id INTO tid;
 INSERT INTO app.engineering_form_template_versions(template_id, version, schema_snapshot, change_note, created_by, created_by_name)
 VALUES(tid, 1, $json${"sections":[{"key":"wc_wall_porcelain","title":"بورسلان الجدران (حسب دورة المياه / المواضي)","repeatable":true,"contextLabel":"دورة المياه / المواضي","defaultContexts":[{"contextKey":"wudu_area","label":"منطقة المواضي"}],"fields":[{"key":"wall_plaster_waterproof","label":"جهوزية الجدار والعزل المائي حول المناطق الرطبة","type":"status"},{"key":"adhesive_full_bed","label":"استخدام الغراء المعتمد والتغطية الكاملة دون تطبيل","type":"status"},{"key":"plumb_spacers","label":"الوزنية الرأسية والفواصل بالصلايب","type":"status"},{"key":"miter_trims_cuts","label":"جودة القص حول الخلاطات والأفياش والزوايا (شطف 45° / فريم)","type":"status"},{"key":"grout_cleaning","label":"الترويبة المقاومة للماء والتنظيف النهائي","type":"status"},{"key":"notes","label":"ملاحظات هندسية","type":"textarea","placeholder":"أضف أي ملاحظات أو متطلبات معالجة (اختياري)"}]}]}$json$::jsonb, 'الإصدار الأولي المعتمد ضمن كتالوج الـ 41 استمارة', NULL, 'النظام');
 INSERT INTO app.engineering_form_templates(code, form_number, title, category_code, category_label, description, active_version, created_by, created_by_name)
 VALUES('F28', 28, 'رخام حوائط وأعمدة المسجد والمحراب', 'finishing', 'التشطيبات', 'استلام تكسية رخام المحراب والأعمدة والوزرات والجدران والتثبيت والجلي.', 1, NULL, 'النظام')
 RETURNING id INTO tid;
 INSERT INTO app.engineering_form_template_versions(template_id, version, schema_snapshot, change_note, created_by, created_by_name)
 VALUES(tid, 1, $json${"sections":[{"key":"marble_walls_mihrab","title":"رخام الحوائط والأعمدة والمحراب","repeatable":false,"fields":[{"key":"marble_sample_veins","label":"مطابقة نوع الرخام واللون وتناسق العروق","type":"status"},{"key":"mechanical_or_adhesive","label":"التثبيت الميكانيكي / المونة البيضاء حسب الارتفاع","type":"status"},{"key":"mihrab_symmetry","label":"تناظر وتعامد رخام المحراب والأعمدة","type":"status"},{"key":"joints_polishing","label":"التلحيم بالبوليستر/الجولي والتلميع والنظافة","type":"status"},{"key":"notes","label":"ملاحظات هندسية","type":"textarea","placeholder":"أضف أي ملاحظات أو متطلبات معالجة (اختياري)"}]}]}$json$::jsonb, 'الإصدار الأولي المعتمد ضمن كتالوج الـ 41 استمارة', NULL, 'النظام');
 INSERT INTO app.engineering_form_templates(code, form_number, title, category_code, category_label, description, active_version, created_by, created_by_name)
 VALUES('F29', 29, 'أرضيات حمامات المسجد ودورات المياه', 'finishing', 'التشطيبات', 'استلام عزل واختبار وميول وتبليط أرضيات الحمامات والمواضي لكل دورة مياه.', 1, NULL, 'النظام')
 RETURNING id INTO tid;
 INSERT INTO app.engineering_form_template_versions(template_id, version, schema_snapshot, change_note, created_by, created_by_name)
 VALUES(tid, 1, $json${"sections":[{"key":"wc_floors","title":"أرضيات الحمامات والمواضي (حسب الوحدة)","repeatable":true,"contextLabel":"دورة المياه / المواضي","defaultContexts":[{"contextKey":"wc_floor_1","label":"دورة مياه 1"}],"fields":[{"key":"floor_waterproofing","label":"العزل المائي للأرضية واختبار الغمر","type":"status"},{"key":"anti_slip_tile","label":"استخدام بلاط مانع للانزلاق معتمد","type":"status"},{"key":"drain_slope_test","label":"اختبار الميول بالماء نحو الصفاية دون تجمّع","type":"status"},{"key":"grout_sealing","label":"الترويبة العازلة والتنظيف","type":"status"},{"key":"notes","label":"ملاحظات هندسية","type":"textarea","placeholder":"أضف أي ملاحظات أو متطلبات معالجة (اختياري)"}]}]}$json$::jsonb, 'الإصدار الأولي المعتمد ضمن كتالوج الـ 41 استمارة', NULL, 'النظام');
 INSERT INTO app.engineering_form_templates(code, form_number, title, category_code, category_label, description, active_version, created_by, created_by_name)
 VALUES('F30', 30, 'الأرصفة الخارجية والإنترلوك', 'finishing', 'التشطيبات', 'استلام دك التربة والبردورات وفرشة الرمل وتركيب وميول الإنترلوك.', 1, NULL, 'النظام')
 RETURNING id INTO tid;
 INSERT INTO app.engineering_form_template_versions(template_id, version, schema_snapshot, change_note, created_by, created_by_name)
 VALUES(tid, 1, $json${"sections":[{"key":"interlock_sidewalks","title":"الأرصفة والبردورات والإنترلوك","repeatable":false,"fields":[{"key":"subbase_compaction","label":"دك طبقة الأساس والرص قبل التركيب","type":"status"},{"key":"curbstone_alignment","label":"استقامة ومناسيب البردورات وخرسانة تثبيتها","type":"status"},{"key":"sand_bed_slope","label":"فرشة الرمل والميول لتصريف مياه الأمطار","type":"status"},{"key":"interlock_pattern","label":"تناسق التركيب والقص عند الأطراف والدمك بالهزاز","type":"status"},{"key":"joint_sand_fill","label":"تعبئة الفواصل بالرمل الناعم","type":"status"},{"key":"notes","label":"ملاحظات هندسية","type":"textarea","placeholder":"أضف أي ملاحظات أو متطلبات معالجة (اختياري)"}]}]}$json$::jsonb, 'الإصدار الأولي المعتمد ضمن كتالوج الـ 41 استمارة', NULL, 'النظام');
 INSERT INTO app.engineering_form_templates(code, form_number, title, category_code, category_label, description, active_version, created_by, created_by_name)
 VALUES('F31', 31, 'البلاط للأرضيات أسفل الفرش', 'finishing', 'التشطيبات', 'استلام منسوب واستواء بلاط أو صبة الأرضية أسفل السجاد بقاعة الصلاة.', 1, NULL, 'النظام')
 RETURNING id INTO tid;
 INSERT INTO app.engineering_form_template_versions(template_id, version, schema_snapshot, change_note, created_by, created_by_name)
 VALUES(tid, 1, $json${"sections":[{"key":"under_carpet_tiles","title":"أرضيات أسفل السجاد والفرش","repeatable":false,"fields":[{"key":"subfloor_clean","label":"تنظيف الأرضية وضبط المنسوب الموحد","type":"status"},{"key":"tile_flatness","label":"استواء البلاط بالقدّة وعدم وجود تطبيل أو بروز حواف (تسنين)","type":"status"},{"key":"grout_filled","label":"تعبئة جميع الفواصل والتنظيف التام قبل الفرش","type":"status"},{"key":"floor_boxes_flush","label":"مساواة علب الكهرباء والصوتيات الأرضية لمنسوب البلاط","type":"status"},{"key":"notes","label":"ملاحظات هندسية","type":"textarea","placeholder":"أضف أي ملاحظات أو متطلبات معالجة (اختياري)"}]}]}$json$::jsonb, 'الإصدار الأولي المعتمد ضمن كتالوج الـ 41 استمارة', NULL, 'النظام');
 INSERT INTO app.engineering_form_templates(code, form_number, title, category_code, category_label, description, active_version, created_by, created_by_name)
 VALUES('F32', 32, 'بلاط الأسطح', 'finishing', 'التشطيبات', 'استلام بلاط السطح وفواصل التمدد والنعلات وميول الصرف إلى المزاريب.', 1, NULL, 'النظام')
 RETURNING id INTO tid;
 INSERT INTO app.engineering_form_template_versions(template_id, version, schema_snapshot, change_note, created_by, created_by_name)
 VALUES(tid, 1, $json${"sections":[{"key":"roof_tiles","title":"تبليط السطح وفواصل التمدد","repeatable":false,"fields":[{"key":"insulation_protected","label":"حماية العزل قبل فرد الدفان والبلاط","type":"status"},{"key":"slope_to_drains","label":"اختبار الميول بالماء باتجاه المزاريب","type":"status"},{"key":"expansion_joints","label":"تنفيذ فواصل التمدد وتعبئتها بالماستيك المرن","type":"status"},{"key":"skirting_sealing","label":"تركيب النعلة حول السترة وتكحيلها جيدًا","type":"status"},{"key":"notes","label":"ملاحظات هندسية","type":"textarea","placeholder":"أضف أي ملاحظات أو متطلبات معالجة (اختياري)"}]}]}$json$::jsonb, 'الإصدار الأولي المعتمد ضمن كتالوج الـ 41 استمارة', NULL, 'النظام');
 INSERT INTO app.engineering_form_templates(code, form_number, title, category_code, category_label, description, active_version, created_by, created_by_name)
 VALUES('F33', 33, 'بورسلان أرضيات السكن', 'finishing', 'التشطيبات', 'متابعة تركيب بورسلان أرضيات سكن الإمام والمؤذن والوزرات مع متابعة يومية (3 أيام).', 1, NULL, 'النظام')
 RETURNING id INTO tid;
 INSERT INTO app.engineering_form_template_versions(template_id, version, schema_snapshot, change_note, created_by, created_by_name)
 VALUES(tid, 1, $json${"sections":[{"key":"residence_porcelain","title":"بورسلان أرضيات السكن (حسب الغرفة / اليوم)","repeatable":true,"contextLabel":"اليوم / الغرفة","defaultContexts":[{"contextKey":"day_1","label":"يوم المتابعة 1"},{"contextKey":"day_2","label":"يوم المتابعة 2"},{"contextKey":"day_3","label":"يوم المتابعة 3"}],"fields":[{"key":"tile_matching","label":"مطابقة لون ومقاس وتون البورسلان","type":"status"},{"key":"level_lippage","label":"استواء السطح وخلوه من التسنين والتطبيل","type":"status"},{"key":"spacers_grout","label":"انتظام الفواصل والترويبة والنعلة الجانبية","type":"status"},{"key":"cleaning_protection","label":"التنظيف والحماية بعد التركيب","type":"status"},{"key":"notes","label":"ملاحظات هندسية","type":"textarea","placeholder":"أضف أي ملاحظات أو متطلبات معالجة (اختياري)"}]}]}$json$::jsonb, 'الإصدار الأولي المعتمد ضمن كتالوج الـ 41 استمارة', NULL, 'النظام');
 INSERT INTO app.engineering_form_templates(code, form_number, title, category_code, category_label, description, active_version, created_by, created_by_name)
 VALUES('F34', 34, 'درج المنارة', 'finishing', 'التشطيبات', 'استلام تشطيب وتكسية وأمان درجات درج المنارة والإنارة الداخلية.', 1, NULL, 'النظام')
 RETURNING id INTO tid;
 INSERT INTO app.engineering_form_template_versions(template_id, version, schema_snapshot, change_note, created_by, created_by_name)
 VALUES(tid, 1, $json${"sections":[{"key":"minaret_stairs","title":"درج المنارة الداخلي","repeatable":false,"fields":[{"key":"riser_tread_uniform","label":"انتظام ارتفاع القائمة وعرض النائمة","type":"status"},{"key":"anti_slip_nosing","label":"شطف الحواف أو شرائط منع الانزلاق","type":"status"},{"key":"handrail_safety","label":"تثبيت الدرابزين / المقبض وسلامته","type":"status"},{"key":"stair_lighting","label":"تشغيل الإنارة الداخلية للدرج","type":"status"},{"key":"notes","label":"ملاحظات هندسية","type":"textarea","placeholder":"أضف أي ملاحظات أو متطلبات معالجة (اختياري)"}]}]}$json$::jsonb, 'الإصدار الأولي المعتمد ضمن كتالوج الـ 41 استمارة', NULL, 'النظام');
 INSERT INTO app.engineering_form_templates(code, form_number, title, category_code, category_label, description, active_version, created_by, created_by_name)
 VALUES('F35', 35, 'رخام أرضيات المسجد', 'finishing', 'التشطيبات', 'استلام توريد وتركيب وجلي وتلميع رخام المداخل والأروقة وأرضيات المسجد.', 1, NULL, 'النظام')
 RETURNING id INTO tid;
 INSERT INTO app.engineering_form_template_versions(template_id, version, schema_snapshot, change_note, created_by, created_by_name)
 VALUES(tid, 1, $json${"sections":[{"key":"mosque_floor_marble","title":"رخام أرضيات المسجد","repeatable":false,"fields":[{"key":"marble_spec","label":"مطابقة نوع وسماكة الرخام وتناسق العروق","type":"status"},{"key":"mortar_no_hollow","label":"استواء التركيب وخلو الألواح من التطبيل","type":"status"},{"key":"joints_color_match","label":"معالجة الفواصل بلون مطابق للرخام","type":"status"},{"key":"grinding_polishing","label":"الجلي والتلميع والكريستال والحماية","type":"status"},{"key":"notes","label":"ملاحظات هندسية","type":"textarea","placeholder":"أضف أي ملاحظات أو متطلبات معالجة (اختياري)"}]}]}$json$::jsonb, 'الإصدار الأولي المعتمد ضمن كتالوج الـ 41 استمارة', NULL, 'النظام');
 INSERT INTO app.engineering_form_templates(code, form_number, title, category_code, category_label, description, active_version, created_by, created_by_name)
 VALUES('F36', 36, 'رخام بسطات المداخل وسلالم المسجد', 'finishing', 'التشطيبات', 'استلام رخام البسطات والدرج الخارجي ومنحدرات ذوي الإعاقة وميول الأمطار.', 1, NULL, 'النظام')
 RETURNING id INTO tid;
 INSERT INTO app.engineering_form_template_versions(template_id, version, schema_snapshot, change_note, created_by, created_by_name)
 VALUES(tid, 1, $json${"sections":[{"key":"entrance_marble_steps","title":"بسطات المداخل والسلالم ومنحدرات الوصول","repeatable":false,"fields":[{"key":"step_dimensions","label":"انتظام مقاسات الدرج والبسطة والمنسوب","type":"status"},{"key":"anti_slip_grooves","label":"تنفيذ فرزات منع الانزلاق للدرج الخارجي","type":"status"},{"key":"accessible_ramp","label":"مطابقة منحدر ذوي الإعاقة وكبار السن وميوله","type":"status"},{"key":"rain_slope","label":"ميول خارجي طفيف لتصريف مياه الأمطار","type":"status"},{"key":"notes","label":"ملاحظات هندسية","type":"textarea","placeholder":"أضف أي ملاحظات أو متطلبات معالجة (اختياري)"}]}]}$json$::jsonb, 'الإصدار الأولي المعتمد ضمن كتالوج الـ 41 استمارة', NULL, 'النظام');
 INSERT INTO app.engineering_form_templates(code, form_number, title, category_code, category_label, description, active_version, created_by, created_by_name)
 VALUES('F37', 37, 'رخام درج السكن', 'finishing', 'التشطيبات', 'استلام رخام درج سكن الإمام والمؤذن والنعلات والدرابزين.', 1, NULL, 'النظام')
 RETURNING id INTO tid;
 INSERT INTO app.engineering_form_template_versions(template_id, version, schema_snapshot, change_note, created_by, created_by_name)
 VALUES(tid, 1, $json${"sections":[{"key":"residence_stair_marble","title":"رخام درج السكن","repeatable":false,"fields":[{"key":"tread_riser_ok","label":"استقامة القوائم والنوائم والزاوية","type":"status"},{"key":"skirting_match","label":"تناسق النعلات الجانبية وقفل الفواصل","type":"status"},{"key":"handrail_installed","label":"تثبيت الدرابزين بارتفاع آمن","type":"status"},{"key":"polish_clean","label":"الجلي والتنظيف النهائي","type":"status"},{"key":"notes","label":"ملاحظات هندسية","type":"textarea","placeholder":"أضف أي ملاحظات أو متطلبات معالجة (اختياري)"}]}]}$json$::jsonb, 'الإصدار الأولي المعتمد ضمن كتالوج الـ 41 استمارة', NULL, 'النظام');
 INSERT INTO app.engineering_form_templates(code, form_number, title, category_code, category_label, description, active_version, created_by, created_by_name)
 VALUES('F38', 38, 'سلم المنارة', 'finishing', 'التشطيبات', 'فحص سلم الصيانة المعدني/الثابت لأعلى المنارة ومثبتاته وقفص الحماية.', 1, NULL, 'النظام')
 RETURNING id INTO tid;
 INSERT INTO app.engineering_form_template_versions(template_id, version, schema_snapshot, change_note, created_by, created_by_name)
 VALUES(tid, 1, $json${"sections":[{"key":"minaret_ladder","title":"سلم الصيانة العلوي للمنارة","repeatable":false,"fields":[{"key":"steel_galvanized","label":"جلفنة/طلاء السلم المقاوم للصدأ وسماكة القطاعات","type":"status"},{"key":"anchoring_bolts","label":"متانة التثبيت في الخرسانة بمسامير تثبيت معتمدة","type":"status"},{"key":"safety_cage","label":"سلامة قفص الحماية أو نقاط الربط الآمن","type":"status"},{"key":"access_hatch","label":"إحكام باب / غطاء فتحة الصعود لمنع دخول المطر","type":"status"},{"key":"notes","label":"ملاحظات هندسية","type":"textarea","placeholder":"أضف أي ملاحظات أو متطلبات معالجة (اختياري)"}]}]}$json$::jsonb, 'الإصدار الأولي المعتمد ضمن كتالوج الـ 41 استمارة', NULL, 'النظام');
 INSERT INTO app.engineering_form_templates(code, form_number, title, category_code, category_label, description, active_version, created_by, created_by_name)
 VALUES('F39', 39, 'الأبواب', 'finishing', 'التشطيبات', 'استلام الحلوق والضلف والمفصلات والأقفال والدفاش لكل باب (خشب / حديد / ألمنيوم / WPC).', 1, NULL, 'النظام')
 RETURNING id INTO tid;
 INSERT INTO app.engineering_form_template_versions(template_id, version, schema_snapshot, change_note, created_by, created_by_name)
 VALUES(tid, 1, $json${"sections":[{"key":"doors_check","title":"فحص الأبواب والإكسسوارات (حسب الباب / الموقع)","repeatable":true,"contextLabel":"موقع / نوع الباب","defaultContexts":[{"contextKey":"main_door","label":"المدخل الرئيسي"}],"fields":[{"key":"frame_plumb_fixed","label":"وزنية الحلق وتثبيته ومعالجة الفراغ بالفوم/المونة","type":"status"},{"key":"leaf_spec_finish","label":"مطابقة خامة ولون وسماكة ضلفة الباب","type":"status"},{"key":"hinges_alignment","label":"المفصلات وسلاسة الفتح والإغلاق دون احتكاك","type":"status"},{"key":"locks_closers_stops","label":"الأقفال والمقابض والدفاش والمصدات الأرضية","type":"status"},{"key":"door_material","label":"نوع الباب","type":"select","options":["خشب","حديد","ألمنيوم","WPC / مقاوم للماء"]},{"key":"notes","label":"ملاحظات هندسية","type":"textarea","placeholder":"أضف أي ملاحظات أو متطلبات معالجة (اختياري)"}]}]}$json$::jsonb, 'الإصدار الأولي المعتمد ضمن كتالوج الـ 41 استمارة', NULL, 'النظام');
 INSERT INTO app.engineering_form_templates(code, form_number, title, category_code, category_label, description, active_version, created_by, created_by_name)
 VALUES('F40', 40, 'الدهانات', 'finishing', 'التشطيبات', 'متابعة مراحل الأساس والمعجون والوجه الأول والوجه النهائي للدهانات حسب المنطقة.', 1, NULL, 'النظام')
 RETURNING id INTO tid;
 INSERT INTO app.engineering_form_template_versions(template_id, version, schema_snapshot, change_note, created_by, created_by_name)
 VALUES(tid, 1, $json${"sections":[{"key":"painting_coats","title":"مراحل الدهانات الداخلية والخارجية (حسب المنطقة)","repeatable":true,"contextLabel":"المنطقة / الجدار","defaultContexts":[{"contextKey":"prayer_hall_walls","label":"جدران قاعة الصلاة"}],"fields":[{"key":"sanding_primer","label":"الصنفرة وتنظيف السطح ووجه الأساس (برايمر)","type":"status"},{"key":"putty_coat_1","label":"وجه المعجون الأول والصنفرة","type":"status"},{"key":"putty_coat_2","label":"وجه المعجون الثاني والصنفرة وتلقيط العيوب","type":"status"},{"key":"paint_coat_1","label":"وجه الدهان الأول المعتمد","type":"status"},{"key":"paint_final_coat","label":"الوجه النهائي وتجانس اللون وخلوه من التموج واللطخات","type":"status"},{"key":"edges_cleanup","label":"القص النظيف عند الزوايا والعلب وتنظيف الأرضيات","type":"status"},{"key":"paint_code","label":"كود اللون والشركة","type":"text","placeholder":"مثال: جوتن 1001"},{"key":"notes","label":"ملاحظات هندسية","type":"textarea","placeholder":"أضف أي ملاحظات أو متطلبات معالجة (اختياري)"}]}]}$json$::jsonb, 'الإصدار الأولي المعتمد ضمن كتالوج الـ 41 استمارة', NULL, 'النظام');
 INSERT INTO app.engineering_form_templates(code, form_number, title, category_code, category_label, description, active_version, created_by, created_by_name)
 VALUES('F41', 41, 'لوحة المشروع واللوحات الإرشادية', 'finishing', 'التشطيبات', 'استلام لوحة اسم المسجد واللوحات الإرشادية (المواضي، المصلى النسائي، المخارج، السلامة).', 1, NULL, 'النظام')
 RETURNING id INTO tid;
 INSERT INTO app.engineering_form_template_versions(template_id, version, schema_snapshot, change_note, created_by, created_by_name)
 VALUES(tid, 1, $json${"sections":[{"key":"signage_check","title":"لوحة المسجد واللوحات الإرشادية","repeatable":false,"fields":[{"key":"mosque_main_sign","label":"لوحة اسم المسجد الرئيسية (المقاس والخط والإضاءة)","type":"status"},{"key":"directional_signs","label":"اللوحات الإرشادية (دورات المياه، المصلى النسائي، المداخل)","type":"status"},{"key":"safety_exit_signs","label":"لوحات السلامة ومخارج الطوارئ واللوحات التحذيرية","type":"status"},{"key":"fixing_visibility","label":"متانة التثبيت والارتفاع المناسب ووضوح الرؤية","type":"status"},{"key":"notes","label":"ملاحظات هندسية","type":"textarea","placeholder":"أضف أي ملاحظات أو متطلبات معالجة (اختياري)"}]}]}$json$::jsonb, 'الإصدار الأولي المعتمد ضمن كتالوج الـ 41 استمارة', NULL, 'النظام');
END $seed$;
