'use client'

// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER BY KAYAN ERKAMA — call overlay (Nothing OS).
//
// Fullscreen fixed overlay (z-[105] — AUDIT C4: above composer modals z-95,
// status viewer z-96, key shield z-96 and notification center z-97 so an
// incoming call is never painted behind open content; still under the
// beta gate (110) and screen shield (200)) for every call phase:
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
  ScanFace,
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
import { useI18n } from '@/lib/i18n'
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

/** Remote audio — hidden <audio autoplay> per the call spec.
 *  AUTOPLAY-PROOF (round-1 bugfix): browsers and sandboxed preview
 *  iframes can silently reject programmatic play() — which read to the
 *  user as "the call has no audio". The rejection now arms a one-tap
 *  [ENABLE AUDIO] pill: a real user gesture unlocks playback, so a
 *  blocked stream is never silently mute again. */
function PeerAudio({ stream, index = 0 }: { stream: MediaStream; index?: number }) {
  const ref = React.useRef<HTMLAudioElement | null>(null)
  const [blocked, setBlocked] = React.useState(false)
  React.useEffect(() => {
    const el = ref.current
    if (!el) return
    if (el.srcObject !== stream) el.srcObject = stream
    void el.play().catch(() => setBlocked(true))
  }, [stream])
  const unlock = React.useCallback(() => {
    const el = ref.current
    if (!el) return
    void el
      .play()
      .then(() => setBlocked(false))
      .catch(() => setBlocked(true))
  }, [])
  return (
    <>
      <audio ref={ref} autoPlay playsInline className="hidden" />
      {blocked ? (
        <button
          type="button"
          onClick={unlock}
          /* SQUISH FIX: base offset moved below the in-call error banner
             (which sits at safe+56 and can wrap to ~94px tall) so the
             unlock pill and the banner can never paint over each other. */
          style={{ top: `calc(env(safe-area-inset-top) + ${100 + index * 40}px)` }}
          className="font-ndot absolute left-1/2 z-20 -translate-x-1/2 border border-white/40 bg-black/85 px-4 py-2 text-[10px] tracking-[0.18em] text-white shadow-[0_0_40px_rgba(0,0,0,0.8)] transition-colors hover:border-white"
        >
          [TAP TO ENABLE AUDIO]
        </button>
      ) : null}
    </>
  )
}

/**
 * LIVE LINK METER — worst-case network quality across all peers, rendered
 * as a 3-bar ndot signal indicator in the live-call header. Fed by the
 * engine's getStats() poller (see calls.ts netQuality). Worst peer wins so
 * the meter never lies about a call someone in the mesh is struggling on.
 */
