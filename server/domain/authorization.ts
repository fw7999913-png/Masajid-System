export class ForbiddenError extends Error {}
export type Permission = 'read' | 'member' | 'manage' | 'admin' | 'edit_observation' | 'approve'
export function requirePermission(allowed: boolean): void {
  if (!allowed) throw new ForbiddenError('Permission denied')
}
