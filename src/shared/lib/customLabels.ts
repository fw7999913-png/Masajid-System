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

const STORAGE_KEY = 'masajid:custom-labels:v1'
export const CUSTOM_LABELS_CHANGED_EVENT = 'masajid-custom-labels-changed'

let serverSyncAttempted = false

export function loadStoredCustomLabels(): CustomLabelsPreferences {
  try {
    if (typeof localStorage === 'undefined') return {}
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return {}
    return sanitizeCustomLabelsPreferences(JSON.parse(raw))
  } catch {
    return {}
  }
}

export function saveStoredCustomLabels(prefs: CustomLabelsPreferences): void {
  const clean = sanitizeCustomLabelsPreferences(prefs)
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(clean))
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
  serverSyncAttempted = false
}

export function useCustomLabels(scope: LabelScope, connected: boolean) {
  const [prefs, setPrefs] = useState<CustomLabelsPreferences>(() => loadStoredCustomLabels())
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (typeof window === 'undefined') return
    const onChanged = () => setPrefs(loadStoredCustomLabels())
    window.addEventListener(CUSTOM_LABELS_CHANGED_EVENT, onChanged)
    return () => window.removeEventListener(CUSTOM_LABELS_CHANGED_EVENT, onChanged)
  }, [])

  useEffect(() => {
    if (!connected || serverSyncAttempted) return
    serverSyncAttempted = true
    const controller = new AbortController()
    api<UserPreferencesRecord>('me/preferences', 'GET', undefined, controller.signal)
      .then((res) => {
        if (controller.signal.aborted) return
        if (res.customLabels) {
          const remote = sanitizeCustomLabelsPreferences(res.customLabels)
          const local = loadStoredCustomLabels()
          const merged: CustomLabelsPreferences = { ...local, ...remote }
          saveStoredCustomLabels(merged)
          setPrefs(merged)
        }
      })
      .catch(() => {
        // Keep localStorage preferences silently on transient network failure
        serverSyncAttempted = false
      })
    return () => controller.abort()
  }, [connected])

  const labels = getLabelsForScope(prefs, scope)
  const isCustomized = Boolean(prefs[scope] && prefs[scope]!.length > 0)

  const persistScope = useCallback(
    async (nextList: LabelItem[] | null) => {
      const current = loadStoredCustomLabels()
      const updated: CustomLabelsPreferences = { ...current }
      if (nextList === null) delete updated[scope]
      else updated[scope] = nextList
      saveStoredCustomLabels(updated)
      setPrefs(updated)

      if (!connected) return
      setSaving(true)
      try {
        const res = await api<UserPreferencesRecord>('me/preferences', 'PATCH', {
          customLabels: { [scope]: nextList },
        })
        if (res.customLabels) {
          const synced = sanitizeCustomLabelsPreferences(res.customLabels)
          saveStoredCustomLabels(synced)
          setPrefs(synced)
        }
      } catch {
        // Local storage already saved; keep UI smooth even if network fails transiently
      } finally {
        setSaving(false)
      }
    },
    [connected, scope],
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
