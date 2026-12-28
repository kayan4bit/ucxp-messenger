'use client'

// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — fullscreen call takeover (Figma glass design).
//
// THE call UI while any call is active: a fullscreen overlay
// (z-105) in the app's Figma design language — blurred silk
// wallpaper, dark video surfaces, white glass control pills,
// #0078FC accent. Replaces the old in-panel "Demo call" stage
// (which was squeezed into the three-column layout — the
// "squished call UI" bug) and the separate IncomingRing.
//
//   ringing-in  → glass card, pulsing avatar, ACCEPT / DECLINE
//   ringing-out → glass card + local preview, CANCEL
//   live        → full-bleed video mesh + glass header + dock
//
// AUDIO MODEL: remote <video> tiles are MUTED; sound flows only
// through dedicated <audio autoPlay> elements (one per peer) so
// there is exactly ONE audio path — no double audio, no echo.
// Minimizing hands the screen back to the app and leaves the
// floating ActiveCallBar in charge (chat while calling).
// ─────────────────────────────────────────────────────────────

import * as React from 'react'
import {
  ChevronDown,
  Mic,
  MicOff,
  MonitorUp,
  Phone,
  PhoneOff,
  ScanFace,
  SwitchCamera,
  Video,
  VideoOff,
} from 'lucide-react'
import { useErkama } from '@/lib/store'
import { useI18n } from '@/lib/i18n'
import { qualityLabel, useCall } from '@/lib/calls'
import type { CallPeerMeta } from '@/lib/calls'
import type { CallQualityProfile } from '@/lib/contracts'
import { Avatar } from './chrome'

/* ═══════════════════════ hooks ═══════════════════════ */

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

/** 45s unanswered window, counting DOWN. */
function useRingCountdown(total: number): number {
  const [start] = React.useState(() => Date.now())
  const [now, setNow] = React.useState(() => Date.now())
  React.useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [])
  return Math.max(0, Math.ceil((start + total * 1000 - now) / 1000))
}

/* ═══════════════════════ media elements ═══════════════════════ */

/** The ONE remote audio path — hidden autoplaying <audio> per peer. */
function PeerAudio({ stream }: { stream: MediaStream }) {
  const ref = React.useRef<HTMLAudioElement | null>(null)
  React.useEffect(() => {
    const el = ref.current
    if (!el) return
    if (el.srcObject !== stream) el.srcObject = stream
    const tryPlay = () => void el.play().catch(() => {})
    tryPlay()
    // Autoplay policy safety net: if the first play() was blocked
    // (no gesture yet), any later tap on the overlay retries it.
    const onGesture = () => tryPlay()
    document.addEventListener('pointerdown', onGesture, { once: true })
    return () => document.removeEventListener('pointerdown', onGesture)
  }, [stream])
  return <audio ref={ref} autoPlay playsInline className="hidden" />
}

