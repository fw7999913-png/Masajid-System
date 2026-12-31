// Phase 9: Health check, system status, admin user management, and read-only audit log service.
// Enforces system_admin in PostgreSQL SECURITY DEFINER functions as well as service-level checks.
import { readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import type { Pool } from 'pg'
import type {
  AdminAuditEventRecord,
  AdminCreateUserResponse,
  AdminProjectMember,
  AdminProjectSummary,
  AdminSystemStatus,
  AdminUserRecord,
  AssignableUserRole,
  BackupSummaryInfo,
  HealthStatusResponse,
} from '../../shared/admin.ts'
import { hashPassword, validatePasswordStrength } from '../auth/password.ts'
import { validLogin } from '../auth/sessions.ts'
import { inputObject, text, uuid, ValidationError } from '../contracts/validation.ts'
import { withActor, type TrustedSession } from '../data/session.ts'
import { NotFoundError } from '../domain/errors.ts'

const ALLOWED_ROLES = new Set<AssignableUserRole>(['supervisor', 'employee', 'system_admin'])
const ALLOWED_AUDIT_OPS = new Set(['INSERT', 'UPDATE', 'DELETE', 'PASSWORD_CHANGE', 'PASSWORD_RESET'])

function scanDirectoryStats(dirPath: string): { fileCount: number; totalBytes: number } {
  let fileCount = 0
  let totalBytes = 0
  const walk = (current: string) => {
    let entries
    try {
      entries = readdirSync(current, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      const full = path.join(current, entry.name)
      if (entry.isDirectory()) {
        walk(full)
      } else if (entry.isFile()) {
        try {
          const st = statSync(full)
          fileCount += 1
          totalBytes += st.size
        } catch {
          // Ignore transient vanished temp files.
        }
      }
    }
  }
  walk(dirPath)
  return { fileCount, totalBytes }
}

function scanBackups(backupDir: string): { latestBackup: BackupSummaryInfo | null; backupCount: number } {
  let entries
  try {
    entries = readdirSync(backupDir, { withFileTypes: true })
  } catch {
    return { latestBackup: null, backupCount: 0 }
  }

  const dirs = entries
    .filter((e) => e.isDirectory() && e.name.startsWith('masajid-backup-'))
    .map((e) => e.name)
    .sort()
    .reverse()

  if (dirs.length === 0) return { latestBackup: null, backupCount: 0 }

  const newest = dirs[0]!
  const manifestPath = path.join(backupDir, newest, 'backup-manifest.json')
  try {
    const raw = JSON.parse(readFileSync(manifestPath, 'utf8')) as {
      createdAtIso?: string
      createdAtSaudi?: string
      totalBytes?: number
      attachmentCount?: number
      files?: unknown[]
    }
    const valid = Boolean(raw.createdAtIso && Array.isArray(raw.files) && raw.files.length > 0)
    return {
      backupCount: dirs.length,
      latestBackup: {
        name: newest,
        createdAt: raw.createdAtIso ?? '',
        createdAtSaudi: raw.createdAtSaudi ?? raw.createdAtIso ?? '',
        totalBytes: typeof raw.totalBytes === 'number' ? raw.totalBytes : 0,
        attachmentCount: typeof raw.attachmentCount === 'number' ? raw.attachmentCount : 0,
        fileCount: Array.isArray(raw.files) ? raw.files.length : 0,
        manifestValid: valid,
      },
    }
  } catch {
    return {
      backupCount: dirs.length,
      latestBackup: {
        name: newest,
        createdAt: '',
        createdAtSaudi: 'ملف الفهرس غير مقروء',
        totalBytes: 0,
        attachmentCount: 0,
        fileCount: 0,
        manifestValid: false,
      },
    }
  }
}

export class AdminService {
  private readonly pool: Pool
  private readonly storageDir: string
  private readonly backupDir: string

  constructor(pool: Pool, storageDir: string, backupDir: string) {
    this.pool = pool
    this.storageDir = storageDir
    this.backupDir = backupDir
  }

  async getHealth(): Promise<HealthStatusResponse> {
    const timestamp = new Date().toISOString()
    try {
      await this.pool.query('SELECT 1')
      return { status: 'ok', database: 'connected', timestamp }
    } catch {
      return { status: 'degraded', database: 'disconnected', timestamp }
    }
  }

  async getSystemStatus(session: TrustedSession): Promise<AdminSystemStatus> {
    const stats = await withActor(this.pool, session, async (db) => {
      const row = (await db.query<{
        projects_count: string
        users_count: string
        active_users_count: string
        visits_count: string
        observations_count: string
        attachments_count: string
        form_submissions_count: string
        audit_events_count: string
      }>('SELECT * FROM app.admin_system_stats()')).rows[0]
      return row
    })

    const storage = scanDirectoryStats(this.storageDir)
    const backups = scanBackups(this.backupDir)

    return {
      databaseConnected: true,
      counts: {
        projects: Number(stats?.projects_count ?? 0),
        users: Number(stats?.users_count ?? 0),
        activeUsers: Number(stats?.active_users_count ?? 0),
        visits: Number(stats?.visits_count ?? 0),
        observations: Number(stats?.observations_count ?? 0),
        attachments: Number(stats?.attachments_count ?? 0),
        formSubmissions: Number(stats?.form_submissions_count ?? 0),
        auditEvents: Number(stats?.audit_events_count ?? 0),
      },
      storage,
      latestBackup: backups.latestBackup,
      backupCount: backups.backupCount,
      checkedAt: new Date().toISOString(),
    }
  }

  async listUsers(session: TrustedSession): Promise<AdminUserRecord[]> {
    return withActor(this.pool, session, async (db) => {
      const rows = (await db.query<{
        id: string
        login: string | null
        display_name: string
        active: boolean
        roles: string[]
        account_type: string
        module_access: Record<string, unknown>
        default_landing_module: string
        can_apply_official_stamp: boolean
        created_at: Date | string
      }>('SELECT * FROM app.admin_list_users_v3()')).rows
      return rows.map((r) => {
        const accountType = r.account_type === 'contractor' || r.account_type === 'consultant' ? r.account_type : 'internal'
        const rawAccess = r.module_access && typeof r.module_access === 'object' ? r.module_access : {}
        const parseLevel = (v: unknown) =>
          v === 'viewer' || v === 'supervisor' || v === 'dept_manager' ? v : 'hidden'
        const landing =
          r.default_landing_module === 'portal' ||
          r.default_landing_module === 'projects' ||
          r.default_landing_module === 'inventory' ||
          r.default_landing_module === 'management'
            ? r.default_landing_module
            : 'projects'
        return {
          id: r.id,
          login: r.login,
          displayName: r.display_name,
          active: r.active,
          roles: Array.isArray(r.roles) ? r.roles : [],
          accountType,
          moduleAccess: accountType === 'internal'
            ? {
                projects: parseLevel(rawAccess.projects),
                inventory: parseLevel(rawAccess.inventory),
                management: parseLevel(rawAccess.management),
              }
            : { projects: 'hidden', inventory: 'hidden', management: 'hidden' },
          defaultLandingModule: landing,
          canApplyOfficialStamp: accountType === 'internal' && r.can_apply_official_stamp === true,
          createdAt: r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at),
        }
      })
    })
  }

  async createUser(session: TrustedSession, input: unknown): Promise<AdminCreateUserResponse> {
    const obj = inputObject(input, [
      'login',
      'displayName',
      'role',
      'password',
      'accountType',
      'isSystemAdmin',
      'moduleAccess',
      'defaultLandingModule',
      'canApplyOfficialStamp',
    ])
    const rawLogin = text(obj.login, 'login', 64).toLowerCase()
    if (!validLogin.test(rawLogin)) {
      throw new ValidationError('login: invalid format')
    }
    const displayName = text(obj.displayName, 'displayName', 120)
    if (typeof obj.password !== 'string') {
      throw new ValidationError('password: expected string')
    }
    const strengthErr = validatePasswordStrength(obj.password)
    if (strengthErr) {
      throw new ValidationError(`passwordStrength:${strengthErr}`)
    }

    const hasUnifiedInput =
      obj.accountType !== undefined ||
      obj.isSystemAdmin !== undefined ||
      obj.moduleAccess !== undefined ||
      obj.defaultLandingModule !== undefined ||
      obj.canApplyOfficialStamp !== undefined

    let accountType: 'internal' | 'contractor' | 'consultant' = 'internal'
    let isSystemAdmin = false
    let projectsLevel: 'hidden' | 'viewer' | 'supervisor' | 'dept_manager' = 'supervisor'
    let inventoryLevel: 'hidden' | 'viewer' | 'supervisor' | 'dept_manager' = 'hidden'
    let managementLevel: 'hidden' | 'viewer' | 'supervisor' | 'dept_manager' = 'hidden'
    let defaultLandingModule: 'portal' | 'projects' | 'inventory' | 'management' = 'projects'
    let canApplyOfficialStamp = false
    let legacyRole: AssignableUserRole

    if (hasUnifiedInput) {
      if (obj.accountType !== undefined) {
        if (obj.accountType !== 'internal' && obj.accountType !== 'contractor' && obj.accountType !== 'consultant') {
          throw new ValidationError('accountType: expected internal, contractor, or consultant')
        }
        accountType = obj.accountType
      }
      if (obj.isSystemAdmin !== undefined) {
        if (typeof obj.isSystemAdmin !== 'boolean') {
          throw new ValidationError('isSystemAdmin: expected boolean')
        }
        isSystemAdmin = obj.isSystemAdmin
      }
      if (obj.canApplyOfficialStamp !== undefined) {
        if (typeof obj.canApplyOfficialStamp !== 'boolean') {
          throw new ValidationError('canApplyOfficialStamp: expected boolean')
        }
        canApplyOfficialStamp = obj.canApplyOfficialStamp
      }
      if (obj.moduleAccess !== undefined) {
        if (!obj.moduleAccess || typeof obj.moduleAccess !== 'object' || Array.isArray(obj.moduleAccess)) {
          throw new ValidationError('moduleAccess: expected object')
        }
        const ma = inputObject(obj.moduleAccess, ['projects', 'inventory', 'management'])
        const parseLevel = (v: unknown, key: string): 'hidden' | 'viewer' | 'supervisor' | 'dept_manager' => {
          if (v === undefined) return 'hidden'
          if (v === 'hidden' || v === 'viewer' || v === 'supervisor' || v === 'dept_manager') return v
          throw new ValidationError(`moduleAccess.${key}: invalid access level`)
        }
        projectsLevel = parseLevel(ma.projects, 'projects')
        inventoryLevel = parseLevel(ma.inventory, 'inventory')
        managementLevel = parseLevel(ma.management, 'management')
      }
      if (obj.defaultLandingModule !== undefined) {
        if (
          obj.defaultLandingModule !== 'portal' &&
          obj.defaultLandingModule !== 'projects' &&
          obj.defaultLandingModule !== 'inventory' &&
          obj.defaultLandingModule !== 'management'
        ) {
          throw new ValidationError('defaultLandingModule: invalid module')
        }
        defaultLandingModule = obj.defaultLandingModule
      }
      if (accountType !== 'internal') {
        isSystemAdmin = false
        canApplyOfficialStamp = false
        projectsLevel = 'hidden'
        inventoryLevel = 'hidden'
        managementLevel = 'hidden'
        defaultLandingModule = 'portal'
      }
      legacyRole = isSystemAdmin
        ? 'system_admin'
        : accountType === 'internal' && (projectsLevel === 'supervisor' || projectsLevel === 'dept_manager')
          ? 'supervisor'
          : 'employee'
    } else {
      const role = typeof obj.role === 'string' && ALLOWED_ROLES.has(obj.role as AssignableUserRole)
        ? (obj.role as AssignableUserRole)
        : null
      if (!role) {
        throw new ValidationError('role: expected supervisor, employee, or system_admin')
      }
      legacyRole = role
      isSystemAdmin = role === 'system_admin'
      projectsLevel = role === 'system_admin' ? 'dept_manager' : role === 'supervisor' ? 'supervisor' : 'viewer'
      inventoryLevel = role === 'system_admin' ? 'dept_manager' : 'hidden'
      managementLevel = role === 'system_admin' ? 'dept_manager' : 'hidden'
    }

    const passwordHash = await hashPassword(obj.password)
    const id = await withActor(this.pool, session, async (db) => {
      const row = (await db.query<{ id: string }>(
        'SELECT app.admin_create_user_v3($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) AS id',
        [
          rawLogin,
          displayName,
          passwordHash,
          accountType,
          isSystemAdmin,
          projectsLevel,
          inventoryLevel,
          managementLevel,
          defaultLandingModule,
          canApplyOfficialStamp,
        ],
      )).rows[0]
      return row!.id
    })

    return {
      id,
      login: rawLogin,
      displayName,
      role: legacyRole,
      accountType,
      moduleAccess: {
        projects: projectsLevel,
        inventory: inventoryLevel,
        management: managementLevel,
      },
      defaultLandingModule,
      canApplyOfficialStamp,
    }
  }

  async setUserActive(session: TrustedSession, targetUserId: string, input: unknown): Promise<void> {
    const uid = uuid(targetUserId, 'userId')
    const obj = inputObject(input, ['active'])
    if (typeof obj.active !== 'boolean') {
      throw new ValidationError('active: expected boolean')
    }
    const ok = await withActor(this.pool, session, async (db) => {
      const row = (await db.query<{ ok: boolean }>(
        'SELECT app.admin_set_user_active($1,$2) AS ok',
        [uid, obj.active],
      )).rows[0]
      return Boolean(row?.ok)
    })
    if (!ok) throw new NotFoundError('User not found')
  }

  async resetUserPassword(session: TrustedSession, targetUserId: string, input: unknown): Promise<void> {
    const uid = uuid(targetUserId, 'userId')
    const obj = inputObject(input, ['newPassword'])
    if (typeof obj.newPassword !== 'string') {
      throw new ValidationError('newPassword: expected string')
    }
    const strengthErr = validatePasswordStrength(obj.newPassword)
    if (strengthErr) {
      throw new ValidationError(`passwordStrength:${strengthErr}`)
    }
    const newHash = await hashPassword(obj.newPassword)
    const ok = await withActor(this.pool, session, async (db) => {
      const row = (await db.query<{ ok: boolean }>(
        'SELECT app.admin_reset_user_password($1,$2) AS ok',
        [uid, newHash],
      )).rows[0]
      return Boolean(row?.ok)
    })
    if (!ok) throw new NotFoundError('User not found')
  }

  async listAuditEvents(
    session: TrustedSession,
    filters: { actorId?: string; operation?: string; tableName?: string; fromDate?: string; toDate?: string; limit?: number } = {},
  ): Promise<AdminAuditEventRecord[]> {
    const actorId = filters.actorId?.trim() ? uuid(filters.actorId.trim(), 'actorId') : null
    const operation = filters.operation?.trim() || null
    if (operation && !ALLOWED_AUDIT_OPS.has(operation)) {
      throw new ValidationError('operation: unsupported audit operation')
    }
    const tableName = filters.tableName?.trim() || null
    if (tableName && !/^[a-z_]{1,64}$/.test(tableName)) {
      throw new ValidationError('tableName: invalid format')
    }
    const dateRx = /^\d{4}-\d{2}-\d{2}$/
    const fromIso = filters.fromDate?.trim()
      ? (dateRx.test(filters.fromDate.trim()) ? `${filters.fromDate.trim()}T00:00:00+03:00` : (() => { throw new ValidationError('fromDate: expected YYYY-MM-DD') })())
      : null
    const toIso = filters.toDate?.trim()
      ? (dateRx.test(filters.toDate.trim()) ? `${filters.toDate.trim()}T23:59:59.999+03:00` : (() => { throw new ValidationError('toDate: expected YYYY-MM-DD') })())
      : null
    const limit = typeof filters.limit === 'number' && Number.isInteger(filters.limit)
      ? Math.min(200, Math.max(1, filters.limit))
      : 100

    return withActor(this.pool, session, async (db) => {
      const rows = (await db.query<{
        id: string | number
        table_name: string
        record_id: string
        operation: string
        actor_id: string | null
        actor_name: string
        project_id: string | null
        occurred_at: Date | string
      }>(
        'SELECT * FROM app.admin_list_audit_events($1,$2,$3,$4,$5,$6)',
        [actorId, operation, tableName, fromIso, toIso, limit],
      )).rows

      return rows.map((r) => ({
        id: Number(r.id),
        tableName: r.table_name,
        recordId: r.record_id,
        operation: r.operation,
        actorId: r.actor_id,
        actorName: r.actor_name,
        projectId: r.project_id,
        occurredAt: r.occurred_at instanceof Date ? r.occurred_at.toISOString() : String(r.occurred_at),
      }))
    })
  }

  async setUserRole(session: TrustedSession, targetUserId: string, input: unknown): Promise<void> {
    const uid = uuid(targetUserId, 'userId')
    const obj = inputObject(input, ['role'])
    const role = typeof obj.role === 'string' && ALLOWED_ROLES.has(obj.role as AssignableUserRole)
      ? (obj.role as AssignableUserRole)
      : null
    if (!role) {
      throw new ValidationError('role: expected supervisor, employee, or system_admin')
    }
    const ok = await withActor(this.pool, session, async (db) => {
      const row = (await db.query<{ ok: boolean }>(
        'SELECT app.admin_set_user_role($1,$2) AS ok',
        [uid, role],
      )).rows[0]
      return Boolean(row?.ok)
    })
    if (!ok) throw new NotFoundError('User not found')
  }

  async setUserAccess(session: TrustedSession, targetUserId: string, input: unknown): Promise<void> {
    const uid = uuid(targetUserId, 'userId')
    const obj = inputObject(input, [
      'accountType',
      'isSystemAdmin',
      'moduleAccess',
      'defaultLandingModule',
      'canApplyOfficialStamp',
    ])
    if (obj.accountType !== 'internal' && obj.accountType !== 'contractor' && obj.accountType !== 'consultant') {
      throw new ValidationError('accountType: expected internal, contractor, or consultant')
    }
    if (typeof obj.isSystemAdmin !== 'boolean') {
      throw new ValidationError('isSystemAdmin: expected boolean')
    }
    if (obj.canApplyOfficialStamp !== undefined && typeof obj.canApplyOfficialStamp !== 'boolean') {
      throw new ValidationError('canApplyOfficialStamp: expected boolean')
    }
    if (!obj.moduleAccess || typeof obj.moduleAccess !== 'object' || Array.isArray(obj.moduleAccess)) {
      throw new ValidationError('moduleAccess: expected object')
    }
    const ma = inputObject(obj.moduleAccess, ['projects', 'inventory', 'management'])
    const parseLevel = (v: unknown, key: string): 'hidden' | 'viewer' | 'supervisor' | 'dept_manager' => {
      if (v === 'hidden' || v === 'viewer' || v === 'supervisor' || v === 'dept_manager') return v
      throw new ValidationError(`moduleAccess.${key}: invalid access level`)
    }
    const projectsLevel = parseLevel(ma.projects, 'projects')
    const inventoryLevel = parseLevel(ma.inventory, 'inventory')
    const managementLevel = parseLevel(ma.management, 'management')
    const landing = obj.defaultLandingModule ?? 'projects'
    if (landing !== 'portal' && landing !== 'projects' && landing !== 'inventory' && landing !== 'management') {
      throw new ValidationError('defaultLandingModule: invalid module')
    }
    const canApplyOfficialStamp = obj.accountType === 'internal' && obj.canApplyOfficialStamp === true

    const ok = await withActor(this.pool, session, async (db) => {
      const row = (await db.query<{ ok: boolean }>(
        'SELECT app.admin_set_user_access_v2($1,$2,$3,$4,$5,$6,$7,$8) AS ok',
        [uid, obj.accountType, obj.isSystemAdmin, projectsLevel, inventoryLevel, managementLevel, landing, canApplyOfficialStamp],
      )).rows[0]
      return Boolean(row?.ok)
    })
    if (!ok) throw new NotFoundError('User not found')
  }

  async listProjects(session: TrustedSession): Promise<AdminProjectSummary[]> {
    return withActor(this.pool, session, async (db) => {
      const rows = (await db.query<{
        id: string
        name: string
        kind: 'independent' | 'shared'
        status: string
        members: AdminProjectMember[]
      }>('SELECT * FROM app.admin_list_projects()')).rows
      return rows.map((r) => ({
        id: r.id,
        name: r.name,
        kind: r.kind,
        status: r.status,
        members: Array.isArray(r.members) ? r.members : [],
      }))
    })
  }

  async assignProjectMember(session: TrustedSession, projectId: string, input: unknown): Promise<void> {
    const pid = uuid(projectId, 'projectId')
    const obj = inputObject(input, ['userId', 'role'])
    const uid = uuid(obj.userId, 'userId')
    const role = obj.role === 'responsible' ? 'responsible' : obj.role === 'member' ? 'member' : null
    if (!role) {
      throw new ValidationError('role: expected member or responsible')
    }
    const ok = await withActor(this.pool, session, async (db) => {
      const row = (await db.query<{ ok: boolean }>(
        'SELECT app.admin_assign_project_member($1,$2,$3) AS ok',
        [pid, uid, role],
      )).rows[0]
      return Boolean(row?.ok)
    })
    if (!ok) throw new NotFoundError('Project not found')
  }
}
