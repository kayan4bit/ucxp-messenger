// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — cross-browser notification engine.
// Works on Chromium (desktop + Android) and Gecko/Firefox (desktop
// + Android), degrades gracefully where the Web Notifications API
// is missing (iOS Safari): the in-app heads-up banners, Web Audio
// alert and haptics always remain the baseline layer.
//
// Layers:
//   1. Tab title unread badge "(3) UCXP" — every browser.
//   2. Favicon badge dot — desktop tabs (canvas-drawn, zero assets).
//   3. System notifications — tagged per conversation so repeats
//      REPLACE instead of stacking (Firefox + Chromium friendly),
//      silent (our own Web Audio sound plays, avoiding double-alert).
//   4. APK shell (Android WebView) — message-class alerts route to
//      the native notification layer via native-bridge.ts.
// ─────────────────────────────────────────────────────────────

import { isNativeShell, nativeNotification } from '@/lib/native-bridge'

// Title layer — SINGLE SOURCE OF TRUTH for document.title. Both the
// unread badge (here) and the Screen-Shield privacy mask (overlays.tsx)
// used to write document.title independently and fought each other: an
// incoming message un-veiled the masked title, and the shield's stale
// one-shot ref froze a pre-badge title after lifting. Now the shield
// only toggles `badgeMasked` here; every write goes through titleFor().
const BASE_TITLE_FALLBACK = 'UCXP MESSENGER'
/** The pre-badge base title — captured once from the SSR-rendered
 *  document.title (the branded “UCXP MESSENGER BY KAYAN ERKAMA…” string)
 *  so clearUnreadBadge() restores what the page actually shipped with. */
let baseTitle: string | null = null
let badgeMasked = false
let maskedTitle = ''

function resolveBaseTitle(): string {
  if (baseTitle === null) {
    const t = typeof document !== 'undefined' ? document.title : ''
    baseTitle = t && !/^\(\d+\)/.test(t) ? t : BASE_TITLE_FALLBACK
  }
  return baseTitle
}

/** Screen-Shield hand-off: while masked, the tab title shows the
 *  shield's neutral mask; unmasking re-applies the CURRENT badge title. */
export function setBadgeMasked(masked: boolean, maskTitle = '●●●●●●'): void {
  badgeMasked = masked
  maskedTitle = maskTitle
  if (typeof document === 'undefined') return
  try {
    document.title = masked ? maskedTitle : titleFor(lastBadgeCount < 0 ? 0 : lastBadgeCount)
  } catch {
    /* ignore */
  }
}

let cachedIcon: string | null = null
let cachedFavicon: string | null = null

/**
 * Gecko/Firefox detection (SSR-safe). Firefox ignores several Chromium
 * notification options — `silent` (its own OS sound ALWAYS plays, so the
 * app must not double up with its Web Audio alert), `renotify`,
 * `requireInteraction` and `vibrate` on desktop — and never fires
 * `pushsubscriptionchange`. Every layer branches on this.
 */
export function isFirefox(): boolean {
  if (typeof navigator === 'undefined') return false
  return /firefox|seamonkey\//i.test(navigator.userAgent)
}

/** Feature detection — true wherever the Web Notifications API exists. */
export function notificationsSupported(): boolean {
  return typeof window !== 'undefined' && 'Notification' in window
}

export type NotifPermission = 'granted' | 'denied' | 'default' | 'unsupported'

export function notificationPermission(): NotifPermission {
  if (!notificationsSupported()) return 'unsupported'
  return Notification.permission as NotifPermission
}

/** Ask for desktop-notification permission (call on a user gesture). */
export async function requestNotificationPermission(): Promise<NotifPermission> {
  if (!notificationsSupported()) return 'unsupported'
  if (Notification.permission === 'granted') return 'granted'
  try {
    return (await Notification.requestPermission()) as NotifPermission
  } catch {
    return Notification.permission as NotifPermission
  }
}