/** Remote video tile — video MUTED (sound is PeerAudio's job). */
function PeerTile({
  userId,
  meta,
  stream,
  big,
}: {
  userId: string
  meta: CallPeerMeta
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

  // SQUISH FIX: the shared .ucxp-tk-tile rule pins tiles to aspect-ratio
  // 16/10 (3/4 on mobile). Peer video must hold a true 16:9 frame — an
  // inline aspectRatio wins over the class without touching the design
  // system CSS. The "big" single-peer tile also gets a deterministic
  // width/height cap so it centers instead of overflowing on short
  // viewports (the old height:min(100%,78vh) resolved to auto).
  return (
    <div
      className={`ucxp-tk-tile ${big ? 'is-big' : ''}`}
      data-peer={userId}
      style={
        big
          ? { aspectRatio: '16 / 9', width: 'min(100%, 1100px)', maxHeight: 'calc(100dvh - 250px)' }
          : { aspectRatio: '16 / 9' }
      }
    >
      <video ref={videoRef} autoPlay playsInline muted className="ucxp-tk-video" />

      {showAvatar ? (
        <div className="ucxp-tk-tile-empty">
          <Avatar user={{ displayName: meta.displayName, avatar: null, accent: meta.accent }} size={big ? 96 : 56} />
          {!meta.cam && meta.state === 'live' ? <span className="ucxp-tk-tile-note">camera off</span> : null}
        </div>
      ) : null}

      {meta.screen ? <span className="ucxp-tk-chip is-top">screen</span> : null}
      {meta.state === 'connecting' ? <span className="ucxp-tk-chip is-top is-connecting">connecting…</span> : null}
      {meta.state === 'ended' ? (
        <div className="ucxp-tk-tile-ended">
          <span>left the call</span>
        </div>
      ) : null}
      {meta.state === 'failed' ? (
        <div className="ucxp-tk-tile-ended ucxp-tk-tile-failed">
          <span>couldn't connect</span>
          <span className="ucxp-tk-tile-failed-note">network blocked the media route — try another network</span>
        </div>
      ) : null}

      <div className="ucxp-tk-tile-bar">
        <span className="ucxp-tk-tile-name">{meta.displayName}</span>
        <span className="ucxp-tk-tile-icons">
          {meta.mic ? <Mic size={14} aria-hidden /> : <MicOff size={14} className="is-red" aria-hidden />}
          {meta.cam ? <Video size={14} aria-hidden /> : <VideoOff size={14} className="is-red" aria-hidden />}
        </span>
      </div>
    </div>
  )
}

/** Local picture-in-picture — camera OR screen-share preview. */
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

  // SQUISH FIX: the CSS bottom offsets (122px / 132px mobile) put the pip
  // UNDER the wrapped control dock (a 2-row dock reserves ~140px + safe
  // area, and dock-wrap z-20 paints over the pip z-15). Anchor it above
  // the worst-case dock + home-indicator inset instead.
  return (
    <div
      className="ucxp-tk-pip"
      aria-label="Your preview"
      style={{ bottom: 'calc(env(safe-area-inset-bottom, 0px) + 168px)' }}
    >
      <video
        ref={ref}
        autoPlay
        playsInline
        muted
        className={`ucxp-tk-video ${screenStream ? '' : 'is-mirrored'}`}
      />
      <div className="ucxp-tk-pip-bar">
        <span>{screenStream ? 'screen' : 'you'}</span>
        {local.mic ? null : <MicOff size={12} aria-hidden />}
      </div>
    </div>
  )
}

/* ═══════════════════════ indicators ═══════════════════════ */

/** Worst-peer network quality as 3 bars (fed by the engine getStats poller). */
function LinkMeter() {
  const netQuality = useCall((s) => s.netQuality)
  const values = Object.values(netQuality)
  const worst = values.includes('poor') ? 'poor' : values.includes('ok') ? 'ok' : 'good'
  const bars = worst === 'good' ? 3 : worst === 'ok' ? 2 : 1
  return (
    <span className="ucxp-tk-meter" title={`Connection: ${worst}`} aria-label={`Network quality: ${worst}`}>
      {[1, 2, 3].map((n) => (
        <span
          key={n}
          className={`ucxp-tk-meter-bar ${n <= bars ? `is-${worst}` : ''}`}
          style={{ height: 4 + n * 3 }}
        />
      ))}
    </span>
  )
}

/** Live anonymizer badge — honest, fail-visible. */
function PrivacyBadge() {
  const on = useCall((s) => s.callPrivacyOn)
  const stats = useCall((s) => s.callPrivacyStats)
  if (!on) return null
  const label =
    stats?.state === 'fail-closed'
      ? 'privacy hold'
      : stats?.state === 'degraded'
        ? 'degraded'
        : stats?.engineState !== 'ready'
          ? 'engine…'
          : `${stats.faceCount} blurred`
  const tone = stats?.state === 'fail-closed' || stats?.engineState !== 'ready' ? 'is-alert' : 'is-ok'
  return (
    <span className={`ucxp-tk-chip is-priv ${tone}`} aria-live="polite">
      <ScanFace size={12} aria-hidden />
      {label}
    </span>
  )
}

/* ═══════════════════════ controls ═══════════════════════ */

function CtrlBtn({
  icon,
  label,
  active,
  onClick,
  danger,
}: {
  icon: React.ReactNode
  label: string
  active: boolean
  onClick: () => void
  danger?: boolean
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={label}
      aria-label={label}
      aria-pressed={active}
      className={`ucxp-tk-ctl ${active ? 'is-on' : ''} ${danger ? 'is-danger' : ''}`}
    >
      {icon}
    </button>
  )
}