function LinkMeter() {
  const netQuality = useCall((s) => s.netQuality)
  const values = Object.values(netQuality)
  const worst = values.includes('poor') ? 'poor' : values.includes('ok') ? 'ok' : 'good'
  const bars = worst === 'good' ? 3 : worst === 'ok' ? 2 : 1
  const color = worst === 'good' ? 'bg-white/80' : worst === 'ok' ? 'bg-white/50' : 'bg-erk-red'
  return (
    <span
      className="flex items-end gap-[2px]"
      title={`LINK: ${worst.toUpperCase()}${values.length ? '' : ' (MEASURING)'}`}
      aria-label={`Network quality: ${worst}`}
    >
      <span className={bars >= 1 ? color : 'bg-white/15'} style={{ width: 3, height: 4 }} />
      <span className={bars >= 2 ? color : 'bg-white/15'} style={{ width: 3, height: 7 }} />
      <span className={bars >= 3 ? color : 'bg-white/15'} style={{ width: 3, height: 10 }} />
    </span>
  )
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
    /* SQUISH FIX: the pip's hard top-[76px]/[88px] ignored the notch — on
       notched phones the header (safe-area padded) painted over it. Both
       offsets now add env(safe-area-inset-top). */
    <div
      className="absolute right-3 z-10 aspect-video w-28 overflow-hidden border border-white/25 bg-[#050505] top-[calc(env(safe-area-inset-top)+76px)] sm:top-[calc(env(safe-area-inset-top)+88px)] sm:w-44"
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

// ── LIVE-CALL FACE PRIVACY (Part 1: calls) ───────────────

/** Live anonymizer status badge — honest, fail-visible. */
function CallPrivacyBadge() {
  const on = useCall((s) => s.callPrivacyOn)
  const stats = useCall((s) => s.callPrivacyStats)
  if (!on) return null
  const label =
    stats?.state === 'fail-closed'
      ? 'PRIVACY HOLD'
      : stats?.state === 'degraded'
        ? 'DEGRADED'
        : stats?.engineState !== 'ready'
          ? 'ENGINE…'
          : `${stats.faceCount} BLURRED`
  const tone =
    stats?.state === 'fail-closed' || stats?.engineState !== 'ready'
      ? 'border-erk-red bg-erk-red/25 text-white'
      : stats?.state === 'degraded'
        ? 'border-amber-400/70 bg-amber-500/20 text-amber-100'
        : 'border-emerald-400/60 bg-emerald-500/15 text-emerald-100'
  return (
    <div
      className={`font-ndot pointer-events-none border px-2 py-1 text-[8px] tracking-[0.14em] ${tone}`}
      aria-live="polite"
    >
      {`[FACES::${label}]`}
    </div>
  )
}

/** In-call privacy controls — master switch, fail-closed, per-face
 *  exclusions, mode/strength. All updates are LIVE (no reconnection). */
function CallPrivacyMenu() {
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
    document.addEventListener('mousedown', onDoc)
    return () => document.removeEventListener('mousedown', onDoc)
  }, [open])

  return (
    <div className="relative" ref={wrapRef}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        title={t('call.facePrivacy')}
        aria-label={t('call.facePrivacy')}
        aria-expanded={open}
        className={`font-ndot flex h-12 min-w-12 items-center gap-1 border px-2.5 text-[9px] tracking-[0.12em] shadow-[inset_0_1px_0_rgba(255,255,255,0.22),0_8px_24px_-10px_rgba(0,0,0,0.6)] backdrop-blur-md transition-colors duration-150 ${
          on
            ? 'border-emerald-400/70 bg-emerald-500/15 text-emerald-200 hover:border-emerald-300'
            : 'border-white/25 bg-white/[0.06] text-white/80 hover:border-white/50'
        }`}
      >
        <ScanFace size={14} aria-hidden />
        {on ? 'ON' : 'OFF'}
      </button>

      {open ? (
        <div className="lg-menu absolute bottom-full left-1/2 mb-2 w-60 -translate-x-1/2 space-y-2 border border-white/25 p-3">
          {/* master switch */}
          <button
            type="button"
            onClick={() => void setCallFaceBlur(!on)}
            className={`font-ndot w-full border px-3 py-2.5 text-left text-[9px] tracking-[0.14em] transition-colors ${
              on ? 'border-emerald-400/60 bg-emerald-500/15 text-emerald-200' : 'border-white/25 text-white/70 hover:bg-white/10'
            }`}
          >
            {on ? t('call.facePrivacyOn') : t('call.facePrivacyOff')}
          </button>

          {on && stats ? (
            <>
              {/* honest engine state */}
              <div className="font-mono text-[8px] uppercase tracking-wider text-white/50">
                {`ENGINE ${stats.engineState} · DET ${stats.detectionFps}fps · ${stats.faceCount} FACES`}
              </div>

              {/* fail-closed toggle */}
              <button
                type="button"
                onClick={() => updateCallPrivacy({ failClosed: !privacyClient.callFailClosed })}
                className="font-ndot flex w-full items-center justify-between border border-white/20 px-3 py-2 text-[9px] tracking-[0.12em] text-white/75 hover:bg-white/10"
              >
                <span>{t('call.failClosed')}</span>
                <span className={privacyClient.callFailClosed ? 'text-emerald-300' : 'text-white/40'}>
                  {privacyClient.callFailClosed ? '[ON]' : '[OFF]'}
                </span>
              </button>

              {/* mode + strength */}
              <div className="flex items-center gap-2">
                {(['blur', 'pixelate', 'solid'] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => updateCallPrivacy({ mode: m })}
                    className={`font-ndot flex-1 border px-1 py-1.5 text-[8px] uppercase tracking-[0.1em] ${
                      privacyClient.faceMode === m
                        ? 'border-white bg-white text-black'
                        : 'border-white/25 text-white/60 hover:bg-white/10'
                    }`}
                  >
                    {t(`face.mode.${m}`)}
                  </button>
                ))}
              </div>
              <label className="flex items-center justify-between gap-2 text-[8px] uppercase tracking-wider text-white/50">
                {t('face.strength')}
                <input
                  type="range"
                  min={1}
                  max={10}
                  defaultValue={privacyClient.faceStrength}
                  onChange={(e) => updateCallPrivacy({ strength: Number(e.target.value) })}
                  className="w-28"
                />
              </label>

              {/* per-face exclusions */}
              {stats.faceIds.length > 0 ? (
                <div>
                  <NDotText className="mb-1 block text-[7px] tracking-[0.18em] text-white/40">
                    {t('call.faceChips')}
                  </NDotText>
                  <div className="flex flex-wrap gap-1">
                    {stats.faceIds.map((id) => (
                      <button
                        key={id}
                        type="button"
                        onClick={() => toggleCallFace(id)}
                        className="font-mono rounded border border-white/30 px-1.5 py-0.5 text-[8px] text-white/70 hover:border-white/60"
                      >
                        {`F${id} ⤫`}
                      </button>
                    ))}
                  </div>
                </div>
              ) : null}

              <button
                type="button"
                onClick={clearCallManualBoxes}
                className="font-ndot w-full border border-white/20 px-3 py-1.5 text-[8px] tracking-[0.12em] text-white/50 hover:bg-white/10"
              >
                {t('call.clearManual')}
              </button>
            </>
          ) : null}

          <NDotText className="block text-[7px] leading-relaxed tracking-[0.16em] text-white/35">
            {t('call.facePrivacyExpl')}
          </NDotText>
        </div>
      ) : null}
    </div>
  )
}

