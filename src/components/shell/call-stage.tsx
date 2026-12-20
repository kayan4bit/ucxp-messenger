'use client'

// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — call stage, exact Figma "Demo call" design:
// stage card (E2EE pill · big avatar · name · status · control
// pills) replacing the Calls hero while a call is live, plus
// the fullscreen incoming-call ring. Real WebRTC: mic / cam /
// screen share / hangup / accept / decline via useCall.
// ─────────────────────────────────────────────────────────────

import * as React from 'react'
import { Lock, Mic, MicOff, Phone, PhoneOff, Video, VideoOff, MonitorUp } from 'lucide-react'
import { useErkama } from '@/lib/store'
import { useI18n } from '@/lib/i18n'
import { useCall } from '@/lib/calls'
import { Avatar } from './chrome'

function fmtDur(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000))
  const m = Math.floor(s / 60)
  const h = Math.floor(m / 60)
  if (h > 0) return `${h}:${String(m % 60).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`
  return `${m}:${String(s % 60).padStart(2, '0')}`
}

/* ═══════════════════ live stage (inside the Calls hero slot) ═══════════════════ */

export function CallStage() {
  const { t } = useI18n()
  const phase = useCall((s) => s.phase)
  const kind = useCall((s) => s.kind)
  const peers = useCall((s) => s.peers)
  const conversationId = useCall((s) => s.conversationId)
  const local = useCall((s) => s.local)
  const startedAt = useCall((s) => s.startedAt)
  const error = useCall((s) => s.error)
  const toggleMic = useCall((s) => s.toggleMic)
  const toggleCam = useCall((s) => s.toggleCam)
  const toggleScreenShare = useCall((s) => s.toggleScreenShare)
  const hangup = useCall((s) => s.hangup)

  const conversations = useErkama((s) => s.conversations)
  const me = useErkama((s) => s.me)

  const [now, setNow] = React.useState(Date.now())
  React.useEffect(() => {
    if (phase !== 'live') return
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [phase])

  const conv = conversations.find((c) => c.id === conversationId)
  const other = conv?.type === 'DIRECT' ? conv.members.find((m) => m.id !== me?.id) : undefined
  const title = conv
    ? conv.type === 'DIRECT'
      ? other?.displayName ?? conv.name ?? ''
      : conv.name ?? ''
    : ''
  const peerList = Object.entries(peers)
  const remoteLive = peerList.filter(([, p]) => p.state === 'live')
  const camOn = local.cam || local.screen

  const statusLine =
    phase === 'live'
      ? `${t('call.connected')} · ${startedAt ? fmtDur(now - startedAt) : ''}`
      : phase === 'ringing-out'
        ? t('call.ringing')
        : t('call.connecting')

  return (
    <div className="ucxp-stage">
      {/* remote video tiles — SQUISH FIX: the old inline hack switched the
          grid to display:block for a single peer (tile height then collapsed
          to the video's intrinsic size) and the CSS grid never centered
          1-2 tiles vertically. One grid, safe-centered: */}
      {camOn || remoteLive.some(([, p]) => p.cam || p.screen) ? (
        <div
          className="ucxp-stage-videogrid"
          style={{
            gridTemplateColumns:
              remoteLive.length <= 1 ? 'minmax(0, 1fr)' : 'minmax(0, 1fr) minmax(0, 1fr)',
            alignContent: 'safe center',
          }}
        >
          {remoteLive.length === 0 ? (
            <div
              className="relative flex aspect-video min-h-0 items-center justify-center"
              style={{ borderRadius: 18, background: '#16202e' }}
            >
              <PeerWaiting />
            </div>
          ) : (
            remoteLive.map(([peerId, p]) => (
              <div key={peerId} className="ucxp-stage-tile aspect-video min-h-0">
                <PeerVideo peerId={peerId} />
                <span className="ucxp-stage-tile-name">
                  {p.displayName}
                  {!p.mic ? ` · ${t('call.muted')}` : ''}
                </span>
              </div>
            ))
          )}
        </div>
      ) : null}

      {/* local PiP */}
      {camOn ? (
        <div className="ucxp-stage-local">
          <LocalVideo />
        </div>
      ) : null}

      <div style={{ position: 'relative', zIndex: camOn ? 6 : 1, display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
        <div className="ucxp-stage-badge">
          <Lock strokeWidth={2.1} />
          {phase === 'live' ? t('shell.callE2eePill') : `${t('call.connecting')} · ${t('shell.callE2eePill')}`}
        </div>

        {!camOn ? (
          <Avatar user={other} size={172} className="ucxp-stage-avatar" />
        ) : null}

        <h2 className="ucxp-stage-name">{title || t('call.call')}</h2>
        <p className="ucxp-stage-sub">{statusLine}</p>
        <p className="ucxp-stage-note">
          {kind === 'video' ? t('call.videoNote') : t('call.audioNote')}
        </p>

        {error ? (
          <p style={{ marginTop: 12, fontSize: 14, color: 'var(--red)', fontWeight: 600 }}>{error}</p>
        ) : null}

        <div className="ucxp-stage-controls">
          <button
            type="button"
            className={`ucxp-stage-ctl ${local.mic ? '' : 'is-off'}`}
            onClick={() => void toggleMic()}
          >
            {local.mic ? <Mic strokeWidth={2.1} /> : <MicOff strokeWidth={2.1} />}
            {local.mic ? t('call.micOn') : t('call.micOff')}
          </button>
          {kind === 'video' ? (
            <button
              type="button"
              className={`ucxp-stage-ctl ${local.cam ? '' : 'is-off'}`}
              onClick={() => void toggleCam()}
            >
              {local.cam ? <Video strokeWidth={2.1} /> : <VideoOff strokeWidth={2.1} />}
              {local.cam ? t('call.camOnLabel') : t('call.camOffLabel')}
            </button>
          ) : null}
          <button
            type="button"
            className={`ucxp-stage-ctl ${local.screen ? '' : 'is-off'}`}
            onClick={() => void toggleScreenShare()}
          >
            <MonitorUp strokeWidth={2.1} />
            {local.screen ? t('call.shareScreenLabel') : t('call.stopScreenShareLabel')}
          </button>
          <button type="button" className="ucxp-danger-pill" onClick={() => hangup()}>
            <PhoneOff strokeWidth={2.1} />
            {t('call.end')}
          </button>
        </div>
      </div>
    </div>
  )
}

function PeerWaiting() {
  const { t } = useI18n()
  return (
    <div
      style={{
        width: '100%',
        height: '100%',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        color: 'rgba(255,255,255,0.55)',
        fontSize: 15,
      }}
    >
      {t('call.waitingForVideo')}
    </div>
  )
}

function PeerVideo({ peerId }: { peerId: string }) {
  const peerStreams = useCall((s) => s.peerStreams)
  const ref = React.useRef<HTMLVideoElement | null>(null)
  const stream = peerStreams[peerId]
  React.useEffect(() => {
    const el = ref.current
    if (el && el.srcObject !== stream) {
      el.srcObject = stream ?? null
    }
  }, [stream])
  return (
    <video
      ref={ref}
      autoPlay
      playsInline
      className="h-full w-full min-h-0 object-cover"
    />
  )
}

function LocalVideo() {
  const localStream = useCall((s) => s.localStream)
  const ref = React.useRef<HTMLVideoElement | null>(null)
  React.useEffect(() => {
    const el = ref.current
    if (el && el.srcObject !== localStream) {
      el.srcObject = localStream ?? null
    }
  }, [localStream])
  return (
    <video
      ref={ref}
      autoPlay
      playsInline
      muted
      className="h-full w-full min-h-0 object-cover"
    />
  )
}

/* ═══════════════════ floating active-call bar (any view) ═══════════════════ */

/**
 * Compact floating pill shown while a call is live AND the user is NOT on
 * the Calls view (e.g. they started the call from a chat header and stayed
 * in Messages). Guarantees the call is always visible + controllable:
 * duration, mic toggle, back-to-call, hangup. FIX for "when calling the UI
 * doesn't give the calling UI" — the stage used to live only in the Calls
 * tab, so calls started elsewhere were invisible.
 */
export function ActiveCallBar({ onExpand }: { onExpand: () => void }) {
  const { t } = useI18n()
  const phase = useCall((s) => s.phase)
  const kind = useCall((s) => s.kind)
  const startedAt = useCall((s) => s.startedAt)
  const local = useCall((s) => s.local)
  const conversationId = useCall((s) => s.conversationId)
  const toggleMic = useCall((s) => s.toggleMic)
  const hangup = useCall((s) => s.hangup)
  const conversations = useErkama((s) => s.conversations)
  const me = useErkama((s) => s.me)
  const [now, setNow] = React.useState(Date.now())

  React.useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])

  if (phase === 'idle' || phase === 'ringing-in') return null

  const conv = conversations.find((c) => c.id === conversationId)
  const other = conv?.type === 'DIRECT' ? conv.members.find((m) => m.id !== me?.id) : undefined
  const title =
    conv
      ? conv.type === 'DIRECT'
        ? other?.displayName ?? conv.name ?? t('call.call')
        : conv.name ?? t('call.call')
      : t('call.call')
  const timeLabel = phase === 'live' && startedAt ? fmtDur(now - startedAt) : t('call.ringing')

  return (
    <div className="ucxp-callbar" role="status" aria-label={`${title} · ${timeLabel}`}>
      <span className="ucxp-callbar-pulse" aria-hidden />
      <span className="ucxp-callbar-icon" aria-hidden>
        {kind === 'video' ? <Video strokeWidth={2.1} /> : <Phone strokeWidth={2.1} />}
      </span>
      <span className="ucxp-callbar-main">
        <span className="ucxp-callbar-title">{title}</span>
        <span className="ucxp-callbar-time">{timeLabel}</span>
      </span>
      <button
        type="button"
        className={`ucxp-callbar-btn ${local.mic ? '' : 'is-off'}`}
        onClick={() => void toggleMic()}
        aria-label={local.mic ? t('call.micOn') : t('call.micOff')}
        title={local.mic ? t('call.micOn') : t('call.micOff')}
      >
        {local.mic ? <Mic strokeWidth={2.1} /> : <MicOff strokeWidth={2.1} />}
      </button>
      <button type="button" className="ucxp-callbar-btn is-resume" onClick={onExpand} title={t('call.backToCall')}>
        <MonitorUp strokeWidth={2.1} />
        <span className="ucxp-callbar-resume-label">{t('call.backToCall')}</span>
      </button>
      <button
        type="button"
        className="ucxp-callbar-btn is-end"
        onClick={() => hangup()}
        aria-label={t('call.end')}
        title={t('call.end')}
      >
        <PhoneOff strokeWidth={2.1} />
      </button>
    </div>
  )
}

/* ═══════════════════ fullscreen incoming ring ═══════════════════ */

export function IncomingRing() {
  const { t } = useI18n()
  const phase = useCall((s) => s.phase)
  const kind = useCall((s) => s.kind)
  const fromDisplayName = useCall((s) => s.fromDisplayName)
  const acceptCall = useCall((s) => s.acceptCall)
  const declineCall = useCall((s) => s.declineCall)
  const users = useErkama((s) => s.users)
  const conversations = useErkama((s) => s.conversations)
  const conversationId = useCall((s) => s.conversationId)
  const me = useErkama((s) => s.me)

  if (phase !== 'ringing-in') return null

  const conv = conversations.find((c) => c.id === conversationId)
  const other = conv?.type === 'DIRECT' ? conv.members.find((m) => m.id !== me?.id) : undefined

  return (
    <div className="ucxp-ring" role="alertdialog" aria-label={t('call.incoming')}>
      <Avatar user={other ?? (fromDisplayName ? { displayName: fromDisplayName, avatar: null, accent: '' } : null)} size={148} className="ucxp-ring-avatar is-pulsing" />
      <h1 className="ucxp-ring-name">{fromDisplayName ?? other?.displayName ?? t('call.call')}</h1>
      <p className="ucxp-ring-sub">
        {kind === 'video' ? t('call.incomingVideo') : t('call.incomingVoice')}
      </p>
      <div className="ucxp-stage-controls" style={{ marginTop: 34 }}>
        <button type="button" className="ucxp-danger-pill" onClick={declineCall}>
          <PhoneOff strokeWidth={2.1} />
          {t('call.decline')}
        </button>
        <button type="button" className="ucxp-cta" onClick={() => void acceptCall()}>
          <Phone strokeWidth={2.1} />
          {t('call.accept')}
        </button>
      </div>
      <span className="sr-only">{users ? '' : ''}</span>
    </div>
  )
}

export { VideoOff }
