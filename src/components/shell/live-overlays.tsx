'use client'

// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — always-on live overlay surfaces.
//
// These small pieces run for the whole signed-in session
// (toasts, in-app notification banners, glyph strips, privacy
// curtain). They live apart from shell/overlays.tsx so the big
// optional modals (QR scanners, legal docs, verifiers) load on
// demand instead of in the first bundle.
// ─────────────────────────────────────────────────────────────

import * as React from 'react'
import { AlertTriangle, BellRing, Check, Info, MessageSquare, Phone, X } from 'lucide-react'
import { useErkama } from '@/lib/store'
import { useI18n } from '@/lib/i18n'
import {
  enableNotificationsFlow,
  notificationsSupported,
  requestNotificationPermission,
  pushSupportInfo,
  setBadgeMasked,
  type PushSupportInfo,
} from '@/lib/notify'
import { Avatar } from './chrome'

const OVERLAY_CSS = `
@keyframes ucxp-qr-beam {
  0% { top: 8%; opacity: 0 }
  12% { opacity: 1 }
  88% { opacity: 1 }
  100% { top: 92%; opacity: 0 }
}
.ucxp-qr-beam {
  position: absolute;
  left: 10px;
  right: 10px;
  height: 2.5px;
  border-radius: 2px;
  background: linear-gradient(90deg, rgba(0,120,252,0), rgba(0,120,252,0.85) 18%, rgba(0,120,252,0.85) 82%, rgba(0,120,252,0));
  box-shadow: 0 0 10px rgba(0, 120, 252, 0.6);
  animation: ucxp-qr-beam 2.4s ease-in-out infinite;
}
.ucxp-qr-svg svg { width: 100%; height: 100%; display: block; }
.ucxp-glyph-strip {
  width: 5px;
  border-radius: 3px;
  background: var(--blue);
  box-shadow: 0 0 12px 2px rgba(0, 120, 252, 0.45);
  transform-origin: top;
  transform: scaleY(0.12);
  opacity: 0.25;
}
@keyframes ucxp-glyph-pulse {
  0%, 100% { transform: scaleY(0.12); opacity: 0.25 }
  12% { transform: scaleY(1); opacity: 1 }
  30% { transform: scaleY(0.12); opacity: 0.25 }
  42% { transform: scaleY(1); opacity: 1 }
  62% { transform: scaleY(0.12); opacity: 0.25 }
}
@keyframes ucxp-glyph-cylon {
  0%, 100% { transform: scaleY(0.12); opacity: 0.2 }
  10% { transform: scaleY(1); opacity: 1 }
  40% { transform: scaleY(1); opacity: 1 }
  55% { transform: scaleY(0.12); opacity: 0.2 }
}
@keyframes ucxp-glyph-heartbeat {
  0%, 100% { transform: scaleY(0.12); opacity: 0.25 }
  8% { transform: scaleY(1); opacity: 1 }
  16% { transform: scaleY(0.3); opacity: 0.4 }
  24% { transform: scaleY(1); opacity: 1 }
  45% { transform: scaleY(0.12); opacity: 0.25 }
}
@keyframes ucxp-glyph-confirm {
  0%, 100% { transform: scaleY(0.12); opacity: 0.25 }
  45% { transform: scaleY(1); opacity: 1 }
}
.ucxp-notif-banner {
  position: relative;
  z-index: 40;
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  padding: 9px 22px calc(9px + env(safe-area-inset-bottom));
  background: rgba(255, 255, 255, 0.75);
  border-top: 1px solid rgba(255, 255, 255, 0.7);
  backdrop-filter: blur(14px);
  -webkit-backdrop-filter: blur(14px);
}
/* (the old ≤1024px 80px bottom padding compensated for the floating
   tabbar — the tabbar now flows in-document above this banner, so the
   banner stays slim at every width) */
`

function Spinner({ size = 22, danger = false }: { size?: number; danger?: boolean }) {
  return (
    <span
      aria-hidden
      className="animate-spin"
      style={{
        width: size,
        height: size,
        borderRadius: 999,
        display: 'inline-block',
        flexShrink: 0,
        border: '2.5px solid rgba(24, 35, 47, 0.12)',
        borderTopColor: danger ? 'var(--red)' : 'var(--blue)',
      }}
    />
  )
}

