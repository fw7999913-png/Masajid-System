SET LOCAL ROLE masajid_owner;

-- Phase 5: Measurements, Quantities, Standalone Calculator saves, and Estimated/Actual Costs.
-- Preserves all Phase 1-4 migrations (001-008), soft-archives instead of DELETE,
-- keeps unknown values as NULL (never 0), and enforces RLS for assigned members & managers.

-- 1) Measurements: allow optional observation link, openings deduction, label, notes, soft-archive, and idempotency.
ALTER TABLE app.measurements
 ALTER COLUMN observation_id DROP NOT NULL,
 ADD COLUMN deduction numeric(18,6) NOT NULL DEFAULT 0 CHECK (deduction >= 0 AND deduction < 'Infinity'::numeric),
 ADD COLUMN label text CHECK (label IS NULL OR length(btrim(label)) BETWEEN 1 AND 200),
 ADD COLUMN notes text NOT NULL DEFAULT '' CHECK (length(notes) <= 5000),
 ADD COLUMN archived_at timestamptz,
 ADD COLUMN client_request_id uuid,
 ADD CONSTRAINT measurements_deduction_area_chk CHECK (method = 'area' OR deduction = 0),
 ADD CONSTRAINT measurements_deduction_bounds_chk CHECK (
  method <> 'area' OR length IS NULL OR width IS NULL OR deduction <= (length * width * coalesce(item_count, 1))
 );

CREATE UNIQUE INDEX measurements_client_req_uidx
 ON app.measurements(project_id, created_by, client_request_id)
 WHERE client_request_id IS NOT NULL;
CREATE INDEX measurements_project_active_idx
 ON app.measurements(project_id, created_at DESC, id)
 WHERE archived_at IS NULL;

CREATE FUNCTION internal.protect_measurement_identity() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
 IF NEW.observation_id IS DISTINCT FROM OLD.observation_id
  OR NEW.method IS DISTINCT FROM OLD.method
  OR NEW.unit IS DISTINCT FROM OLD.unit
  OR NEW.client_request_id IS DISTINCT FROM OLD.client_request_id THEN
  RAISE EXCEPTION 'Immutable measurement target or method' USING ERRCODE = '23514';
 END IF;
 RETURN NEW;
END $$;

CREATE TRIGGER protect_measurement_identity
 BEFORE UPDATE ON app.measurements
 FOR EACH ROW EXECUTE FUNCTION internal.protect_measurement_identity();

-- 2) Quantity items: add notes, soft-archive, and idempotency.
ALTER TABLE app.quantity_items
 ADD COLUMN notes text NOT NULL DEFAULT '' CHECK (length(notes) <= 5000),
 ADD COLUMN archived_at timestamptz,
 ADD COLUMN client_request_id uuid;

CREATE UNIQUE INDEX quantity_items_client_req_uidx
 ON app.quantity_items(project_id, created_by, client_request_id)
 WHERE client_request_id IS NOT NULL;
CREATE INDEX quantity_items_project_active_idx
 ON app.quantity_items(project_id, created_at DESC, id)
 WHERE archived_at IS NULL;

-- 3) Cost items: support optional direct amount (mutually exclusive with unit_price),
-- verification status, notes, soft-archive, and active-only uniqueness per (project, quantity, kind, currency).
ALTER TABLE app.cost_items
 DROP CONSTRAINT cost_items_project_id_quantity_id_kind_currency_key,
 ADD COLUMN direct_amount numeric(18,6) CHECK (direct_amount IS NULL OR (direct_amount >= 0 AND direct_amount < 'Infinity'::numeric)),
 ADD COLUMN verification_status text NOT NULL DEFAULT 'pending' CHECK (verification_status IN ('pending', 'verified', 'approved')),
 ADD COLUMN notes text NOT NULL DEFAULT '' CHECK (length(notes) <= 5000),
 ADD COLUMN archived_at timestamptz,
 ADD COLUMN client_request_id uuid,
 ADD CONSTRAINT cost_items_single_pricing_mode_chk CHECK (unit_price IS NULL OR direct_amount IS NULL);

CREATE UNIQUE INDEX cost_items_active_unique_idx
 ON app.cost_items(project_id, quantity_id, kind, currency)
 WHERE archived_at IS NULL;
CREATE UNIQUE INDEX cost_items_client_req_uidx
 ON app.cost_items(project_id, created_by, client_request_id)
 WHERE client_request_id IS NOT NULL;
CREATE INDEX cost_items_project_active_idx
 ON app.cost_items(project_id, kind, currency, created_at DESC)
 WHERE archived_at IS NULL;