/** Quality profile picker — glass popover. */
function QualityMenu() {
  const { t } = useI18n()
  const [open, setOpen] = React.useState(false)
  const quality = useCall((s) => s.quality)
  const setQuality = useCall((s) => s.setQuality)
  const achievedRes = useCall((s) => s.achievedRes)
  const netRoute = useCall((s) => s.netRoute)
  const wrapRef = React.useRef<HTMLDivElement | null>(null)
  const actualRes = React.useMemo(() => {
    for (const v of Object.values(achievedRes)) if (v) return v
    return null
  }, [achievedRes])
  const route = React.useMemo(() => {
    const labels = Object.values(netRoute)
    return labels.length === 1 ? labels[0] : labels.length > 1 ? `${labels.length} peer routes` : null
  }, [netRoute])

  React.useEffect(() => {
    if (!open) return
    const onDoc = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    document.addEventListener('mousedown', onDoc)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDoc)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  return (
    <div className="ucxp-tk-menu-wrap" ref={wrapRef}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className={`ucxp-tk-ctl is-wide ${open ? 'is-on' : ''}`}
        title={route ? `${t('call.qualityProfile')} — ${route}` : t('call.qualityProfile')}
        aria-label={t('call.qualityProfile')}
        aria-expanded={open}
      >
        <Video size={20} aria-hidden />
        <span className="ucxp-tk-ctl-txt">{qualityLabel(quality)}</span>
      </button>
      {actualRes ? (
        <span className="ucxp-tk-sending" aria-live="polite">
          {`${actualRes.w}×${actualRes.h}`}
        </span>
      ) : null}
      {open ? (
        <div className="ucxp-tk-menu" role="menu">
          {(['720p', '1080p', '2160p'] as CallQualityProfile[]).map((q) => (
            <button
              key={q}
              type="button"
              role="menuitemradio"
              aria-checked={q === quality}
              onClick={() => {
                setOpen(false)
                void setQuality(q)
              }}
              className={`ucxp-tk-menu-item ${q === quality ? 'is-active' : ''}`}
            >
              <span>{qualityLabel(q)}</span>
              <span className="ucxp-tk-menu-sub">{q === quality ? 'current' : q.toUpperCase()}</span>
            </button>
          ))}
          <p className="ucxp-tk-menu-note">Switching restarts the camera at the new profile</p>
          {route ? <p className="ucxp-tk-menu-note">media route: {route}</p> : null}
          {actualRes ? <p className="ucxp-tk-menu-note">encoder output: {`${actualRes.w}×${actualRes.h}`}</p> : null}
        </div>
      ) : null}
    </div>
  )
}

/** In-call face-privacy menu — master switch, mode, strength, per-face chips. */
function PrivacyMenu() {
  const { t } = useI18n()
  const [open, setOpen] = React.useState(false)
  const on = useCall((s) => s.callPrivacyOn)
  const stats = useCall((s) => s.callPrivacyStats)
  const setCallFaceBlur = useCall((s) => s.setCallFaceBlur)
  const updateCallPrivacy = useCall((s) => s.updateCallPrivacy)
  const toggleCallFace = useCall((s) => s.toggleCallFace)
  const clearCallManualBoxes = useCall((s) => s.clearCallManualBoxes)
  const privacyClient = useErkama((s) => s.privacyClient)
  const wrapRef = React.useRef<HTMLDivElement | null>(null)

  React.useEffect(() => {
    if (!open) return
    const onDoc = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    document.addEventListener('mousedown', onDoc)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDoc)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  return (
    <div className="ucxp-tk-menu-wrap" ref={wrapRef}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className={`ucxp-tk-ctl is-wide ${on ? 'is-accent' : ''} ${open ? 'is-on' : ''}`}
        title={t('call.facePrivacy')}
        aria-label={t('call.facePrivacy')}
        aria-expanded={open}
      >
        <ScanFace size={20} aria-hidden />
        <span className="ucxp-tk-ctl-txt">{on ? 'ON' : 'OFF'}</span>
      </button>
      {open ? (
        <div className="ucxp-tk-menu is-wide-menu" role="menu">
          <button
            type="button"
            onClick={() => void setCallFaceBlur(!on)}
            className={`ucxp-tk-menu-item ${on ? 'is-accent-item' : ''}`}
          >
            <span>{on ? t('call.facePrivacyOn') : t('call.facePrivacyOff')}</span>
          </button>

          {on && stats ? (
            <>
              <p className="ucxp-tk-menu-note is-stats">
                {`engine ${stats.engineState} · ${stats.detectionFps}fps · ${stats.faceCount} face(s)`}
              </p>
              <div className="ucxp-tk-modes">
                {(['blur', 'pixelate', 'solid'] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => updateCallPrivacy({ mode: m })}
                    className={`ucxp-tk-mode ${privacyClient.faceMode === m ? 'is-active' : ''}`}
                  >
                    {m}
                  </button>
                ))}
              </div>
              <label className="ucxp-tk-strength">
                <span>{t('face.strength')}</span>
                <input
                  type="range"
                  min={1}
                  max={10}
                  defaultValue={privacyClient.faceStrength}
                  onChange={(e) => updateCallPrivacy({ strength: Number(e.target.value) })}
                />
              </label>
              <label className="ucxp-tk-strength">
                <span>{t('call.failClosed')}</span>
                <input
                  type="checkbox"
                  defaultChecked={privacyClient.callFailClosed}
                  onChange={(e) => updateCallPrivacy({ failClosed: e.target.checked })}
                />
              </label>
              {stats.faceIds.length > 0 ? (
                <div className="ucxp-tk-faces">
                  {stats.faceIds.map((id) => (
                    <button key={id} type="button" onClick={() => toggleCallFace(id)} className="ucxp-tk-face">
                      face {id} ⤫
                    </button>
                  ))}
                </div>
              ) : null}
              <button type="button" onClick={clearCallManualBoxes} className="ucxp-tk-menu-item is-sub">
                <span>{t('call.clearManual')}</span>
              </button>
            </>
          ) : null}

          <p className="ucxp-tk-menu-note">{t('call.facePrivacyExpl')}</p>
        </div>
      ) : null}
    </div>
  )
}

