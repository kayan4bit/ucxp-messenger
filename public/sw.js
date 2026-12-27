 
// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — service worker (SAFE BY DEFAULT).
//
// POLICY: this SW must NEVER change live behavior of the running
// messenger. Everything dynamic is passed straight through to the
// network and is never intercepted, never cached:
//
//   • /api/**            — every API route (auth, sync, moderation…)
//   • any /socket.io     — realtime relay traffic (any path)
//   • non-GET requests   — POST/PUT/DELETE/WS upgrades
//   • cross-origin       — fonts, STUN config, anything off-origin
//
// What IS cached: same-origin GET **static assets only**
// (/_next/static/**, /icons/*, /manifest.webmanifest, and same-origin
// GETs ending in .svg/.png/.woff2/.css/.js) with a NETWORK-FIRST
// strategy — the network response always wins when reachable, the
// runtime cache is only a fallback for offline restarts. The cache is
// trimmed to 60 entries. The app shell ("/") is precached on install
// but ALSO served network-first.
//
// No push/notification handlers USED to live here — the realtime relay
// owned live delivery. NOW the SW also owns WEB PUSH so locked /
// closed browsers still get REAL system popups:
//   • new message  → metadata-only popup (sender + conversation, no
//     plaintext — the E2EE invariant holds even in notifications)
//   • incoming call → persistent requireInteraction popup for the
//     whole ring window, with vibration
// Both SKIP silently when a focused app window exists (the page's own
// banner + ringtone already handle the foreground case — exactly one
// alert per event, never a double one).
// ─────────────────────────────────────────────────────────────

const RUNTIME_CACHE = 'ucxp-runtime-v1'
const PRECACHE = 'ucxp-precache-v1'
const MAX_ENTRIES = 60

// App shell + brand assets. Network-first regardless — precache is only
// the offline fallback. Individual add() failures (e.g. transient
// offline at install time) NEVER fail installation.
const PRECACHE_URLS = [
  '/',
  '/manifest.webmanifest',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/maskable-192.png',
  '/icons/maskable-512.png',
]

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(PRECACHE)
      await Promise.all(
        PRECACHE_URLS.map(async (url) => {
          try {
            await cache.add(new Request(url, { cache: 'reload' }))
          } catch {
            /* offline at install — network-first anyway */
          }
        }),
      )
    })(),
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      // Drop caches from previous SW versions.
      const keys = await caches.keys()
      await Promise.all(
        keys.map((k) => (k === RUNTIME_CACHE || k === PRECACHE ? null : caches.delete(k))),
      )
      await self.skipWaiting()
      await self.clients.claim()
    })(),
  )
})

// ── What we are allowed to touch ────────────────────────────

/** Same-origin GET static asset eligible for the runtime cache. */
function isCacheableAsset(url) {
  const p = url.pathname
  if (p.startsWith('/_next/static/')) return true
  if (p.startsWith('/icons/')) return true
  if (p === '/manifest.webmanifest') return true
  return /\.(svg|png|woff2|css|js)$/i.test(p)
}

/** Same-origin document navigation (the app shell lives at "/"). */
function isNavigation(request) {
  return request.mode === 'navigate' || (request.headers.get('accept') || '').includes('text/html')
}

// ── Strategies ──────────────────────────────────────────────

/** Keep the runtime cache at MAX_ENTRIES (FIFO trim). */
async function trimCache(cache) {
  try {
    const keys = await cache.keys()
    if (keys.length > MAX_ENTRIES) {
      await Promise.all(keys.slice(0, keys.length - MAX_ENTRIES).map((k) => cache.delete(k)))
    }
  } catch {
    /* best-effort housekeeping */
  }
}

/** NETWORK-FIRST with runtime-cache fallback. Never masks server
 *  errors: a 4xx/5xx response is returned as-is (only ok responses are
 *  cached); only a network FAILURE falls back to cache. */