// ── Push support diagnostics + user-gesture enable flow ─────
//
// WHY THIS EXISTS: Web Push silently never engaged for most users —
// the permission prompt was fired without a user gesture (Chrome's
// quiet UI auto-dismisses those, iOS Safari throws outright), and a
// cookie-restored session never had a login gesture to piggyback on.
// Result: PushSubscription table stayed EMPTY and no notification ever
// fired. The banner drives the request from a REAL click, which is the
// only flow every engine (Chromium, Gecko, WebKit) reliably honors.

export interface PushSupportInfo {
  permission: NotifPermission
  /** This browser can actually subscribe to Web Push (SW + PushManager + secure context). */
  pushCapable: boolean
  /** iOS/iPadOS Safari: push works ONLY inside the installed home-screen PWA (16.4+). */
  iosNeedsInstall: boolean
  secure: boolean
}

export function pushSupportInfo(): PushSupportInfo {
  if (typeof window === 'undefined') {
    return { permission: 'unsupported', pushCapable: false, iosNeedsInstall: false, secure: false }
  }
  const secure = window.isSecureContext
  const permission = notificationPermission()
  const hasSW = 'serviceWorker' in navigator
  const hasPush = 'PushManager' in window
  let ios = false
  let standalone = false
  try {
    const ua = navigator.userAgent
    // iPadOS 13+ masquerades as desktop Mac Safari — the touch-end sniff
    // catches it without false-positives on real Macs.
    ios = /iPad|iPhone|iPod/.test(ua) || (ua.includes('Mac') && 'ontouchend' in document)
    standalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      (navigator as unknown as { standalone?: boolean }).standalone === true
  } catch {
    /* decorative detection — never throw */
  }
  return {
    permission,
    pushCapable: hasSW && hasPush && secure,
    iosNeedsInstall: ios && !standalone,
    secure,
  }
}

/**
 * THE enable flow — call from a click handler (button in the banner /
 * settings). Requests permission (browser shows ITS OWN dialog) and,
 * once granted, immediately subscribes this browser to Web Push in the
 * same gesture. Returns the post-flow state so the UI can adapt.
 */
export async function enableNotificationsFlow(token: string | null): Promise<PushSupportInfo> {
  const before = pushSupportInfo()
  if (before.permission === 'default') await requestNotificationPermission()
  const after = pushSupportInfo()
  if (after.permission === 'granted') {
    await ensurePushSubscription(token)
  }
  return after
}

/** Draw the UCXP glyph as a data-URL icon (cached). */
function notificationIcon(): string | null {
  if (cachedIcon) return cachedIcon
  try {
    const c = document.createElement('canvas')
    c.width = 96
    c.height = 96
    const x = c.getContext('2d')
    if (!x) return null
    x.fillStyle = '#000000'
    x.fillRect(0, 0, 96, 96)
    // "E" glyph columns/rows in UCXP dot style.
    x.fillStyle = '#EFEFEF'
    const cells: Array<[number, number]> = []
    for (let col = 0; col < 7; col++) {
      for (let row = 0; row < 7; row++) {
        const on = col === 0 || row === 0 || row === 3 || row === 6
        if (on) cells.push([col, row])
      }
    }
    for (const [col, row] of cells) x.fillRect(12 + col * 10, 12 + row * 10, 8, 8)
    // accent dot
    x.fillStyle = '#D71921'
    x.fillRect(12 + 6 * 10, 12 + 6 * 10, 8, 8)
    cachedIcon = c.toDataURL('image/png')
    return cachedIcon
  } catch {
    return null
  }
}

// ── Layer 1: title badge ─────────────────────────────────────

function titleFor(count: number): string {
  const base = resolveBaseTitle()
  return count > 0 ? `(${count > 99 ? '99+' : count}) ${base}` : base
}

// ── Layer 2: favicon badge ───────────────────────────────────

function currentFaviconLink(): HTMLLinkElement | null {
  try {
    return document.querySelector<HTMLLinkElement>('link[rel="icon"]')
  } catch {
    return null
  }
}