/* ═══════════════════════ phases ═══════════════════════ */

function RingingIn() {
  const { t } = useI18n()
  const fromDisplayName = useCall((s) => s.fromDisplayName) ?? 'Unknown'
  const fromUserId = useCall((s) => s.fromUserId)
  const kind = useCall((s) => s.kind)
  const quality = useCall((s) => s.quality)
  const conversationId = useCall((s) => s.conversationId)
  const acceptCall = useCall((s) => s.acceptCall)
  const declineCall = useCall((s) => s.declineCall)
  const users = useErkama((s) => s.users)
  const conversations = useErkama((s) => s.conversations)
  const left = useRingCountdown(45)

  const peer = fromUserId ? users[fromUserId] : undefined
  const conv = conversations.find((c) => c.id === conversationId)

  // REAL CALL SCREEN (full-bleed): the incoming call is no longer a small
  // centered card — it is a dedicated call surface like a phone dialer:
  // blurred avatar backdrop, concentric pulse rings, oversized identity,
  // and big round ACCEPT / DECLINE actions with a ring countdown.
  // SQUISH FIX retained: the phase scrolls and margin-auto centers when the
  // viewport is short (landscape phones) so actions are never clipped.
  return (
    <div
      className="ucxp-tk-center ucxp-tk-rin"
      style={{
        overflowY: 'auto',
        paddingTop: 'calc(env(safe-area-inset-top, 0px) + 20px)',
        paddingBottom: 'calc(env(safe-area-inset-bottom, 0px) + 22px)',
      }}
    >
      <div className="ucxp-tk-rin-inner ucxp-rise" style={{ margin: 'auto' }}>
        {/* blurred identity backdrop — the caller paints the whole screen */}
        <div className="ucxp-tk-rin-bg" aria-hidden>
          {peer?.avatar ? (
            // eslint-disable-next-line @next/next/no-img-element -- data-URL avatar, not a next/image asset
            <img src={peer.avatar} alt="" className="ucxp-tk-rin-bgimg" />
          ) : null}
          <span
            className="ucxp-tk-rin-bggrad"
            style={{ background: `radial-gradient(80% 60% at 50% 38%, ${peer?.accent || '#0A66E9'}55, transparent 70%)` }}
          />
          {/* v5 AURORA — two slow light blobs orbiting the backdrop so the
              ring surface always feels alive (reduced-motion safe). */}
          <span className="erk-aurora" aria-hidden>
            <i />
            <i />
          </span>
        </div>

        <span className="ucxp-tk-rin-badge">
          {kind === 'video' ? <Video size={14} aria-hidden /> : <Phone size={14} aria-hidden />}
          {kind === 'video' ? t('call.incomingVideo') : t('call.incomingVoice')}
        </span>

        <div className="ucxp-tk-rin-hero">
          <span className="ucxp-tk-rin-ring r1" aria-hidden />
          <span className="ucxp-tk-rin-ring r2" aria-hidden />
          <span className="ucxp-tk-rin-ring r3" aria-hidden />
          <Avatar user={peer ?? { displayName: fromDisplayName, avatar: null, accent: '' }} size={132} className="ucxp-tk-rin-avatar" />
        </div>

        <h1 className="ucxp-tk-rin-title">{fromDisplayName}</h1>
        {/* v5 CALL WAVES — voice-print equalizer under the caller name;
            the ring surface "speaks" while it rings. */}
        <span className="erk-callwaves" aria-hidden>
          <i /><i /><i /><i /><i />
        </span>
        <p className="ucxp-tk-rin-sub">
          {conv?.name ? t('call.inChannel', { name: conv.name }) : t('call.directChannel')}
        </p>

        <div className="ucxp-tk-rin-meta">
          <span className="ucxp-tk-rin-chip">
            <ScanFace size={13} aria-hidden />
            E2EE · {qualityLabel(quality ?? '720p')}
          </span>
          <span className="ucxp-tk-rin-chip is-count" aria-live="polite">
            {left}s
          </span>
        </div>

        <div className="ucxp-tk-rin-actions">
          <button type="button" className="ucxp-tk-rin-decline" onClick={declineCall}>
            <span className="ucxp-tk-rin-actcircle is-red">
              <PhoneOff size={26} aria-hidden />
            </span>
            <span className="ucxp-tk-rin-actlabel">{t('call.decline')}</span>
          </button>
          <button type="button" className="ucxp-tk-rin-accept" onClick={() => void acceptCall()}>
            <span className="ucxp-tk-rin-actcircle is-green">
              {kind === 'video' ? <Video size={26} aria-hidden /> : <Phone size={26} aria-hidden />}
            </span>
            <span className="ucxp-tk-rin-actlabel">{t('call.accept')}</span>
          </button>
        </div>
      </div>
    </div>
  )
}

