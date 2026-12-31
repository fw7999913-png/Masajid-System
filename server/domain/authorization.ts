import type {
  AccountType,
  ModuleAccessLevel,
  ModuleAccessMap,
  ModuleKey,
} from '../../shared/projects.ts'

export class ForbiddenError extends Error {}
export type Permission = 'read' | 'member' | 'manage' | 'admin' | 'edit_observation' | 'approve'

export function requirePermission(allowed: boolean): void {
  if (!allowed) throw new ForbiddenError('Permission denied')
}

export const MODULE_LEVEL_RANK: Readonly<Record<ModuleAccessLevel, number>> = {
  hidden: 0,
  viewer: 1,
  supervisor: 2,
  dept_manager: 3,
}

export type RequiredModuleAccessLevel = Exclude<ModuleAccessLevel, 'hidden'>

export interface ModuleAuthorizationActor {
  readonly accountType?: AccountType
  readonly moduleAccess?: Readonly<Partial<ModuleAccessMap>>
  readonly isAdmin?: boolean
  readonly canApplyOfficialStamp?: boolean
}

/**
 * External accounts (contractor / consultant) are strictly isolated from the three
 * internal association modules (projects, inventory, management), even via direct URLs.
 */
export function isExternalAccount(actor: ModuleAuthorizationActor | null | undefined): boolean {
  if (!actor) return true
  return actor.accountType === 'contractor' || actor.accountType === 'consultant'
}

/**
 * Strict CEO-exclusive permission: ONLY an active internal account explicitly designated
 * with canApplyOfficialStamp=true (CEO) may attach the official association stamp when signing.
 */
export function canApplyOfficialStamp(actor: ModuleAuthorizationActor | null | undefined): boolean {
  if (!actor || isExternalAccount(actor)) return false
  return actor.canApplyOfficialStamp === true
}

/**
 * Uploading/replacing the transparent PNG official association stamp asset is allowed
 * for the designated CEO account or system_admin only.
 */
export function canManageOfficialStampAsset(actor: ModuleAuthorizationActor | null | undefined): boolean {
  if (!actor || isExternalAccount(actor)) return false
  return actor.isAdmin === true || actor.canApplyOfficialStamp === true
}

export function getEffectiveModuleLevel(
  actor: ModuleAuthorizationActor | null | undefined,
  moduleKey: ModuleKey,
): ModuleAccessLevel {
  if (!actor || isExternalAccount(actor)) return 'hidden'
  const level = actor.moduleAccess?.[moduleKey]
  if (level === 'viewer' || level === 'supervisor' || level === 'dept_manager') {
    return level
  }
  return 'hidden'
}

/**
 * Central reusable check for all three modules (projects, inventory, management).
 * Ready to be called directly by inventory (/api/inventory/*) and management (/api/mgmt/*) routes.
 */
export function hasModuleAccess(
  actor: ModuleAuthorizationActor | null | undefined,
  moduleKey: ModuleKey,
  minLevel: RequiredModuleAccessLevel = 'viewer',
): boolean {
  if (!actor || isExternalAccount(actor)) return false
  const effective = getEffectiveModuleLevel(actor, moduleKey)
  return MODULE_LEVEL_RANK[effective] >= MODULE_LEVEL_RANK[minLevel]
}

export function requireModuleAccess(
  actor: ModuleAuthorizationActor | null | undefined,
  moduleKey: ModuleKey,
  minLevel: RequiredModuleAccessLevel = 'viewer',
): void {
  if (!hasModuleAccess(actor, moduleKey, minLevel)) {
    throw new ForbiddenError('ليست لديك صلاحية الوصول إلى هذا القسم.')
  }
}