function faviconHref(): string | null {
  if (cachedFavicon) return cachedFavicon
  const link = currentFaviconLink()
  if (!link) return null
  cachedFavicon = link.href
  return cachedFavicon
}

async function drawBadgeFavicon(count: number): Promise<void> {
  const link = currentFaviconLink()
  const href = faviconHref()
  if (!link || !href) return
  try {
    const img = new Image()
    img.src = href
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve()
      img.onerror = () => reject(new Error('favicon load failed'))
      // Safety net — never hang the badge update.
      setTimeout(() => reject(new Error('favicon load timeout')), 1200)
    })
    const c = document.createElement('canvas')
    c.width = 64
    c.height = 64
    const x = c.getContext('2d')
    if (!x) return
    x.drawImage(img, 0, 0, 64, 64)
    if (count > 0) {
      // red bubble, bottom-right — UCXP accent
      x.beginPath()
      x.arc(50, 50, 14, 0, Math.PI * 2)
      x.fillStyle = '#D71921'
      x.fill()
      x.lineWidth = 3
      x.strokeStyle = '#000000'
      x.stroke()
      const label = count > 9 ? '9+' : String(count)
      x.fillStyle = '#FFFFFF'
      x.font = 'bold 14px system-ui, sans-serif'
      x.textAlign = 'center'
      x.textBaseline = 'middle'
      x.fillText(label, 50, 51)
    }
    const url = c.toDataURL('image/png')
    // BUGFIX (independent audit): NEVER replaceChild the <link rel="icon">
    // node — it is React-managed (Next metadata swaps it on transitions).
    // Replacing it left React calling removeChild on a parent whose child
    // was the clone → "Cannot read properties of null (reading 'removeChild')"
    // tree teardown on every phase transition. Mutating the SAME node's
    // href keeps the node identity intact (React never loses its child).
    link.href = url
  } catch {
    /* favicon badge is decorative — ignore all failures */
  }
}

let lastBadgeCount = -1

/**
 * Refresh BOTH badge layers from the current unread total.
 * Cheap + idempotent; call after any unread change.
 */
export function refreshUnreadBadge(count: number): void {
  if (typeof document === 'undefined') return
  const n = Math.max(0, Math.floor(count))
  if (n === lastBadgeCount && !badgeMasked) return
  lastBadgeCount = n
  try {
    // While the Screen-Shield is veiled the badge NEVER writes the title
    // (the mask stays up even when a message lands). It still updates the
    // favicon count, which is reapplied on unmask via titleFor().
    if (!badgeMasked) document.title = titleFor(n)
  } catch {
    /* ignore */
  }
  void drawBadgeFavicon(n)
}

/** Reset the badge to zero (logout / wipe). */
export function clearUnreadBadge(): void {
  refreshUnreadBadge(0)
}

// ── Layer 3: system notifications ────────────────────────────

export interface DesktopNotificationInput {
  title: string
  body: string
  /** Per-conversation identity — a new message in the same thread
   *  replaces the old system notification instead of stacking. */
  tag?: string
  onClick?: () => void
}

/**
 * Fire a system notification when permitted. Chromium: silent (the app's
 * own Web Audio alert plays — avoids double-alerting). Firefox: `silent`
 * is IGNORED and Gecko plays its own OS alert sound, so the option is
 * simply omitted there; the store suppresses the Web Audio sound for
 * Gecko to keep a single alert.
 * Returns true when the notification was actually shown.
 */
export function showDesktopNotification(input: DesktopNotificationInput): boolean {
  if (!notificationsSupported()) return false
  if (Notification.permission !== 'granted') return false
  try {
    const n = new Notification(input.title, {
      body: input.body,
      tag: input.tag,
      icon: notificationIcon() ?? undefined,
      silent: !isFirefox(),
    })
    if (input.onClick) {
      n.onclick = () => {
        try {
          window.focus()
        } catch {
          /* ignore */
        }
        input.onClick?.()
        n.close()
      }
    }
    // Auto-expire so notifications never pile up on Firefox's long-lived list.
    setTimeout(() => {
      try {
        n.close()
      } catch {
        /* already gone */
      }
    }, 8000)
    return true
  } catch {
    return false
  }
}