function EnableSystemNotifications() {
  const { t } = useI18n()
  const [state, setState] = React.useState<'idle' | 'busy' | 'granted' | 'denied'>('idle')

  // Sync with reality on mount (permission may already be granted).
  React.useEffect(() => {
    if (!notificationsSupported()) setState('denied')
    else if (Notification.permission === 'granted') setState('granted')
  }, [])

  if (state === 'granted' || state === 'denied') return null

  const ask = async () => {
    setState('busy')
    const result = await requestNotificationPermission()
    setState(result === 'granted' ? 'granted' : 'denied')
  }

  // Only shown while permission === 'default' — a real user gesture,
  // the one path Firefox and Chromium both honour for prompts.
  return (
    <button
      type="button"
      className="ucxp-hud-item"
      onClick={() => void ask()}
      disabled={state === 'busy'}
      aria-label={t('notif.enableSystem')}
      style={{
        border: 0,
        font: 'inherit',
        textAlign: 'left',
        width: '100%',
        padding: 0,
        background: 'rgba(255, 255, 255, 0.95)',
      }}
    >
      <span
        aria-hidden
        style={{
          width: 44,
          height: 44,
          borderRadius: 999,
          background: 'var(--track)',
          color: 'var(--blue)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          flexShrink: 0,
        }}
      >
        <BellRing style={{ width: 20, height: 20 }} strokeWidth={1.9} />
      </span>
      <span className="ucxp-hud-main" style={{ display: 'block' }}>
        <span className="ucxp-hud-title">{t('notif.enableSystem')}</span>
        <span className="ucxp-hud-body" style={{ whiteSpace: 'normal' }}>
          {t('notif.enableHint')}
        </span>
      </span>
    </button>
  )
}

export function NotificationCenter() {
  const notifications = useErkama((s) => s.notifications)
  const openConversation = useErkama((s) => s.openConversation)
  const dismissNotification = useErkama((s) => s.dismissNotification)
  const { t } = useI18n()
  const [canAskPermission, setCanAskPermission] = React.useState(false)

  React.useEffect(() => {
    try {
      setCanAskPermission(notificationsSupported() && Notification.permission === 'default')
    } catch {
      setCanAskPermission(false)
    }
  }, [notifications.length])

  if (notifications.length === 0 && !canAskPermission) return null

  return (
    <div className="ucxp-hud" role="region" aria-label={t('notif.region')}>
      {notifications.map((n) => (
        <div key={n.id} className="ucxp-hud-item" role="alert">
          <button
            type="button"
            onClick={() => {
              if (n.conversationId) void openConversation(n.conversationId)
              dismissNotification(n.id)
            }}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 13,
              minWidth: 0,
              flex: 1,
              background: 'none',
              border: 0,
              padding: 0,
              cursor: 'pointer',
              textAlign: 'left',
              font: 'inherit',
              color: 'inherit',
            }}
            aria-label={`Open message from ${n.title}`}
          >
            <Avatar
              user={{ displayName: n.title, avatar: n.avatar, accent: n.accent }}
              size={44}
            />
            <span style={{ minWidth: 0, flex: 1, display: 'block' }}>
              <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <span className="ucxp-hud-title">{n.title}</span>
                <span aria-hidden style={{ color: 'var(--faint)', display: 'inline-flex' }}>
                  {n.kind === 'call' ? (
                    <Phone style={{ width: 13, height: 13 }} strokeWidth={2.2} />
                  ) : (
                    <MessageSquare style={{ width: 13, height: 13 }} strokeWidth={2.2} />
                  )}
                </span>
              </span>
              <span className="ucxp-hud-body" style={{ display: 'block' }}>
                {n.body}
              </span>
            </span>
          </button>
          <button
            type="button"
            className="ucxp-hud-x"
            onClick={() => dismissNotification(n.id)}
            aria-label={t('notif.dismiss')}
          >
            <X />
          </button>
        </div>
      ))}
      {canAskPermission ? <EnableSystemNotifications /> : null}
    </div>
  )
}

/* ═══════════════════════ NOTIFICATION BANNER ═══════════════════════ */