function QualityMenu() {
  const { t } = useI18n()
  const [open, setOpen] = React.useState(false)
  const quality = useCall((s) => s.quality)
  const setQuality = useCall((s) => s.setQuality)
  // AUDIT F10 — the encoder's ACTUAL send resolution (first live peer entry).
  const achievedRes = useCall((s) => s.achievedRes)
  const actualRes = React.useMemo(() => {
    for (const v of Object.values(achievedRes)) if (v) return v
    return null
  }, [achievedRes])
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
        title={
          actualRes
            ? `${t('call.qualityProfile')} — SENDING ${actualRes.w}×${actualRes.h}`
            : t('call.qualityProfile')
        }
        aria-label={t('call.qualityProfile')}
        className="font-ndot flex h-12 min-w-12 items-center gap-1 border border-white/25 px-2.5 text-[9px] tracking-[0.12em] text-white/80 transition-colors duration-150 hover:border-white/50"
      >
        [VIDEO::{qualityLabel(quality)}]
        <ChevronUp size={12} aria-hidden />
      </button>
      {/* AUDIT F10 — HONEST RESOLUTION LABEL: the profile label says what was
          REQUESTED; this chip shows what the encoder is ACTUALLY sending, so
          a camera-less-4K capture or an active congestion step can never be
          silently hidden behind a "UHD" badge. */}
      {actualRes ? (
        <span
          className="font-ndot pointer-events-none absolute -top-4 left-1/2 -translate-x-1/2 whitespace-nowrap text-[7px] tracking-[0.16em] text-white/45"
          aria-live="polite"
        >
          {`[SENDING::${actualRes.w}×${actualRes.h}]`}
        </span>
      ) : null}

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
  const { t } = useI18n()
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
      className="relative flex h-full flex-col overflow-y-auto px-6 pt-6 text-center"
      /* SQUISH FIX: keyboard/permission prompts eat the bottom of the
         viewport on phones — the scroll column now keeps a guaranteed
         bottom clearance (safe-area aware) so ACCEPT/DECLINE always
         scrolls back into view. */
      style={{
        ...DOT_GRID_STYLE,
        paddingBottom: 'max(2.5rem, calc(env(safe-area-inset-bottom, 0px) + 1.5rem))',
      }}
    >
      <div className="mx-auto my-auto flex w-full flex-col items-center gap-5">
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
            {conv?.name ? t('call.inChannel', { name: conv.name }) : t('call.directChannel')}
          </NDotText>
        </div>

        <div className="flex items-center gap-2">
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

      <div className="mt-6 flex items-center justify-center gap-3">
        <ErkButton
          variant="primary"
          size="lg"
          onClick={() => void acceptCall()}
          className="h-14 bg-white px-8 text-black hover:bg-white/85 active:bg-white/70"
          title="Accept the encrypted call"
        >
          <Phone size={18} aria-hidden />
          {t('call.accept')}
        </ErkButton>
        <ErkButton
          variant="danger"
          size="lg"
          onClick={() => declineCall()}
          className="h-14 px-8"
          title="Decline the call"
        >
          <PhoneOff size={18} aria-hidden />
          {t('call.decline')}
        </ErkButton>
      </div>

      <NDotText className="mt-5 pb-2 text-[8px] tracking-[0.2em] text-white/35">
        [DTLS-SRTP MEDIA :: RELAY SEES SDP ONLY]
      </NDotText>
    </div>
  )
}

