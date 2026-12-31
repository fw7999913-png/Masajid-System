// Client-side helper for unified module visibility, external account isolation,
// and default landing route resolution.
import type {
  LandingModule,
  ModuleAccessLevel,
  ModuleAccessMap,
  ModuleKey,
  Person,
} from '../../../shared/projects'

export const ALL_MODULE_KEYS: readonly ModuleKey[] = ['projects', 'inventory', 'management'] as const

export const MODULE_LEVEL_LABELS: Readonly<Record<ModuleAccessLevel, string>> = {
  hidden: 'مخفي',
  viewer: 'مطّلع',
  supervisor: 'مشرف',
  dept_manager: 'مدير قسم',
}

export const ACCOUNT_TYPE_LABELS: Readonly<Record<'internal' | 'contractor' | 'consultant', string>> = {
  internal: 'داخلي',
  contractor: 'مقاول',
  consultant: 'مكتب هندسي',
}

export const LANDING_MODULE_LABELS: Readonly<Record<LandingModule, string>> = {
  portal: 'بوابة الجمعية',
  projects: 'إدارة المشاريع',
  inventory: 'قسم المخزون',
  management: 'قسم الإدارة',
}

export function isExternalAccountUser(user: Person | null | undefined): boolean {
  if (!user) return false
  return user.accountType === 'contractor' || user.accountType === 'consultant'
}

export function getUserModuleAccess(user: Person | null | undefined): ModuleAccessMap {
  if (!user || isExternalAccountUser(user)) {
    return { projects: 'hidden', inventory: 'hidden', management: 'hidden' }
  }
  if (user.moduleAccess) {
    return user.moduleAccess
  }
  // Fallback for offline/demo Person fixtures without explicit moduleAccess
  if (user.isAdmin) {
    return { projects: 'dept_manager', inventory: 'dept_manager', management: 'dept_manager' }
  }
  return { projects: 'supervisor', inventory: 'hidden', management: 'hidden' }
}

export function getVisibleModules(user: Person | null | undefined): ModuleKey[] {
  const access = getUserModuleAccess(user)
  return ALL_MODULE_KEYS.filter((key) => access[key] !== 'hidden')
}

export function hasVisibleModule(user: Person | null | undefined, moduleKey: ModuleKey): boolean {
  return getUserModuleAccess(user)[moduleKey] !== 'hidden'
}

export function moduleHomePath(moduleKey: ModuleKey): string {
  if (moduleKey === 'inventory') return '/inv'
  if (moduleKey === 'management') return '/mgmt'
  return '/'
}

export function resolveDefaultLandingPath(user: Person | null | undefined): string {
  if (!user || isExternalAccountUser(user)) return '/portal'
  const visible = getVisibleModules(user)
  if (visible.length === 0) return '/portal'
  if (visible.length === 1) return moduleHomePath(visible[0]!)
  const preferred = user.defaultLandingModule
  if (preferred === 'portal') return '/portal'
  if (preferred && visible.includes(preferred)) return moduleHomePath(preferred)
  return moduleHomePath(visible[0]!)
}

export function canAccessTrash(user: Person | null | undefined): boolean {
  if (!user || isExternalAccountUser(user)) return false
  const level = getUserModuleAccess(user).projects
  return level === 'supervisor' || level === 'dept_manager'
}

export function canManageProjectsDept(user: Person | null | undefined): boolean {
  if (!user || isExternalAccountUser(user)) return false
  return Boolean(user.isAdmin) || getUserModuleAccess(user).projects === 'dept_manager'
}

export const MODULE_SHORT_LABELS: Readonly<Record<ModuleKey, string>> = {
  projects: 'المشاريع',
  inventory: 'المخزون',
  management: 'الإدارة',
}

/**
 * Only active internal users with supervisor/dept_manager level in the module (or system_admin)
 * can create or edit approval requests. Viewers ('مطّلع') and external accounts are blocked.
 */
export function canCreateApprovals(
  user: Person | null | undefined,
  moduleKey: ModuleKey = 'projects',
): boolean {
  if (!user || isExternalAccountUser(user)) return false
  if (user.isAdmin) return true
  const level = getUserModuleAccess(user)[moduleKey]
  return level === 'supervisor' || level === 'dept_manager'
}

