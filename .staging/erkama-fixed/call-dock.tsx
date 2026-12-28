'use client'

// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER BY KAYAN ERKAMA — call dock (non-blocking ring).
//
// Compact bottom bar for the ringing-in phase when the user is on
// mobile (auto-detected) or the integrator wants non-blocking mode
// (prop `compact`). Pair it with <CallOverlay compact /> so the
// fullscreen overlay stays out of the way until the call is LIVE.
//
//   <CallOverlay compact={isMobile} />
//   <CallDock compact={isMobile} />   // renders ONLY ringing-in
// ─────────────────────────────────────────────────────────────

import * as React from 'react'
import { Phone, PhoneOff } from 'lucide-react'
import { useCall } from '@/lib/calls'
import { useErkama } from '@/lib/store'
import { ErAvatar, ErkBadge, NDotText } from '@/components/ucxp/primitives'

export default function CallDock({ compact }: { compact?: boolean }) {
  const phase = useCall((s) => s.phase)
  const fromDisplayName = useCall((s) => s.fromDisplayName)
  const fromUserId = useCall((s) => s.fromUserId)
  const kind = useCall((s) => s.kind)
  const acceptCall = useCall((s) => s.acceptCall)
  const declineCall = useCall((s) => s.declineCall)
  const accent = useErkama((s) => (fromUserId ? s.users[fromUserId]?.accent : undefined))

  // Auto-detect narrow/mobile viewports when the integrator didn't decide.
  const [isMobile, setIsMobile] = React.useState(false)
  React.useEffect(() => {
    const mq = window.matchMedia('(max-width: 767px)')
    const update = () => setIsMobile(mq.matches)
    update()
    mq.addEventListener('change', update)
    return () => mq.removeEventListener('change', update)
  }, [])
  const active = (compact ?? isMobile) === true

  if (phase !== 'ringing-in' || !active) return null

  return (
    <div
      className="erk-fade-up fixed inset-x-0 bottom-14 z-[85] flex justify-center px-3"
      role="alert"
      aria-label="Incoming call"
    >
      <div
        className="flex w-full max-w-md items-center gap-3 border border-white/25 bg-black/95 px-3 py-2.5 text-white"
      >
        <ErAvatar
          name={fromDisplayName ?? 'UNKNOWN'}
          accent={accent ?? '#D71921'}
          size={40}
          className="border-white/25 bg-[#17171a]"
        />

        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <NDotText className="min-w-0 truncate text-[11px] text-white" weight={700}>
              {fromDisplayName ?? 'UNKNOWN'}
            </NDotText>
            <ErkBadge tone="red">[INCOMING]</ErkBadge>
          </div>
          <NDotText className="text-[8px] tracking-[0.18em] text-white/50">
            {kind === 'video' ? '[VIDEO::E2EE]' : '[AUDIO::E2EE]'}
          </NDotText>
        </div>

        <button
          type="button"
          onClick={() => void acceptCall()}
          title="Accept the encrypted call"
          aria-label="Accept the encrypted call"
          className="font-ndot flex h-11 w-11 shrink-0 items-center justify-center border border-white bg-white text-black transition-colors duration-150 hover:bg-white/85 active:bg-white/70"
        >
          <Phone size={18} aria-hidden />
        </button>
        <button
          type="button"
          onClick={() => declineCall()}
          title="Decline the call"
          aria-label="Decline the call"
          className="font-ndot flex h-11 w-11 shrink-0 items-center justify-center border border-erk-red bg-erk-red text-white transition-colors duration-150 hover:bg-erk-red/80 active:bg-erk-red/65"
        >
          <PhoneOff size={18} aria-hidden />
        </button>
      </div>
    </div>
  )
}