async function networkFirst(request) {
  const cache = await caches.open(RUNTIME_CACHE)
  try {
    const fresh = await fetch(request)
    if (fresh && fresh.ok) {
      // Cache-Control: no-store responses are not cacheable — skip them
      // instead of throwing inside cache.put().
      try {
        await cache.put(request, fresh.clone())
        await trimCache(cache)
      } catch {
        /* opaque/uncacheable response — fine */
      }
    }
    return fresh
  } catch (err) {
    const cached = (await cache.match(request)) || (await caches.match(request))
    if (cached) return cached
    throw err // genuinely offline + never cached → browser error page
  }
}

/** App-shell navigation: network-first, precached "/" as fallback. */
async function shellFirst(request) {
  const cache = await caches.open(PRECACHE)
  try {
    const fresh = await fetch(request)
    if (fresh && fresh.ok && new URL(request.url).pathname === '/') {
      try {
        await cache.put('/', fresh.clone())
      } catch {
        /* uncacheable shell — ignore */
      }
    }
    return fresh
  } catch {
    const cached =
      (await cache.match(request)) ||
      (await cache.match('/')) ||
      (await caches.match(request)) ||
      (await caches.match('/'))
    if (cached) return cached
    return new Response(
      '<!doctype html><html><head><meta charset="utf-8"><title>UCXP OFFLINE</title></head><body style="background:#000;color:#fff;font-family:monospace;padding:2rem">UCXP OFFLINE — RECONNECT AND RELOAD</body></html>',
      { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } },
    )
  }
}

// ── Fetch dispatch ──────────────────────────────────────────

self.addEventListener('fetch', (event) => {
  const { request } = event

  // NEVER intercept: non-GET, cross-origin, API, socket.io.
  if (request.method !== 'GET') return
  const url = new URL(request.url)
  if (url.origin !== self.location.origin) return
  if (url.pathname.startsWith('/api/')) return
  if (url.pathname.includes('socket.io')) return

  if (isNavigation(request)) {
    event.respondWith(shellFirst(request))
    return
  }
  if (isCacheableAsset(url)) {
    event.respondWith(networkFirst(request))
    return
  }
  // Everything else: pass through untouched (no respondWith at all).
})

// ─────────────────────────────────────────────────────────────
// WEB PUSH — lock-screen / closed-tab notifications.
// Payloads arrive ENCRYPTED (aes128gcm) and are decrypted by the
// browser using this device's subscription keys; the JSON inside is
// metadata only (sender + conversation names + ids).
// ─────────────────────────────────────────────────────────────

const PUSH_ICON = '/icons/icon-192.png'
const PUSH_BADGE = '/icons/maskable-192.png'

/** True when at least one focused app window of the matching universe
 * exists → that page handles the alert itself (banner + ringtone), so
 * the SW stays silent. TEAM payloads suppress only when a focused
 * window whose path starts with /team exists; PERSONAL payloads only
 * when a focused NON-team window exists — one alert per event, never a
 * double one, and never crossed between the two universes. */
async function hasFocusedClient(context) {
  try {
    const list = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
    const teamContext = context === 'team'
    return list.some((c) => {
      if (c.focused !== true) return false
      let path = ''
      try {
        path = new URL(c.url).pathname
      } catch {
        path = ''
      }
      return teamContext ? path.startsWith('/team') : !path.startsWith('/team')
    })
  } catch {
    return false
  }
}

/** Relay a tap on a notification into the app (open the conversation).
 * Team payloads carry `context:'team'` + a `deepLink` route: the focus
 * target must be a window of the SAME universe (path /team… for team,
 * anything else for personal) — the other shell cannot open that
 * conversation. With no matching live window, the exact deep link is
 * opened instead. Personal behavior (no deepLink) is unchanged. */