// ── Layer 4: WEB PUSH (lock-screen / closed-tab popups) ─────

/** b64url → Uint8Array for the push applicationServerKey. */
function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4)
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/')
  const raw = atob(base64)
  const output = new Uint8Array(raw.length)
  for (let i = 0; i < raw.length; i++) output[i] = raw.charCodeAt(i)
  return output
}

/** Uint8Array/Buffer → url-base64 (used to compare the subscription's
 *  applicationServerKey against the server's current public key so a
 *  VAPID rotation forces a fresh subscription — audit C5-F2 support). */
function bufferToUrlBase64(bytes: Uint8Array): string {
  let binary = ''
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i])
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

async function getSwRegistration(): Promise<ServiceWorkerRegistration | null> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return null
  try {
    return await navigator.serviceWorker.register('/sw.js', { scope: '/' })
  } catch {
    return null
  }
}

const PUSH_LS_KEY = 'ucxp.push.endpoint'
let pushInFlight: Promise<boolean> | null = null

/**
 * Subscribe this browser to Web Push (requires granted permission + a user
 * gesture at least once per browser). Idempotent per session; the server
 * upserts the subscription. Best-effort — every failure degrades to the
 * page-context notification layer without breaking auth flows.
 * `token` is the session token so the API can bind the subscription.
 */
export async function ensurePushSubscription(token: string | null): Promise<boolean> {
  if (!token) return false
  if (typeof window === 'undefined') return false
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) return false
  if (!notificationsSupported() || Notification.permission !== 'granted') return false
  // localhost/dev without https has no push service — fail silently.
  if (!window.isSecureContext) return false
  if (pushInFlight) {
    // A retry while an attempt is already airborne must still WAIT for its
    // outcome — the login-gesture path fires this before permission has
    // landed, and the post-prompt retry (enableNotificationsFlow) needs the
    // final truth, not a stale "already running" answer.
    return pushInFlight
  }

  pushInFlight = (async () => {
    try {
      const reg = await getSwRegistration()
      if (!reg || !reg.pushManager) return false

      // Already subscribed AND persisted? Skip re-subscribing on every boot.
      const existing = await reg.pushManager.getSubscription()

      const res = await fetch('/api/push/config', { headers: { Authorization: `Bearer ${token}` } })
      if (!res.ok && res.status !== 204) return false
      const cfg = (await res.json().catch(() => null)) as { publicKey?: string | null } | null
      if (!cfg?.publicKey) return false

      // If the server ROTATED its VAPID key, an existing subscription is
      // bound to the old public key — the push service rejects every send
      // with 403. Detect the mismatch and force a fresh subscription.
      const existingKey = (
        existing?.options as { applicationServerKey?: ArrayBuffer | ArrayBufferView | null } | undefined
      )?.applicationServerKey
      let keyMatches = true
      if (existingKey) {
        try {
          const ab =
            existingKey instanceof ArrayBuffer
              ? existingKey
              : existingKey.buffer.slice(
                  existingKey.byteOffset,
                  existingKey.byteOffset + existingKey.byteLength,
                )
          keyMatches = bufferToUrlBase64(new Uint8Array(ab)) === cfg.publicKey
        } catch {
          keyMatches = true
        }
      }

      try {
        if (existing && keyMatches && localStorage.getItem(PUSH_LS_KEY) === existing.endpoint) return true
      } catch {
        /* private mode — fall through and (re)subscribe */
      }

      // Stale subscription bound to a DIFFERENT server key? Drop it so the
      // browser issues a new one against the current applicationServerKey.
      if (existing && !keyMatches) {
        try {
          await existing.unsubscribe()
          console.debug('[UCXP NOTIFY] re-subscribing — server VAPID key rotated')
        } catch {
          /* fall through — subscribe below may still work */
        }
      }

      const sub =
        (existing && keyMatches ? existing : null) ??
        (await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(cfg.publicKey) as BufferSource,
        }))
      const json = sub.toJSON() as { endpoint?: string; keys?: { p256dh?: string; auth?: string } }
      if (!json.endpoint || !json.keys?.p256dh || !json.keys?.auth) return false

      const up = await fetch('/api/push/subscribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ endpoint: json.endpoint, keys: json.keys }),
      })
      if (!up.ok) return false
      try {
        localStorage.setItem(PUSH_LS_KEY, json.endpoint)
      } catch {
        /* private mode — subscription still live for this session */
      }
      console.debug('[UCXP NOTIFY] web push subscribed')
      return true
    } catch {
      return false
    } finally {
      // Allow a later retry (e.g. after permission finally granted).
      setTimeout(() => {
        pushInFlight = null
      }, 30_000)
    }
  })()
  return pushInFlight
}

