/* global self, caches, fetch, URL */
// Lightweight, security-first Service Worker for Masajid-System PWA installation.
// STRICT POLICY:
// - NEVER caches /api/* requests, authenticated HTML documents, private attachments, or non-GET requests.
// - Caches ONLY public static shell icons/manifest/favicon and immutable hashed /assets/* files.
// - Always uses Network-First for navigation so users never see stale or cross-session HTML.

const CACHE_NAME = 'masajid-pwa-static-v1'
const PRECACHE_URLS = [
  '/manifest.webmanifest',
  '/favicon.svg',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/icon-512-maskable.png',
  '/icons/apple-touch-icon.png',
]

function isAllowedStaticAsset(url) {
  if (url.pathname.startsWith('/api/')) return false
  if (url.pathname === '/api') return false
  if (PRECACHE_URLS.includes(url.pathname)) return true
  if (url.pathname.startsWith('/icons/')) return true
  if (url.pathname.startsWith('/assets/')) return true
  if (url.pathname.startsWith('/pdfjs/')) return true
  return false
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(PRECACHE_URLS))
      .catch(() => undefined)
      .then(() => self.skipWaiting()),
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))),
      )
      .then(() => self.clients.claim()),
  )
})

self.addEventListener('fetch', (event) => {
  const { request } = event
  if (request.method !== 'GET') return

  const url = new URL(request.url)
  if (url.origin !== self.location.origin) return

  // Strictly bypass API endpoints and authenticated HTML navigations (Network-only / never cache HTML or API)
  if (url.pathname === '/api' || url.pathname.startsWith('/api/')) return
  if (request.mode === 'navigate' || request.destination === 'document') return

  if (!isAllowedStaticAsset(url)) return

  // Network-first for static icons/manifest/assets with safe cache fallback for flaky mobile networks
  event.respondWith(
    fetch(request)
      .then((response) => {
        if (response && response.ok && response.type === 'basic') {
          const clone = response.clone()
          caches.open(CACHE_NAME).then((cache) => cache.put(request, clone)).catch(() => undefined)
        }
        return response
      })
      .catch(() => caches.match(request)),
  )
})
