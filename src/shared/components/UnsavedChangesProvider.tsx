// Unsaved-changes guard supporting BOTH native browser beforeunload AND internal SPA navigation
// protection (link clicks + programmatic navigation like the Project Switcher) with an accessible Arabic modal.
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { useLocation, useNavigate } from 'react-router'
import { DEFAULT_UNSAVED_MESSAGE, UnsavedGuardContext } from '../lib/unsavedGuard'

export function UnsavedChangesProvider({ children }: { children: ReactNode }) {
  const navigate = useNavigate()
  const location = useLocation()
  const dirtyMapRef = useRef<Map<string, string>>(new Map())
  const [dirtyCount, setDirtyCount] = useState(0)
  const [pendingModal, setPendingModal] = useState<{ message: string; proceed: () => void } | null>(null)

  const setDirtySource = useCallback((id: string, dirty: boolean, message?: string) => {
    const map = dirtyMapRef.current
    const had = map.has(id)
    if (dirty) {
      map.set(id, message ?? DEFAULT_UNSAVED_MESSAGE)
      if (!had) setDirtyCount(map.size)
    } else if (had) {
      map.delete(id)
      setDirtyCount(map.size)
    }
  }, [])

  const currentMessage = useCallback(() => {
    const first = dirtyMapRef.current.values().next().value
    return first ?? DEFAULT_UNSAVED_MESSAGE
  }, [])

  const guardNavigation = useCallback(
    (proceed: () => void) => {
      if (dirtyMapRef.current.size === 0) {
        proceed()
        return
      }
      setPendingModal({
        message: currentMessage(),
        proceed: () => {
          dirtyMapRef.current.clear()
          setDirtyCount(0)
          setPendingModal(null)
          proceed()
        },
      })
    },
    [currentMessage],
  )

  // 1. Native browser tab-close / refresh protection
  useEffect(() => {
    if (dirtyCount === 0) return
    function onBeforeUnload(event: BeforeUnloadEvent) {
      if (dirtyMapRef.current.size === 0) return
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => window.removeEventListener('beforeunload', onBeforeUnload)
  }, [dirtyCount])

  // 2. Internal SPA <a href> click protection (capture phase so React Router Link does not navigate yet)
  useEffect(() => {
    if (dirtyCount === 0) return
    function onDocumentClick(event: MouseEvent) {
      if (dirtyMapRef.current.size === 0) return
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
        return
      }
      const target = event.target as HTMLElement | null
      const anchor = target?.closest('a[href]') as HTMLAnchorElement | null
      if (!anchor) return
      if (anchor.target && anchor.target !== '_self') return
      if (anchor.hasAttribute('download')) return
      const href = anchor.getAttribute('href')
      if (!href || href.startsWith('#') || href.startsWith('mailto:') || href.startsWith('tel:')) return

      let url: URL
      try {
        url = new URL(anchor.href, window.location.origin)
      } catch {
        return
      }
      if (url.origin !== window.location.origin) return
      const currentFull = `${location.pathname}${location.search}`
      const nextFull = `${url.pathname}${url.search}`
      if (currentFull === nextFull) return

      event.preventDefault()
      event.stopPropagation()
      setPendingModal({
        message: currentMessage(),
        proceed: () => {
          dirtyMapRef.current.clear()
          setDirtyCount(0)
          setPendingModal(null)
          navigate(nextFull + url.hash)
        },
      })
    }
    document.addEventListener('click', onDocumentClick, true)
    return () => document.removeEventListener('click', onDocumentClick, true)
  }, [dirtyCount, location.pathname, location.search, currentMessage, navigate])

  // Close modal with Escape
  useEffect(() => {
    if (!pendingModal) return
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') setPendingModal(null)
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [pendingModal])

  return (
    <UnsavedGuardContext.Provider
      value={{
        setDirtySource,
        hasUnsavedChanges: dirtyCount > 0,
        guardNavigation,
      }}
    >
      {children}
      {pendingModal && (
        <div
          className="unsaved-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="unsaved-modal-title"
        >
          <div className="unsaved-modal-card">
            <h2 id="unsaved-modal-title">توجد تعديلات غير محفوظة</h2>
            <p className="muted-line">{pendingModal.message}</p>
            <div className="button-row" style={{ justifyContent: 'flex-end', marginBlockStart: '16px' }}>
              <button
                type="button"
                className="button-link compact-btn"
                onClick={() => setPendingModal(null)}
              >
                البقاء في الصفحة
              </button>
              <button
                type="button"
                className="button-danger compact-btn"
                onClick={() => pendingModal.proceed()}
              >
                مغادرة بدون حفظ
              </button>
            </div>
          </div>
        </div>
      )}
    </UnsavedGuardContext.Provider>
  )
}