function broadcastOpen(conversationId, context, deepLink) {
  return (async () => {
    let clientList = []
    try {
      clientList = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
    } catch {
      clientList = []
    }
    const isTeam = context === 'team'
    const candidates = deepLink
      ? clientList.filter((c) => {
          let path = ''
          try {
            path = new URL(c.url).pathname
          } catch {
            path = ''
          }
          return isTeam ? path.startsWith('/team') : !path.startsWith('/team')
        })
      : clientList
    for (const c of candidates) {
      if ('focus' in c) {
        try {
          await c.focus()
          c.postMessage({
            type: 'ucxp:notify-open',
            conversationId: conversationId || null,
            context: context || null,
          })
          return
        } catch {
          /* window may have died — try the next */
        }
      }
    }
    // No live window in this universe → open a fresh app shell. Team
    // popups carry an exact deep link (/team/chat?conv=…); personal keeps
    // the legacy ?conv= shape.
    try {
      const target = deepLink
        ? deepLink
        : conversationId
          ? `/?conv=${encodeURIComponent(conversationId)}`
          : '/'
      await self.clients.openWindow(target)
    } catch {
      /* popup blocked — nothing else we can do here */
    }
  })()
}

self.addEventListener('push', (event) => {
  let data = {}
  try {
    data = event.data ? event.data.json() : {}
  } catch {
    data = {}
  }

  // Gecko (Firefox) never implements requireInteraction — the popup would
  // vanish after a few seconds and the user misses calls. A bounded re-alert
  // loop (bump the tag → fresh popup + fresh alert) keeps the ring visible
  // for the whole ring window. Chromium keeps requireInteraction.
  const IS_FIREFOX = /firefox|seamonkey\//i.test(navigator.userAgent)

  // TEAM vs PERSONAL routing: team payloads carry context 'team' + an
  // exact deep link into the workspace. Suppression, focus targeting and
  // the tap route all follow the payload's own universe.
  const context = data.context === 'team' ? 'team' : null
  const deepLink = typeof data.deepLink === 'string' && data.deepLink ? data.deepLink : null

  // ── INCOMING CALL — persistent popup while ringing ──
  if (data.type === 'call') {
    event.waitUntil(
      (async () => {
        if (await hasFocusedClient(context)) return // fullscreen overlay + ringtone already on screen
        const who = typeof data.fromName === 'string' && data.fromName ? data.fromName : 'UNKNOWN'
        const kind = data.callKind === 'video' ? 'VIDEO CALL' : 'AUDIO CALL'
        const where =
          typeof data.conversationName === 'string' && data.conversationName
            ? ` · ${data.conversationName}`
            : ''
        const ringSeconds =
          typeof data.ringSeconds === 'number' && data.ringSeconds > 0
            ? Math.min(Math.floor(data.ringSeconds), 120)
            : 45
        const callId = data.callId || null

        if (IS_FIREFOX) {
          // Re-alert every 6s for the ring window (bounded: ≤ 20 pops).
          const rounds = Math.min(Math.ceil(ringSeconds / 6), 20)
          for (let i = 0; i < rounds; i++) {
            const list = await self.registration
              .getNotifications({ tag: 'ucxp-call' })
              .catch(() => [])
            for (const n of list) {
              if (n.data && n.data.callId === callId) n.close()
            }
            await self.registration.showNotification('UCXP — INCOMING CALL', {
              body: `${who}${where} — ${kind}`,
              tag: `ucxp-call-${i}`, // fresh tag → fresh alert on Gecko
              icon: PUSH_ICON,
              badge: PUSH_BADGE,
              data: { callId, conversationId: data.conversationId || null, context, deepLink },
            })
            await new Promise((r) => setTimeout(r, 6000))
          }
          // Ring over — clear any surviving popups (missed call).
          const leftover = await self.registration
            .getNotifications()
            .catch(() => [])
          for (const n of leftover) {
            if (n.data && n.data.callId === callId) n.close()
          }
          return
        }

        await self.registration.showNotification('UCXP — INCOMING CALL', {
          body: `${who}${where} — ${kind}`,
          tag: 'ucxp-call',
          renotify: true,
          requireInteraction: true, // stays while ringing (lock-screen popup)
          icon: PUSH_ICON,
          badge: PUSH_BADGE,
          vibrate: [420, 180, 420, 180, 420],
          data: { callId, conversationId: data.conversationId || null, context, deepLink },
        })
        // Auto-close after the ring window (missed call → popup goes away).
        setTimeout(() => {
          self.registration
            .getNotifications({ tag: 'ucxp-call' })
            .then((list) => {
              for (const n of list) {
                if (n.data && n.data.callId === callId) n.close()
              }
            })
            .catch(() => {})
        }, ringSeconds * 1000)
      })(),
    )
    return
  }

  // ── NEW MESSAGE — metadata-only popup ──
  const senderName =
    typeof data.senderName === 'string' && data.senderName ? data.senderName : 'UNKNOWN'
  const where =
    typeof data.conversationName === 'string' && data.conversationName
      ? ` · ${data.conversationName}`
      : ''
  const isMedia = data.messageKind === 'IMAGE' || data.messageKind === 'FILE'
  event.waitUntil(
    (async () => {
      if (await hasFocusedClient(context)) return // in-app banner + sound already fired
      await self.registration.showNotification(`${senderName}${where}`, {
        body: isMedia
          ? 'ENCRYPTED ATTACHMENT — TAP TO OPEN UCXP'
          : 'ENCRYPTED MESSAGE — TAP TO READ',
        tag: `msg-${data.conversationId || 'general'}`,
        renotify: !IS_FIREFOX,
        icon: PUSH_ICON,
        badge: PUSH_BADGE,
        data: { conversationId: data.conversationId || null, context, deepLink },
      })
      // Auto-expire so a burst never piles up (8s, same policy as page).
      setTimeout(() => {
        self.registration
          .getNotifications({ tag: `msg-${data.conversationId || 'general'}` })
          .then((list) => {
            for (const n of list) n.close()
          })
          .catch(() => {})
      }, 8000)
    })(),
  )
})

