// Client helper for unified Soft Delete & Trash Bin (/api/trash*)
// Plus localStorage-backed demo trash store for Masajid-Preview.html offline mode.
import type {
  PurgeResponse,
  RestoreResponse,
  SoftDeleteResponse,
  TrashEntityType,
  TrashItemRecord,
} from '../../../shared/trash'
import { api } from './api'

const DEMO_TRASH_KEY = 'masajid:demo-trash:v1'
export const DEMO_TRASH_CHANGED_EVENT = 'masajid-demo-trash-changed'

export async function softDeleteEntity(
  entityType: TrashEntityType,
  entityId: string,
): Promise<SoftDeleteResponse> {
  return api<SoftDeleteResponse>('trash/delete', 'POST', { entityType, entityId })
}

export async function listTrashEntities(): Promise<TrashItemRecord[]> {
  return api<TrashItemRecord[]>('trash', 'GET')
}

export async function restoreTrashEntity(
  entityType: TrashEntityType,
  entityId: string,
  restoreParent = false,
): Promise<RestoreResponse> {
  return api<RestoreResponse>('trash/restore', 'POST', {
    entityType,
    entityId,
    restoreParent,
  })
}

/** Administrator only (re-checked by the API and PostgreSQL). */
export async function purgeTrashEntity(
  entityType: TrashEntityType,
  entityId: string,
): Promise<PurgeResponse> {
  return api<PurgeResponse>('trash/purge', 'POST', { entityType, entityId })
}

/** Administrator only (re-checked by the API and PostgreSQL). */
export async function purgeAllTrash(): Promise<PurgeResponse> {
  return api<PurgeResponse>('trash/purge-all', 'POST', {})
}

// ============================================================================
// Offline / Demo Trash Store (for Masajid-Preview.html)
// ============================================================================

export interface DemoTrashEntry extends TrashItemRecord {
  /** Optional serialized payload for restoring demo workspace items */
  snapshot?: unknown
}

let memoryTrash: DemoTrashEntry[] | null = null

function readDemoTrash(): DemoTrashEntry[] {
  if (memoryTrash) return memoryTrash
  try {
    if (typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem(DEMO_TRASH_KEY)
      if (raw) {
        const parsed = JSON.parse(raw) as DemoTrashEntry[]
        if (Array.isArray(parsed)) {
          memoryTrash = parsed
          return memoryTrash
        }
      }
    }
  } catch {
    // Ignore storage restrictions
  }
  memoryTrash = []
  return memoryTrash
}

function writeDemoTrash(items: DemoTrashEntry[]): void {
  memoryTrash = items
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(DEMO_TRASH_KEY, JSON.stringify(items))
    }
  } catch {
    // Ignore storage restrictions
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event(DEMO_TRASH_CHANGED_EVENT))
  }
}

export function demoListTrash(): TrashItemRecord[] {
  const items = readDemoTrash()
  const deletedProjectIds = new Set(
    items.filter((i) => i.entityType === 'project').map((i) => i.entityId),
  )
  return items
    .map((item) => {
      const parentDeleted =
        item.entityType !== 'project' &&
        item.entityType !== 'mosque' &&
        item.entityType !== 'lesson' &&
        Boolean(item.projectId && deletedProjectIds.has(item.projectId))
      return {
        ...item,
        parentDeleted,
        parentDeletedLabel: parentDeleted ? `المشروع الأب محذوف: ${item.projectName}` : '',
      }
    })
    .sort((a, b) => b.deletedAt.localeCompare(a.deletedAt))
}

export function demoPushTrashItem(entry: {
  entityType: TrashEntityType
  entityId: string
  title: string
  subtitle?: string
  projectId?: string | null
  projectName?: string
  deletedByName?: string
  snapshot?: unknown
}): void {
  const current = readDemoTrash().filter(
    (i) => !(i.entityType === entry.entityType && i.entityId === entry.entityId),
  )
  const item: DemoTrashEntry = {
    entityType: entry.entityType,
    entityId: entry.entityId,
    title: entry.title,
    subtitle: entry.subtitle ?? '',
    projectId: entry.projectId ?? null,
    projectName: entry.projectName ?? '',
    parentDeleted: false,
    parentDeletedLabel: '',
    deletedAt: new Date().toISOString(),
    deletedBy: 'demo-supervisor-1',
    deletedByName: entry.deletedByName ?? 'المشرف الأول',
    snapshot: entry.snapshot,
  }
  writeDemoTrash([item, ...current])
}

export function demoGetDeletedProjectIds(): Set<string> {
  return new Set(
    readDemoTrash()
      .filter((i) => i.entityType === 'project')
      .map((i) => i.entityId),
  )
}

export function demoPopTrashItem(
  entityType: TrashEntityType,
  entityId: string,
  restoreParent = false,
): { entry: DemoTrashEntry; restoredParentProjectId?: string } | { error: 'PARENT_DELETED' } | null {
  const current = readDemoTrash()
  const target = current.find((i) => i.entityType === entityType && i.entityId === entityId)
  if (!target) return null

  let restoredParentProjectId: string | undefined
  if (
    entityType !== 'project' &&
    entityType !== 'mosque' &&
    entityType !== 'lesson' &&
    target.projectId
  ) {
    const parentInTrash = current.find(
      (i) => i.entityType === 'project' && i.entityId === target.projectId,
    )
    if (parentInTrash) {
      if (!restoreParent) return { error: 'PARENT_DELETED' }
      restoredParentProjectId = parentInTrash.entityId
    }
  }

  const remaining = current.filter(
    (i) =>
      !(i.entityType === entityType && i.entityId === entityId) &&
      !(restoredParentProjectId && i.entityType === 'project' && i.entityId === restoredParentProjectId),
  )
  writeDemoTrash(remaining)
  return { entry: target, restoredParentProjectId }
}

export function demoClearTrash(): void {
  writeDemoTrash([])
}
