import { createContext, useContext, useEffect, useId } from 'react'

export interface UnsavedGuardContextValue {
  setDirtySource: (id: string, dirty: boolean, message?: string) => void
  hasUnsavedChanges: boolean
  guardNavigation: (proceed: () => void) => void
}

export const DEFAULT_UNSAVED_MESSAGE =
  'لديك تعديلات أو صور غير محفوظة في هذه الصفحة. هل تريد المغادرة وتجاهل التغييرات غير المحفوظة؟'

export const UnsavedGuardContext = createContext<UnsavedGuardContextValue>({
  setDirtySource: () => {},
  hasUnsavedChanges: false,
  guardNavigation: (proceed) => proceed(),
})

export function useUnsavedChangesGuard(isDirty: boolean, message?: string) {
  const id = useId()
  const { setDirtySource } = useContext(UnsavedGuardContext)

  useEffect(() => {
    setDirtySource(id, isDirty, message)
    return () => setDirtySource(id, false)
  }, [id, isDirty, message, setDirtySource])
}

export function useNavigationGuard() {
  return useContext(UnsavedGuardContext)
}
