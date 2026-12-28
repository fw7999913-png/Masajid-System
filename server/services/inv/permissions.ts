import type { PoolClient } from 'pg'
import { ForbiddenError } from '../../domain/authorization.ts'

export type InvRole = 'manager' | 'full_access' | 'keeper'

export interface InvPermissions {
  invRole: InvRole
  roleLabelAr: string
  canEditInventory: boolean
  canApprove: boolean
  canManageYears: boolean
  canCreateOperations: boolean
  canConfirmReceipt: boolean
}

export interface InvUserProfile {
  id: string
  fullName: string
  invRole: InvRole
  roleLabelAr: string
  permissions: InvPermissions
}

const INV_ROLE_LABELS_AR: Record<InvRole, string> = {
  manager: 'المدير',
  full_access: 'صلاحيات كاملة',
  keeper: 'أمين المستودع',
}

/**
 * Normalizes an Arabic display name for resilient matching:
 * - strips Arabic diacritics & tatweel
 * - normalizes hamza/alef variants (أ إ آ ٱ -> ا), taa marbuta (ة -> ه), alef maqsura (ى -> ي)
 * - collapses whitespace and merges spaced "عبد ..." compounds (e.g., "عبد الرحمن" -> "عبدالرحمن")
 */
export function normalizeArabicName(raw: string): string {
  return raw
    .trim()
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/\s+/g, ' ')
    .replace(/(^|\s)عبد\s+/g, '$1عبد')
}

function nameTokens(raw: string): string[] {
  return normalizeArabicName(raw)
    .split(' ')
    .filter((token) => token.length > 0 && token !== 'بن' && token !== 'بن.' && token !== 'ابن')
}

function matchesNameVariant(
  raw: string,
  exactSet: Set<string>,
  firstLastPairs: ReadonlyArray<readonly [string, string]>,
): boolean {
  const normalized = normalizeArabicName(raw)
  if (!normalized) return false
  if (exactSet.has(normalized)) return true

  const tokens = nameTokens(normalized)
  if (tokens.length < 2) return false
  const first = tokens[0]!
  const last = tokens[tokens.length - 1]!
  return firstLastPairs.some(([f, l]) => first === f && last === l)
}

const MANAGER_NAMES = new Set<string>([
  normalizeArabicName('عبدالرحمن سليمان الدويش'),
  normalizeArabicName('عبدالرحمن الدويش'),
  normalizeArabicName('عبد الرحمن سليمان الدويش'),
  normalizeArabicName('عبد الرحمن الدويش'),
])

const MANAGER_PAIRS: ReadonlyArray<readonly [string, string]> = [
  [normalizeArabicName('عبدالرحمن'), normalizeArabicName('الدويش')],
]

const FULL_ACCESS_NAMES = new Set<string>([
  normalizeArabicName('محمد الترجمي'),
])

const FULL_ACCESS_PAIRS: ReadonlyArray<readonly [string, string]> = [
  [normalizeArabicName('محمد'), normalizeArabicName('الترجمي')],
]

const KNOWN_KEEPER_NAMES = new Set<string>([
  normalizeArabicName('أحمد المغذوي'),
  normalizeArabicName('أحمد عبدالعزيز الرحيلي'),
  normalizeArabicName('فيصل عبدالله الحازمي'),
  normalizeArabicName('خالد هلال العلوي'),
  normalizeArabicName('مشعل هديبان السهلي'),
])

const KNOWN_KEEPER_PAIRS: ReadonlyArray<readonly [string, string]> = [
  [normalizeArabicName('احمد'), normalizeArabicName('المغذوي')],
  [normalizeArabicName('احمد'), normalizeArabicName('الرحيلي')],
  [normalizeArabicName('فيصل'), normalizeArabicName('الحازمي')],
  [normalizeArabicName('خالد'), normalizeArabicName('العلوي')],
  [normalizeArabicName('مشعل'), normalizeArabicName('السهلي')],
]

function isValidInvRole(value: unknown): value is InvRole {
  return value === 'manager' || value === 'full_access' || value === 'keeper'
}

export function resolveDefaultInvRoleByName(displayName: string): InvRole {
  if (matchesNameVariant(displayName, MANAGER_NAMES, MANAGER_PAIRS)) return 'manager'
  if (matchesNameVariant(displayName, FULL_ACCESS_NAMES, FULL_ACCESS_PAIRS)) return 'full_access'
  if (matchesNameVariant(displayName, KNOWN_KEEPER_NAMES, KNOWN_KEEPER_PAIRS)) return 'keeper'
  return 'keeper'
}

export function buildInvPermissions(invRole: InvRole): InvPermissions {
  const hasFullPrivileges = invRole === 'manager' || invRole === 'full_access'
  return {
    invRole,
    roleLabelAr: INV_ROLE_LABELS_AR[invRole],
    canEditInventory: hasFullPrivileges,
    canApprove: hasFullPrivileges,
    canManageYears: hasFullPrivileges,
    canCreateOperations: true,
    canConfirmReceipt: true,
  }
}

/**
 * Resolves the authenticated actor's Inventory role & explicit permissions:
 * 1. Reads `app.inv_user_roles` first (if present & inactive -> denies access).
 * 2. If no row exists yet, applies the default Arabic name recognition rule against `app.users.display_name`.
 */
export async function resolveInventoryUser(
  client: PoolClient,
  userId: string,
  fallbackDisplayName?: string,
): Promise<InvUserProfile> {
  const userResult = await client.query<{
    id: string
    display_name: string
    active: boolean
  }>(
    'SELECT id, display_name, active FROM app.users WHERE id = $1',
    [userId],
  )

  const dbUser = userResult.rows[0]
  if (!dbUser || !dbUser.active) {
    throw new ForbiddenError('حساب المستخدم غير نشط أو غير مصرح له بالدخول.')
  }

  const fullName = dbUser.display_name.trim() || (fallbackDisplayName?.trim() ?? '')

  const roleResult = await client.query<{
    inv_role: string
    is_active: boolean
  }>(
    'SELECT inv_role, is_active FROM app.inv_user_roles WHERE user_id = $1',
    [userId],
  )

  const roleRow = roleResult.rows[0]
  let invRole: InvRole

  if (roleRow) {
    if (!roleRow.is_active) {
      throw new ForbiddenError('صلاحية الوصول لقسم المخزون معطّلة لهذا الحساب.')
    }
    invRole = isValidInvRole(roleRow.inv_role)
      ? roleRow.inv_role
      : resolveDefaultInvRoleByName(fullName)
  } else {
    invRole = resolveDefaultInvRoleByName(fullName)
  }

  const permissions = buildInvPermissions(invRole)

  return {
    id: dbUser.id,
    fullName,
    invRole,
    roleLabelAr: permissions.roleLabelAr,
    permissions,
  }
}
