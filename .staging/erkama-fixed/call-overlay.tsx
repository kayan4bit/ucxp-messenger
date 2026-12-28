'use client'

// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER BY KAYAN ERKAMA — call overlay (Nothing OS).
//
// Fullscreen fixed overlay (z-[90]) for every call phase:
//   ringing-in  → dark screen, avatar, ACCEPT / DECLINE
//   ringing-out → RINGING … + CANCEL
//   live        → mesh video grid + controls dock
//
// INTEGRATION: mount once near the app root —
//   <CallOverlay compact={isMobile} /> <CallDock compact={isMobile} />
// When `compact` is true the ringing-in phase is left to CallDock
// (non-blocking bottom bar) while live/ringing-out stay fullscreen.
// The call UI is ALWAYS dark (hard colors — it never follows the
// light theme), bg #000000 / surfaces #0b0b0c / #17171a.
// ─────────────────────────────────────────────────────────────

import * as React from 'react'
import {
  Mic,
  MicOff,
  Phone,
  PhoneOff,
  ScreenShare,
  SwitchCamera,
  Video,
  VideoOff,
  ChevronUp,
} from 'lucide-react'
import {
  DotSpinner,
  ErAvatar,
  ErkBadge,
  ErkButton,
  NDotText,
} from '@/components/ucxp/primitives'
import { qualityLabel, useCall } from '@/lib/calls'
import { useErkama } from '@/lib/store'
import type { CallPeerMeta } from '@/lib/calls'
import type { CallQualityProfile } from '@/lib/contracts'

// ── utilities ───────────────────────────────────────────────

const QUALITY_ORDER: CallQualityProfile[] = ['720p', '1080p', '2160p']

function useDuration(startedAt: number | null): string {
  const [now, setNow] = React.useState(() => Date.now())
  React.useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [])
  if (!startedAt) return '00:00'
  const secs = Math.max(0, Math.floor((now - startedAt) / 1000))
  const mm = String(Math.floor(secs / 60)).padStart(2, '0')
  const ss = String(secs % 60).padStart(2, '0')
  return `${mm}:${ss}`
}

/** Counting DOWN from the spec'd 45s unanswered window. */
function useRingCountdown(from: number, total: number): number {
  const [now, setNow] = React.useState(() => Date.now())
  React.useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [])
  return Math.max(0, Math.ceil((from + total * 1000 - now) / 1000))
}

/** Dark dot-grid backdrop (hard white dots — overlay is always dark). */
const DOT_GRID_STYLE: React.CSSProperties = {
  backgroundImage: 'radial-gradient(rgba(255,255,255,0.09) 1px, transparent 1px)',
  backgroundSize: '16px 16px',
}

// ── media elements ──────────────────────────────────────────

/** Remote audio — hidden <audio autoplay> per the call spec. */
function PeerAudio({ stream }: { stream: MediaStream }) {
  const ref = React.useRef<HTMLAudioElement | null>(null)
  React.useEffect(() => {
    const el = ref.current
    if (!el) return
    if (el.srcObject !== stream) el.srcObject = stream
    void el.play().catch(() => {})
  }, [stream])
  return <audio ref={ref} autoPlay playsInline className="hidden" />
}