/** Best-effort unsubscribe (logout housekeeping). */
export async function removePushSubscription(token: string | null): Promise<void> {
  if (!token) return
  try {
    const reg = await navigator.serviceWorker?.getRegistration('/')
    const sub = await reg?.pushManager?.getSubscription()
    if (sub) {
      await fetch('/api/push/subscribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ endpoint: sub.endpoint }),
      })
      await sub.unsubscribe().catch(() => {})
    }
    localStorage.removeItem(PUSH_LS_KEY)
  } catch {
    /* best-effort */
  }
}

// ── TEAM WEB PUSH (the `username@team` workspace universe) ──
//
// Team members authenticate via the TEAM cookie (ucxp_team_session), so
// their subscription POST carries no bearer token — same-origin fetch
// with credentials is the auth. The browser's push subscription itself
// is shared with the personal pipeline (same SW, same endpoint); the
// server keeps two rows (PushSubscription / TeamPushSubscription) and the
// payload's `context` routes each notification to the right universe.

const TEAM_PUSH_LS_KEY = 'ucxp.team.push.endpoint'
let teamPushInFlight: Promise<boolean> | null = null

/**
 * Subscribe this browser's push subscription to the signed-in TEAM
 * member (cookie auth — no token). Mirrors ensurePushSubscription:
 * permission + secure-context guarded, idempotent, VAPID-rotation aware
 * (re-subscribes when the server key changed), deduped in-flight.
 */
export async function ensureTeamPushSubscription(): Promise<boolean> {
  if (typeof window === 'undefined') return false
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) return false
  if (!notificationsSupported() || Notification.permission !== 'granted') return false
  // localhost/dev without https has no push service — fail silently.
  if (!window.isSecureContext) return false
  if (teamPushInFlight) return teamPushInFlight

  teamPushInFlight = (async () => {
    try {
      const reg = await getSwRegistration()
      if (!reg || !reg.pushManager) return false

      const existing = await reg.pushManager.getSubscription()

      // Public key (VAPID) — same server, same key as the personal pipe.
      const res = await fetch('/api/push/config', { cache: 'no-store' })
      if (!res.ok && res.status !== 204) return false
      const cfg = (await res.json().catch(() => null)) as { publicKey?: string | null } | null
      if (!cfg?.publicKey) return false

      // VAPID rotation check — identical to the personal pipeline: an
      // existing subscription bound to a DIFFERENT server key must be
      // dropped and re-issued (every send would 403 otherwise).
      const existingKey = (
        existing?.options as { applicationServerKey?: ArrayBuffer | ArrayBufferView | null } | undefined
      )?.applicationServerKey
      let keyMatches = true
      if (existingKey) {
        try {
          const ab =
            existingKey instanceof ArrayBuffer
              ? existingKey
              : existingKey.buffer.slice(
                  existingKey.byteOffset,
                  existingKey.byteOffset + existingKey.byteLength,
                )
          keyMatches = bufferToUrlBase64(new Uint8Array(ab)) === cfg.publicKey
        } catch {
          keyMatches = true
        }
      }

      try {
        if (existing && keyMatches && localStorage.getItem(TEAM_PUSH_LS_KEY) === existing.endpoint) {
          return true
        }
      } catch {
        /* private mode — fall through and (re)subscribe */
      }

      if (existing && !keyMatches) {
        try {
          await existing.unsubscribe()
          console.debug('[UCXP NOTIFY] team re-subscribing — server VAPID key rotated')
        } catch {
          /* fall through — subscribe below may still work */
        }
      }

      const sub =
        (existing && keyMatches ? existing : null) ??
        (await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(cfg.publicKey) as BufferSource,
        }))
      const json = sub.toJSON() as { endpoint?: string; keys?: { p256dh?: string; auth?: string } }
      if (!json.endpoint || !json.keys?.p256dh || !json.keys?.auth) return false

      // TEAM cookie auth — credentials:'same-origin' carries the team
      // session cookie; no bearer header exists for team members.
      const up = await fetch('/api/team/push/subscribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ endpoint: json.endpoint, keys: json.keys }),
      })
      if (!up.ok) return false
      try {
        localStorage.setItem(TEAM_PUSH_LS_KEY, json.endpoint)
      } catch {
        /* private mode — subscription still live for this session */
      }
      console.debug('[UCXP NOTIFY] team web push subscribed')
      return true
    } catch {
      return false
    } finally {
      setTimeout(() => {
        teamPushInFlight = null
      }, 30_000)
    }
  })()
  return teamPushInFlight
}

