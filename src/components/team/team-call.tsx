'use client'

// ─────────────────────────────────────────────────────────────
// UCXP TEAMS — fullscreen call overlay (workspace violet design).
// Phases mirror the personal takeover: ringing-in (accept/decline
// dialer surface), ringing-out (cancel card + local preview), live
// (video mesh + glass dock + FACE PRIVACY toggle). One audio path
// per peer (hidden <audio>), tiles muted — no echo, no double audio.
// ─────────────────────────────────────────────────────────────

import * as React from 'react'
import {
  Mic,
  MicOff,
  Phone,
  PhoneOff,
  ScanFace,
  Video,
  VideoOff,
} from 'lucide-react'
import { useTeamCall } from '@/lib/team-calls'

const VIOLET = '#8f74ff'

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

function initials(name: string): string {
  return name.trim().slice(0, 2).toUpperCase() || '?'
}

function PeerAudio({ stream }: { stream: MediaStream }) {
  const ref = React.useRef<HTMLAudioElement | null>(null)
  React.useEffect(() => {
    const el = ref.current
    if (!el) return
    if (el.srcObject !== stream) el.srcObject = stream
    const tryPlay = () => void el.play().catch(() => {})
    tryPlay()
    const onGesture = () => tryPlay()
    document.addEventListener('pointerdown', onGesture, { once: true })
    return () => document.removeEventListener('pointerdown', onGesture)
  }, [stream])
  return <audio ref={ref} autoPlay playsInline className="hidden" />
}

function PeerTile({
  meta,
  stream,
  big,
}: {
  meta: { displayName: string; mic: boolean; cam: boolean; state: string }
  stream?: MediaStream
  big?: boolean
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
      className="relative overflow-hidden rounded-2xl ring-1 ring-white/[0.07] bg-[#0b0b12]"
      style={{
        aspectRatio: '16 / 9',
        ...(big ? { width: 'min(100%, 1080px)', maxHeight: 'calc(100dvh - 240px)' } : {}),
      }}
    >
      <video ref={videoRef} autoPlay playsInline muted className="h-full w-full object-cover" />

      {showAvatar ? (
        <div className="absolute inset-0 grid place-items-center">
          <div className="flex flex-col items-center gap-3">
            <span
              className="grid h-[72px] w-[72px] place-items-center rounded-full text-[20px] font-extrabold text-white"
              style={{ background: 'linear-gradient(180deg,#9a80ff 0%,#6d4aff 100%)' }}
              aria-hidden
            >
              {initials(meta.displayName)}
            </span>
            {!meta.cam && meta.state === 'live' ? (
              <span className="text-[11px] font-semibold text-white/35">camera off</span>
            ) : null}
          </div>
        </div>
      ) : null}

      {meta.state === 'connecting' ? (
        <span className="absolute left-3 top-3 rounded-full bg-black/55 px-2.5 py-1 text-[10.5px] font-bold uppercase tracking-[0.14em] text-white/70">
          connecting…
        </span>
      ) : null}
      {meta.state === 'ended' ? (
        <div className="absolute inset-0 grid place-items-center bg-black/60">
          <span className="text-[12px] font-semibold text-white/60">left the call</span>
        </div>
      ) : null}
      {meta.state === 'failed' ? (
        <div className="absolute inset-0 grid place-items-center gap-1 bg-black/70 px-3 text-center">
          <span className="text-[12px] font-semibold text-[#ff8a8a]">couldn't connect</span>
          <span className="text-[10.5px] font-medium text-white/55">network blocked the media route — try another network</span>
        </div>
      ) : null}

      <div className="absolute inset-x-0 bottom-0 flex items-center justify-between gap-2 bg-gradient-to-t from-black/70 to-transparent px-3 py-2">
        <span className="truncate text-[12.5px] font-bold text-white/90">{meta.displayName}</span>
        <span className="flex items-center gap-1.5 text-white/70">
          {meta.mic ? <Mic size={14} aria-hidden /> : <MicOff size={14} className="text-[#ff5c5c]" aria-hidden />}
          {meta.cam ? <Video size={14} aria-hidden /> : <VideoOff size={14} className="text-[#ff5c5c]" aria-hidden />}
        </span>
      </div>
    </div>
  )
}