-- 4) Update derived calculation views preserving exact existing column positions.
CREATE OR REPLACE VIEW app.measurement_results WITH (security_invoker = true) AS
 SELECT
  m.id, m.project_id, m.observation_id, m.method, m.unit,
  m.length, m.width, m.height, m.item_count,
  m.created_by, m.created_at, m.updated_at,
  CASE m.method
   WHEN 'length' THEN m.length * coalesce(m.item_count, 1)
   WHEN 'area' THEN CASE WHEN m.length IS NOT NULL AND m.width IS NOT NULL THEN (m.length * m.width * coalesce(m.item_count, 1)) - m.deduction END
   WHEN 'volume' THEN m.length * m.width * m.height * coalesce(m.item_count, 1)
   WHEN 'count' THEN m.item_count
  END AS computed_quantity,
  m.created_by_name, m.deduction, m.label, m.notes, m.archived_at
 FROM app.measurements m;

CREATE OR REPLACE VIEW app.resolved_quantities WITH (security_invoker = true) AS
 SELECT
  q.id, q.project_id, q.item_key, q.description, q.unit, q.quantity, q.measurement_id,
  q.created_by, q.created_at, q.updated_at,
  coalesce(q.quantity, m.computed_quantity) AS resolved_quantity,
  q.created_by_name, q.notes, q.archived_at
 FROM app.quantity_items q
 LEFT JOIN app.measurement_results m
  ON m.project_id = q.project_id AND m.id = q.measurement_id AND m.archived_at IS NULL;

CREATE OR REPLACE VIEW app.cost_item_amounts WITH (security_invoker = true) AS
 SELECT
  c.id, c.project_id, c.quantity_id, c.kind, c.currency, c.unit_price,
  c.created_by, c.created_at, c.updated_at,
  q.resolved_quantity,
  CASE
   WHEN c.direct_amount IS NOT NULL THEN c.direct_amount
   ELSE c.unit_price * q.resolved_quantity
  END AS amount,
  c.created_by_name, c.direct_amount, c.verification_status, c.notes, c.archived_at
 FROM app.cost_items c
 JOIN app.resolved_quantities q
  ON q.project_id = c.project_id AND q.id = c.quantity_id
 WHERE c.archived_at IS NULL AND q.archived_at IS NULL;

CREATE OR REPLACE VIEW app.project_cost_totals WITH (security_invoker = true) AS
 SELECT
  project_id, currency, kind,
  count(*) AS item_count,
  count(*) FILTER (WHERE amount IS NULL) AS unknown_count,
  sum(amount) AS known_subtotal,
  CASE WHEN count(*) FILTER (WHERE amount IS NULL) = 0 THEN sum(amount) END AS total
 FROM app.cost_item_amounts
 GROUP BY project_id, currency, kind;

-- 5) Update RLS policies: assigned project members may create; creator (while assigned) or responsible manager may edit.
DROP POLICY parent_insert ON app.measurements;
DROP POLICY parent_update ON app.measurements;
CREATE POLICY measurements_insert ON app.measurements FOR INSERT WITH CHECK (
 created_by = internal.actor()
 AND internal.member_of(project_id)
 AND (observation_id IS NULL OR internal.edits_observation(observation_id))
);
CREATE POLICY measurements_update ON app.measurements FOR UPDATE USING (
 internal.manages(project_id) OR (created_by = internal.actor() AND internal.member_of(project_id))
) WITH CHECK (
 internal.manages(project_id) OR (created_by = internal.actor() AND internal.member_of(project_id))
);

DROP POLICY manager_insert ON app.quantity_items;
DROP POLICY manager_update ON app.quantity_items;
CREATE POLICY quantity_items_insert ON app.quantity_items FOR INSERT WITH CHECK (
 created_by = internal.actor() AND internal.member_of(project_id)
);
CREATE POLICY quantity_items_update ON app.quantity_items FOR UPDATE USING (
 internal.manages(project_id) OR (created_by = internal.actor() AND internal.member_of(project_id))
) WITH CHECK (
 internal.manages(project_id) OR (created_by = internal.actor() AND internal.member_of(project_id))
);

DROP POLICY insert_quantity_link ON app.quantity_observation_links;
CREATE POLICY quantity_links_insert ON app.quantity_observation_links FOR INSERT WITH CHECK (
 internal.member_of(project_id)
);

DROP POLICY manager_insert ON app.cost_items;
DROP POLICY manager_update ON app.cost_items;
CREATE POLICY cost_items_insert ON app.cost_items FOR INSERT WITH CHECK (
 created_by = internal.actor() AND internal.member_of(project_id)
);
CREATE POLICY cost_items_update ON app.cost_items FOR UPDATE USING (
 internal.manages(project_id) OR (created_by = internal.actor() AND internal.member_of(project_id))
) WITH CHECK (
 internal.manages(project_id) OR (created_by = internal.actor() AND internal.member_of(project_id))
);
