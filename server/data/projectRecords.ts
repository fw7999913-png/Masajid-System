import type { PoolClient } from 'pg'
import { getV17FormByCode } from '../../shared/engineeringFormsCatalog.ts'
import type { ProjectMetrics, ProjectRecord } from '../../shared/projects.ts'

type RawProjectRow = ProjectRecord & {
  kind: string
  primary_supervisor_id: string
  completed_template_codes?: string[] | null
  draft_template_codes?: string[] | null
}

// Each lateral result contributes at most one row to a project. Prefer the
// viewer's linked mosque file, then the primary supervisor's file.
export async function projectRecords(db: PoolClient, id: string | null) {
  const result = await db.query<RawProjectRow>(`
    SELECT p.id,p.name,p.kind,p.primary_supervisor_id,p.kind AS type,p.status,
      coalesce(f.name,'') AS "mosqueName",coalesce(f.location,'') AS area,
      coalesce(team.people,'[]'::jsonb) AS supervisors,
      internal.member_of(p.id) AS assigned, internal.manages(p.id) AS "canManage",
      frm.completed_template_codes,
      frm.draft_template_codes,
      jsonb_build_object(
        'photosCount', coalesce(att.photos_count, 0),
        'openObservationsCount', coalesce(obs.open_count, 0),
        'overdueObservationsCount', coalesce(obs.overdue_count, 0),
        'completedFormsCount', coalesce(frm.completed_forms_count, 0),
        'completedTemplatesCount', coalesce(frm.completed_templates_count, 0),
        'draftTemplatesCount', coalesce(frm.draft_templates_count, 0),
        'visitsCount', coalesce(vis.visits_count, 0),
        'latestStageName', frm.latest_stage_name,
        'highestStageIndex', frm.highest_stage_index
      ) AS metrics
    FROM app.projects p
    LEFT JOIN LATERAL (
      SELECT mf.name,mf.location FROM app.project_mosque_links l
      JOIN app.mosque_files mf ON mf.id=l.mosque_file_id JOIN app.workspaces w ON w.id=mf.workspace_id
      WHERE l.project_id=p.id
      ORDER BY (w.owner_id=internal.actor()) DESC,(w.owner_id=p.primary_supervisor_id) DESC,mf.id LIMIT 1
    ) f ON true
    LEFT JOIN LATERAL (
      SELECT jsonb_agg(jsonb_build_object('id',u.id,'name',u.display_name)
        ORDER BY (u.id=p.primary_supervisor_id) DESC,u.display_name,u.id) AS people
      FROM app.project_memberships m JOIN app.users u ON u.id=m.user_id
      WHERE m.project_id=p.id AND m.role='responsible' AND m.starts_at<=now() AND m.ended_at IS NULL
    ) team ON true
    LEFT JOIN LATERAL (
      SELECT count(*)::int AS photos_count
      FROM app.attachments a
      WHERE a.project_id=p.id AND a.archived_at IS NULL
    ) att ON true
    LEFT JOIN LATERAL (
      SELECT
        count(*)::int AS open_count,
        count(*) FILTER (WHERE o.created_at < now() - interval '7 days')::int AS overdue_count
      FROM app.observations o
      WHERE o.project_id=p.id
        AND o.archived_at IS NULL
        AND o.status IN ('open', 'in_progress')
        AND NOT EXISTS (
          SELECT 1 FROM app.defect_resolutions dr
          WHERE dr.project_id=p.id
            AND dr.source_type='observation'
            AND dr.observation_id=o.id
            AND dr.status='resolved'
            AND dr.archived_at IS NULL
        )
    ) obs ON true
    LEFT JOIN LATERAL (
      SELECT
        count(*) FILTER (WHERE s.status='completed' AND coalesce((s.payload->'v17'->>'itemClosed')::boolean, true))::int AS completed_forms_count,
        count(DISTINCT s.template_id) FILTER (WHERE s.status='completed' AND coalesce((s.payload->'v17'->>'itemClosed')::boolean, true))::int AS completed_templates_count,
        count(DISTINCT s.template_id) FILTER (WHERE s.status='draft' OR NOT coalesce((s.payload->'v17'->>'itemClosed')::boolean, true))::int AS draft_templates_count,
        array_agg(DISTINCT s.template_code) FILTER (WHERE s.status='completed' AND coalesce((s.payload->'v17'->>'itemClosed')::boolean, true)) AS completed_template_codes,
        array_agg(DISTINCT s.template_code) FILTER (WHERE s.status='draft' OR NOT coalesce((s.payload->'v17'->>'itemClosed')::boolean, true)) AS draft_template_codes,
        max(
          CASE
            WHEN t.form_number >= 41 THEN 6
            WHEN t.form_number = 40 THEN 5
            WHEN t.category_code = 'finishing' THEN 4
            WHEN t.category_code = 'mep_insulation' THEN 3
            WHEN t.category_code = 'structure_masonry' THEN 2
            ELSE 1
          END
        )::int AS highest_stage_index,
        (
          SELECT nullif(btrim(s2.stage_name), '')
          FROM app.engineering_form_submissions s2
          WHERE s2.project_id=p.id AND s2.archived_at IS NULL AND btrim(s2.stage_name) <> ''
          ORDER BY s2.updated_at DESC, s2.created_at DESC
          LIMIT 1
        ) AS latest_stage_name
      FROM app.engineering_form_submissions s
      LEFT JOIN app.engineering_form_templates t ON t.id = s.template_id
      WHERE s.project_id=p.id AND s.archived_at IS NULL
    ) frm ON true
    LEFT JOIN LATERAL (
      SELECT count(*)::int AS visits_count
      FROM app.visits v
      WHERE v.project_id=p.id AND v.archived_at IS NULL
    ) vis ON true
    WHERE p.archived_at IS NULL AND ($1::uuid IS NULL OR p.id=$1) ORDER BY p.name,p.id`, [id])

  return result.rows.map((row) => {
    const completedCodes = new Set(row.completed_template_codes ?? [])
    const draftCodes = new Set(row.draft_template_codes ?? [])
    let completedWeight = 0
    let draftWeight = 0
    let highestStage = 0

    for (const code of completedCodes) {
      const form = getV17FormByCode(code)
      if (form) {
        completedWeight += form.weight
        if (form.portalStage > highestStage) highestStage = form.portalStage
      }
    }
    for (const code of draftCodes) {
      const form = getV17FormByCode(code)
      if (form) {
        if (!completedCodes.has(code)) {
          draftWeight += form.weight
        }
        if (form.portalStage > highestStage) highestStage = form.portalStage
      }
    }

    const metrics: ProjectMetrics = {
      ...(row.metrics ?? {
        photosCount: 0,
        openObservationsCount: 0,
        overdueObservationsCount: 0,
        completedFormsCount: 0,
        completedTemplatesCount: 0,
        draftTemplatesCount: 0,
        visitsCount: 0,
        latestStageName: null,
      }),
      completedWeight: Math.round(completedWeight * 100) / 100,
      draftWeight: Math.round(draftWeight * 100) / 100,
      highestStageIndex: highestStage > 0 ? highestStage : (row.metrics?.highestStageIndex ?? null),
    }

    const cleanRow = { ...row }
    delete cleanRow.completed_template_codes
    delete cleanRow.draft_template_codes
    return { ...cleanRow, metrics }
  })
}
