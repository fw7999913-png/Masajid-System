export interface ManualProgressOverride {
  percent: number
  updatedAt: string
}

const STORAGE_PREFIX = 'masajid:project-progress:v1:'
export const PROGRESS_CHANGED_EVENT = 'masajid-project-progress-changed'

export function loadManualProgress(projectId: string): ManualProgressOverride | null {
  if (typeof window === 'undefined') return null
  try {
    const raw = window.localStorage.getItem(`${STORAGE_PREFIX}${projectId}`)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<ManualProgressOverride>
    if (typeof parsed.percent !== 'number' || Number.isNaN(parsed.percent)) return null
    const clamped = Math.max(0, Math.min(100, Math.round(parsed.percent)))
    return {
      percent: clamped,
      updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : new Date().toISOString(),
    }
  } catch {
    return null
  }
}

export function saveManualProgress(projectId: string, percent: number): ManualProgressOverride {
  const clamped = Math.max(0, Math.min(100, Math.round(percent)))
  const record: ManualProgressOverride = {
    percent: clamped,
    updatedAt: new Date().toISOString(),
  }
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(`${STORAGE_PREFIX}${projectId}`, JSON.stringify(record))
      window.dispatchEvent(new CustomEvent(PROGRESS_CHANGED_EVENT, { detail: { projectId } }))
    } catch {
      // Ignore storage quota or privacy restrictions
    }
  }
  return record
}

export function clearManualProgress(projectId: string): void {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.removeItem(`${STORAGE_PREFIX}${projectId}`)
    window.dispatchEvent(new CustomEvent(PROGRESS_CHANGED_EVENT, { detail: { projectId } }))
  } catch {
    // Ignore storage restrictions
  }
}