function RingingOut() {
  const { t } = useI18n()
  const conversationId = useCall((s) => s.conversationId)
  const kind = useCall((s) => s.kind)
  const localStream = useCall((s) => s.localStream)
  const hangup = useCall((s) => s.hangup)
  const conversations = useErkama((s) => s.conversations)
  const users = useErkama((s) => s.users)
  const me = useErkama((s) => s.me)

  const conv = conversations.find((c) => c.id === conversationId)
  const other = conv?.type === 'DIRECT' ? conv.members.find((m) => m.id !== me?.id) : undefined
  const target = other?.displayName ?? conv?.name ?? t('call.call')

  const ref = React.useRef<HTMLVideoElement | null>(null)
  React.useEffect(() => {
    const el = ref.current
    if (!el || !localStream) return
    if (el.srcObject !== localStream) el.srcObject = localStream
    void el.play().catch(() => {})
  }, [localStream])
  const hasVideo = !!localStream && localStream.getVideoTracks().length > 0

  // SQUISH FIX (same pattern as RingingIn): scrollable phase + margin-auto
  // card so the CANCEL dock stays reachable on short viewports.
  return (
    <div
      className="ucxp-tk-center"
      style={{
        overflowY: 'auto',
        paddingTop: 'calc(env(safe-area-inset-top, 0px) + 24px)',
        paddingBottom: 'calc(env(safe-area-inset-bottom, 0px) + 24px)',
      }}
    >
      <div
        className="ucxp-gate-card ucxp-tk-card ucxp-rise"
        style={{ margin: 'auto' }}
      >
        <span className="ucxp-tk-inbadge">
          <span className="ucxp-tk-dot" aria-hidden />
          {kind === 'video' ? t('call.videoNote') : t('call.audioNote')}
        </span>

        {hasVideo ? (
          <div className="ucxp-tk-preview">
            <video ref={ref} autoPlay playsInline muted className="ucxp-tk-video is-mirrored" />
          </div>
        ) : (
          <div className="ucxp-tk-avatar-wrap">
            <span className="ucxp-tk-pulse" aria-hidden />
            <Avatar user={other ?? users[conv?.members.find((m) => m.id !== me?.id)?.id ?? ''] ?? null} size={116} className="ucxp-tk-avatar" />
          </div>
        )}

        <h1 className="ucxp-tk-title">{target}</h1>
        <p className="ucxp-tk-sub is-ringing">{t('call.ringing')}</p>

        <div className="ucxp-tk-badges">
          <span className="ucxp-tk-tag">end-to-end encrypted</span>
        </div>

        <div className="ucxp-tk-row">
          <button type="button" className="ucxp-danger-pill is-xl" onClick={() => hangup('CANCELLED')}>
            <PhoneOff strokeWidth={2.1} />
            {t('call.cancel')}
          </button>
        </div>
      </div>
    </div>
  )
}

