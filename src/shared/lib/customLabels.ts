// Client-side custom labels store with server preference sync (/api/me/preferences)
// and localStorage fallback for instant load & offline preview (Masajid-Preview.html).
import { useCallback, useEffect, useState } from 'react'
import {
  createCustomLabelId,
  DEFAULT_LABELS_BY_SCOPE,
  MAX_LABELS_PER_SCOPE,
  normalizeLabelComparisonKey,
  normalizeLabelText,
  sanitizeCustomLabelsPreferences,
  type CustomLabelsPreferences,
  type LabelItem,
  type LabelScope,
} from '../../../shared/labels'
import type { UserPreferencesRecord } from '../../../shared/signatures'
import { api } from './api'

const STORAGE_KEY_PREFIX = 'masajid:custom-labels:v1'
export const CUSTOM_LABELS_CHANGED_EVENT = 'masajid-custom-labels-changed'

let activeUserId: string | null = null
let syncedUserId: string | null | undefined = undefined

function storageKeyForUser(userId: string | null): string {
  const clean = userId?.trim()
  return clean ? `${STORAGE_KEY_PREFIX}:${clean}` : STORAGE_KEY_PREFIX
}

export function setActiveCustomLabelsUserId(userId: string | null): void {
  const next = userId?.trim() || null
  if (activeUserId === next) return
  activeUserId = next
  syncedUserId = undefined
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event(CUSTOM_LABELS_CHANGED_EVENT))
  }
}

export function loadStoredCustomLabels(userId: string | null = activeUserId): CustomLabelsPreferences {
  try {
    if (typeof localStorage === 'undefined') return {}
    const raw = localStorage.getItem(storageKeyForUser(userId))
    if (!raw) return {}
    return sanitizeCustomLabelsPreferences(JSON.parse(raw))
  } catch {
    return {}
  }
}

export function saveStoredCustomLabels(
  prefs: CustomLabelsPreferences,
  userId: string | null = activeUserId,
): void {
  const clean = sanitizeCustomLabelsPreferences(prefs)
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(storageKeyForUser(userId), JSON.stringify(clean))
    }
  } catch {
    // Ignore storage quota or restricted file:// mode
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event(CUSTOM_LABELS_CHANGED_EVENT))
  }
}

export function getLabelsForScope(
  prefs: CustomLabelsPreferences,
  scope: LabelScope,
): readonly LabelItem[] {
  const custom = prefs[scope]
  if (custom && custom.length > 0) return custom
  return DEFAULT_LABELS_BY_SCOPE[scope]
}

export function addLabelToList(
  items: readonly LabelItem[],
  rawLabel: string,
  idPrefix = 'custom',
): { ok: true; items: LabelItem[]; added: LabelItem } | { ok: false; error: string } {
  const clean = normalizeLabelText(rawLabel)
  if (!clean) return { ok: false, error: 'أدخل اسم التسمية أولًا.' }
  if (items.length >= MAX_LABELS_PER_SCOPE) {
    return { ok: false, error: `لا يمكن تجاوز ${MAX_LABELS_PER_SCOPE} تسمية.` }
  }
  const key = normalizeLabelComparisonKey(clean)
  if (items.some((item) => normalizeLabelComparisonKey(item.label) === key)) {
    return { ok: false, error: 'هذه التسمية موجودة بالفعل.' }
  }
  const added: LabelItem = { id: createCustomLabelId(idPrefix), label: clean }
  return { ok: true, items: [...items, added], added }
}

export function renameLabelInList(
  items: readonly LabelItem[],
  id: string,
  rawLabel: string,
): { ok: true; items: LabelItem[] } | { ok: false; error: string } {
  const clean = normalizeLabelText(rawLabel)
  if (!clean) return { ok: false, error: 'اسم التسمية لا يمكن أن يكون فارغًا.' }
  const key = normalizeLabelComparisonKey(clean)
  if (items.some((item) => item.id !== id && normalizeLabelComparisonKey(item.label) === key)) {
    return { ok: false, error: 'توجد تسمية أخرى بنفس الاسم.' }
  }
  if (!items.some((item) => item.id === id)) {
    return { ok: false, error: 'التسمية المطلوبة غير موجودة.' }
  }
  return {
    ok: true,
    items: items.map((item) => (item.id === id ? { ...item, label: clean } : item)),
  }
}