function LocalPip() {
  const localStream = useTeamCall((s) => s.localStream)
  const screenStream = useTeamCall((s) => s.screenStream)
  const local = useTeamCall((s) => s.local)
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
    <div className="absolute bottom-24 right-4 z-10 w-[180px] overflow-hidden rounded-2xl ring-1 ring-white/[0.12] shadow-[0_18px_40px_-18px_rgba(0,0,0,0.8)] sm:w-[220px]">
      <video
        ref={ref}
        autoPlay
        playsInline
        muted
        className={`aspect-video w-full bg-black object-cover ${screenStream ? '' : 'scale-x-[-1]'}`}
      />
      <div className="flex items-center justify-between bg-black/55 px-2.5 py-1 text-[10.5px] font-bold uppercase tracking-[0.14em] text-white/70">
        <span>{screenStream ? 'screen' : 'you'}</span>
        {local.mic ? null : <MicOff size={12} className="text-[#ff5c5c]" aria-hidden />}
      </div>
    </div>
  )
}

function CtrlBtn({
  icon,
  label,
  active,
  onClick,
  danger,
  accent,
}: {
  icon: React.ReactNode
  label: string
  active: boolean
  onClick: () => void
  danger?: boolean
  accent?: boolean
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={label}
      aria-label={label}
      aria-pressed={active}
      className={`grid h-12 w-12 place-items-center rounded-full ring-1 transition-all duration-200 sm:h-[52px] sm:w-[52px] ${
        danger
          ? 'bg-[#ff5c5c] text-white ring-white/20 hover:bg-[#ff4343]'
          : accent
            ? 'text-white'
            : active
              ? 'bg-white/[0.14] text-white ring-white/[0.16]'
              : 'bg-white/[0.05] text-white/60 ring-white/[0.08] hover:bg-white/[0.1] hover:text-white/90'
      }`}
      style={accent ? { background: 'linear-gradient(180deg,#9a80ff 0%,#6d4aff 100%)' } : undefined}
    >
      {icon}
    </button>
  )
}

function PrivacyChip() {
  const on = useTeamCall((s) => s.callPrivacyOn)
  const stats = useTeamCall((s) => s.callPrivacyStats)
  if (!on) return null
  const label =
    stats?.state === 'fail-closed'
      ? 'privacy hold'
      : stats?.state === 'degraded'
        ? 'degraded'
        : stats?.engineState !== 'ready'
          ? 'engine…'
          : `${stats.faceCount} blurred`
  const alert = stats?.state === 'fail-closed' || stats?.engineState !== 'ready'
  return (
    <span
      className="flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[10.5px] font-bold uppercase tracking-[0.12em]"
      style={{
        background: alert ? 'rgba(255,92,92,0.16)' : 'rgba(143,116,255,0.14)',
        color: alert ? '#ff9c9c' : '#c9bcff',
      }}
      aria-live="polite"
    >
      <ScanFace size={12} aria-hidden />
      {label}
    </span>
  )
}

