-- Strictly additive UX Overhaul migration: admin role management & project member assignment.
-- Preserves migrations 001-012 untouched, makes ZERO destructive schema changes,
-- enforces system_admin inside PostgreSQL, and grants ZERO DELETE privileges to masajid_runtime.
SET LOCAL ROLE masajid_owner;

CREATE FUNCTION app.admin_set_user_role(p_user_id uuid, p_role text)
 RETURNS boolean
 LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
 v_ws_id uuid;
BEGIN
 IF NOT internal.has_role('system_admin') THEN
  RAISE EXCEPTION 'Admin role required' USING ERRCODE = '42501';
 END IF;
 IF p_role NOT IN ('supervisor', 'employee', 'system_admin') THEN
  RAISE EXCEPTION 'Invalid user role' USING ERRCODE = '23514';
 END IF;
 IF p_user_id = internal.actor() AND p_role <> 'system_admin' THEN
  RAISE EXCEPTION 'Admin cannot remove own admin role' USING ERRCODE = '23514';
 END IF;
 IF NOT EXISTS(SELECT 1 FROM app.users WHERE id = p_user_id) THEN
  RETURN false;
 END IF;

 DELETE FROM app.user_roles
 WHERE user_id = p_user_id AND role IN ('supervisor', 'employee', 'system_admin');

 INSERT INTO app.user_roles(user_id, role) VALUES (p_user_id, p_role) ON CONFLICT DO NOTHING;
 IF p_role = 'system_admin' THEN
  INSERT INTO app.user_roles(user_id, role) VALUES (p_user_id, 'supervisor') ON CONFLICT DO NOTHING;
 END IF;

 IF p_role IN ('supervisor', 'system_admin') THEN
  SELECT id INTO v_ws_id FROM app.workspaces WHERE owner_id = p_user_id;
  IF v_ws_id IS NULL THEN
   INSERT INTO app.workspaces(owner_id) VALUES (p_user_id) RETURNING id INTO v_ws_id;
  END IF;
  IF NOT EXISTS(SELECT 1 FROM app.mosque_files WHERE workspace_id = v_ws_id) THEN
   INSERT INTO app.mosque_files(workspace_id, name, created_by)
   VALUES (v_ws_id, 'ملف المسجد الافتراضي', p_user_id);
  END IF;
 END IF;

 RETURN true;
END $$;

CREATE FUNCTION app.admin_list_projects()
 RETURNS TABLE(
  id uuid,
  name text,
  kind text,
  status text,
  members jsonb
 )
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
 IF NOT internal.has_role('system_admin') THEN
  RAISE EXCEPTION 'Admin role required' USING ERRCODE = '42501';
 END IF;

 RETURN QUERY
 SELECT
  p.id,
  p.name,
  p.kind,
  p.status,
  coalesce(
   (SELECT jsonb_agg(
     jsonb_build_object(
      'userId', m.user_id,
      'displayName', u.display_name,
      'role', m.role
     ) ORDER BY m.role DESC, u.display_name ASC
    )
    FROM app.project_memberships m
    JOIN app.users u ON u.id = m.user_id
    WHERE m.project_id = p.id AND m.ended_at IS NULL),
   '[]'::jsonb
  ) AS members
 FROM app.projects p
 ORDER BY p.updated_at DESC, p.name ASC;
END $$;

CREATE FUNCTION app.admin_assign_project_member(
 p_project_id uuid,
 p_user_id uuid,
 p_role text DEFAULT 'member'
) RETURNS boolean
 LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
 v_kind text;
BEGIN
 IF NOT internal.has_role('system_admin') THEN
  RAISE EXCEPTION 'Admin role required' USING ERRCODE = '42501';
 END IF;
 IF p_role NOT IN ('member', 'responsible') THEN
  RAISE EXCEPTION 'Invalid membership role' USING ERRCODE = '23514';
 END IF;
 SELECT kind INTO v_kind FROM app.projects WHERE id = p_project_id;
 IF v_kind IS NULL THEN
  RETURN false;
 END IF;
 IF NOT EXISTS(SELECT 1 FROM app.users WHERE id = p_user_id AND active) THEN
  RAISE EXCEPTION 'Target user must be active' USING ERRCODE = '23514';
 END IF;
 IF p_role = 'responsible' THEN
  IF v_kind <> 'shared' THEN
   RAISE EXCEPTION 'Responsible member addition requires a shared project' USING ERRCODE = '23514';
  END IF;
  IF NOT EXISTS(SELECT 1 FROM app.user_roles WHERE user_id = p_user_id AND role = 'supervisor') THEN
   RAISE EXCEPTION 'Responsible member must hold supervisor role' USING ERRCODE = '23514';
  END IF;
 END IF;

 IF EXISTS(
  SELECT 1 FROM app.project_memberships
  WHERE project_id = p_project_id AND user_id = p_user_id AND ended_at IS NULL
 ) THEN
  UPDATE app.project_memberships
  SET role = p_role
  WHERE project_id = p_project_id AND user_id = p_user_id AND ended_at IS NULL;
 ELSE
  INSERT INTO app.project_memberships(project_id, user_id, role)
  VALUES (p_project_id, p_user_id, p_role);
 END IF;

 RETURN true;
END $$;

GRANT EXECUTE ON FUNCTION
 app.admin_set_user_role(uuid, text),
 app.admin_list_projects(),
 app.admin_assign_project_member(uuid, uuid, text)
TO masajid_runtime;
