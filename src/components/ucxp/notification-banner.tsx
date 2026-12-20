'use client'

// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — system-notification enable banner.
//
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
// ─────────────────────────────────────────────────────────────

import { useCallback, useEffect, useState } from 'react'
import { useErkama } from '@/lib/store'
import { NDotText } from '@/components/ucxp/primitives'
import {
  enableNotificationsFlow,
  pushSupportInfo,
  type PushSupportInfo,
} from '@/lib/notify'

const DISMISS_KEY = 'ucxp.notif-banner-dismissed-at'
const DISMISS_DAYS = 3

function readDismissed(): boolean {
  try {
    const at = Number(window.localStorage.getItem(DISMISS_KEY) ?? '0')
    return Number.isFinite(at) && at > 0 && Date.now() - at < DISMISS_DAYS * 86_400_000
  } catch {
    return false
  }
}

function dismiss(): void {
  try {
    window.localStorage.setItem(DISMISS_KEY, String(Date.now()))
  } catch {
    /* private mode — banner just reappears next boot */
  }
}

export default function NotificationBanner() {
  const phase = useErkama((s) => s.phase)
  const sessionToken = useErkama((s) => s.sessionToken)
  const backgroundAlerts = useErkama((s) => s.me?.settings.backgroundAlerts)
  const [info, setInfo] = useState<PushSupportInfo | null>(null)
  const [gone, setGone] = useState(true) // SSR-safe: hidden until measured
  const [busy, setBusy] = useState(false)
  const [dismissed, setDismissed] = useState(false)

  // Measure the real browser state after mount (never during SSR) and
  // re-measure when the tab regains focus (user may have flipped browser
  // settings or installed the PWA meanwhile).
  useEffect(() => {
    if (phase !== 'app') return
    const measure = () => {
      const i = pushSupportInfo()
      setInfo(i)
      setGone(false)
      setDismissed(readDismissed())
    }
    measure()
    window.addEventListener('focus', measure)
    return () => window.removeEventListener('focus', measure)
  }, [phase])

  const enable = useCallback(async () => {
    setBusy(true)
    try {
      const after = await enableNotificationsFlow(sessionToken)
      setInfo(after)
      if (after.permission === 'granted' || after.iosNeedsInstall === false) {
        // granted → subscription is live; nothing else to show.
        if (after.permission === 'granted') dismiss()
      }
      // 'denied' stays visible as the recovery hint.
    } finally {
      setBusy(false)
    }
  }, [sessionToken])

  if (phase !== 'app' || gone || dismissed) return null
  if (backgroundAlerts === false) return null
  if (!info) return null

  // iOS/iPadOS Safari without the installed PWA — push is impossible in a
  // plain tab, so the honest guidance is Add to Home Screen.
  if (info.iosNeedsInstall) {
    return (
      <div className="hairline-t shrink-0 border-t border-erk-line bg-erk-raised px-3 py-2 md:px-4">
        <div className="flex items-center justify-between gap-3">
          <NDotText
            className="text-[9px] leading-[1.5] tracking-[0.14em] text-erk-dim"
            weight={600}
          >
            LOCK-SCREEN ALERTS — ADD UCXP TO YOUR HOME SCREEN (SHARE MENU → ADD TO HOME
            SCREEN), THEN OPEN IT FROM THE ICON
          </NDotText>
          <button
            type="button"
            aria-label="Dismiss notification guidance"
            onClick={() => {
              dismiss()
              setDismissed(true)
            }}
            className="font-ndot shrink-0 border border-erk-line px-2 py-1 text-[9px] tracking-[0.18em] text-erk-dim transition-colors hover:border-erk-dim/60 hover:text-erk-fg"
          >
            LATER
          </button>
        </div>
      </div>
    )
  }

  if (info.permission === 'default' && info.pushCapable) {
    return (
      <div className="hairline-t shrink-0 border-t border-erk-line bg-erk-raised px-3 py-2 md:px-4">
        <div className="flex items-center justify-between gap-3">
          <NDotText
            className="text-[9px] leading-[1.5] tracking-[0.14em] text-erk-dim"
            weight={600}
          >
            SYSTEM NOTIFICATIONS ARE OFF — MESSAGES + CALLS WON&apos;T PING WHEN UCXP IS
            CLOSED
          </NDotText>
          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => void enable()}
              className="font-ndot border border-erk-red/70 bg-erk-red/10 px-3 py-1 text-[9px] tracking-[0.18em] text-erk-red transition-colors hover:bg-erk-red/20 disabled:opacity-50"
            >
              {busy ? 'ENABLING…' : 'ENABLE'}
            </button>
            <button
              type="button"
              aria-label="Dismiss notification banner"
              onClick={() => {
                dismiss()
                setDismissed(true)
              }}
              className="font-ndot border border-erk-line px-2 py-1 text-[9px] tracking-[0.18em] text-erk-dim transition-colors hover:border-erk-dim/60 hover:text-erk-fg"
            >
              LATER
            </button>
          </div>
        </div>
      </div>
    )
  }

  if (info.permission === 'denied') {
    return (
      <div className="hairline-t shrink-0 border-t border-erk-line bg-erk-raised px-3 py-2 md:px-4">
        <div className="flex items-center justify-between gap-3">
          <NDotText
            className="text-[9px] leading-[1.5] tracking-[0.14em] text-erk-dim"
            weight={600}
          >
            NOTIFICATIONS BLOCKED — UNBLOCK THIS SITE IN THE BROWSER ADDRESS-BAR / SITE
            SETTINGS TO GET ALERTS
          </NDotText>
          <button
            type="button"
            aria-label="Dismiss notification hint"
            onClick={() => {
              dismiss()
              setDismissed(true)
            }}
            className="font-ndot shrink-0 border border-erk-line px-2 py-1 text-[9px] tracking-[0.18em] text-erk-dim transition-colors hover:border-erk-dim/60 hover:text-erk-fg"
          >
            LATER
          </button>
        </div>
      </div>
    )
  }

  return null // granted + capable — the engine manages everything
}