function RingingOutScreen() {
  const { t } = useI18n()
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
      className="relative flex h-full flex-col overflow-y-auto px-6 pt-6 text-center"
      /* SQUISH FIX (same as RingingInScreen): guaranteed bottom clearance
         so CANCEL stays reachable when permission prompts compress the
         viewport. */
      style={{
        ...DOT_GRID_STYLE,
        paddingBottom: 'max(2.5rem, calc(env(safe-area-inset-bottom, 0px) + 1.5rem))',
      }}
    >
      <div className="mx-auto my-auto flex w-full flex-col items-center gap-4">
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
          {t('call.ringing')} <DotSpinner />
        </NDotText>
        <NDotText className="text-[10px] tracking-[0.22em] text-white/50">{target}</NDotText>

        <div className="flex flex-wrap items-center justify-center gap-2">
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
        className="mt-6 h-14 px-8"
        title="Cancel the call"
      >
        <PhoneOff size={18} aria-hidden />
        {t('call.cancel')}
      </ErkButton>

      <NDotText className="mt-5 pb-2 text-[8px] tracking-[0.2em] text-white/35">
        [AUTO-CANCEL AFTER 90S :: NO ANSWER]
      </NDotText>
    </div>
  )
}

function LiveScreen() {
  const { t } = useI18n()
  const peers = useCall((s) => s.peers)
  const peerStreams = useCall((s) => s.peerStreams)
  const local = useCall((s) => s.local)
  const kind = useCall((s) => s.kind)
  const startedAt = useCall((s) => s.startedAt)
  const error = useCall((s) => s.error)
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
          <LinkMeter />
          {/* SQUISH FIX: the anonymizer badge used to be absolutely pinned
              at left-3/top-3 — exactly on top of the [CALL::ENCRYPTED]
              header badge (both z-10). It now lives inside the header row. */}
          <CallPrivacyBadge />
        </div>
      </header>

      <LocalPip />

      {/* IN-CALL ERROR BANNER (round-1 bugfix): the store's error field was
          dead code — device/permission failures mid-call only surfaced as a
          transient toast that vanished behind the fullscreen overlay. The
          banner lives INSIDE the call so the reason is never invisible.
          SQUISH FIX: the old max-w-[92vw] let a wide banner run over the
          LocalPip column (right-3, top ~76px) — it is now width-capped so
          it wraps before reaching the pip on any screen size. */}
      {error ? (
        <div
          role="alert"
          className="font-ndot absolute left-1/2 top-16 z-20 w-max max-w-[min(92vw,calc(100vw-9.5rem))] -translate-x-1/2 border border-erk-red bg-black/90 px-4 py-2.5 text-[10px] leading-relaxed tracking-[0.14em] text-erk-red shadow-[0_0_40px_rgba(0,0,0,0.85)] sm:max-w-[min(92vw,calc(100vw-13rem))]"
          style={{ top: 'calc(env(safe-area-inset-top) + 56px)' }}
        >
          {error}
        </div>
      ) : null}

      {/* video grid — SQUISH FIX: the scroll column is a flex column and the
          grid carries my-auto, so 1-2 peer tiles center vertically in the
          space between header and dock instead of hugging the top; auto
          margins collapse on overflow so tall meshes still scroll from the
          top with nothing clipped. The max-height media variant returns
          space to the video on landscape phones where the dock is a single
          row anyway. */}
      <div className="erk-scroll flex h-full flex-col overflow-y-auto px-3 pb-44 pt-24 [@media(max-height:560px)]:pb-36 [@media(max-height:560px)]:pt-20">
        <div className="mx-auto my-auto grid w-full max-w-5xl grid-cols-1 gap-1 sm:grid-cols-2 lg:grid-cols-3">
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
      {Object.entries(peerStreams).map(([uid, stream], i) => (
        <PeerAudio key={`a-${uid}`} stream={stream} index={i} />
      ))}

      {/* controls dock — bottom center, safe-area aware */}
      <div
        className="absolute inset-x-0 bottom-0 z-10 flex justify-center"
        style={{ paddingBottom: 'calc(env(safe-area-inset-bottom) + 14px)' }}
      >
        <div className="erk-fade-up flex flex-wrap items-center justify-center gap-1.5 border border-white/25 bg-[#0b0b0c]/95 px-2 py-2">
          <CtrlButton
            icon={local.mic ? <Mic size={20} /> : <MicOff size={20} className="text-erk-red" />}
            label={local.mic ? t('call.unmuteMic') : t('call.muteMic')}
            active={local.mic}
            onClick={() => void toggleMic()}
          />
          <CtrlButton
            icon={local.cam ? <Video size={20} /> : <VideoOff size={20} className="text-erk-red" />}
            label={local.cam ? t('call.camOff') : t('call.camOn')}
            active={local.cam}
            onClick={() => void toggleCam()}
          />
          {kind === 'video' && local.cam ? (
            <CtrlButton
              icon={<SwitchCamera size={20} />}
              label={t('call.switchCamera')}
              active={false}
              onClick={() => void switchCamera()}
            />
          ) : null}
          {/* SCREEN SHARE — only rendered when the browser can do it at all
              (mobile browsers without getDisplayMedia never see the button,
              instead of a dead control that errors on tap). NOTE: the check
              is typeof === 'function' — a bare `?.` on a method is always
              truthy and TypeScript flags it as such. */}
          {typeof navigator !== 'undefined' &&
          typeof navigator.mediaDevices?.getDisplayMedia === 'function' ? (
            <CtrlButton
              icon={<ScreenShare size={20} />}
              label={local.screen ? t('call.stopScreenShare') : t('call.shareScreen')}
              active={local.screen}
              onClick={() => void toggleScreenShare()}
            />
          ) : null}
          <QualityMenu />
          <CallPrivacyMenu />
          <span className="mx-0.5 hidden h-10 w-px bg-white/15 sm:block" aria-hidden />
          <button
            type="button"
            onClick={() => hangup('HANGUP')}
            title={t('call.hangup')}
            aria-label={t('call.hangup')}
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
  const { t } = useI18n()

  if (phase === 'idle') return null
  // BUGFIX ("no screen takeover"): the ringing-in phase used to hand off to
  // the non-blocking CallDock bar on mobile — incoming calls were easy to
  // miss and there was no takeover at all. The fullscreen ring now renders
  // on mobile TOO; the dock stays only for desktop-canvas consumers.
  if (phase === 'ringing-in' && compact) return null

  return (
    <div
      className="fixed inset-0 z-[105] bg-black text-white"
      role="dialog"
      aria-modal="true"
      aria-label={t('call.dialog')}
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
