// IndexedDB-backed photo blob persistence for Instant Field Visit auto-save drafts.
// Keeps captured photos safe across phone calls, tab switches, or page reloads on mobile.
import type { CameraZoomLevel } from '../../../../shared/dailyVisit'

export interface StoredDraftPhoto {
  id: string
  sectionId: string
  zoom: CameraZoomLevel
  capturedAt: string
  voiceNote?: string
  name: string
  type: string
  blob: Blob
}

const DB_NAME = 'masajid-visit-drafts-v1'
const STORE_NAME = 'photos'

function openDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null)
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, 1)
      req.onupgradeneeded = () => {
        const db = req.result
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          const store = db.createObjectStore(STORE_NAME, { keyPath: 'recordKey' })
          store.createIndex('draftKey', 'draftKey', { unique: false })
        }
      }
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => resolve(null)
    } catch {
      resolve(null)
    }
  })
}

export async function saveDraftPhotos(draftKey: string, photos: readonly StoredDraftPhoto[]): Promise<void> {
  const db = await openDb()
  if (!db) return
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite')
      const store = tx.objectStore(STORE_NAME)
      const idx = store.index('draftKey')
      const existingReq = idx.getAllKeys(draftKey)
      existingReq.onsuccess = () => {
        const keys = existingReq.result
        for (const k of keys) store.delete(k)
        for (const p of photos) {
          store.put({
            recordKey: `${draftKey}::${p.id}`,
            draftKey,
            ...p,
          })
        }
      }
      tx.oncomplete = () => resolve()
      tx.onerror = () => resolve()
    } catch {
      resolve()
    }
  })
  db.close()
}

export async function loadDraftPhotos(draftKey: string): Promise<StoredDraftPhoto[]> {
  const db = await openDb()
  if (!db) return []
  const result = await new Promise<StoredDraftPhoto[]>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly')
      const idx = tx.objectStore(STORE_NAME).index('draftKey')
      const req = idx.getAll(draftKey)
      req.onsuccess = () => {
        const rows = (req.result ?? []) as Array<StoredDraftPhoto & { recordKey: string; draftKey: string }>
        resolve(
          rows.map((r) => ({
            id: r.id,
            sectionId: r.sectionId,
            zoom: r.zoom,
            capturedAt: r.capturedAt,
            ...(r.voiceNote ? { voiceNote: r.voiceNote } : {}),
            name: r.name,
            type: r.type,
            blob: r.blob,
          })),
        )
      }
      req.onerror = () => resolve([])
    } catch {
      resolve([])
    }
  })
  db.close()
  return result
}

export async function clearDraftPhotos(draftKey: string): Promise<void> {
  const db = await openDb()
  if (!db) return
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite')
      const store = tx.objectStore(STORE_NAME)
      const idx = store.index('draftKey')
      const req = idx.getAllKeys(draftKey)
      req.onsuccess = () => {
        for (const k of req.result) store.delete(k)
      }
      tx.oncomplete = () => resolve()
      tx.onerror = () => resolve()
    } catch {
      resolve()
    }
  })
  db.close()
}
