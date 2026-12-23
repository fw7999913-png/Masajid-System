// Safe PWA Service Worker registration helper.
// Registers /sw.js ONLY on connected HTTP(S) origins — never on file:// or offline Masajid-Preview.html.

export function shouldRegisterServiceWorker(loc: Pick<Location, 'protocol' | 'hostname'>): boolean {
  if (loc.protocol === 'https:') return true
  if (loc.protocol === 'http:' && (loc.hostname === 'localhost' || loc.hostname === '127.0.0.1')) {
    return true
  }
  return false
}

export function registerPwaServiceWorker(): void {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return
  if (!shouldRegisterServiceWorker(window.location)) return
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => {
      // Ignore registration failures in restricted webviews or private browsing
    })
  })
}