/** Best-effort team unsubscribe (team signout housekeeping). */
export async function removeTeamPushSubscription(): Promise<void> {
  try {
    const reg = await navigator.serviceWorker?.getRegistration('/')
    const sub = await reg?.pushManager?.getSubscription()
    if (sub) {
      await fetch('/api/team/push/subscribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ endpoint: sub.endpoint }),
      }).catch(() => undefined)
    }
    localStorage.removeItem(TEAM_PUSH_LS_KEY)
  } catch {
    /* best-effort */
  }
}

interface SystemNotificationInput {
  title: string
  body: string
  tag?: string
  /** Keep the popup on screen (incoming call) until the ring ends. */
  requireInteraction?: boolean
  /** Vibration pattern (incoming call). */
  vibrate?: number[]
  /** Auto-close delay; default 8s (ignored with requireInteraction). */
  autoCloseMs?: number
  data?: { conversationId?: string | null }
  /** APK shell: skip the native notification channel (incoming calls use
   * the dedicated full-screen call alert instead — avoids double alerts). */
  skipNative?: boolean
}

/**
 * SW-backed system notification — works while the tab is HIDDEN and is the
 * same channel Web Push uses, so click-handling (focus + open conversation)
 * behaves identically for foreground and locked-screen popups. Falls back
 * to the page-context notification where SWs are unavailable.
 */
export async function showSystemNotification(input: SystemNotificationInput): Promise<boolean> {
  // APK SHELL — the Android WebView has no Notification API and no service
  // worker, so both web paths below are dead ends there. Route message-class
  // alerts to the native layer (heads-up + real notification sound). Incoming
  // calls pass skipNative — calls.ts fires the dedicated full-screen call
  // alert (screen wake + native ring) at ring time already.
  if (!input.skipNative && isNativeShell()) {
    nativeNotification(input.title, input.body)
    return true
  }
  if (!notificationsSupported() || Notification.permission !== 'granted') return false
  const gecko = isFirefox()
  try {
    const reg = await getSwRegistration()
    if (reg) {
      await reg.showNotification(input.title, {
        body: input.body,
        tag: input.tag,
        // renotify is Chromium-only — Firefox ignores it; harmless but
        // pointless there, so it is omitted to keep the intent clear.
        ...(gecko ? {} : { renotify: true }),
        // requireInteraction is a no-op on Firefox (Gecko never implements
        // it) — the call-ring re-alert loop in sw.js covers persistence.
        requireInteraction: !gecko && input.requireInteraction === true,
        icon: '/icons/icon-192.png',
        badge: '/icons/maskable-192.png',
        vibrate: gecko ? undefined : input.vibrate,
        silent: !gecko && input.requireInteraction !== true,
        data: input.data ?? {},
      })
      const auto = input.requireInteraction ? 0 : (input.autoCloseMs ?? 8000)
      if (auto > 0 && input.tag) {
        setTimeout(() => {
          reg.getNotifications({ tag: input.tag! }).then((list) => {
            for (const n of list) n.close()
          }).catch(() => {})
        }, auto)
      }
      return true
    }
  } catch {
    /* fall through to page-context */
  }
  return showDesktopNotification({ title: input.title, body: input.body, tag: input.tag, onClick: undefined })
}