/** Remote video tile (audio muted — sound comes from PeerAudio). */
function PeerTile({
  userId,
  meta,
  stream,
}: {
  userId: string
  meta: CallPeerMeta
  stream?: MediaStream
}) {
  const videoRef = React.useRef<HTMLVideoElement | null>(null)
  React.useEffect(() => {
    const el = videoRef.current
    if (!el || !stream) return
    if (el.srcObject !== stream) el.srcObject = stream
    void el.play().catch(() => {})
  }, [stream])

  const hasVideo = !!stream && stream.getVideoTracks().length > 0
  const showAvatar = !hasVideo || !meta.cam

  return (
    <div
      className="relative aspect-video overflow-hidden border border-white/25 bg-[#050505]"
      data-peer={userId}
    >
      <video
        ref={videoRef}
        autoPlay
        playsInline
        muted
        className="h-full w-full object-cover"
      />

      {showAvatar ? (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-3">
          <ErAvatar
            name={meta.displayName}
            accent={meta.accent}
            size={56}
            className="border-white/25 bg-[#17171a]"
          />
          {!meta.cam ? (
            <NDotText className="text-[9px] tracking-[0.2em] text-white/45">
              [CAM OFF]
            </NDotText>
          ) : null}
        </div>
      ) : null}

      {meta.screen ? (
        <div className="absolute left-2 top-2">
          <ErkBadge tone="red">[SCREEN]</ErkBadge>
        </div>
      ) : null}

      {meta.state === 'connecting' ? (
        <div className="absolute left-2 top-2">
          <ErkBadge tone="outline" className="border-white/40 text-white/70">
            <DotSpinner /> CONNECTING
          </ErkBadge>
        </div>
      ) : null}
      {meta.state === 'ended' ? (
        <div className="absolute inset-0 flex items-center justify-center bg-black/70">
          <NDotText className="text-[10px] tracking-[0.2em] text-white/60">
            [ENDED]
          </NDotText>
        </div>
      ) : null}

      <div className="absolute inset-x-0 bottom-0 flex items-center justify-between gap-2 bg-black/70 px-2 py-1.5">
        <NDotText className="min-w-0 truncate text-[10px] text-white" weight={700}>
          {meta.displayName}
        </NDotText>
        <span className="flex shrink-0 items-center gap-1.5 text-white">
          {meta.mic ? (
            <Mic size={13} aria-hidden />
          ) : (
            <MicOff size={13} className="text-erk-red" aria-hidden />
          )}
          {meta.cam ? (
            <Video size={13} aria-hidden />
          ) : (
            <VideoOff size={13} className="text-erk-red" aria-hidden />
          )}
          {meta.screen ? <ScreenShare size={13} aria-hidden /> : null}
        </span>
      </div>
    </div>
  )
}

/** Local picture-in-picture (camera OR screen share preview). */
function LocalPip() {
  const localStream = useCall((s) => s.localStream)
  const screenStream = useCall((s) => s.screenStream)
  const local = useCall((s) => s.local)
  const ref = React.useRef<HTMLVideoElement | null>(null)
  const stream = screenStream ?? localStream

  React.useEffect(() => {
    const el = ref.current
    if (!el || !stream) return
    if (el.srcObject !== stream) el.srcObject = stream
    void el.play().catch(() => {})
  }, [stream])

  if (!stream || stream.getVideoTracks().length === 0) return null

  return (
    <div
      className="absolute right-3 top-[76px] z-10 aspect-video w-28 overflow-hidden border border-white/25 bg-[#050505] sm:top-[88px] sm:w-44"
      aria-label="Local preview"
    >
      <video
        ref={ref}
        autoPlay
        playsInline
        muted
        className={
          'h-full w-full object-cover' +
          (screenStream ? '' : ' scale-x-[-1]') // mirror the self-cam, not the screen
        }
      />
      <div className="absolute inset-x-0 bottom-0 flex items-center justify-between bg-black/70 px-1.5 py-1">
        <NDotText className="text-[8px] text-white/80">
          {screenStream ? '[SCREEN]' : '[SELF]'}
        </NDotText>
        {local.mic ? null : <MicOff size={10} className="text-erk-red" aria-hidden />}
      </div>
    </div>
  )
}

// ── controls ────────────────────────────────────────────────

function CtrlButton({
  icon,
  label,
  active,
  onClick,
}: {
  icon: React.ReactNode
  label: string
  active: boolean
  onClick: () => void
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={label}
      aria-label={label}
      aria-pressed={active}
      className={
        'font-ndot flex h-12 w-12 items-center justify-center border transition-colors duration-150 select-none ' +
        (active
          ? 'border-white/70 bg-[#17171a] text-white'
          : 'border-white/25 bg-transparent text-white/45 hover:border-white/50')
      }
    >
      {icon}
    </button>
  )
}

