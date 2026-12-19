/* UCXP MESSENGER service worker — installable web app (PWA/APK path).
   Cache-first for the static shell, network-only for /api and the
   realtime stream. Never caches ciphertext envelopes or tokens. */
const CACHE = 'ucxp-shell-v1'
const SHELL = ['/', '/manifest.webmanifest', '/icons/icon-192.png', '/icons/icon-512.png']

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE).then(cache => cache.addAll(SHELL)).then(() => self.skipWaiting()),
  )
})

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()),
  )
})

self.addEventListener('fetch', event => {
  const url = new URL(event.request.url)
  if (event.request.method !== 'GET') return
  if (url.pathname.startsWith('/api/') || url.search.includes('XTransformPort')) return
  if (url.pathname.startsWith('/_next/static/') || url.pathname.startsWith('/icons/')) {
    event.respondWith(
      caches.match(event.request).then(hit => hit || fetch(event.request).then(res => {
        const copy = res.clone()
        caches.open(CACHE).then(cache => cache.put(event.request, copy))
        return res
      }).catch(() => hit)),
    )
    return
  }
  if (url.pathname === '/' || url.pathname === '/manifest.webmanifest') {
    event.respondWith(
      fetch(event.request).catch(() => caches.match('/')),
    )
  }
})
