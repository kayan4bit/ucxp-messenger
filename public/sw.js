/* UCXP MESSENGER service worker — installable web app.
   Cache-first for the static shell, network-only for /api and the
   realtime stream. Never caches ciphertext envelopes or tokens. */
const CACHE = 'ucxp-shell-v2'
const SHELL = ['/', '/manifest.webmanifest', '/icon.svg']

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE).then(cache => cache.addAll(SHELL)).then(() => self.skipWaiting()),
  )
})

self.addEventListener('activate', event => {
  event.waitUntil(
    caches
      .keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim()),
  )
})

self.addEventListener('fetch', event => {
  const url = new URL(event.request.url)
  if (event.request.method !== 'GET' || url.pathname.startsWith('/api/') || url.pathname.startsWith('/socket.io')) {
    return
  }
  event.respondWith(
    caches.match(event.request).then(hit => hit ?? fetch(event.request).then(res => {
      if (res.ok && !res.headers.get('content-type')?.includes('text/event-stream')) {
        const copy = res.clone()
        caches.open(CACHE).then(cache => cache.put(event.request, copy)).catch(() => {})
      }
      return res
    })),
  )
})