function QualityMenu() {
  const [open, setOpen] = React.useState(false)
  const quality = useCall((s) => s.quality)
  const setQuality = useCall((s) => s.setQuality)
  const wrapRef = React.useRef<HTMLDivElement | null>(null)

  React.useEffect(() => {
    if (!open) return
    const onDoc = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', onDoc)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDoc)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  return (
    <div className="relative" ref={wrapRef}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        title="Video quality profile"
        aria-label="Video quality profile"
        className="font-ndot flex h-12 min-w-12 items-center gap-1 border border-white/25 px-2.5 text-[9px] tracking-[0.12em] text-white/80 transition-colors duration-150 hover:border-white/50"
      >
        [VIDEO::{qualityLabel(quality)}]
        <ChevronUp size={12} aria-hidden />
      </button>

      {open ? (
        <div className="absolute bottom-full left-1/2 mb-2 w-44 -translate-x-1/2 border border-white/25 bg-[#0b0b0c] py-1 shadow-[0_0_40px_rgba(0,0,0,0.8)]">
          {QUALITY_ORDER.map((q) => (
            <button
              key={q}
              type="button"
              onClick={() => {
                setOpen(false)
                void setQuality(q)
              }}
              className={
                'font-ndot flex w-full items-center justify-between gap-2 px-3 py-2.5 text-left text-[9px] tracking-[0.14em] transition-colors ' +
                (q === quality
                  ? 'bg-white text-black'
                  : 'text-white/70 hover:bg-white/10 hover:text-white')
              }
            >
              <span>{`[VIDEO::${q.toUpperCase()}]`}</span>
              <span className="text-[8px] opacity-70">{qualityLabel(q)}</span>
            </button>
          ))}
          <div className="border-t border-white/15 px-3 py-2">
            <NDotText className="text-[7px] leading-relaxed tracking-[0.18em] text-white/40">
              LIVE PROFILE SWITCH — RESTARTS CAPTURE AT NEW CONSTRAINTS
            </NDotText>
          </div>
        </div>
      ) : null}
    </div>
  )
}

// ── phases ──────────────────────────────────────────────────

function RingingInScreen() {
  const fromDisplayName = useCall((s) => s.fromDisplayName) ?? 'UNKNOWN'
  const fromUserId = useCall((s) => s.fromUserId)
  const kind = useCall((s) => s.kind)
  const quality = useCall((s) => s.quality)
  const conversationId = useCall((s) => s.conversationId)
  const acceptCall = useCall((s) => s.acceptCall)
  const declineCall = useCall((s) => s.declineCall)

  const accent = useErkama((s) => (fromUserId ? s.users[fromUserId]?.accent : undefined))
  const conv = useErkama((s) => s.conversations.find((c) => c.id === conversationId))

  const [ringStart] = React.useState(() => Date.now())
  const left = useRingCountdown(ringStart, 45)

  return (
    <div
      className="relative flex h-full flex-col items-center justify-center gap-6 px-6 text-center"
      style={DOT_GRID_STYLE}
    >
      <div className="flex flex-col items-center gap-5">
        <div className="animate-[erk-fade-up_0.22s_ease-out]">
          <ErkBadge tone="red">[INCOMING::E2EE CALL]</ErkBadge>
        </div>

        <div className="relative">
          <span
            className="erk-blink absolute -right-2 -top-2 h-3 w-3 bg-erk-red"
            aria-hidden
          />
          <ErAvatar
            name={fromDisplayName}
            accent={accent ?? '#D71921'}
            size={104}
            className="border-white/25 bg-[#17171a]"
          />
        </div>

        <div className="flex flex-col items-center gap-2">
          <NDotText as="h1" className="text-[22px] tracking-[0.14em] text-white" weight={900}>
            {fromDisplayName}
          </NDotText>
          <NDotText className="text-[10px] tracking-[0.22em] text-white/50">
            {conv?.name ? `IN ${conv.name}` : 'DIRECT CHANNEL'}
          </NDotText>
        </div>

        <div className="flex flex-wrap items-center justify-center gap-2">
          <ErkBadge tone="outline" className="border-white/40 text-white/75">
            {kind === 'video' ? '[VIDEO CALL]' : '[AUDIO CALL]'}
          </ErkBadge>
          <ErkBadge tone="outline" className="border-white/40 text-white/75">
            [PROFILE::{qualityLabel(quality)}]
          </ErkBadge>
          <ErkBadge tone="outline" className="border-white/40 text-white/75">
            {`[RING::${left}S]`}
          </ErkBadge>
        </div>
      </div>

      <div className="flex items-center gap-3">
        <ErkButton
          variant="primary"
          size="lg"
          onClick={() => void acceptCall()}
          className="h-14 bg-white px-8 text-black hover:bg-white/85 active:bg-white/70"
          title="Accept the encrypted call"
        >
          <Phone size={18} aria-hidden />
          ACCEPT
        </ErkButton>
        <ErkButton
          variant="danger"
          size="lg"
          onClick={() => declineCall()}
          className="h-14 px-8"
          title="Decline the call"
        >
          <PhoneOff size={18} aria-hidden />
          DECLINE
        </ErkButton>
      </div>

      <NDotText className="text-[8px] tracking-[0.2em] text-white/35">
        [DTLS-SRTP MEDIA :: RELAY SEES SDP ONLY]
      </NDotText>
    </div>
  )
}

function RingingOutScreen() {
  const conversationId = useCall((s) => s.conversationId)
  const kind = useCall((s) => s.kind)
  const quality = useCall((s) => s.quality)
  const localStream = useCall((s) => s.localStream)
  const hangup = useCall((s) => s.hangup)

  const conv = useErkama((s) => s.conversations.find((c) => c.id === conversationId))
  const target =
    conv?.name ??
    conv?.members.find((m) => m.id !== useErkama.getState().me?.id)?.displayName ??
    'PEER'

  const ref = React.useRef<HTMLVideoElement | null>(null)
  React.useEffect(() => {
    const el = ref.current
    if (!el || !localStream) return
    if (el.srcObject !== localStream) el.srcObject = localStream
    void el.play().catch(() => {})
  }, [localStream])
  const hasVideo = !!localStream && localStream.getVideoTracks().length > 0

  return (
    <div
      className="relative flex h-full flex-col items-center justify-center gap-8 px-6 text-center"
      style={DOT_GRID_STYLE}
    >
      <div className="flex flex-col items-center gap-4">
        <ErkBadge tone="outline" className="border-white/40 text-white/75">
          [OUTGOING::E2EE CALL]
        </ErkBadge>

        {hasVideo ? (
          <div className="aspect-video w-52 overflow-hidden border border-white/25 bg-[#050505] sm:w-72">
            <video
              ref={ref}
              autoPlay
              playsInline
              muted
              className="h-full w-full scale-x-[-1] object-cover"
            />
          </div>
        ) : null}

        <NDotText as="h1" className="text-[22px] tracking-[0.14em] text-white" weight={900}>
          RINGING <DotSpinner /> …
        </NDotText>
        <NDotText className="text-[10px] tracking-[0.22em] text-white/50">{target}</NDotText>

        <div className="flex items-center gap-2">
          <ErkBadge tone="outline" className="border-white/40 text-white/75">
            {kind === 'video' ? '[VIDEO CALL]' : '[AUDIO CALL]'}
          </ErkBadge>
          <ErkBadge tone="outline" className="border-white/40 text-white/75">
            [PROFILE::{qualityLabel(quality)}]
          </ErkBadge>
        </div>
      </div>

      <ErkButton
        variant="danger"
        size="lg"
        onClick={() => hangup('CANCELLED')}
        className="h-14 px-8"
        title="Cancel the call"
      >
        <PhoneOff size={18} aria-hidden />
        CANCEL
      </ErkButton>

      <NDotText className="text-[8px] tracking-[0.2em] text-white/35">
        [AUTO-CANCEL AFTER 90S :: NO ANSWER]
      </NDotText>
    </div>
  )
}

function LiveScreen() {
  const peers = useCall((s) => s.peers)
  const peerStreams = useCall((s) => s.peerStreams)
  const local = useCall((s) => s.local)
  const kind = useCall((s) => s.kind)
  const startedAt = useCall((s) => s.startedAt)
  const toggleMic = useCall((s) => s.toggleMic)
  const toggleCam = useCall((s) => s.toggleCam)
  const toggleScreenShare = useCall((s) => s.toggleScreenShare)
  const switchCamera = useCall((s) => s.switchCamera)
  const hangup = useCall((s) => s.hangup)

  const duration = useDuration(startedAt)
  const peerIds = Object.keys(peers)
  const peerCount = peerIds.length

  return (
    <div className="relative h-full overflow-hidden" style={DOT_GRID_STYLE}>
      {/* header — encrypted badge + duration + peers + REC dot */}
      <header
        className="absolute inset-x-0 top-0 z-10 flex items-center justify-between border-b border-white/25 bg-black/85 px-4 py-3"
        style={{ paddingTop: 'calc(env(safe-area-inset-top) + 12px)' }}
      >
        <ErkBadge tone="outline" className="border-white/40 text-white/80">
          [CALL::ENCRYPTED]
        </ErkBadge>

        <div className="font-ndot flex items-center gap-3 text-[10px] tracking-[0.16em] text-white/85">
          <span className="flex items-center gap-1.5 text-erk-red">
            <span className="erk-blink inline-block h-[7px] w-[7px] bg-erk-red" aria-hidden />
            {kind === 'video' ? 'REC' : 'LIVE'}
          </span>
          <span>{duration}</span>
          <span className="text-white/50">{`[${peerCount} PEER${peerCount === 1 ? '' : 'S'}]`}</span>
        </div>
      </header>

      <LocalPip />

      {/* video grid */}
      <div className="erk-scroll h-full overflow-y-auto px-3 pb-44 pt-24">
        <div className="mx-auto grid w-full max-w-5xl grid-cols-1 gap-1 sm:grid-cols-2 lg:grid-cols-3">
          {peerIds.map((uid) => (
            <PeerTile key={uid} userId={uid} meta={peers[uid]} stream={peerStreams[uid]} />
          ))}
          {peerCount === 0 ? (
            <div className="col-span-full flex aspect-video items-center justify-center border border-white/15 bg-[#0b0b0c]">
              <div className="flex flex-col items-center gap-3">
                <DotSpinner className="text-white/70" />
                <NDotText className="text-[9px] tracking-[0.2em] text-white/50">
                  [MESH NEGOTIATING :: AWAITING PEERS]
                </NDotText>
              </div>
            </div>
          ) : null}
        </div>
      </div>

      {/* hidden remote audio (spec: audio elements, not video element audio) */}
      {Object.entries(peerStreams).map(([uid, stream]) => (
        <PeerAudio key={`a-${uid}`} stream={stream} />
      ))}

      {/* controls dock — bottom center, safe-area aware */}
      <div
        className="absolute inset-x-0 bottom-0 z-10 flex justify-center"
        style={{ paddingBottom: 'calc(env(safe-area-inset-bottom) + 14px)' }}
      >
        <div className="erk-fade-up flex flex-wrap items-center justify-center gap-1.5 border border-white/25 bg-[#0b0b0c]/95 px-2 py-2">
          <CtrlButton
            icon={local.mic ? <Mic size={20} /> : <MicOff size={20} className="text-erk-red" />}
            label={local.mic ? 'Mute microphone' : 'Unmute microphone'}
            active={local.mic}
            onClick={() => void toggleMic()}
          />
          <CtrlButton
            icon={local.cam ? <Video size={20} /> : <VideoOff size={20} className="text-erk-red" />}
            label={local.cam ? 'Turn camera off' : 'Turn camera on'}
            active={local.cam}
            onClick={() => void toggleCam()}
          />
          {kind === 'video' && local.cam ? (
            <CtrlButton
              icon={<SwitchCamera size={20} />}
              label="Switch camera (front / back)"
              active={false}
              onClick={() => void switchCamera()}
            />
          ) : null}
          <CtrlButton
            icon={<ScreenShare size={20} />}
            label={local.screen ? 'Stop screen share' : 'Share screen'}
            active={local.screen}
            onClick={() => void toggleScreenShare()}
          />
          <QualityMenu />
          <span className="mx-0.5 hidden h-10 w-px bg-white/15 sm:block" aria-hidden />
          <button
            type="button"
            onClick={() => hangup('HANGUP')}
            title="Hang up the call"
            aria-label="Hang up the call"
            className="font-ndot flex h-12 w-12 items-center justify-center border border-erk-red bg-erk-red text-white transition-colors duration-150 hover:bg-erk-red/80 active:bg-erk-red/65"
          >
            <PhoneOff size={20} aria-hidden />
          </button>
        </div>
      </div>
    </div>
  )
}

// ── the overlay ──────────────────────────────────────────────

export default function CallOverlay({ compact = false }: { compact?: boolean }) {
  const phase = useCall((s) => s.phase)

  if (phase === 'idle') return null
  // In compact mode the ringing-in phase belongs to CallDock (non-blocking bar).
  if (phase === 'ringing-in' && compact) return null

  return (
    <div
      className="fixed inset-0 z-[90] bg-black text-white"
      role="dialog"
      aria-modal="true"
      aria-label="Encrypted call"
    >
      {phase === 'ringing-in' ? (
        <RingingInScreen />
      ) : phase === 'ringing-out' ? (
        <RingingOutScreen />
      ) : (
        <LiveScreen />
      )}
    </div>
  )
}