function RingingIn() {
  const fromDisplayName = useTeamCall((s) => s.fromDisplayName) ?? 'MEMBER'
  const kind = useTeamCall((s) => s.kind)
  const acceptCall = useTeamCall((s) => s.acceptCall)
  const declineCall = useTeamCall((s) => s.declineCall)
  const [left, setLeft] = React.useState(45)
  React.useEffect(() => {
    const t = setInterval(() => setLeft((v) => Math.max(0, v - 1)), 1000)
    return () => clearInterval(t)
  }, [])

  return (
    <div className="flex h-full w-full items-center justify-center overflow-y-auto px-6 py-10">
      <div className="flex w-full max-w-md flex-col items-center gap-6 text-center">
        <span
          className="flex items-center gap-2 rounded-full px-3.5 py-1.5 text-[11px] font-bold uppercase tracking-[0.16em] text-white"
          style={{ background: 'rgba(143,116,255,0.14)', color: '#c9bcff' }}
        >
          {kind === 'video' ? <Video size={13} aria-hidden /> : <Phone size={13} aria-hidden />}
          {kind === 'video' ? 'INCOMING VIDEO CALL' : 'INCOMING VOICE CALL'}
        </span>

        <div className="relative grid place-items-center py-4">
          <span className="absolute h-[160px] w-[160px] animate-ping rounded-full" style={{ background: 'radial-gradient(circle,rgba(143,116,255,0.18),transparent 70%)', animationDuration: '1.8s' }} aria-hidden />
          <span className="grid h-[132px] w-[132px] place-items-center rounded-full text-[34px] font-extrabold text-white shadow-[0_24px_60px_-20px_rgba(143,116,255,0.6)]" style={{ background: 'linear-gradient(180deg,#9a80ff 0%,#6d4aff 100%)' }} aria-hidden>
            {initials(fromDisplayName)}
          </span>
        </div>

        <div>
          <h1 className="text-[30px] font-extrabold tracking-tight text-white">{fromDisplayName}</h1>
          <p className="mt-1.5 text-[13px] font-medium text-white/45">workspace encrypted call</p>
          {/* v5 CALL WAVES — voice-print equalizer under the caller name */}
          <span className="erk-callwaves mt-3" aria-hidden>
            <i /><i /><i /><i /><i />
          </span>
        </div>

        <span className="rounded-full bg-white/[0.06] px-3 py-1 text-[12px] font-bold tabular-nums text-white/55 ring-1 ring-white/[0.08]">
          {left}s
        </span>

        <div className="flex items-center gap-10 pt-2">
          <button type="button" onClick={declineCall} className="flex flex-col items-center gap-2 outline-none focus-visible:ring-2 focus-visible:ring-white/40 rounded-2xl" aria-label="Decline call">
            <span className="grid h-[68px] w-[68px] place-items-center rounded-full bg-[#ff5c5c] text-white shadow-[0_16px_40px_-14px_rgba(255,92,92,0.7)] transition-transform hover:scale-105">
              <PhoneOff size={26} aria-hidden />
            </span>
            <span className="text-[11px] font-bold uppercase tracking-[0.14em] text-white/50">Decline</span>
          </button>
          <button type="button" onClick={() => void acceptCall()} className="flex flex-col items-center gap-2 outline-none focus-visible:ring-2 focus-visible:ring-white/40 rounded-2xl" aria-label="Accept call">
            <span className="grid h-[68px] w-[68px] place-items-center rounded-full bg-[#2fc98d] text-white shadow-[0_16px_40px_-14px_rgba(47,201,141,0.7)] transition-transform hover:scale-105">
              {kind === 'video' ? <Video size={26} aria-hidden /> : <Phone size={26} aria-hidden />}
            </span>
            <span className="text-[11px] font-bold uppercase tracking-[0.14em] text-white/50">Accept</span>
          </button>
        </div>
      </div>
    </div>
  )
}

