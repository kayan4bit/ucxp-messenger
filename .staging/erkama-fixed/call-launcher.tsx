'use client'

// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER BY KAYAN ERKAMA — call launcher.
//
// Small header widget to embed in a chat pane header:
//   <CallLauncher conversationId={c.id} />
// Two 44px targets (Phone = audio, Video = video) originate a call
// through the useCall engine; the quality pill shows the user's
// default profile from settings (click to cycle — persisted via
// the store's updateSettings, which PATCHes the profile).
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
    <div className="flex items-center gap-2" role="group" aria-label="Call controls">
      <button
        type="button"
        onClick={() => launch('audio')}
        disabled={busy}
        title="START ENCRYPTED AUDIO CALL [1:1 OR GROUP MESH]"
        aria-label="Start encrypted audio call"
        className="font-ndot flex h-11 w-11 items-center justify-center border border-erk-line bg-transparent text-erk transition-colors duration-150 hover:bg-erk/10 hover:border-erk-dim disabled:cursor-not-allowed disabled:opacity-40"
      >
        <Phone size={18} aria-hidden />
      </button>

      <button
        type="button"
        onClick={() => launch('video')}
        disabled={busy}
        title="START ENCRYPTED VIDEO CALL [HD/UHD MESH]"
        aria-label="Start encrypted video call"
        className="font-ndot flex h-11 w-11 items-center justify-center border border-erk-line bg-transparent text-erk transition-colors duration-150 hover:bg-erk/10 hover:border-erk-dim disabled:cursor-not-allowed disabled:opacity-40"
      >
        <Video size={18} aria-hidden />
      </button>

      <button
        type="button"
        onClick={cycleQuality}
        disabled={busy}
        title="DEFAULT CALL QUALITY — CLICK TO CYCLE (720P / 1080P / 2160P)"
        aria-label="Default call quality"
        className="font-ndot relative flex h-11 items-center border border-erk-line px-2.5 text-[9px] tracking-[0.12em] text-erk-dim transition-colors duration-150 hover:bg-erk/10 hover:border-erk-dim disabled:cursor-not-allowed disabled:opacity-40"
      >
        {`[VIDEO::${(callQuality as CallQualityProfile).toUpperCase()}]`}
        <span className="ml-1.5 text-[7px] text-erk-dim/70">{qualityLabel(callQuality as CallQualityProfile)}</span>
        {busy ? (
          <span className="erk-blink absolute -right-1 -top-1 h-2 w-2 bg-erk-red" aria-hidden />
        ) : null}
      </button>
    </div>
  )
}