// WHY: Web Push never engaged for most sessions — the permission prompt
// fired without a real user gesture (Chrome quiet-UI auto-dismisses those,
// iOS Safari throws), and cookie-restored sessions never had a login
// gesture to piggyback on. The PushSubscription table stayed EMPTY, so
// closed tabs / locked screens got NOTHING.
//
// This banner drives the request from a REAL click (the only flow every
// engine — Chromium, Gecko, WebKit — honors), recovers from 'denied'
// states with clear guidance, and on iOS/iPadOS Safari explains the
// Add-to-Home-Screen requirement (16.4+: push only works in the
// installed PWA).
//
// States rendered (backgroundAlerts must not be OFF):
//   permission=default   → ENABLE button (gesture → prompt → subscribe)
//   permission=denied    → blocked hint (browser settings recovery)
//   iOS not-installed    → install guidance (share menu → home screen)
//   granted + capable    → renders nothing (subscription auto-managed)

const BANNER_DISMISS_KEY = 'ucxp.notif-banner-dismissed-at'
const BANNER_DISMISS_DAYS = 3

function bannerDismissed(): boolean {
  try {
    const at = Number(window.localStorage.getItem(BANNER_DISMISS_KEY) ?? '0')
    return Number.isFinite(at) && at > 0 && Date.now() - at < BANNER_DISMISS_DAYS * 86_400_000
  } catch {
    return false
  }
}

function dismissBanner(): void {
  try {
    window.localStorage.setItem(BANNER_DISMISS_KEY, String(Date.now()))
  } catch {
    /* private mode — banner just reappears next boot */
  }
}

export function NotificationBanner() {
  const { t } = useI18n()
  const phase = useErkama((s) => s.phase)
  const sessionToken = useErkama((s) => s.sessionToken)
  const backgroundAlerts = useErkama((s) => s.me?.settings.backgroundAlerts)
  const [info, setInfo] = React.useState<PushSupportInfo | null>(null)
  const [gone, setGone] = React.useState(true) // SSR-safe: hidden until measured
  const [busy, setBusy] = React.useState(false)
  const [dismissed, setDismissed] = React.useState(false)

  // Measure the real browser state after mount (never during SSR) and
  // re-measure when the tab regains focus (user may have flipped browser
  // settings or installed the PWA meanwhile).
  React.useEffect(() => {
    if (phase !== 'app') return
    const measure = () => {
      const i = pushSupportInfo()
      setInfo(i)
      setGone(false)
      setDismissed(bannerDismissed())
    }
    measure()
    window.addEventListener('focus', measure)
    return () => window.removeEventListener('focus', measure)
  }, [phase])

  const enable = React.useCallback(async () => {
    setBusy(true)
    try {
      const after = await enableNotificationsFlow(sessionToken)
      setInfo(after)
      if (after.permission === 'granted' || after.iosNeedsInstall === false) {
        // granted → subscription is live; nothing else to show.
        if (after.permission === 'granted') dismissBanner()
      }
      // 'denied' stays visible as the recovery hint.
    } finally {
      setBusy(false)
    }
  }, [sessionToken])

  if (phase !== 'app' || gone || dismissed) return null
  if (backgroundAlerts === false) return null
  if (!info) return null

  const later = () => {
    dismissBanner()
    setDismissed(true)
  }

  const text = (value: string): React.ReactNode => (
    <p
      style={{
        fontSize: 12.5,
        lineHeight: 1.45,
        color: 'var(--muted)',
        margin: 0,
        minWidth: 0,
      }}
    >
      {value}
    </p>
  )

  const laterBtn = (label: string): React.ReactNode => (
    <button
      type="button"
      className="ucxp-chip"
      style={{ border: '1px solid rgba(24, 35, 47, 0.1)', background: '#fff', flexShrink: 0 }}
      onClick={later}
    >
      {label}
    </button>
  )

  // iOS/iPadOS Safari without the installed PWA — push is impossible in a
  // plain tab, so the honest guidance is Add to Home Screen.
  if (info.iosNeedsInstall) {
    return (
      <div className="ucxp-notif-banner" role="region" aria-label={t('notif.region')}>
        <style>{OVERLAY_CSS}</style>
        <span
          aria-hidden
          style={{
            width: 30,
            height: 30,
            borderRadius: 999,
            background: 'var(--track)',
            color: 'var(--blue)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            flexShrink: 0,
          }}
        >
          <BellRing style={{ width: 15, height: 15 }} strokeWidth={2} />
        </span>
        <div style={{ flex: 1, minWidth: 0 }}>{text(t('notif.bannerIos'))}</div>
        {laterBtn(t('notif.later'))}
      </div>
    )
  }

  if (info.permission === 'default' && info.pushCapable) {
    return (
      <div className="ucxp-notif-banner" role="region" aria-label={t('notif.region')}>
        <style>{OVERLAY_CSS}</style>
        <span
          aria-hidden
          style={{
            width: 30,
            height: 30,
            borderRadius: 999,
            background: 'var(--track)',
            color: 'var(--blue)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            flexShrink: 0,
          }}
        >
          <BellRing style={{ width: 15, height: 15 }} strokeWidth={2} />
        </span>
        <div style={{ flex: 1, minWidth: 0 }}>{text(t('notif.bannerDefault'))}</div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
          <button
            type="button"
            className="ucxp-chip"
            style={{
              background: 'var(--blue)',
              color: '#fff',
              fontWeight: 600,
              display: 'inline-flex',
              alignItems: 'center',
              gap: 7,
            }}
            disabled={busy}
            onClick={() => void enable()}
          >
            {busy ? <Spinner size={12} /> : null}
            {busy ? t('notif.enabling') : t('notif.enable')}
          </button>
          {laterBtn(t('notif.later'))}
        </div>
      </div>
    )
  }

  if (info.permission === 'denied') {
    return (
      <div className="ucxp-notif-banner" role="region" aria-label={t('notif.region')}>
        <style>{OVERLAY_CSS}</style>
        <span
          aria-hidden
          style={{
            width: 30,
            height: 30,
            borderRadius: 999,
            background: 'rgba(228, 72, 84, 0.1)',
            color: 'var(--red)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            flexShrink: 0,
          }}
        >
          <BellRing style={{ width: 15, height: 15 }} strokeWidth={2} />
        </span>
        <div style={{ flex: 1, minWidth: 0 }}>{text(t('notif.bannerDenied'))}</div>
        {laterBtn(t('notif.later'))}
      </div>
    )
  }

  return null // granted + capable — the engine manages everything
}