function RingingOut() {
  const conversationName = useTeamCall((s) => s.conversationName)
  const kind = useTeamCall((s) => s.kind)
  const localStream = useTeamCall((s) => s.localStream)
  const hangup = useTeamCall((s) => s.hangup)
  const ref = React.useRef<HTMLVideoElement | null>(null)

  React.useEffect(() => {
    const el = ref.current
    if (!el || !localStream) return
    if (el.srcObject !== localStream) el.srcObject = localStream
    void el.play().catch(() => {})
  }, [localStream])
  const hasVideo = !!localStream && localStream.getVideoTracks().length > 0

  return (
    <div className="flex h-full w-full items-center justify-center overflow-y-auto px-6 py-10">
      <div className="flex w-full max-w-md flex-col items-center gap-6 text-center">
        <span
          className="flex items-center gap-2 rounded-full px-3.5 py-1.5 text-[11px] font-bold uppercase tracking-[0.16em] text-white"
          style={{ background: 'rgba(143,116,255,0.14)', color: '#c9bcff' }}
        >
          <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[#c9bcff]" aria-hidden />
          {kind === 'video' ? 'RINGING THE CHANNEL' : 'RINGING THE CHANNEL'}
        </span>

        {hasVideo ? (
          <div className="w-full overflow-hidden rounded-2xl ring-1 ring-white/[0.1]">
            <video ref={ref} autoPlay playsInline muted className="aspect-video w-full scale-x-[-1] object-cover" />
          </div>
        ) : (
          <span className="grid h-[116px] w-[116px] place-items-center rounded-full text-[30px] font-extrabold text-white" style={{ background: 'linear-gradient(180deg,#9a80ff 0%,#6d4aff 100%)' }} aria-hidden>
            #
          </span>
        )}

        <div>
          <h1 className="text-[28px] font-extrabold tracking-tight text-white">
            {conversationName ? `#${conversationName}` : 'channel call'}
          </h1>
          <p className="mt-1.5 text-[13px] font-medium text-white/45">ringing — end-to-end encrypted</p>
        </div>

        <button
          type="button"
          onClick={() => hangup()}
          className="mt-2 flex items-center gap-2.5 rounded-full bg-[#ff5c5c] px-7 py-3.5 text-[14px] font-bold text-white shadow-[0_16px_40px_-14px_rgba(255,92,92,0.7)] transition-transform hover:scale-[1.03]"
        >
          <PhoneOff size={18} aria-hidden />
          Cancel
        </button>
      </div>
    </div>
  )
}

function Live() {
  const peers = useTeamCall((s) => s.peers)
  const peerStreams = useTeamCall((s) => s.peerStreams)
  const local = useTeamCall((s) => s.local)
  const kind = useTeamCall((s) => s.kind)
  const startedAt = useTeamCall((s) => s.startedAt)
  const conversationName = useTeamCall((s) => s.conversationName)
  const error = useTeamCall((s) => s.error)
  const toggleMic = useTeamCall((s) => s.toggleMic)
  const toggleCam = useTeamCall((s) => s.toggleCam)
  const setCallFaceBlur = useTeamCall((s) => s.setCallFaceBlur)
  const callPrivacyOn = useTeamCall((s) => s.callPrivacyOn)
  const hangup = useTeamCall((s) => s.hangup)

  const duration = useDuration(startedAt)
  const peerIds = Object.keys(peers)
  const peerCount = peerIds.length
  const gridClass =
    peerCount <= 1 ? 'grid-cols-1' : peerCount === 2 ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-1 sm:grid-cols-2'

  return (
    <div className="flex h-full w-full flex-col">
      <header className="flex items-center justify-between gap-3 px-5 py-3.5">
        <span className="flex items-center gap-2 rounded-full bg-white/[0.06] px-3 py-1.5 text-[10.5px] font-bold uppercase tracking-[0.14em] text-white/60 ring-1 ring-white/[0.08]">
          <Phone size={12} aria-hidden />
          encrypted
        </span>
        <div className="flex min-w-0 items-center gap-2.5">
          <strong className="truncate text-[15px] font-extrabold text-white">
            {conversationName ? `#${conversationName}` : 'channel call'}
          </strong>
          <span className="h-1.5 w-1.5 shrink-0 animate-pulse rounded-full bg-[#ff5c5c]" aria-hidden />
          <span className="shrink-0 text-[13px] font-bold tabular-nums text-white/70">{duration}</span>
          {peerCount > 0 ? (
            <span className="shrink-0 rounded-full bg-white/[0.06] px-2 py-0.5 text-[10.5px] font-bold text-white/55">
              {peerCount === 1 ? '1 participant' : `${peerCount} participants`}
            </span>
          ) : null}
          <PrivacyChip />
        </div>
        <span className="w-[92px]" aria-hidden />
      </header>

      <div className={`erk-scroll min-h-0 flex-1 content-center gap-3 overflow-y-auto px-4 pb-4 ${gridClass}`} style={{ display: 'grid' }}>
        {peerIds.map((uid) => (
          <PeerTile key={uid} meta={peers[uid]} stream={peerStreams[uid]} big={peerCount === 1} />
        ))}
        {peerCount === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-4">
            <span className="h-[92px] w-[92px] animate-pulse rounded-full" style={{ background: 'radial-gradient(circle,rgba(143,116,255,0.25),transparent 70%)' }} aria-hidden />
            <p className="text-[13px] font-semibold text-white/40">waiting for someone to answer…</p>
          </div>
        ) : null}
      </div>

      <LocalPip />

      {Object.entries(peerStreams).map(([uid, stream]) => (
        <PeerAudio key={`ta-${uid}`} stream={stream} />
      ))}

      {error ? (
        <div className="pointer-events-none absolute left-1/2 top-16 z-20 -translate-x-1/2 rounded-xl bg-[#ff5c5c]/15 px-4 py-2 text-[12px] font-bold text-[#ffb3b3] ring-1 ring-[#ff5c5c]/30" role="alert">
          {error}
        </div>
      ) : null}

      <div className="flex flex-wrap items-center justify-center gap-2.5 px-4 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-2">
        <CtrlBtn
          icon={local.mic ? <Mic size={20} /> : <MicOff size={20} />}
          label={local.mic ? 'Mute microphone' : 'Unmute microphone'}
          active={local.mic}
          onClick={() => toggleMic()}
        />
        {kind === 'video' ? (
          <CtrlBtn
            icon={local.cam ? <Video size={20} /> : <VideoOff size={20} />}
            label={local.cam ? 'Turn camera off' : 'Turn camera on'}
            active={local.cam}
            onClick={() => toggleCam()}
          />
        ) : null}
        {kind === 'video' ? (
          <CtrlBtn
            icon={<ScanFace size={20} />}
            label={callPrivacyOn ? 'Face privacy ON — click to disable' : 'Face privacy OFF — blur your outgoing video'}
            active={callPrivacyOn}
            accent={callPrivacyOn}
            onClick={() => void setCallFaceBlur(!callPrivacyOn)}
          />
        ) : null}
        <span className="mx-1 hidden h-8 w-px bg-white/[0.12] sm:block" aria-hidden />
        <button
          type="button"
          onClick={() => hangup()}
          className="grid h-12 w-12 place-items-center rounded-full bg-[#ff5c5c] text-white ring-1 ring-white/20 transition-all hover:bg-[#ff4343] sm:h-[52px] sm:w-[52px]"
          title="End call"
          aria-label="End call"
        >
          <PhoneOff size={21} aria-hidden />
        </button>
      </div>
    </div>
  )
}

export default function TeamCallOverlay() {
  const phase = useTeamCall((s) => s.phase)
  if (phase === 'idle') return null

  return (
    <div
      className="fixed inset-0 z-[120]"
      role="dialog"
      aria-modal="true"
      aria-label="Team call"
      style={{
        background: 'linear-gradient(180deg,#07070c 0%,#040407 100%)',
      }}
    >
      <div
        className="pointer-events-none absolute inset-0 opacity-60"
        style={{
          background:
            'radial-gradient(90% 60% at 50% 0%, rgba(143,116,255,0.14), transparent 60%), radial-gradient(70% 50% at 50% 100%, rgba(109,74,255,0.1), transparent 65%)',
        }}
        aria-hidden
      />
      <div className="relative h-full w-full" style={{ color: VIOLET }}>
        {phase === 'ringing-in' ? <RingingIn /> : phase === 'ringing-out' ? <RingingOut /> : <Live />}
      </div>
    </div>
  )
}