function Live({ onMinimize }: { onMinimize: () => void }) {
  const { t } = useI18n()
  const peers = useCall((s) => s.peers)
  const peerStreams = useCall((s) => s.peerStreams)
  const local = useCall((s) => s.local)
  const kind = useCall((s) => s.kind)
  const startedAt = useCall((s) => s.startedAt)
  const conversationId = useCall((s) => s.conversationId)
  const toggleMic = useCall((s) => s.toggleMic)
  const toggleCam = useCall((s) => s.toggleCam)
  const toggleScreenShare = useCall((s) => s.toggleScreenShare)
  const switchCamera = useCall((s) => s.switchCamera)
  const hangup = useCall((s) => s.hangup)
  const conversations = useErkama((s) => s.conversations)
  const me = useErkama((s) => s.me)

  const duration = useDuration(startedAt)
  const peerIds = Object.keys(peers)
  const peerCount = peerIds.length

  const conv = conversations.find((c) => c.id === conversationId)
  const other = conv?.type === 'DIRECT' ? conv.members.find((m) => m.id !== me?.id) : undefined
  const title = peerCount === 1 ? peers[peerIds[0]].displayName : other?.displayName ?? conv?.name ?? t('call.call')

  const gridClass =
    peerCount <= 1 ? 'is-one' : peerCount === 2 ? 'is-two' : peerCount <= 4 ? 'is-four' : 'is-many'

  return (
    <div className="ucxp-tk-live">
      {/* header */}
      <header className="ucxp-tk-header">
        <div className="ucxp-tk-header-side">
          <span className="ucxp-tk-e2ee">
            <Phone size={13} aria-hidden />
            encrypted
          </span>
        </div>
        <div className="ucxp-tk-header-mid">
          <strong className="ucxp-tk-header-title">{title}</strong>
          <span className="ucxp-tk-dot is-red is-blink" aria-hidden />
          <span className="ucxp-tk-timer">{duration}</span>
          {peerCount > 1 ? <span className="ucxp-tk-count">{`${peerCount} people`}</span> : null}
          <LinkMeter />
        </div>
        <div className="ucxp-tk-header-side is-end">
          <PrivacyBadge />
          <button type="button" className="ucxp-tk-minimize" onClick={onMinimize} title={t('call.minimize')} aria-label={t('call.minimize')}>
            <ChevronDown size={18} aria-hidden />
          </button>
        </div>
      </header>

      {/* video mesh — SQUISH FIX: inline safe-area paddings override the
          CSS 76/116 (68/128 mobile) reserves that let a 2-row wrapped dock
          overlap the bottom tile row and let the notched header overlap the
          top row; align-content 'safe center' keeps few-peer grids centered
          WITHOUT clipping the top when the mesh overflows and scrolls. */}
      <div
        className={`ucxp-tk-grid ${gridClass}`}
        style={{
          alignContent: 'safe center',
          paddingTop: 'calc(env(safe-area-inset-top, 0px) + 76px)',
          paddingBottom: 'calc(env(safe-area-inset-bottom, 0px) + 168px)',
        }}
      >
        {peerIds.map((uid) => (
          <PeerTile key={uid} userId={uid} meta={peers[uid]} stream={peerStreams[uid]} big={peerCount === 1} />
        ))}
        {peerCount === 0 ? (
          <div className="ucxp-tk-waiting">
            <span className="ucxp-tk-waiting-ring" aria-hidden />
            <p>{t('call.waitingForVideo')}</p>
          </div>
        ) : null}
      </div>

      <LocalPip />

      {/* the single remote audio path */}
      {Object.entries(peerStreams).map(([uid, stream]) => (
        <PeerAudio key={`a-${uid}`} stream={stream} />
      ))}

      {/* control dock — maxWidth:100% keeps the glass pill inside the
          wrap's padding box (the CSS max-width 100vw-24px is wider than
          the 100vw-28px available on narrow screens). */}
      <div className="ucxp-tk-dock-wrap">
        <div className="ucxp-tk-dock" style={{ maxWidth: '100%' }}>
          <CtrlBtn
            icon={local.mic ? <Mic size={20} /> : <MicOff size={20} />}
            label={local.mic ? t('call.muteMic') : t('call.unmuteMic')}
            active={local.mic}
            onClick={() => void toggleMic()}
          />
          {kind === 'video' ? (
            <>
              <CtrlBtn
                icon={local.cam ? <Video size={20} /> : <VideoOff size={20} />}
                label={local.cam ? t('call.camOff') : t('call.camOn')}
                active={local.cam}
                onClick={() => void toggleCam()}
              />
              {local.cam ? (
                <CtrlBtn
                  icon={<SwitchCamera size={20} />}
                  label={t('call.switchCamera')}
                  active={false}
                  onClick={() => void switchCamera()}
                />
              ) : null}
            </>
          ) : null}
          {typeof navigator !== 'undefined' && typeof navigator.mediaDevices?.getDisplayMedia === 'function' ? (
            <CtrlBtn
              icon={<MonitorUp size={20} />}
              label={local.screen ? t('call.stopScreenShare') : t('call.shareScreen')}
              active={local.screen}
              onClick={() => void toggleScreenShare()}
            />
          ) : null}
          <QualityMenu />
          {/* FACE PRIVACY needs an outgoing camera stream — audio-only calls
              have nothing to anonymize, so the control is hidden there. */}
          {kind === 'video' ? <PrivacyMenu /> : null}
          <span className="ucxp-tk-dock-sep" aria-hidden />
          <button
            type="button"
            onClick={() => hangup('HANGUP')}
            className="ucxp-tk-hangup"
            title={t('call.end')}
            aria-label={t('call.end')}
          >
            <PhoneOff size={21} aria-hidden />
          </button>
        </div>
      </div>
    </div>
  )
}

/* ═══════════════════════ the takeover ═══════════════════════ */

export default function CallTakeover({ onMinimize }: { onMinimize: () => void }) {
  const phase = useCall((s) => s.phase)
  const { t } = useI18n()

  if (phase === 'idle') return null

  return (
    <div className="ucxp-tk" role="dialog" aria-modal="true" aria-label={t('call.dialog')}>
      {phase === 'ringing-in' ? <RingingIn /> : phase === 'ringing-out' ? <RingingOut /> : <Live onMinimize={onMinimize} />}
    </div>
  )
}

/* ═══════════════════════ floating bar (minimized call) ═══════════════════════ */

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
  const title = conv ? (conv.type === 'DIRECT' ? other?.displayName ?? conv.name ?? t('call.call') : conv.name ?? t('call.call')) : t('call.call')

  const s = Math.max(0, Math.floor((now - (startedAt ?? now)) / 1000))
  const timeLabel = phase === 'live' && startedAt ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` : t('call.ringing')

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
