import type { PoolClient } from 'pg'
import type { ProjectRecord } from '../../shared/projects.ts'

// Each lateral result contributes at most one row to a project. Prefer the
// viewer's linked mosque file, then the primary supervisor's file.
export async function projectRecords(db: PoolClient, id: string | null) {
  const result = await db.query<ProjectRecord & {kind: string; primary_supervisor_id: string}>(`
    SELECT p.id,p.name,p.kind,p.primary_supervisor_id,p.kind AS type,p.status,
      coalesce(f.name,'') AS "mosqueName",coalesce(f.location,'') AS area,
      coalesce(team.people,'[]'::jsonb) AS supervisors,
      internal.member_of(p.id) AS assigned, internal.manages(p.id) AS "canManage"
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
    WHERE ($1::uuid IS NULL OR p.id=$1) ORDER BY p.name,p.id`, [id])
  return result.rows
}
