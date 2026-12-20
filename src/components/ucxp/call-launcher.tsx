'use client'

// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER BY KAYAN ERKAMA — call launcher (FIGMA header
// style): round glass audio/video buttons that originate a REAL
// E2EE WebRTC call through the useCall engine. Busy-guarded; the
// quality chip cycles the persisted default profile.
// ─────────────────────────────────────────────────────────────

import { Phone, Video } from 'lucide-react'
import { qualityLabel, useCall } from '@/lib/calls'
import { useErkama } from '@/lib/store'
import type { CallKind, CallQualityProfile } from '@/lib/contracts'

const QUALITY_ORDER: CallQualityProfile[] = ['720p', '1080p', '2160p']

export default function CallLauncher({ conversationId }: { conversationId: string }) {
  const startCall = useCall((s) => s.startCall)
  const phase = useCall((s) => s.phase)
  const callQuality = useErkama((s) => s.me?.settings.callQuality) ?? '1080p'
  const updateSettings = useErkama((s) => s.updateSettings)

  const busy = phase !== 'idle'

  const launch = (kind: CallKind) => {
    if (busy) return // the call overlay is already up — nothing to do
    void startCall(conversationId, kind)
  }

  const cycleQuality = () => {
    const idx = QUALITY_ORDER.indexOf(callQuality as CallQualityProfile)
    const next = QUALITY_ORDER[(idx + 1) % QUALITY_ORDER.length] ?? '1080p'
    void updateSettings({ callQuality: next })
  }

  return (
    /* SQUISH FIX: shrink-0 stops the chat header flex row from squeezing
       these round buttons into ellipses on narrow screens. */
    <div className="flex shrink-0 items-center gap-2" role="group" aria-label="Call controls">
      <button
        type="button"
        onClick={() => launch('audio')}
        disabled={busy}
        title="START ENCRYPTED AUDIO CALL [1:1 OR GROUP MESH]"
        aria-label="Start encrypted audio call"
        className="shell-icon-btn h-10 w-10 shrink-0 outline-none focus-visible:ring-2 focus-visible:ring-erk/60 disabled:cursor-not-allowed disabled:opacity-40"
      >
        <Phone size={17} strokeWidth={1.9} aria-hidden />
      </button>

      <button
        type="button"
        onClick={() => launch('video')}
        disabled={busy}
        title="START ENCRYPTED VIDEO CALL [HD/UHD MESH]"
        aria-label="Start encrypted video call"
        className="shell-icon-btn h-10 w-10 shrink-0 outline-none focus-visible:ring-2 focus-visible:ring-erk/60 disabled:cursor-not-allowed disabled:opacity-40"
      >
        <Video size={17} strokeWidth={1.9} aria-hidden />
      </button>

      <button
        type="button"
        onClick={cycleQuality}
        disabled={busy}
        title="DEFAULT CALL QUALITY — CLICK TO CYCLE (720P / 1080P / 2160P)"
        aria-label="Default call quality"
        className="shell-icon-btn relative hidden h-9 w-auto shrink-0 gap-1 px-2.5 text-[10px] font-bold tracking-wide disabled:cursor-not-allowed disabled:opacity-40 sm:flex"
      >
        {(callQuality as CallQualityProfile).toUpperCase()}
        {busy ? (
          <span className="erk-blink absolute -right-1 -top-1 h-2 w-2 rounded-full bg-erk-accent" aria-hidden />
        ) : null}
        <span className="sr-only">{qualityLabel(callQuality as CallQualityProfile)}</span>
      </button>
    </div>
  )
}