/* ═══════════════════════ TOASTS ═══════════════════════ */

export function ErToasts() {
  const toasts = useErkama((s) => s.toasts)
  const dismissToast = useErkama((s) => s.dismissToast)

  // AUDIT C4-F12: errors must interrupt (assertive), not whisper (polite);
  // ok/info stay polite. The stack keeps its click-to-dismiss behavior.
  // Auto-dismiss (4.2 s) is owned by the store's pushToast action.
  const hasError = toasts.some((x) => x.kind === 'error')

  return (
    <div className="ucxp-toasts" role="status" aria-live={hasError ? 'assertive' : 'polite'}>
      {toasts.map((x) => (
        <button
          key={x.id}
          type="button"
          className={`ucxp-toast ${x.kind === 'ok' ? 'is-ok' : x.kind === 'error' ? 'is-error' : ''}`}
          onClick={() => dismissToast(x.id)}
          aria-label={'Dismiss: ' + x.text}
          style={{ border: 0, font: 'inherit', cursor: 'pointer' }}
        >
          {x.kind === 'ok' ? (
            <Check strokeWidth={2.4} />
          ) : x.kind === 'error' ? (
            <AlertTriangle strokeWidth={2.2} />
          ) : (
            <Info strokeWidth={2.2} />
          )}
          <span>{x.text}</span>
        </button>
      ))}
    </div>
  )
}

/* ═══════════════════════ GLYPH OVERLAY ═══════════════════════ */

// Glyph Interface overlay (web simulation): edge LED strips on the
// right side, driven by the store's transient glyph state. Purely
// visual, non-blocking.

const GLYPH_HEIGHTS = [120, 180, 90, 220, 90, 140]

/** Stagger (ms) between strips per pattern. */
const GLYPH_STAGGER: Record<string, number> = {
  pulse: 90,
  cylon: 120,
  heartbeat: 60,
  confirm: 90,
}

/** Duration / iteration per pattern (confirm = three quick pulses). */
const GLYPH_DURATION: Record<string, string> = {
  pulse: '1.4s',
  cylon: '1.6s',
  heartbeat: '1.5s',
  confirm: '0.55s',
}
const GLYPH_ITERATIONS: Record<string, string> = {
  pulse: '2',
  cylon: 'infinite',
  heartbeat: 'infinite',
  confirm: '3',
}

