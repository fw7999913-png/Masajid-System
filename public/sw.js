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

// Web Push Notifications for Masajid Approvals
self.addEventListener('push', (event) => {
  if (!event.data) return
  let payload = {
    title: 'نظام مساجد — قسم الاعتمادات',
    body: 'لديك إشعار جديد في قسم الاعتمادات.',
    url: '/approvals',
    tag: 'masajid-approval',
  }
  try {
    const parsed = event.data.json()
    if (parsed && typeof parsed === 'object') {
      payload = {
        title: typeof parsed.title === 'string' && parsed.title ? parsed.title : payload.title,
        body: typeof parsed.body === 'string' && parsed.body ? parsed.body : payload.body,
        url: typeof parsed.url === 'string' && parsed.url.startsWith('/') ? parsed.url : '/approvals',
        tag: typeof parsed.tag === 'string' && parsed.tag ? parsed.tag : payload.tag,
      }
    }
  } catch {
    const text = event.data.text()
    if (text) payload.body = text
  }

  event.waitUntil(
    self.registration.showNotification(payload.title, {
      body: payload.body,
      icon: '/icons/icon-192.png',
      badge: '/icons/icon-192.png',
      dir: 'rtl',
      lang: 'ar',
      tag: payload.tag,
      renotify: true,
      data: { url: payload.url },
    }),
  )
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const targetPath =
    event.notification &&
    event.notification.data &&
    typeof event.notification.data.url === 'string' &&
    event.notification.data.url.startsWith('/')
      ? event.notification.data.url
      : '/approvals'
  const targetUrl = new URL(targetPath, self.location.origin).href

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windowClients) => {
      for (const client of windowClients) {
        if (client.url.startsWith(self.location.origin) && 'focus' in client) {
          if ('navigate' in client) {
            return client.navigate(targetUrl).then((navigated) => (navigated ? navigated.focus() : client.focus()))
          }
          return client.focus()
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl)
      }
      return undefined
    }),
  )
})