/**
 * INCOMING CALL — real lock-screen-style popup: requireInteraction keeps
 * it on screen for the whole ring window; auto-closes on missed call.
 */
export async function notifyIncomingCall(input: {
  fromName: string
  callKind: 'audio' | 'video'
  conversationName?: string | null
  ringSeconds?: number
}): Promise<void> {
  const where = input.conversationName ? ` · ${input.conversationName}` : ''
  await showSystemNotification({
    title: 'UCXP — INCOMING CALL',
    body: `${input.fromName}${where} — ${input.callKind === 'video' ? 'VIDEO CALL' : 'AUDIO CALL'}`,
    tag: 'ucxp-call',
    requireInteraction: true,
    vibrate: [420, 180, 420, 180, 420],
    data: { conversationId: null },
    autoCloseMs: Math.min(Math.max(input.ringSeconds ?? 45, 10), 120) * 1000,
    // APK shell: the dedicated full-screen call alert (nativeIncomingCall)
    // owns the ring UX — a second heads-up here would double-alert.
    skipNative: true,
  })
}

/** Tell the page a system notification was tapped → open conversation.
 *  Returns an unsubscribe function (audit 6-b #10): the previous
 *  fire-and-forget listener stacked duplicates on every effect re-run
 *  (StrictMode double-mount included) — each tap then opened the
 *  conversation N times. */
export function listenForNotifyOpen(handler: (conversationId: string | null) => void): () => void {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return () => {}
  const listener = (event: MessageEvent) => {
    const data = event.data as { type?: string; conversationId?: string | null } | null
    if (data && data.type === 'ucxp:notify-open') handler(data.conversationId ?? null)
    // The SW re-subscribed itself after a browser-side subscription
    // rotation (pushsubscriptionchange) — let the app refresh its
    // bookkeeping via the registered hook (needs the session token).
    if (data && data.type === 'ucxp:push-resubscribed') swResubscribeHook?.()
  }
  try {
    navigator.serviceWorker.addEventListener('message', listener)
    return () => {
      try {
        navigator.serviceWorker.removeEventListener('message', listener)
      } catch {
        /* SW gone — nothing to remove */
      }
    }
  } catch {
    /* SW message events unavailable — click-to-open degrades to plain focus */
    return () => {}
  }
}

type SwResubscribeHook = () => void
let swResubscribeHook: SwResubscribeHook | null = null

/** Register the hook fired when the SW reports a fresh push subscription. */
export function onSwResubscribe(hook: SwResubscribeHook): void {
  swResubscribeHook = hook
}

/**
 * The CALLER side of lock-screen ringing: after the realtime invite, ask
 * the server to Web-Push an incoming-call popup to every other member
 * (metadata only). Best-effort — a failed push never breaks the call.
 */
export async function pushCallRing(input: {
  token: string | null
  conversationId: string
  callId: string
  callKind: 'audio' | 'video'
  ringSeconds: number
}): Promise<void> {
  if (!input.token) return
  try {
    await fetch('/api/push/call-ring', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${input.token}` },
      body: JSON.stringify({
        conversationId: input.conversationId,
        callId: input.callId,
        callKind: input.callKind,
        ringSeconds: input.ringSeconds,
      }),
    })
  } catch {
    /* push is an enhancement — swallow */
  }
}
