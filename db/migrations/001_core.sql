-- SQL migrations run with a privileged, offline migration connection, never the application connection.
CREATE ROLE masajid_owner NOLOGIN NOSUPERUSER NOBYPASSRLS;
CREATE ROLE masajid_runtime NOLOGIN NOSUPERUSER NOBYPASSRLS;
CREATE SCHEMA app AUTHORIZATION masajid_owner;
CREATE SCHEMA internal AUTHORIZATION masajid_owner;
REVOKE ALL ON SCHEMA app, internal FROM PUBLIC;
SET LOCAL ROLE masajid_owner;
ALTER DEFAULT PRIVILEGES REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;
CREATE FUNCTION internal.actor() RETURNS uuid LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
 SELECT nullif(current_setting('masajid.actor_id', true), '')::uuid
$$;
CREATE TABLE app.users (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), display_name text NOT NULL CHECK (length(btrim(display_name)) BETWEEN 1 AND 120),
 active boolean NOT NULL DEFAULT true, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE app.user_roles (
 user_id uuid NOT NULL REFERENCES app.users(id), role text NOT NULL CHECK (role IN ('system_admin','supervisor','employee','lesson_approver')),
 PRIMARY KEY (user_id,role)
);
-- External subject mapping is deliberately unavailable to the runtime role.
CREATE TABLE app.auth_identities (
 provider text NOT NULL, subject text NOT NULL, user_id uuid NOT NULL REFERENCES app.users(id), PRIMARY KEY(provider,subject)
);
CREATE TABLE app.workspaces (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), owner_id uuid NOT NULL UNIQUE REFERENCES app.users(id), created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE app.mosque_files (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), workspace_id uuid NOT NULL REFERENCES app.workspaces(id),
 name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 200), location text,
 created_by uuid NOT NULL DEFAULT internal.actor() REFERENCES app.users(id), created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE app.projects (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 200),
 primary_supervisor_id uuid NOT NULL REFERENCES app.users(id),
 kind text NOT NULL CHECK (kind IN ('independent','shared')), status text NOT NULL DEFAULT 'planned' CHECK (status IN ('planned','active','completed','archived')),
 created_by uuid NOT NULL DEFAULT internal.actor() REFERENCES app.users(id), created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE app.project_mosque_links (
 project_id uuid NOT NULL REFERENCES app.projects(id), mosque_file_id uuid NOT NULL REFERENCES app.mosque_files(id), PRIMARY KEY(project_id,mosque_file_id)
);
CREATE TABLE app.project_memberships (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), project_id uuid NOT NULL REFERENCES app.projects(id), user_id uuid NOT NULL REFERENCES app.users(id),
 role text NOT NULL CHECK(role IN ('responsible','member')), starts_at timestamptz NOT NULL DEFAULT now(), ended_at timestamptz,
 CHECK (ended_at IS NULL OR ended_at >= starts_at)
);
CREATE UNIQUE INDEX one_active_membership ON app.project_memberships(project_id,user_id) WHERE ended_at IS NULL;
CREATE INDEX membership_lookup ON app.project_memberships(user_id,project_id) WHERE ended_at IS NULL;
CREATE TABLE app.observation_categories (code text PRIMARY KEY, label text NOT NULL);
INSERT INTO app.observation_categories VALUES ('general','عام'),('maintenance','صيانة'),('safety','سلامة');
CREATE TABLE app.visits (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), project_id uuid NOT NULL REFERENCES app.projects(id),
 occurred_at timestamptz NOT NULL, notes text NOT NULL DEFAULT '' CHECK(length(notes)<=10000),
 created_by uuid NOT NULL DEFAULT internal.actor() REFERENCES app.users(id), created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), UNIQUE(project_id,id)
);
CREATE TABLE app.observations (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), project_id uuid NOT NULL REFERENCES app.projects(id), visit_id uuid NOT NULL,
 description text NOT NULL CHECK(length(btrim(description)) BETWEEN 1 AND 10000), category_code text REFERENCES app.observation_categories(code), location text CHECK(length(location)<=500),
 status text NOT NULL DEFAULT 'open' CHECK(status IN ('open','in_progress','resolved')), archived_at timestamptz,
 created_by uuid NOT NULL DEFAULT internal.actor() REFERENCES app.users(id), created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(project_id,id), FOREIGN KEY(project_id,visit_id) REFERENCES app.visits(project_id,id)
);
CREATE TABLE app.attachments (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), project_id uuid NOT NULL, observation_id uuid NOT NULL,
 storage_key text NOT NULL UNIQUE CHECK(length(storage_key) BETWEEN 1 AND 500 AND storage_key !~ '(^/|\.\.|://)'),
 media_type text NOT NULL CHECK(media_type IN ('image/jpeg','image/png','image/webp')), byte_size bigint NOT NULL CHECK(byte_size BETWEEN 1 AND 20971520),
 created_by uuid NOT NULL DEFAULT internal.actor() REFERENCES app.users(id), created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(project_id,observation_id) REFERENCES app.observations(project_id,id)
);
CREATE TABLE app.measurements (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), project_id uuid NOT NULL, observation_id uuid NOT NULL,
 method text NOT NULL CHECK(method IN ('length','area','volume','count')), unit text NOT NULL,
 length numeric(18,6) CHECK(length>=0), width numeric(18,6) CHECK(width>=0), height numeric(18,6) CHECK(height>=0), item_count numeric(18,6) CHECK(item_count>=0),
 CHECK((method='length' AND unit='m') OR (method='area' AND unit='m2') OR (method='volume' AND unit='m3') OR (method='count' AND unit='item')),
 created_by uuid NOT NULL DEFAULT internal.actor() REFERENCES app.users(id), created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(project_id,id,unit), FOREIGN KEY(project_id,observation_id) REFERENCES app.observations(project_id,id)
);
CREATE TABLE app.quantity_items (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), project_id uuid NOT NULL REFERENCES app.projects(id), item_key text NOT NULL CHECK(length(btrim(item_key)) BETWEEN 1 AND 100),
 description text NOT NULL CHECK(length(btrim(description)) BETWEEN 1 AND 500), unit text NOT NULL CHECK(unit IN ('m','m2','m3','item')),
 quantity numeric(18,6) CHECK(quantity>=0), measurement_id uuid, CHECK(quantity IS NULL OR measurement_id IS NULL),
 created_by uuid NOT NULL DEFAULT internal.actor() REFERENCES app.users(id), created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(project_id,id), UNIQUE(project_id,item_key), FOREIGN KEY(project_id,measurement_id,unit) REFERENCES app.measurements(project_id,id,unit)
);
CREATE TABLE app.quantity_observation_links (
 project_id uuid NOT NULL, quantity_id uuid NOT NULL, observation_id uuid NOT NULL, PRIMARY KEY(quantity_id,observation_id),
 FOREIGN KEY(project_id,quantity_id) REFERENCES app.quantity_items(project_id,id), FOREIGN KEY(project_id,observation_id) REFERENCES app.observations(project_id,id)
);
CREATE TABLE app.cost_items (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), project_id uuid NOT NULL, quantity_id uuid NOT NULL,
 kind text NOT NULL CHECK(kind IN ('estimated','actual')), currency text NOT NULL CHECK(currency ~ '^[A-Z]{3}$'), unit_price numeric(18,6) CHECK(unit_price>=0),
 created_by uuid NOT NULL DEFAULT internal.actor() REFERENCES app.users(id), created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(project_id,quantity_id,kind,currency), FOREIGN KEY(project_id,quantity_id) REFERENCES app.quantity_items(project_id,id)
);
CREATE TABLE app.tasks (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), project_id uuid NOT NULL REFERENCES app.projects(id), observation_id uuid,
 title text NOT NULL CHECK(length(btrim(title)) BETWEEN 1 AND 300), status text NOT NULL DEFAULT 'todo' CHECK(status IN ('todo','in_progress','done','cancelled')),
 assignee_id uuid REFERENCES app.users(id), due_at timestamptz,
 created_by uuid NOT NULL DEFAULT internal.actor() REFERENCES app.users(id), created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(project_id,observation_id) REFERENCES app.observations(project_id,id)
);
CREATE TABLE app.lessons (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), project_id uuid REFERENCES app.projects(id),
 created_by uuid NOT NULL DEFAULT internal.actor() REFERENCES app.users(id), created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE app.lesson_versions (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), lesson_id uuid NOT NULL REFERENCES app.lessons(id), revision integer NOT NULL CHECK(revision>0),
 title text NOT NULL CHECK(length(btrim(title)) BETWEEN 1 AND 300), problem text NOT NULL CHECK(length(btrim(problem)) BETWEEN 1 AND 10000),
 cause text, impact text, solution text NOT NULL CHECK(length(btrim(solution)) BETWEEN 1 AND 10000), prevention text,
 created_by uuid NOT NULL DEFAULT internal.actor() REFERENCES app.users(id), created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), UNIQUE(lesson_id,revision)
);
CREATE TABLE app.lesson_approvals (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), version_id uuid NOT NULL UNIQUE REFERENCES app.lesson_versions(id),
 approved_by uuid NOT NULL REFERENCES app.users(id), approved_at timestamptz NOT NULL DEFAULT now(), revoked_at timestamptz, revoke_reason text,
 CHECK((revoked_at IS NULL AND revoke_reason IS NULL) OR (revoked_at IS NOT NULL AND length(btrim(revoke_reason)) BETWEEN 1 AND 1000))
);
CREATE TABLE app.project_transfers (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), project_id uuid NOT NULL REFERENCES app.projects(id), from_user_id uuid NOT NULL REFERENCES app.users(id), to_user_id uuid NOT NULL REFERENCES app.users(id),
 reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 1 AND 1000), performed_by uuid NOT NULL REFERENCES app.users(id), performed_at timestamptz NOT NULL DEFAULT now(), CHECK(from_user_id<>to_user_id)
);
CREATE TABLE app.form_templates (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), project_id uuid NOT NULL REFERENCES app.projects(id), template_key text NOT NULL, name text NOT NULL CHECK(length(btrim(name)) BETWEEN 1 AND 200),
 created_by uuid NOT NULL DEFAULT internal.actor() REFERENCES app.users(id), created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), UNIQUE(project_id,id), UNIQUE(project_id,template_key)
);
CREATE FUNCTION internal.valid_fields(fields jsonb) RETURNS boolean LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
DECLARE f record;
BEGIN
 IF jsonb_typeof(fields) IS DISTINCT FROM 'object' OR length(fields::text)>16000 OR fields='{}' THEN RETURN false; END IF;
 FOR f IN SELECT * FROM jsonb_each(fields) LOOP
  IF f.key !~ '^[a-z][a-z0-9_]{0,63}$' OR jsonb_typeof(f.value) IS DISTINCT FROM 'object'
   OR coalesce(f.value->>'type','') NOT IN ('text','number','boolean') OR jsonb_typeof(f.value->'required') IS DISTINCT FROM 'boolean'
   OR jsonb_typeof(f.value->'label') IS DISTINCT FROM 'string' OR length(btrim(f.value->>'label'))=0 THEN RETURN false; END IF;
 END LOOP;
 RETURN true;