export function GlyphOverlay() {
  const glyph = useErkama((s) => s.glyph)
  if (!glyph) return null

  const { pattern, ts } = glyph

  return (
    <div
      key={`${pattern}-${ts}`}
      className="pointer-events-none fixed inset-0"
      style={{ zIndex: 80 }}
      aria-hidden
    >
      <style>{OVERLAY_CSS}</style>

      {/* subtle radial glow behind the strip cluster */}
      <div
        className="absolute right-0 top-1/2 -translate-y-1/2"
        style={{
          width: 240,
          height: 420,
          opacity: 0.1,
          background:
            'radial-gradient(ellipse at right center, rgba(0, 120, 252, 0.55), transparent 65%)',
        }}
      />

      <div className="absolute right-5 top-1/2 flex -translate-y-1/2 flex-col items-end gap-1.5">
        {/* pattern label — vertical micro-type */}
        <span
          style={{
            paddingBottom: 4,
            fontSize: 8,
            fontWeight: 700,
            letterSpacing: '0.2em',
            color: 'var(--faint)',
            writingMode: 'vertical-rl',
          }}
        >
          {'[GLYPH::' + pattern.toUpperCase() + ']'}
        </span>

        {GLYPH_HEIGHTS.map((h, i) => (
          <div
            key={i}
            className={`ucxp-glyph-strip ${i >= 3 ? 'hidden sm:block' : ''}`}
            style={{
              height: h,
              animationName: `ucxp-glyph-${pattern}`,
              animationDuration: GLYPH_DURATION[pattern],
              animationIterationCount: GLYPH_ITERATIONS[pattern],
              animationTimingFunction: 'ease-in-out',
              animationDelay: `${i * GLYPH_STAGGER[pattern]}ms`,
            }}
          />
        ))}
      </div>
    </div>
  )
}

/* ═══════════════════════ SCREEN SHIELD ═══════════════════════ */

// • Privacy curtain: instantly blurs the entire chat interface when
//   the tab/window loses focus (blur / visibilitychange) so
//   shoulder-surfers and app switchers see nothing.
// • Screenshot deterrence: detects screenshot keyboard shortcuts
//   (PrintScreen, Cmd+Shift+3/4/5/6, Win+Shift+S, Ctrl+P), blanks the
//   viewport for a beat, attempts to clear the clipboard, and logs a
//   real-time capture alert into the chat (local system event).
// • Toggle: settings.privacyCurtain (default ON — privacy-first).
// BUGFIX (investor report): the veil must NEVER lift while the tab
// is still unfocused. Previously a hotkey strike's 900ms timer could
// clear the veil mid-blur, making the shield look like it "switches
// off immediately". The veil now persists until focus is restored.
// Extra layer: the document title is masked while veiled so the
// browser tab strip / taskbar preview leaks nothing.
// Honest note: web pages cannot observe the actual OS screenshot
// action — we detect keyboard shortcuts + focus loss and react
// instantly; OS-level captures outside these paths are outside a
// browser's security model.

const SHIELD_BLUR_MS = 900 // how long the strike banner stays after a hotkey strike
const SHIELD_MASKED_TITLE = '●●●●●● — UCXP'

