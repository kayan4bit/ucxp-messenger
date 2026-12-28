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

import * as React from 'react'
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

  // ── UI audit #15: the old full-width hairline bar was glued over the
  // footer content. The notice is now a FLOATING CARD — bottom-center,
  // above the footer, with real elevation and a bell glyph so it reads
  // as an actionable system prompt instead of an error bar. ──
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-[76px] z-[155] flex justify-center px-4">
      <NoticeCard
        info={info}
        busy={busy}
        onEnable={() => void enable()}
        onDismiss={() => {
          dismiss()
          setDismissed(true)
        }}
      />
    </div>
  )
}

function NoticeCard({
  info,
  busy,
  onEnable,
  onDismiss,
}: {
  info: PushSupportInfo
  busy: boolean
  onEnable: () => void
  onDismiss: () => void
}) {
  const laterBtn = (
    <button
      type="button"
      aria-label="Dismiss notification banner"
      onClick={onDismiss}
      className="font-ndot shrink-0 rounded-full px-3 py-1.5 text-[10px] tracking-[0.16em] text-[#5a6472] transition-colors hover:bg-black/5 hover:text-[#2c3642]"
    >
      LATER
    </button>
  )

  let body: React.ReactNode = null

  // iOS/iPadOS Safari without the installed PWA — push is impossible in a
  // plain tab, so the honest guidance is Add to Home Screen.
  if (info.iosNeedsInstall) {
    body = (
      <>
        <BellGlyph />
        <NDotText className="text-[10px] leading-[1.5] tracking-[0.12em] text-[#333e4c]" weight={600}>
          LOCK-SCREEN ALERTS — ADD UCXP TO YOUR HOME SCREEN (SHARE MENU → ADD TO HOME SCREEN), THEN
          OPEN IT FROM THE ICON
        </NDotText>
        {laterBtn}
      </>
    )
  } else if (info.permission === 'denied') {
    body = (
      <>
        <BellGlyph />
        <NDotText className="text-[10px] leading-[1.5] tracking-[0.12em] text-[#333e4c]" weight={600}>
          NOTIFICATIONS BLOCKED — UNBLOCK THIS SITE IN THE BROWSER ADDRESS-BAR / SITE SETTINGS TO
          GET ALERTS
        </NDotText>
        {laterBtn}
      </>
    )
  } else {
    body = (
      <>
        <BellGlyph />
        <NDotText className="text-[10px] leading-[1.5] tracking-[0.12em] text-[#333e4c]" weight={600}>
          SYSTEM NOTIFICATIONS ARE OFF — MESSAGES + CALLS WON&apos;T PING WHEN UCXP IS CLOSED
        </NDotText>
        <button
          type="button"
          disabled={busy}
          onClick={onEnable}
          className="font-ndot shrink-0 rounded-full bg-[#0078fc] px-3.5 py-1.5 text-[10px] tracking-[0.16em] text-white transition-colors hover:bg-[#0068dc] disabled:opacity-50"
        >
          {busy ? 'ENABLING…' : 'ENABLE'}
        </button>
        {laterBtn}
      </>
    )
  }

  return (
    <div
      role="status"
      className="erk-banner-in pointer-events-auto flex max-w-[560px] items-center gap-3 rounded-2xl border border-black/10 bg-white/95 px-4 py-3 shadow-[0_10px_34px_rgba(16,24,40,0.16)] backdrop-blur"
    >
      {body}
    </div>
  )
}

function BellGlyph() {
  return (
    <svg
      viewBox="0 0 24 24"
      width="16"
      height="16"
      fill="none"
      stroke="var(--blue)"
      strokeWidth="1.9"
      aria-hidden
      className="shrink-0"
    >
      <path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M13.73 21a2 2 0 0 1-3.46 0" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}