END $$;
CREATE TABLE app.form_versions (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), project_id uuid NOT NULL, template_id uuid NOT NULL, revision integer NOT NULL CHECK(revision>0),
 fields jsonb NOT NULL CHECK(internal.valid_fields(fields)), created_by uuid NOT NULL DEFAULT internal.actor() REFERENCES app.users(id), created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(template_id,revision), UNIQUE(project_id,id), FOREIGN KEY(project_id,template_id) REFERENCES app.form_templates(project_id,id)
);
CREATE TABLE app.form_submissions (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), project_id uuid NOT NULL, observation_id uuid NOT NULL, version_id uuid NOT NULL, values jsonb NOT NULL CHECK(jsonb_typeof(values)='object' AND length(values::text)<=32000),
 created_by uuid NOT NULL DEFAULT internal.actor() REFERENCES app.users(id), created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(observation_id,version_id), FOREIGN KEY(project_id,version_id) REFERENCES app.form_versions(project_id,id), FOREIGN KEY(project_id,observation_id) REFERENCES app.observations(project_id,id)
);
CREATE TABLE app.audit_events (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, table_name text NOT NULL, record_id text NOT NULL, operation text NOT NULL,
 actor_id uuid REFERENCES app.users(id), project_id uuid REFERENCES app.projects(id), lesson_id uuid REFERENCES app.lessons(id),
 occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(), before_data jsonb, after_data jsonb
);
-- Foreign-key and policy access paths used by project-scoped requests.
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['visits','observations','attachments','measurements','quantity_items','cost_items','tasks','lessons','form_templates','form_versions','form_submissions','project_transfers'] LOOP
 EXECUTE format('CREATE INDEX ON app.%I(project_id)',t);
 END LOOP;
END $$;
CREATE INDEX ON app.observations(visit_id);
CREATE INDEX ON app.lesson_versions(lesson_id);
CREATE INDEX ON app.audit_events(project_id,occurred_at);