export function ScreenShield() {
  const [veiled, setVeiled] = React.useState(false)
  const [strike, setStrike] = React.useState(false)
  const enabled = useErkama((s) => s.me?.settings.privacyCurtain !== false)
  const logLocalSystemEvent = useErkama((s) => s.logLocalSystemEvent)
  const { t } = useI18n()
  const timers = React.useRef<ReturnType<typeof setTimeout>[]>([])
  /** True while the window is unfocused — the veil may never lift in this state. */
  const unfocusedRef = React.useRef(false)
  const titleRef = React.useRef<string>('') // kept for API compat (title now owned by notify.ts)

  /** Lift the veil ONLY if the window currently has focus. */
  const liftIfFocused = React.useCallback(() => {
    if (!unfocusedRef.current) setVeiled(false)
  }, [])

  React.useEffect(() => {
    if (!enabled) {
      unfocusedRef.current = false
      // Async reset — avoids a synchronous cascading render in the effect body.
      const tm = setTimeout(() => setVeiled(false), 0)
      timers.current.push(tm)
      return
    }

    // ── Curtain: tab/window focus loss ──
    const onVisibility = () => {
      unfocusedRef.current = document.hidden
      if (document.hidden) setVeiled(true)
      else liftIfFocused()
    }
    const onBlur = () => {
      unfocusedRef.current = true
      setVeiled(true)
    }
    const onFocus = () => {
      unfocusedRef.current = false
      liftIfFocused()
    }

    // ── Screenshot hotkey deterrence ──
    const onKey = (e: KeyboardEvent) => {
      const k = e.key
      const platform = (navigator.platform || '').toLowerCase()
      const isMac =
        platform.includes('mac') || platform.includes('iphone') || platform.includes('ipad')
      const isPrintScreen = k === 'PrintScreen' || e.code === 'PrintScreen' || e.keyCode === 44
      const isMacShot = isMac && e.metaKey && e.shiftKey && ['3', '4', '5', '6'].includes(k)
      const isWinSnip =
        !isMac && e.shiftKey && (e.metaKey || k === 'S') && (k === 'S' || k === 's') && !e.ctrlKey
      const isCtrlP = e.ctrlKey && (k === 'p' || k === 'P')
      if (!isPrintScreen && !isMacShot && !isWinSnip && !isCtrlP) return

      e.preventDefault()
      setVeiled(true)
      setStrike(true)
      // NOTE: the strike banner is timed, and the veil lifts with it ONLY
      // when the window is focused — if the tab is unfocused, the focus
      // handlers keep the veil up (this was the "switches off instantly"
      // regression: an old timed lift could clear mid-unfocus).
      const tm = setTimeout(() => {
        setStrike(false)
        // Lift the veil too — but ONLY if the window has focus. If the tab
        // is unfocused, the curtain stays (focus handlers own it then).
        liftIfFocused()
      }, SHIELD_BLUR_MS + 400)
      timers.current.push(tm)
      // Try to wipe whatever the OS may have just staged.
      try {
        void navigator.clipboard?.writeText('').catch(() => {})
      } catch {
        /* clipboard guard */
      }
      const stamp = new Date().toLocaleTimeString()
      logLocalSystemEvent(`SCREEN CAPTURE ATTEMPT DETECTED — ${stamp}`)
    }

    // ── Title masking while veiled (tab strip / taskbar privacy) ──
    // SINGLE SOURCE OF TRUTH: the unread-badge module (notify.ts) owns
    // document.title; the shield only toggles the mask flag there. Writing
    // document.title directly from here used to FIGHT the badge writer —
    // an incoming message un-veiled the mask, and the stale one-shot ref
    // froze a pre-badge title after lifting.
    setBadgeMasked(veiled, SHIELD_MASKED_TITLE)

    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('blur', onBlur)
    window.addEventListener('focus', onFocus)
    window.addEventListener('keydown', onKey, { capture: true })

    return () => {
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('blur', onBlur)
      window.removeEventListener('focus', onFocus)
      window.removeEventListener('keydown', onKey, true as unknown as EventListenerOptions)
      for (const tm of timers.current) clearTimeout(tm)
      // Unmount (logout/phase change): lift the mask — the badge module
      // re-applies the current unread title on its next write.
      setBadgeMasked(false)
    }
  }, [enabled, liftIfFocused, logLocalSystemEvent, veiled])

  if (!enabled) return null

  return (
    <>
      {veiled ? (
        <div className="ucxp-curtain" style={{ pointerEvents: 'none' }} aria-hidden>
          <div className="ucxp-curtain-word">ucxp</div>
          <p style={{ fontSize: 14.5, color: 'var(--muted)', margin: 0, textAlign: 'center' }}>
            {t('shield.hint')}
          </p>
        </div>
      ) : null}
      {strike ? (
        <div
          style={{
            position: 'fixed',
            left: 0,
            right: 0,
            top: 0,
            zIndex: 201,
            display: 'flex',
            justifyContent: 'center',
            paddingTop: 'calc(env(safe-area-inset-top) + 12px)',
            pointerEvents: 'none',
          }}
        >
          <div
            role="alert"
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 10,
              padding: '10px 18px',
              borderRadius: 999,
              background: 'rgba(214, 60, 72, 0.96)',
              color: '#fff',
              boxShadow: '0 16px 44px rgba(228, 72, 84, 0.45)',
              fontSize: 13,
              fontWeight: 700,
              letterSpacing: '0.06em',
            }}
          >
            <span
              className="animate-pulse"
              aria-hidden
              style={{ width: 8, height: 8, borderRadius: 999, background: '#fff' }}
            />
            {t('shield.captureLogged')}
          </div>
        </div>
      ) : null}
    </>
  )
}