self.addEventListener('notificationclick', (event) => {
  const data = (event.notification && event.notification.data) || {}
  event.notification.close()
  event.waitUntil(broadcastOpen(data.conversationId, data.context, data.deepLink))
})

// ── SUBSCRIPTION ROTATION — self-healing subscriptions ──────
// Push services rotate endpoints (FCM/mozilla autopush refresh or
// expire them every few weeks). Without this handler a rotated
// subscription silently dies — notifications stop forever until the
// user manually re-enables. The SW re-subscribes ITSELF (the push
// manager lives here) and POSTs the fresh subscription to
// /api/push/subscribe — same-origin fetch carries the session cookie,
// which the API accepts as auth. Live pages are also notified so the
// app layer refreshes its bookkeeping.
function b64ToUint8(base64String) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4)
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/')
  const raw = atob(base64)
  const output = new Uint8Array(raw.length)
  for (let i = 0; i < raw.length; i++) output[i] = raw.charCodeAt(i)
  return output
}

self.addEventListener('pushsubscriptionchange', (event) => {
  event.waitUntil(
    (async () => {
      try {
        const cfgRes = await fetch('/api/push/config', { cache: 'no-store' })
        if (!cfgRes.ok && cfgRes.status !== 204) return
        const cfg = await cfgRes.json().catch(() => null)
        if (!cfg || !cfg.publicKey) return

        const sub = await self.registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: b64ToUint8(cfg.publicKey),
        })
        const json = sub.toJSON()
        if (!json.endpoint || !json.keys || !json.keys.p256dh || !json.keys.auth) return

        await fetch('/api/push/subscribe', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ endpoint: json.endpoint, keys: json.keys }),
        })

        // TEAM members authenticate via the team cookie — re-register the
        // rotation there too. Exactly one of the two POSTs matches the
        // signed-in universe (the other 401s and is swallowed); a browser
        // signed into BOTH gets both pipelines self-healed.
        try {
          await fetch('/api/team/push/subscribe', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ endpoint: json.endpoint, keys: json.keys }),
          })
        } catch {
          /* no team session — personal-only browser */
        }

        let clientList = []
        try {
          clientList = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
        } catch {
          clientList = []
        }
        for (const c of clientList) {
          try {
            c.postMessage({ type: 'ucxp:push-resubscribed' })
          } catch {
            /* dead window — ignore */
          }
        }
        console.debug('[UCXP SW] push subscription rotated + re-registered')
      } catch {
        /* cookie expired or push unavailable — the page re-subscribes on
           its next gesture via ensurePushSubscription */
      }
    })(),
  )
})