export function removeLabelFromList(
  items: readonly LabelItem[],
  id: string,
): { ok: true; items: LabelItem[] } | { ok: false; error: string } {
  if (items.length <= 1) {
    return { ok: false, error: 'يجب الإبقاء على تسمية واحدة على الأقل.' }
  }
  const next = items.filter((item) => item.id !== id)
  if (next.length === 0) {
    return { ok: false, error: 'يجب الإبقاء على تسمية واحدة على الأقل.' }
  }
  return { ok: true, items: next }
}

export function resetCustomLabelsCacheForTests(): void {
  activeUserId = null
  syncedUserId = undefined
}

export function useCustomLabels(scope: LabelScope, connected: boolean, explicitUserId?: string | null) {
  const effectiveUserId = explicitUserId !== undefined ? (explicitUserId?.trim() || null) : activeUserId
  const [prefsState, setPrefsState] = useState<{ userId: string | null; prefs: CustomLabelsPreferences }>(() => ({
    userId: effectiveUserId,
    prefs: loadStoredCustomLabels(effectiveUserId),
  }))
  const [saving, setSaving] = useState(false)

  const prefs =
    prefsState.userId === effectiveUserId ? prefsState.prefs : loadStoredCustomLabels(effectiveUserId)

  useEffect(() => {
    if (typeof window === 'undefined') return
    const onChanged = () =>
      setPrefsState({ userId: effectiveUserId, prefs: loadStoredCustomLabels(effectiveUserId) })
    window.addEventListener(CUSTOM_LABELS_CHANGED_EVENT, onChanged)
    return () => window.removeEventListener(CUSTOM_LABELS_CHANGED_EVENT, onChanged)
  }, [effectiveUserId])

  useEffect(() => {
    if (!connected || syncedUserId === effectiveUserId) return
    syncedUserId = effectiveUserId
    const controller = new AbortController()
    api<UserPreferencesRecord>('me/preferences', 'GET', undefined, controller.signal)
      .then((res) => {
        if (controller.signal.aborted) return
        const remote = sanitizeCustomLabelsPreferences(res.customLabels ?? {})
        saveStoredCustomLabels(remote, effectiveUserId)
        setPrefsState({ userId: effectiveUserId, prefs: remote })
      })
      .catch(() => {
        // Keep localStorage preferences silently on transient network failure
        if (syncedUserId === effectiveUserId) syncedUserId = undefined
      })
    return () => controller.abort()
  }, [connected, effectiveUserId])

  const labels = getLabelsForScope(prefs, scope)
  const isCustomized = Boolean(prefs[scope] && prefs[scope]!.length > 0)

  const persistScope = useCallback(
    async (nextList: LabelItem[] | null) => {
      const current = loadStoredCustomLabels(effectiveUserId)
      const updated: CustomLabelsPreferences = { ...current }
      if (nextList === null) delete updated[scope]
      else updated[scope] = nextList
      saveStoredCustomLabels(updated, effectiveUserId)
      setPrefsState({ userId: effectiveUserId, prefs: updated })

      if (!connected) return
      setSaving(true)
      try {
        const res = await api<UserPreferencesRecord>('me/preferences', 'PATCH', {
          customLabels: { [scope]: nextList },
        })
        if (res.customLabels) {
          const synced = sanitizeCustomLabelsPreferences(res.customLabels)
          saveStoredCustomLabels(synced, effectiveUserId)
          setPrefsState({ userId: effectiveUserId, prefs: synced })
        }
      } catch {
        // Local storage already saved; keep UI smooth even if network fails transiently
      } finally {
        setSaving(false)
      }
    },
    [connected, effectiveUserId, scope],
  )

  const addLabel = useCallback(
    async (rawLabel: string) => {
      const res = addLabelToList(labels, rawLabel)
      if (!res.ok) return { ok: false as const, error: res.error }
      await persistScope(res.items)
      return { ok: true as const, added: res.added }
    },
    [labels, persistScope],
  )

  const renameLabel = useCallback(
    async (id: string, rawLabel: string) => {
      const res = renameLabelInList(labels, id, rawLabel)
      if (!res.ok) return { ok: false as const, error: res.error }
      await persistScope(res.items)
      return { ok: true as const }
    },
    [labels, persistScope],
  )

  const deleteLabel = useCallback(
    async (id: string) => {
      const res = removeLabelFromList(labels, id)
      if (!res.ok) return { ok: false as const, error: res.error }
      await persistScope(res.items)
      return { ok: true as const }
    },
    [labels, persistScope],
  )

  const resetLabels = useCallback(async () => {
    await persistScope(null)
  }, [persistScope])

  return {
    labels,
    isCustomized,
    saving,
    addLabel,
    renameLabel,
    deleteLabel,
    resetLabels,
  }
}
