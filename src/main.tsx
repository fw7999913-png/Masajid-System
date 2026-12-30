import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router'
import { ConnectedApp } from './app/ConnectedApp'
import { registerPwaServiceWorker } from './shared/lib/pwa'
import './app/styles/global.css'

const CONTEXT_MENU_ALLOWLIST =
  'input, textarea, select, [contenteditable="true"], .allow-select, .pdf-document'

function resolveTargetElement(target: EventTarget | null): Element | null {
  if (target instanceof Element) return target
  if (target instanceof Node) return target.parentElement
  return null
}

function installPwaNativeTouchGuard(): () => void {
  const onContextMenu = (e: MouseEvent) => {
    const isTouchOrStandalone =
      window.matchMedia?.('(pointer: coarse)').matches ||
      window.matchMedia?.('(display-mode: standalone)').matches
    if (!isTouchOrStandalone) return

    const el = resolveTargetElement(e.target)
    if (el?.closest(CONTEXT_MENU_ALLOWLIST)) return

    e.preventDefault()
  }

  const onDragStart = (e: DragEvent) => {
    const el = resolveTargetElement(e.target)
    if (el?.closest('a, img')) {
      e.preventDefault()
    }
  }

  document.addEventListener('contextmenu', onContextMenu, { passive: false })
  document.addEventListener('dragstart', onDragStart)

  return () => {
    document.removeEventListener('contextmenu', onContextMenu)
    document.removeEventListener('dragstart', onDragStart)
  }
}

const disposeTouchGuard = installPwaNativeTouchGuard()
if (import.meta.hot) {
  import.meta.hot.dispose(disposeTouchGuard)
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter><ConnectedApp /></BrowserRouter>
  </StrictMode>,
)

registerPwaServiceWorker()
