'use client'

// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER BY KAYAN ERKAMA — WebRTC call engine.
//
// 1:1 AND GROUP MESH calling over the trusted realtime relay
// (mini-services/erkama-realtime on :3005). Media is PURE P2P —
// DTLS-SRTP flows directly between members; the relay only sees
// opaque SDP blobs + ICE candidates. No TURN server is deployed
// on this instance (see honest limitations at the bottom of this
// file), so both peers need to reach each other directly or via
// STUN-reflexive routes.
//
// Architecture:
//   • `useCall`  — zustand store (phase, peers, tracks, timers)
//   • engine     — module-level mesh: one RTCPeerConnection per
//                 remote participant, PERFECT NEGOTIATION
//                 (polite/impolite by userId ordering) so offers
//                 can collide safely in a group mesh.
//   • realtime.ts routes the six socket events into this module
//     through rtOnCallEvent().
// ─────────────────────────────────────────────────────────────

import { candidatePassesShield as passesShield } from '@/lib/ip-shield'
import { create } from 'zustand'
import type {
  CallKind,
  CallQualityProfile,
  SoundId,
} from '@/lib/contracts'
import { useErkama } from '@/lib/store'
import { recordCallLog, type CallLogOutcome } from '@/lib/call-log'
import { playSound, startRingtone, vibratePattern, primeNotifications } from '@/lib/sound'
import { notifyIncomingCall, pushCallRing } from '@/lib/notify'
import { nativeIncomingCall, nativeCallStarted, nativeCallEnded, nativeNotification, isNativeShell } from '@/lib/native-bridge'
import {
  rtCallHangup,
  rtCallInvite,
  rtCallJoin,
  rtCallLeave,
  rtCallSignal,
  rtCallState,
  rtOnCallEvent,
} from '@/lib/realtime'

// ─────────────────────────────────────────────────────────────
// PRIVACY.md — IP SHIELD (settings.ipShield, default ON)
//
// • iceCandidatePoolSize is forced to 0 when the shield is on
//   (no speculative pre-gathering of host candidates).
// • HOST candidates whose address is a RAW IPv4/IPv6 (not an
//   mDNS `<uuid>.local` hostname) are stripped BOTH before we
//   emit them and before addIceCandidate accepts them
//   (candidatePassesShield / sanitizeCandidate logic below).
//   srflx (STUN reflexive — public NAT IP) and relay candidates
//   are kept so connectivity survives.
// • HONEST LIMITATION: modern browsers (Chrome 74+, Safari
//   12.1+, Firefox 60+) ALREADY hide LAN IPs by replacing host
//   candidate addresses with mDNS `.local` names; this filter is
//   a second line of defense for enterprise/policy contexts
//   where mDNS obfuscation is disabled. It is best-effort and
//   cannot hide the srflx public IP (required for NAT traversal).
// ─────────────────────────────────────────────────────────────

// ── Types ───────────────────────────────────────────────────

export type CallPhase = 'idle' | 'ringing-out' | 'ringing-in' | 'live'

export interface CallPeerMeta {
  displayName: string
  accent: string
  mic: boolean
  cam: boolean
  screen: boolean
  /** 'failed' = ICE exhausted every restart — the network blocked the media
   *  route (symmetric NAT / CGNAT with no TURN). Distinct from 'ended'
   *  (the peer genuinely left) so the UI can explain WHY nothing was heard. */
  state: 'connecting' | 'live' | 'ended' | 'failed'
}

export interface CallStoreState {
  /** 'idle' = no call; overlay renders only when phase !== 'idle'. */
  phase: CallPhase
  callId: string | null
  conversationId: string | null
  kind: CallKind
  quality: CallQualityProfile
  /** Remote participants of the CURRENT call. */
  peers: Record<string, CallPeerMeta>
  /** userId → remote MediaStream mirror (video+audio tracks). */
  peerStreams: Record<string, MediaStream>
  /** LIVE NETWORK QUALITY per peer (getStats RTT) — drives the overlay meter. */
  netQuality: Record<string, 'good' | 'ok' | 'poor'>
  /** ICE route label per peer ('direct p2p', 'relayed via TURN (udp)', …)
   *  — the QualityMenu shows it so a "connecting forever" situation is
   *  diagnosable without devtools. */
  netRoute: Record<string, string>
  /** AUDIT F10 — ACTUAL encoded send resolution per peer (getStats outbound-rtp
   *  frameWidth/Height). The profile label says what was REQUESTED; this says
   *  what is really leaving the encoder, so "2160p" can never lie when the
   *  camera or a congestion ladder caps the stream lower. */
  achievedRes: Record<string, { w: number; h: number } | null>
  /** Local capture state. */
  local: { mic: boolean; cam: boolean; screen: boolean }
  /** Local camera/mic stream (ref — not serialized). */
  localStream: MediaStream | null
  /** Active screen-share capture, when sharing. */
  screenStream: MediaStream | null
  startedAt: number | null
  /** Mic mute shortcut (= !local.mic). */
  muted: boolean
  /** Incoming call originator (ringing-in only). */
  fromUserId: string | null
  fromDisplayName: string | null
  /** Last engine error for toasts. */
  error: string | null

  // ── LIVE-CALL FACE PRIVACY (Part 1: calls) ──
  /** Anonymizer running on the outgoing video track. */
  callPrivacyOn: boolean
  /** Live anonymizer stats — the overlay badge reads this. */
  callPrivacyStats: import('@/lib/privacy/call-anonymizer').CallPrivacyStats | null

  // ── Actions ──
  startCall: (conversationId: string, kind: CallKind, quality?: CallQualityProfile) => Promise<void>
  acceptCall: () => Promise<void>
  declineCall: () => void
  hangup: (reason?: string) => void
  toggleMic: () => Promise<void>
  toggleCam: () => Promise<void>
  toggleScreenShare: () => Promise<void>
  setQuality: (q: CallQualityProfile) => Promise<void>
  /** Flip the active camera between front ('user') and rear ('environment') mid-call. */
  switchCamera: () => Promise<boolean>
  /** Enable/disable outgoing face anonymization (works mid-call). */
  setCallFaceBlur: (on: boolean) => Promise<void>
  /** Live option updates for the running anonymizer. */
  updateCallPrivacy: (patch: Partial<import('@/lib/privacy/call-anonymizer').CallPrivacyOptions>) => void
  /** Exclude/include one tracked face from anonymization. */
  toggleCallFace: (id: number) => void
  /** Add a manual anonymization box (normalized). */
  addCallManualBox: (box: { x: number; y: number; w: number; h: number }) => void
  clearCallManualBoxes: () => void
}

// ── Quality profiles ─────────────────────────────────────────

/**
 * maxBitrate per profile — WITHOUT this the browser encoder defaults to
 * ~1–2.5 Mbps and quietly downcales, so "UHD" would be a label, not a
 * reality. We pin the RTP sender encodings (see applySenderEncodings)
 * so 1080p really ships ~5 Mbps and 2160p really ships ~18 Mbps at
 * native resolution (scaleResolutionDownBy = 1).
 */
const QUALITY_PROFILES: Record<
  CallQualityProfile,
  { width: number; height: number; fps: number; maxBitrate: number; label: string }
> = {
  '720p': { width: 1280, height: 720, fps: 30, maxBitrate: 2_500_000, label: 'HD READY' },
  '1080p': { width: 1920, height: 1080, fps: 30, maxBitrate: 5_000_000, label: 'HD' },
  '2160p': { width: 3840, height: 2160, fps: 30, maxBitrate: 18_000_000, label: 'UHD' },
}

/** ndot label for a profile — used by overlay + launcher. */
export function qualityLabel(q: CallQualityProfile): string {
  return QUALITY_PROFILES[q].label
}

/**
 * getUserMedia constraints for a profile. `ideal` (not `exact`) is used so
 * weaker cameras degrade GRACEFULLY — a 4K-less webcam still joins a 2160p
 * call at its native max resolution instead of throwing OverconstrainedError.
 * Audio is always Opus: that is the mandatory-to-use default audio codec in
 * Chrome/Firefox/Safari WebRTC stacks; we deliberately do NOT munge the SDP
 * m-line (codec reordering breaks renegotiation on some browsers).
 */
function mediaConstraints(kind: CallKind, quality: CallQualityProfile): MediaStreamConstraints {
  const v = QUALITY_PROFILES[quality]
  return {
    audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    video:
      kind === 'video'
        ? {
            // FRONT selfie camera by default (mobile requirement) with
            // graceful fallback — `ideal`, never `exact`, and acquireLocalMedia
            // retries without facingMode if the device rejects it.
            facingMode: 'user',
            width: { ideal: v.width },
            height: { ideal: v.height },
            frameRate: { ideal: v.fps, max: v.fps },
          }
        : false,
  }
}

const AUDIO_ONLY_CONSTRAINTS: MediaStreamConstraints = {
  audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
  video: false,
}

/**
 * Turn a getUserMedia failure into an ACTIONABLE ndot message — the user
 * always knows WHY the mic/camera prompt did not appear and what to do.
 */
function mediaErrorMessage(err: unknown, kind: CallKind): string {
  const want = kind === 'video' ? 'CAMERA + MICROPHONE' : 'MICROPHONE'
  if (!(typeof navigator !== 'undefined' && navigator.mediaDevices?.getUserMedia)) {
    return 'MEDIA UNAVAILABLE — THIS PAGE IS NOT A SECURE CONTEXT. OPEN THE APP VIA HTTPS (OR LOCALHOST) AND RELOAD'
  }
  // EMBEDDED FRAME (preview panel / LMS iframe): browsers only grant
  // camera + microphone to iframes the HOST explicitly allow-listed via
  // <iframe allow="camera; microphone">. A plain NotAllowedError here is
  // almost always the frame policy, NOT the user's site permission — the
  // only fix is opening the app as a top-level tab.
  const embedded =
    typeof window !== 'undefined' &&
    (() => {
      try {
        return window.self !== window.top
      } catch {
        return true // cross-origin access to window.top throws = embedded
      }
    })()
  if (embedded) {
    return `${want} BLOCKED BY THE EMBEDDED PREVIEW FRAME — USE "OPEN IN NEW TAB" (ABOVE THE PREVIEW) SO THE BROWSER CAN ASK FOR MIC/CAMERA ACCESS, THEN CALL AGAIN`
  }
  const name = err instanceof DOMException ? err.name : err instanceof Error ? err.name : ''
  // Firefox-specific: permissions live in Page Info (right-click address bar →
  // “Permissions” or the icon left of the URL) and a reload is REQUIRED after
  // granting — the running page never gains the permission retroactively.
  const isFirefox =
    typeof navigator !== 'undefined' && /firefox|fxios/i.test(navigator.userAgent)
  const grantHint = isFirefox
    ? `OPEN PAGE INFO (ⓘ ICON LEFT OF THE ADDRESS BAR) → PERMISSIONS → SET CAMERA+MICROPHONE TO ALLOW, THEN RELOAD AND CALL AGAIN`
    : `CLICK THE LOCK / CAMERA ICON IN THE ADDRESS BAR, SET BOTH TO ALLOW, THEN RELOAD`
  switch (name) {
    case 'NotAllowedError':
    case 'SecurityError':
      return `${want} BLOCKED BY BROWSER — ${grantHint}`
    case 'NotFoundError':
    case 'OverconstrainedError':
      return `NO ${want} DEVICE FOUND — CONNECT A ${kind === 'video' ? 'CAMERA AND MIC' : 'MIC'} AND RETRY`
    case 'NotReadableError':
      return `${want} IS IN USE BY ANOTHER APP (ZOOM/TEAMS/OTHER TAB?) — CLOSE IT AND RETRY`
    default:
      return `MIC / CAMERA PERMISSION DENIED — GRANT ACCESS TO ${want} TO CALL`
  }
}

async function acquireLocalMedia(kind: CallKind, quality: CallQualityProfile): Promise<MediaStream> {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error('MEDIA_DEVICES_UNAVAILABLE')
  let stream: MediaStream
  try {
    stream = await navigator.mediaDevices.getUserMedia(mediaConstraints(kind, quality))
  } catch (err) {
    // GRACEFUL FALLBACK: devices without a controllable facingMode (desktop
    // webcams, Android WebView edge cases) must still join — retry without it.
    const name = err instanceof DOMException ? err.name : ''
    if (kind === 'video' && (name === 'OverconstrainedError' || name === 'NotAllowedError' || name === 'NotReadableError' || name === 'NotFoundError')) {
      const c = mediaConstraints(kind, quality)
      if (c.video && typeof c.video === 'object') {
        const relaxed = { ...c, video: { ...(c.video as MediaTrackConstraints) } }
        delete (relaxed.video as MediaTrackConstraints).facingMode
        stream = await navigator.mediaDevices.getUserMedia(relaxed)
      } else {
        throw err
      }
    } else {
      throw err
    }
  }
  // contentHint tells the encoder what the stream IS: 'motion' favors
  // frame rate for camera video ('detail' would blur motion into artifacts).
  if (kind === 'video') {
    const vt = stream.getVideoTracks()[0]
    if (vt) {
      try {
        vt.contentHint = 'motion'
      } catch {
        // Firefox pre-2023 ignores contentHint — harmless
      }
    }
  }
  return stream
}

/**
 * Pin the RTP sender encodings so the chosen quality profile actually
 * reaches the wire: native resolution (no downscale), profile bitrate,
 * profile frame rate. Best-effort — Safari/older browsers may ignore
 * parts of this; the call still works, just browser-tuned quality.
 */
function applySenderEncodings(conn: PeerConn, quality: CallQualityProfile): void {
  const q = QUALITY_PROFILES[quality]
  try {
    if (conn.videoSender) {
      const p = conn.videoSender.getParameters()
      if (!p.encodings || p.encodings.length === 0) p.encodings = [{}]
      p.encodings[0].maxBitrate = q.maxBitrate
      p.encodings[0].scaleResolutionDownBy = 1 // native — no encoder downscale
      p.encodings[0].maxFramerate = q.fps
      void conn.videoSender.setParameters(p).catch((err) => dbg('video params rejected', err))
    }
    if (conn.audioSender) {
      const p = conn.audioSender.getParameters()
      if (!p.encodings || p.encodings.length === 0) p.encodings = [{}]
      p.encodings[0].maxBitrate = 64_000 // fullband Opus voice headroom
      void conn.audioSender.setParameters(p).catch((err) => dbg('audio params rejected', err))
    }
  } catch (err) {
    dbg('sender params failed', err)
  }
}

// ── ICE / IP shield helpers ──────────────────────────────────

// ── ICE servers ──────────────────────────────────────────────
// STUN (direct/reflexive routes) is always on: Google + Cloudflare.
//
// TURN: the previous default (openrelay.metered.ca) is DEAD — the
// domain now blackholes (DNS 100::1), yet its four dead endpoints
// were still being gathered on EVERY call, adding seconds of ICE
// latency and zero connectivity. TURN is now OPT-IN via env so the
// owner can plug a healthy relay without touching code:
//   UCXP_TURN_URL  (comma-separated turn:/turns: URLs)
//   UCXP_TURN_USER / UCXP_TURN_CRED
// HONEST LIMITATION: without TURN, peers behind symmetric NATs /
// carrier-grade NAT on different networks may fail to connect —
// media is pure P2P here (DTLS-SRTP), so a TURN relay would only
// ever forward ciphertext, never read it. The connectivity watchdog
// below drives aggressive ICE restarts to squeeze out every direct
// route before giving up.
const STUN_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun.cloudflare.com:3478' }, // anycast backup
  { urls: 'stun:stun2.l.google.com:19302' }, // CALLS-WAVE: wider fleet = more srflx sources
]

// ── TURN FALLBACK FLEET (CALLS RELIABILITY WAVE) ───────────
// CROSS-NETWORK CALLS: pure-STUN meshes die behind symmetric NAT /
// carrier CGNAT / strict office firewalls — both peers gather srflx
// candidates that can never reach each other and the call spins on
// "connecting…" forever. A TURN relay is the only working fallback.
//
// Verified 2026-12: every free public anonymous TURN (openrelay.
// metered.ca — DNS blackhole 100::1, anyangle.moe, viagenie, sipgate,
// reelsin) is DEAD; Cloudflare's global TURN (turn.cloudflare.com) is a
// managed service requiring generated credentials; Twilio's requires an
// account. So TURN stays OPT-IN via env — plug a healthy relay without
// touching code:
//   UCXP_TURN_URL  (comma-separated turn:/turns: URLs)
//   UCXP_TURN_USER / UCXP_TURN_CRED
// PRIVACY: media stays E2E regardless — a TURN relay only ever forwards
// DTLS-SRTP ciphertext; the operator learns endpoint IPs + timing only.
const ENV_TURN_URLS = (process.env.UCXP_TURN_URL || '')
  .split(',')
  .map((u) => u.trim())
  .filter(Boolean)

const TURN_SERVERS: RTCIceServer[] =
  ENV_TURN_URLS.length > 0
    ? [
        {
          urls: ENV_TURN_URLS,
          username: process.env.UCXP_TURN_USER || undefined,
          credential: process.env.UCXP_TURN_CRED || undefined,
        },
      ]
    : []

/** Full ICE fleet: STUN (direct/reflexive routes) + TURN (cross-NAT fallback, env opt-in). */
const ICE_SERVERS: RTCIceServer[] = [...STUN_SERVERS, ...TURN_SERVERS]

let shieldRelaxed = false

/** IP Shield gate — see src/lib/ip-shield.ts for the rules and their limits. */
export function candidatePassesShield(
  candidateLine: string | null | undefined,
  ipShield: boolean,
): boolean {
  return passesShield(candidateLine, ipShield, shieldRelaxed)
}

/**
 * Best-effort `sanitizeCandidate()` — returns the init object when it passes
 * the shield, or null when it must be dropped. Applied in BOTH directions
 * (outbound in onicecandidate, inbound before addIceCandidate). See the
 * PRIVACY.md block at the top of the file for what this honestly does and
 * does not protect against.
 */
export function sanitizeCandidate(
  cand: RTCIceCandidateInit | null | undefined,
  ipShield: boolean,
): RTCIceCandidateInit | null {
  if (!cand || typeof cand.candidate !== 'string') return null
  if (!candidatePassesShield(cand.candidate, ipShield)) return null
  return cand
}

// ── Engine state (module scope, outside the store) ──────────

interface PeerConn {
  userId: string
  pc: RTCPeerConnection
  /** PERFECT NEGOTIATION: polite side rolls back on offer collision. */
  polite: boolean
  makingOffer: boolean
  ignoreOffer: boolean
  settingRemoteAnswerPending: boolean
  /** Candidates that arrived before the remote description did. */
  pendingCandidates: RTCIceCandidateInit[]
  /** Mirror of everything the remote sends us (audio + video tracks). */
  stream: MediaStream
  audioSender?: RTCRtpSender
  videoSender?: RTCRtpSender
  restarts: number
  /** Connectivity watchdog — relaxes the IP shield when ICE stalls. */
  shieldWatchdog: ReturnType<typeof setTimeout> | null
  /** DISCONNECTED grace timer — fires forceIceRestart if the link does
   *  not return to 'connected' within the window (Wi-Fi blips heal
   *  silently; anything longer needs a REAL restart, not hope). */
  disconnectTimer: ReturnType<typeof setTimeout> | null
  /** LIVE NETWORK QUALITY — getStats() poller handle + rolling state. */
  statsTimer: ReturnType<typeof setInterval> | null
  poorSamples: number
  /** Consecutive GOOD samples — drives the auto-upgrade back to the profile. */
  goodSamples: number
  netQuality: 'good' | 'ok' | 'poor'
  /** AUDIT F9 — congestion-ladder state. The old auto-downgrade keyed on RTT
   *  alone (350ms ⇒ poor) and halved the bitrate every 3 samples down to a
   *  300kbps floor at scale-2 — a high-latency-but-fat link (satellite, VPN,
   *  intercontinental path) was crushed to ~480p-class video while the UI
   *  still advertised UHD. Downgrades now key on MEASURED loss + throughput
   *  collapse, use a gentler ladder with a resolution-appropriate floor, and
   *  RTT only feeds the informational meter. */
  downStep: number
  prevBytesSent: number | null
  prevStatsAt: number | null
}

const conns = new Map<string, PeerConn>()
let localStream: MediaStream | null = null
let micTrack: MediaStreamTrack | null = null
let camTrack: MediaStreamTrack | null = null
let activeScreenStream: MediaStream | null = null
/** Current active camera lens — flipped by switchCamera() mid-call. */
let camFacing: 'user' | 'environment' = 'user'
let stopRinging: (() => void) | null = null
let ringTimeoutTimer: ReturnType<typeof setTimeout> | null = null // 45s incoming → missed
let noAnswerTimer: ReturnType<typeof setTimeout> | null = null // 90s outgoing → no answer
// ── LIVE-CALL FACE PRIVACY ──
// The RAW camera track NEVER enters a peer connection while the
// anonymizer is attached — peers only receive the processed canvas.
let callAnonymizer: import('@/lib/privacy/call-anonymizer').CallAnonymizerHandle | null = null
let rawCamTrack: MediaStreamTrack | null = null
let unsubStats: (() => void) | null = null
/**
 * PRE-WARMED MEDIA — incoming calls capture mic/camera the moment the ring
 * starts, in parallel with the ringtone. When the user hits ACCEPT the
 * permission prompt is already answered and the stream is already flowing:
 * accept→live drops from ~1-3s (getUserMedia cold) to ~50ms (stream swap).
 * Cleared on decline/miss/hangup so we never hold the camera hostage.
 */
let prewarmed: { kind: CallKind; quality: CallQualityProfile; stream: MediaStream } | null = null
/** userId → displayName of everyone who joined the current call (incl. self). */
let roster: Record<string, string> = {}

/** Reasons that can ONLY originate from a callee who never joined (busy
 *  replies). A LIVE receiver ignores these so a group call is not killed by
 *  another member declining the same ring. */
const BUSY_REPLY_REASONS = new Set(['DECLINED', 'MISSED', 'UNAVAILABLE', 'NO ANSWER', 'BUSY'])

function dbg(...args: unknown[]) {
  console.debug('[ERK CALL]', ...args)
}

function settings(): { ringtone: SoundId; ipShield: boolean; backgroundAlerts: boolean } {
  const s = useErkama.getState().me?.settings
  return {
    ringtone: (s?.ringtone as SoundId) ?? 'real-ring',
    ipShield: s?.ipShield !== false,
    backgroundAlerts: s?.backgroundAlerts !== false,
  }
}

function myId(): string {
  return useErkama.getState().me?.id ?? ''
}

function displayNameFor(userId: string, fallback: string): string {
  return useErkama.getState().users[userId]?.displayName ?? fallback ?? 'PEER'
}

function accentFor(userId: string): string {
  return useErkama.getState().users[userId]?.accent ?? '#D71921'
}

/** Human title of the call's conversation (device-local directory). */
function conversationTitle(conversationId: string | null, fallback: string): string {
  if (!conversationId) return fallback
  const conv = useErkama.getState().conversations.find((c) => c.id === conversationId)
  if (!conv) return fallback
  if (conv.type === 'DIRECT') {
    const other = conv.members.find((m) => m.id !== myId())
    return other?.displayName ?? conv.name ?? fallback
  }
  return conv.name ?? fallback
}

// ── DEVICE-LOCAL CALL LOG (never synced — E2EE) ──────────
// One record per finished/failed call. lastLoggedCallId makes the
// overlapping paths (peer-leave empty, hangup echo, caller cancel)
// record EXACTLY once per callId.
let lastLoggedCallId: string | null = null
function logCallOnce(
  callId: string | null,
  outcome: CallLogOutcome,
  opts: { direction: 'in' | 'out'; startedAt: number | null; kind: CallKind; conversationId: string | null; fallbackTitle: string },
): void {
  if (!callId || callId === lastLoggedCallId) return
  lastLoggedCallId = callId
  const durationSec =
    outcome === 'completed' && opts.startedAt ? Math.max(0, Math.round((Date.now() - opts.startedAt) / 1000)) : 0
  try {
    recordCallLog({
      scope: 'personal',
      conversationId: opts.conversationId,
      title: conversationTitle(opts.conversationId, opts.fallbackTitle),
      kind: opts.kind,
      direction: opts.direction,
      outcome,
      startedAt: opts.startedAt ?? Date.now(),
      durationSec,
    })
  } catch {
    /* log never breaks a call flow */
  }
}

// ── Store sync helpers ──────────────────────────────────────

function setPeer(peer: string, meta: CallPeerMeta): void {
  useCall.setState((s) => ({ peers: { ...s.peers, [peer]: meta } }))
}

function setPeerState(peer: string, state: CallPeerMeta['state']): void {
  useCall.setState((s) => {
    const cur = s.peers[peer]
    if (!cur) return {}
    return { peers: { ...s.peers, [peer]: { ...cur, state } } }
  })
}

function setPeerStream(peer: string, stream: MediaStream): void {
  useCall.setState((s) => ({ peerStreams: { ...s.peerStreams, [peer]: stream } }))
}

/**
 * AUTO-END an unreachable call — when EVERY remote peer is stuck at
 * 'failed' (ICE exhausted) or has left, and we are still 'live', end the
 * call after a short grace window instead of stranding the caller alone.
 * The grace lets a late remote answer (their own ICE restart can still
 * flip the peer back to 'live') win the race. Firing is idempotent: the
 * hangup guard (phase check inside hangup) makes a second call a no-op.
 */
let unreachableEndTimer: ReturnType<typeof setTimeout> | null = null
function maybeAutoEndUnreachable(reason: string): void {
  const st = useCall.getState()
  if (st.phase !== 'live') return
  const peers = Object.values(st.peers)
  if (peers.length === 0 || !peers.every((p) => p.state === 'failed' || p.state === 'ended')) return
  if (unreachableEndTimer) clearTimeout(unreachableEndTimer)
  unreachableEndTimer = setTimeout(() => {
    unreachableEndTimer = null
    const now = useCall.getState()
    if (now.phase !== 'live') return
    const remote = Object.values(now.peers)
    if (remote.length === 0 || !remote.every((p) => p.state === 'failed' || p.state === 'ended')) return
    useErkama.getState().pushToast(
      'error',
      'CALL FAILED — COULD NOT CONNECT MEDIA (network blocked the direct route)',
    )
    useCall.getState().hangup(reason)
  }, 3000)
}

function dropPeer(peer: string): void {
  useCall.setState((s) => {
    const peers = { ...s.peers }
    const peerStreams = { ...s.peerStreams }
    delete peers[peer]
    delete peerStreams[peer]
    return { peers, peerStreams }
  })
}

function stopRingAndTimers(): void {
  stopRinging?.()
  stopRinging = null
  if (ringTimeoutTimer) clearTimeout(ringTimeoutTimer)
  ringTimeoutTimer = null
  if (noAnswerTimer) clearTimeout(noAnswerTimer)
  noAnswerTimer = null
}

/** Stop every local track + close every peer connection. Call teardown primitive. */
function teardownMedia(): void {
  for (const conn of conns.values()) {
    try {
      if (conn.shieldWatchdog) clearTimeout(conn.shieldWatchdog)
      if (conn.disconnectTimer) clearTimeout(conn.disconnectTimer)
      if (conn.statsTimer) clearInterval(conn.statsTimer)
      conn.pc.onnegotiationneeded = null
      conn.pc.onicecandidate = null
      conn.pc.ontrack = null
      conn.pc.onconnectionstatechange = null
      conn.pc.close()
    } catch (err) {
      dbg('peer close failed', err)
    }
  }
  conns.clear()
  detachCallAnonymizer()
  for (const t of localStream?.getTracks() ?? []) t.stop()
  for (const t of activeScreenStream?.getTracks() ?? []) t.stop()
  // PRE-WARM cleanup — never hold the camera after a declined/missed call.
  for (const t of prewarmed?.stream.getTracks() ?? []) t.stop()
  prewarmed = null
  if (rawCamTrack && rawCamTrack.readyState === 'live') {
    try { rawCamTrack.stop() } catch { /* already */ }
  }
  rawCamTrack = null
  localStream = null
  micTrack = null
  camTrack = null
  activeScreenStream = null
  roster = {}
  shieldRelaxed = false // fresh call → shield starts active again
}

// ── LIVE-CALL FACE PRIVACY plumbing ───────────────────────

/** Attach the anonymizer to the current camera track. Returns the
 *  processed stream (video=canvas, audio passthrough) — swaps it into
 *  `localStream` so every peer connection and the self-preview see the
 *  PROCESSED video only. The raw track is parked (never stopped, never
 *  sent) so privacy can be toggled off mid-call without re-permission. */
async function attachCallAnonymizer(): Promise<void> {
  if (callAnonymizer) return
  const rawVideo = rawCamTrack ?? camTrack
  if (!rawVideo || !localStream) return
  rawCamTrack = rawVideo
  const prefs = useErkama.getState().privacyClient
  const { attachCallAnonymizer: attach, defaultCallPrivacyOptions } = await import('@/lib/privacy/call-anonymizer')
  const opts = {
    ...defaultCallPrivacyOptions(),
    mode: prefs.faceMode,
    strength: prefs.faceStrength,
    sensitivity: prefs.faceSensitivity,
    failClosed: prefs.callFailClosed,
  }
  const rawStream = new MediaStream([rawVideo, ...localStream.getAudioTracks()])
  const handle = await attach(rawStream, opts)
  callAnonymizer = handle
  unsubStats = handle.onStats((s) => useCall.setState({ callPrivacyStats: s }))
  // swap the store/local stream to the PROCESSED one
  const processed = handle.processedStream
  const processedVideo = processed.getVideoTracks()[0] ?? null
  const oldProcessed = localStream
  localStream = processed
  camTrack = processedVideo
  // re-point existing peer senders at the processed track
  for (const conn of conns.values()) {
    if (conn.videoSender && processedVideo) {
      void conn.videoSender.replaceTrack(processedVideo).catch((err) => dbg('privacy replaceTrack failed', err))
    }
  }
  void oldProcessed
  useCall.setState({ localStream: processed, callPrivacyOn: true })
  dbg('call privacy: anonymizer ATTACHED')
}

/** Remove the anonymizer and restore the raw camera track on every
 *  peer sender (used on disable + teardown). */
function detachCallAnonymizer(): void {
  if (!callAnonymizer) return
  const raw = rawCamTrack
  for (const conn of conns.values()) {
    if (conn.videoSender && raw && raw.readyState === 'live') {
      void conn.videoSender.replaceTrack(raw).catch((err) => dbg('privacy restore failed', err))
    }
  }
  try {
    callAnonymizer.dispose()
  } catch {
    /* noop */
  }
  callAnonymizer = null
  unsubStats?.()
  unsubStats = null
  if (raw && raw.readyState === 'live' && localStream) {
    // rebuild the raw local stream (audio tracks are passthrough — reuse)
    const rawStream = new MediaStream([raw, ...localStream.getAudioTracks()])
    localStream = rawStream
    camTrack = raw
    useCall.setState({ localStream: rawStream, callPrivacyOn: false })
  } else {
    useCall.setState({ callPrivacyOn: false })
  }
  dbg('call privacy: anonymizer DETACHED')
}

function resetIdle(): void {
  stopRingAndTimers()
  teardownMedia()
  nativeCallEnded() // APK shell: stop the foreground call service + wake locks
  useCall.setState({
    phase: 'idle',
    callId: null,
    conversationId: null,
    peers: {},
    peerStreams: {},
    netQuality: {},
    netRoute: {},
    achievedRes: {},
    local: { mic: false, cam: false, screen: false },
    localStream: null,
    screenStream: null,
    startedAt: null,
    muted: false,
    fromUserId: null,
    fromDisplayName: null,
    callPrivacyOn: false,
    callPrivacyStats: null,
  })
}

// ── Peer creation + PERFECT NEGOTIATION ──────────────────────

/** AUDIT F9 — congestion ladder targets. step 0 = the requested profile;
 *  each congested step lowers the video bitrate ×0.6 with a
 *  resolution-appropriate floor (1.5 Mbps — NOT the old 300 kbps), and only
 *  step ≥2 additionally downscales resolution by 2. */
const LADDER_FLOOR_BPS = 1_500_000
function ladderTargetBitrate(downStep: number, profileMax: number): number {
  const factor = downStep <= 0 ? 1 : Math.pow(0.6, downStep)
  return Math.max(LADDER_FLOOR_BPS, Math.floor(profileMax * factor))
}
function currentLadderTarget(conn: PeerConn, profileMax: number): number {
  return ladderTargetBitrate(conn.downStep, profileMax)
}
/** Applies the CURRENT ladder step to the video sender. Audio is untouched. */
function applyLadderStep(conn: PeerConn, profileMax: number): void {
  if (!conn.videoSender) return
  try {
    const profile = QUALITY_PROFILES[useCall.getState().quality]
    const p = conn.videoSender.getParameters()
    if (!p.encodings || p.encodings.length === 0) p.encodings = [{}]
    const enc = p.encodings[0]
    enc.maxBitrate = ladderTargetBitrate(conn.downStep, profileMax)
    enc.scaleResolutionDownBy = conn.downStep >= 2 ? 2 : 1
    enc.maxFramerate = conn.downStep >= 3 ? Math.min(15, profile.fps) : profile.fps
    void conn.videoSender
      .setParameters(p)
      .then(() => dbg('ladder step', conn.downStep, '→', enc.maxBitrate))
      .catch((err) => dbg('ladder apply failed', err))
  } catch (err) {
    dbg('ladder failed', err)
  }
}

function ensurePeer(remoteId: string, displayName: string): PeerConn {
  const existing = conns.get(remoteId)
  if (existing) return existing

  const shield = settings().ipShield
  const mine = myId()
  const polite = mine < remoteId // deterministic tie-break — both sides compute the SAME role
  const pc = new RTCPeerConnection({
    iceServers: ICE_SERVERS,
    // Small pre-allocated pool speeds up gathering on both modes; host
    // candidates are mDNS-obfuscated by the browser anyway, so privacy
    // holds without the old pool-size-0 straitjacket.
    iceCandidatePoolSize: 4,
    bundlePolicy: 'max-bundle',
    rtcpMuxPolicy: 'require',
  })

  const conn: PeerConn = {
    userId: remoteId,
    pc,
    polite,
    makingOffer: false,
    ignoreOffer: false,
    settingRemoteAnswerPending: false,
    pendingCandidates: [],
    stream: new MediaStream(),
    restarts: 0,
    shieldWatchdog: null,
    disconnectTimer: null,
    statsTimer: null,
    poorSamples: 0,
    goodSamples: 0,
    netQuality: 'good',
    downStep: 0,
    prevBytesSent: null,
    prevStatsAt: null,
  }
  conns.set(remoteId, conn)

  // Publish local media into this peer (sender refs kept for replaceTrack).
  if (localStream) {
    for (const t of localStream.getAudioTracks()) conn.audioSender = pc.addTrack(t, localStream)
    for (const t of localStream.getVideoTracks()) conn.videoSender = pc.addTrack(t, localStream)
    // Pin HD/UHD encodings on the fresh senders.
    applySenderEncodings(conn, useCall.getState().quality)
  }

  // PERFECT NEGOTIATION — offer side.
  pc.onnegotiationneeded = async () => {
    const callId = useCall.getState().callId
    if (!callId) return
    try {
      conn.makingOffer = true
      await pc.setLocalDescription()
      rtCallSignal(callId, remoteId, { description: pc.localDescription })
    } catch (err) {
      dbg('negotiationneeded failed', remoteId, err)
    } finally {
      conn.makingOffer = false
    }
  }

  // PERFECT NEGOTIATION — ICE trickle (outbound, shielded).
  pc.onicecandidate = ({ candidate }) => {
    if (!candidate) return
    if (!candidatePassesShield(candidate.candidate, shield)) {
      dbg('outbound host candidate dropped (IP SHIELD)', remoteId)
      return
    }
    const callId = useCall.getState().callId
    if (!callId) return
    rtCallSignal(callId, remoteId, { candidate: candidate.toJSON() })
  }

  // Remote media arrives here — mirror newest track per kind.
  pc.ontrack = (e) => {
    const stream = conn.stream
    if (e.track.kind === 'video') for (const t of stream.getVideoTracks()) stream.removeTrack(t)
    if (e.track.kind === 'audio') for (const t of stream.getAudioTracks()) stream.removeTrack(t)
    stream.addTrack(e.track)
    setPeerStream(remoteId, stream)
  }

  // ── REAL ICE RESTART (stability fix) ── a bare pc.restartIce() only
  // MARKS the restart; without a follow-up offer the browser may never
  // regather candidates and the call stays dead forever. The failed
  // handler and the connectivity watchdog both need the FULL sequence:
  // restartIce() + createOffer({iceRestart:true}) + setLocalDescription
  // + signal. Perfect negotiation roles decide who drives: the impolite
  // side sends the fresh offer, the polite side just marks the restart
  // (the incoming offer renegotiates it).
  const forceIceRestart = (c: PeerConn, reason: string) => {
    const callId = useCall.getState().callId
    if (!callId) return
    if (c.polite) {
      try {
        c.pc.restartIce()
      } catch (err) {
        dbg(reason, 'polite restartIce failed', err)
      }
      return
    }
    void (async () => {
      try {
        if (c.pc.signalingState !== 'stable') {
          dbg(reason, 'skipped — signaling busy', c.userId)
          return
        }
        c.pc.restartIce()
        const offer = await c.pc.createOffer({ iceRestart: true })
        if (c.pc.signalingState !== 'stable') return // raced — next tick retries
        await c.pc.setLocalDescription(offer)
        applySenderEncodings(c, useCall.getState().quality)
        rtCallSignal(callId, c.userId, { description: c.pc.localDescription })
        dbg(reason, 'renegotiation offer sent', c.userId)
      } catch (err) {
        dbg(reason, 'renegotiation failed', err)
      }
    })()
  }

  /** DISCONNECTED grace — 7s to return to 'connected' or we restart. */
  const armDisconnectGrace = (c: PeerConn) => {
    if (c.disconnectTimer) clearTimeout(c.disconnectTimer)
    c.disconnectTimer = setTimeout(() => {
      if (conns.get(c.userId) !== c) return
      const st2 = c.pc.connectionState
      if (st2 === 'connected' || st2 === 'closed') return
      dbg('disconnect grace expired — forcing ICE restart', c.userId, st2)
      forceIceRestart(c, 'disconnect-grace')
    }, 7000)
  }

  pc.onconnectionstatechange = () => {
    if (pc.connectionState === 'connected') {
      if (conn.shieldWatchdog) {
        clearTimeout(conn.shieldWatchdog)
        conn.shieldWatchdog = null
      }
      if (conn.disconnectTimer) {
        clearTimeout(conn.disconnectTimer)
        conn.disconnectTimer = null
      }
      setPeerState(remoteId, 'live')
    } else if (pc.connectionState === 'failed') {
      if (conn.shieldWatchdog) {
        clearTimeout(conn.shieldWatchdog)
        conn.shieldWatchdog = null
      }
      if (conn.disconnectTimer) {
        clearTimeout(conn.disconnectTimer)
        conn.disconnectTimer = null
      }
      if (conn.restarts < 4) {
        conn.restarts += 1
        dbg('peer failed — REAL ICE restart', remoteId, conn.restarts)
        // STABILITY FIX: the old bare restartIce() only MARKED the restart
        // and the call stayed dead when no renegotiation followed. Drive
        // the full offer sequence now (impolite side), retry on the next
        // watchdog tick if this one races.
        forceIceRestart(conn, 'failed-restart')
        setPeerState(remoteId, 'connecting')
        // Keep the watchdog alive across failures so later ticks retry.
        scheduleConnectivityWatchdog()
      } else {
        setPeerState(remoteId, 'failed')
        // Every remote stuck 'failed'/'ended' = nobody can hear anybody.
        // End the call ourselves after a short grace (a late answer on the
        // other side can still flip a peer back to 'live' inside it) so the
        // caller is not stranded in an empty room with no explanation.
        maybeAutoEndUnreachable('UNREACHABLE')
      }
    } else if (pc.connectionState === 'disconnected') {
      // STABILITY FIX: 'disconnected' usually self-heals, but when it does
      // not (NAT rebinding, silent AP swap) the old code waited forever.
      // A 7s grace arms a REAL restart; 'connected' disarms it.
      armDisconnectGrace(conn)
    }
  }

  // ── CONNECTIVITY WATCHDOG (retry chain) ──
  // STABILITY FIX: this retry chain used to run ONLY when the IP shield
  // was on — without it, a stalled ICE handshake (aggressive NAT, blocked
  // STUN) spun "connecting…" forever with zero retries. It now runs for
  // EVERY call. With the shield on, the first stall additionally relaxes
  // the shield (toast) so unfiltered host/srflx routes can be gathered.
  // Every tick drives a REAL ICE restart from the impolite side (fresh
  // offer with iceRestart:true — a bare restartIce() alone does NOT
  // regather candidates). Ticks landing mid-glare are skipped; the next
  // tick retries once signaling settles — eventual consistency even
  // after late answers from the initial negotiation collision.
  let ticks = 0
  const scheduleConnectivityWatchdog = () => {
    if (conn.shieldWatchdog) clearTimeout(conn.shieldWatchdog)
    conn.shieldWatchdog = setTimeout(() => {
      if (conns.get(remoteId) !== conn) return
      const state = conn.pc.connectionState
      if (state === 'connected' || state === 'closed') return
      ticks++
      if (ticks > 6) return
      if (settings().ipShield && !shieldRelaxed) {
        shieldRelaxed = true
        dbg('shield relaxed — connectivity fallback', remoteId)
        useErkama.getState().pushToast(
          'info',
          'IP SHIELD AUTO-RELAXED — DIRECT MEDIA ROUTE ENABLED FOR THIS CALL',
        )
      }
      for (const c of conns.values()) {
        forceIceRestart(c, 'watchdog-restart')
      }
      scheduleConnectivityWatchdog()
    }, ticks === 0 ? 2500 : 3000) // FIRST tick fast — never make a caller stare at "connecting" for 4.5s+
  }
  scheduleConnectivityWatchdog()

  const st = useCall.getState()
  const meta: CallPeerMeta = {
    displayName,
    accent: accentFor(remoteId),
    mic: true,
    cam: st.kind === 'video',
    screen: false,
    state: 'connecting',
  }
  setPeer(remoteId, meta)

  // ── LIVE NETWORK QUALITY METER + CONGESTION LADDER (AUDIT F9/F10) ──
  // Poll getStats() every 2.5s while the call is live. TWO independent
  // signals come out of each sample:
  //  • RTT (candidate-pair) → the informational good/ok/poor meter rendered
  //    by the overlay. RTT is LATENCY, not bandwidth.
  //  • MEASURED congestion → remote-inbound-rtp fractionLost + outbound-rtp
  //    throughput (bytesSent delta). Only REAL congestion moves the encoder
  //    ladder: step 1 lowers bitrate ×0.6 (full resolution), step 2 adds
  //    scale-2, step 3 floors at 1.5 Mbps — instead of the old RTT-only
  //    spiral that crushed high-latency-but-fat links to a 300 kbps floor
  //    at scale-2 (~480p-class video) while the UI still advertised UHD.
  // The ACTUAL encoded frame size is published to achievedRes so the overlay
  // can show what is really being SENT next to the requested profile label.
  // Recovery: stable non-poor samples with low loss walk the ladder back up.
  // Audio is never degraded.
  conn.statsTimer = setInterval(() => {
    if (conns.get(remoteId) !== conn) return
    if (useCall.getState().phase !== 'live') return
    void (async () => {
      try {
        const stats = await pc.getStats()
        let rtt: number | null = null
        let fractionLost: number | null = null
        let bytesSent: number | null = null
        let frameW: number | null = null
        let frameH: number | null = null
        let selectedPairIds: [string, string] | null = null
        stats.forEach((r) => {
          const rec = r as {
            type?: string
            kind?: string
            currentRoundTripTime?: number
            fractionLost?: number
            bytesSent?: number
            frameWidth?: number
            frameHeight?: number
            // candidate-pair / candidate fields (route diagnostics)
            selected?: boolean
            nominated?: boolean
            state?: string
            localCandidateId?: string
            remoteCandidateId?: string
          }
          if (
            rec.type === 'candidate-pair' &&
            typeof rec.currentRoundTripTime === 'number' &&
            rec.currentRoundTripTime >= 0
          ) {
            rtt = rec.currentRoundTripTime * 1000
          }
          // The ACTIVE pair: Chrome exposes .selected, Firefox .nominated +
          // state 'succeeded'. First match wins (only one pair is active).
          if (
            rec.type === 'candidate-pair' &&
            !selectedPairIds &&
            rec.localCandidateId &&
            rec.remoteCandidateId &&
            (rec.selected === true || rec.nominated === true || rec.state === 'succeeded')
          ) {
            selectedPairIds = [rec.localCandidateId, rec.remoteCandidateId]
          }
          if (rec.type === 'remote-inbound-rtp' && rec.kind === 'video' && typeof rec.fractionLost === 'number') {
            fractionLost = rec.fractionLost
          }
          if (rec.type === 'outbound-rtp' && rec.kind === 'video' && !('isRemote' in rec)) {
            if (typeof rec.bytesSent === 'number') bytesSent = rec.bytesSent
            if (typeof rec.frameWidth === 'number' && rec.frameWidth > 0) frameW = rec.frameWidth
            if (typeof rec.frameHeight === 'number' && rec.frameHeight > 0) frameH = rec.frameHeight
          }
        })

        // ── ROUTE DIAGNOSTICS — what path is the media ACTUALLY taking? ──
        // 'direct p2p' vs 'relayed via TURN' answers the single most common
        // support question ("why is my call connecting/poor?") in-app.
        // (The closure above assigns it — TS CFA can't see that, hence the cast.)
        const pair = selectedPairIds as [string, string] | null
        if (pair) {
          const [localId, remoteId2] = pair
          const localCand = stats.get(localId) as {
            candidateType?: string
            relayProtocol?: string
            protocol?: string
          } | null
          const remoteCand = stats.get(remoteId2) as { candidateType?: string } | null
          const lt = localCand?.candidateType
          const rt = remoteCand?.candidateType
          let label = 'direct p2p'
          if (lt === 'relay') {
            label = `relayed via TURN (${localCand?.relayProtocol ?? 'udp'})`
          } else if (lt === 'host' && rt === 'host') {
            label = 'direct p2p (LAN)'
          } else if (localCand?.protocol === 'tcp' || lt === 'tcp') {
            label = 'direct p2p (tcp)'
          }
          if (useCall.getState().netRoute[remoteId] !== label) {
            useCall.setState((s) => ({ netRoute: { ...s.netRoute, [remoteId]: label } }))
          }
        }

        // Informational meter (RTT) — unchanged semantics, never moves the ladder.
        if (rtt !== null) {
          const q: 'good' | 'ok' | 'poor' = rtt < 150 ? 'good' : rtt < 350 ? 'ok' : 'poor'
          if (q !== conn.netQuality) {
            conn.netQuality = q
            useCall.setState((s) => ({ netQuality: { ...s.netQuality, [remoteId]: q } }))
          }
        }

        // AUDIT F10 — publish the ACTUAL encoded send resolution (what the
        // camera/encoder really delivers, post scaleResolutionDownBy).
        if (frameW !== null && frameH !== null) {
          const res = { w: frameW, h: frameH }
          const prev = useCall.getState().achievedRes[remoteId]
          if (!prev || prev.w !== res.w || prev.h !== res.h) {
            useCall.setState((s) => ({ achievedRes: { ...s.achievedRes, [remoteId]: res } }))
          }
        }

        // ── CONGESTION LADDER — measured loss/throughput only ──
        const now = Date.now()
        let bps: number | null = null
        if (bytesSent !== null && conn.prevBytesSent !== null && conn.prevStatsAt !== null) {
          const dt = (now - conn.prevStatsAt) / 1000
          if (dt > 0) bps = ((bytesSent - conn.prevBytesSent) * 8) / dt
        }
        conn.prevBytesSent = bytesSent
        conn.prevStatsAt = now

        const lossHigh = fractionLost !== null && fractionLost > 0.08
        const profile = QUALITY_PROFILES[useCall.getState().quality]
        // Throughput collapse: we are trying to push ≥1 Mbps but the wire
        // carries under a third of the CURRENT target for consecutive samples.
        const targetNow = currentLadderTarget(conn, profile.maxBitrate)
        const throughputCollapsed =
          bps !== null && targetNow >= 1_000_000 && bps < targetNow / 3
        const congested = lossHigh || throughputCollapsed

        if (congested) {
          conn.poorSamples++
          conn.goodSamples = 0
          if (conn.poorSamples >= 3 && conn.videoSender) {
            conn.poorSamples = 0
            applyLadderStep(conn, profile.maxBitrate)
          }
        } else {
          conn.poorSamples = 0
          conn.goodSamples++
          const stableSamples = rtt !== null && conn.netQuality === 'good' ? 4 : 6
          if (conn.goodSamples >= stableSamples && conn.videoSender && conn.downStep > 0) {
            conn.goodSamples = 0
            // Walk ONE step back up per stability window (gentle recovery).
            conn.downStep = Math.max(0, conn.downStep - 1)
            applyLadderStep(conn, profile.maxBitrate)
            if (conn.downStep === 0) applyLadderStep(conn, profile.maxBitrate) // full restore
          }
        }
      } catch {
        /* stats unavailable on this browser — meter stays silent */
      }
    })()
  }, 2500)

  return conn
}

/** Receive side of PERFECT NEGOTIATION with candidate queuing. */
async function handleSignal(fromUserId: string, data: unknown): Promise<void> {
  const d = data as { description?: RTCSessionDescriptionInit; candidate?: RTCIceCandidateInit } | null
  if (!d || (!d.description && !d.candidate)) return

  let conn = conns.get(fromUserId)
  if (!conn) {
    // An offer from a peer we haven't seen 'joined' for yet (relay fan-out
    // race). Create the peer on demand — only for offers while live.
    const st = useCall.getState()
    if (d.description?.type !== 'offer' || st.phase !== 'live') return
    conn = ensurePeer(fromUserId, displayNameFor(fromUserId, roster[fromUserId] ?? 'PEER'))
  }

  const pc = conn.pc
  const shield = settings().ipShield
  const callId = useCall.getState().callId

  try {
    if (d.description) {
      const description = d.description
      const readyForOffer =
        !conn.makingOffer && (pc.signalingState === 'stable' || conn.settingRemoteAnswerPending)
      const offerCollision = description.type === 'offer' && !readyForOffer

      conn.ignoreOffer = !conn.polite && offerCollision
      if (conn.ignoreOffer) {
        dbg('impolite offer ignored', fromUserId)
        return
      }

      if (description.type === 'answer') conn.settingRemoteAnswerPending = true
      await pc.setRemoteDescription(description)
      conn.settingRemoteAnswerPending = false

      // Flush candidates that queued while no remote description existed.
      const queued = conn.pendingCandidates.splice(0)
      for (const cand of queued) {
        const safe = sanitizeCandidate(cand, shield)
        if (safe) await pc.addIceCandidate(safe)
      }

      if (description.type === 'offer') {
        await pc.setLocalDescription()
        if (callId) rtCallSignal(callId, fromUserId, { description: pc.localDescription })
      }
    } else if (d.candidate) {
      const safe = sanitizeCandidate(d.candidate, shield)
      if (!safe) {
        dbg('inbound host candidate dropped (IP SHIELD)', fromUserId)
        return
      }
      if (!pc.remoteDescription) {
        conn.pendingCandidates.push(safe)
        return
      }
      await pc.addIceCandidate(safe)
    }
  } catch (err) {
    // The canonical perfect-negotiation pattern swallows benign signaling
    // races (glare rollback, stale candidates). Unexpected errors get logged.
    dbg('signal handling error', fromUserId, err)
  }
}

// ── Notifications ────────────────────────────────────────

// (Legacy page-context call notification replaced by the SW-backed
// notifyIncomingCall — a REAL system popup that survives a locked
// screen, hidden window, and the Web Push path for closed browsers.)

// ── Screen share internals ──────────────────────────────────

async function stopScreenShare(broadcast: boolean): Promise<void> {
  const stream = activeScreenStream
  activeScreenStream = null
  if (stream) for (const t of stream.getTracks()) t.stop()
  const st = useCall.getState()
  if (st.phase === 'idle') return
  for (const conn of conns.values()) {
    try {
      if (camTrack && conn.videoSender) {
        await conn.videoSender.replaceTrack(camTrack) // back to camera
      } else if (conn.videoSender) {
        conn.pc.removeTrack(conn.videoSender) // audio call: remove the m-line
        conn.videoSender = undefined
      }
    } catch (err) {
      dbg('screen unshare failed', err)
    }
  }
  useCall.setState((s) => ({
    screenStream: null,
    local: { ...s.local, screen: false },
  }))
  if (broadcast && st.callId) {
    rtCallState(st.callId, useCall.getState().local.mic, useCall.getState().local.cam, false)
  }
}

// ── The store ────────────────────────────────────────────────

export const useCall = create<CallStoreState>()((set, get) => ({
  phase: 'idle',
  callId: null,
  conversationId: null,
  kind: 'audio',
  quality: '1080p',
  peers: {},
  peerStreams: {},
  netQuality: {},
  netRoute: {},
  achievedRes: {},
  local: { mic: false, cam: false, screen: false },
  localStream: null,
  screenStream: null,
  startedAt: null,
  muted: false,
  fromUserId: null,
  fromDisplayName: null,
  error: null,
  callPrivacyOn: false,
  callPrivacyStats: null,

  // ── LIVE-CALL FACE PRIVACY actions ──
  async setCallFaceBlur(on) {
    if (on) {
      // HONEST NO-CAMERA PATH: on an audio-only call (or before the camera
      // track exists) there is no outgoing video to anonymize. The old
      // behavior returned silently and toasted "ON" — a lie. Persist the
      // preference (it applies to the next video call) but say what happened.
      const hasCamera = !!(rawCamTrack ?? camTrack)
      if (!hasCamera) {
        useErkama
          .getState()
          .pushToast('info', 'NO CAMERA STREAM — FACE PRIVACY APPLIES TO YOUR NEXT VIDEO CALL')
        void useErkama.getState().setPrivacyClient({ callFaceBlur: true })
        return
      }
      try {
        await attachCallAnonymizer()
        useErkama.getState().pushToast('ok', 'FACE PRIVACY ON — OUTGOING VIDEO ANONYMIZED')
      } catch (err) {
        dbg('anonymizer attach failed', err)
        useErkama.getState().pushToast('error', 'FACE PRIVACY UNAVAILABLE ON THIS DEVICE')
      }
    } else {
      detachCallAnonymizer()
      useErkama.getState().pushToast('info', 'FACE PRIVACY OFF')
    }
    void useErkama.getState().setPrivacyClient({ callFaceBlur: on })
  },

  updateCallPrivacy(patch) {
    callAnonymizer?.setOptions(patch)
  },

  toggleCallFace(id) {
    callAnonymizer?.toggleFace(id)
  },

  addCallManualBox(box) {
    callAnonymizer?.addManualBox(box)
  },

  clearCallManualBoxes() {
    callAnonymizer?.clearManualBoxes()
  },

  // ── ORIGINATE ──
  async startCall(conversationId, kind, qualityOverride) {
    const erk = useErkama.getState()
    if (!erk.me) {
      erk.pushToast('error', 'CALL FAILED — NOT AUTHENTICATED')
      return
    }
    if (get().phase !== 'idle') {
      erk.pushToast('error', 'A CALL IS ALREADY ACTIVE')
      return
    }
    const quality: CallQualityProfile = qualityOverride ?? erk.me.settings.callQuality ?? '1080p'
    const callId =
      typeof crypto !== 'undefined' && 'randomUUID' in crypto
        ? crypto.randomUUID()
        : `call-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`

    // Acquire media FIRST (permission prompt) — nobody gets rung
    // unless the caller can actually send audio.
    try {
      localStream = await acquireLocalMedia(kind, quality)
    } catch (err) {
      dbg('getUserMedia failed', err)
      resetIdle()
      erk.pushToast('error', mediaErrorMessage(err, kind))
      return
    }
    micTrack = localStream.getAudioTracks()[0] ?? null
    camTrack = localStream.getVideoTracks()[0] ?? null
    // PRIVACY: anonymize the outgoing video before anyone is rung.
    if (kind === 'video' && useErkama.getState().privacyClient.callFaceBlur) {
      try {
        await attachCallAnonymizer()
      } catch (err) {
        dbg('anonymizer attach failed at start', err)
      }
    }
    const local = {
      mic: !!micTrack?.enabled,
      cam: !!camTrack?.enabled,
      screen: false,
    }

    roster = { [erk.me.id]: erk.me.displayName }
    set({
      phase: 'ringing-out',
      callId,
      conversationId,
      kind,
      quality,
      peers: {},
      peerStreams: {},
      netQuality: {},
      achievedRes: {},
      local,
      localStream,
      screenStream: null,
      startedAt: null,
      muted: !local.mic,
      fromUserId: null,
      fromDisplayName: null,
      error: null,
    })

    rtCallInvite(conversationId, callId, kind, quality)
    // LOCK-SCREEN RING — Web-Push a real incoming-call popup to every other
    // member (metadata only) so a closed/locked browser still rings. The
    // receiver's popup lives for THEIR ring window (see MISSED timeout).
    // 75s covers the worst case: push latency → user taps → app cold-boots →
    // socket auths → relay delivers the held pending ring → UI rings, while
    // the caller's own no-answer guard stays at 90s.
    void pushCallRing({
      token: useErkama.getState().sessionToken,
      conversationId,
      callId,
      callKind: kind,
      ringSeconds: 75,
    })
    playSound('real-pop', { volume: 0.5 })
    // Outgoing ring cadence (real telephone ring loop) until someone joins.
    stopRinging = startRingtone('real-ring', { volume: 0.45 })
    // Prime desktop notifications on this user gesture so FUTURE incoming
    // calls can alert when the tab is hidden.
    void primeNotifications()

    // Caller-side no-answer guard (not in the spec, but without it the
    // outgoing redalert loop would ring forever).
    noAnswerTimer = setTimeout(() => {
      const st = get()
      if (st.phase === 'ringing-out' && st.callId === callId) {
        // CALL LOG — the richer 'no-answer' outcome is recorded BEFORE
        // hangup('NO ANSWER') logs the generic 'cancelled' for this callId.
        logCallOnce(callId, 'no-answer', {
          direction: 'out',
          startedAt: null,
          kind,
          conversationId,
          fallbackTitle: 'CALL',
        })
        useErkama.getState().pushToast('info', 'NO ANSWER — CALL CANCELLED')
        get().hangup('NO ANSWER')
      }
    }, 90_000)
  },

  // ── ANSWER ──
  async acceptCall() {
    const st = get()
    if (st.phase !== 'ringing-in' || !st.callId) return
    const erk = useErkama.getState()
    const me = erk.me
    if (!me) return
    stopRingAndTimers()

    try {
      // PRE-WARMED FAST PATH: media was captured while the phone rang —
      // reuse it (≈50ms) instead of a cold getUserMedia (≈1-3s).
      if (prewarmed && prewarmed.kind === st.kind && prewarmed.quality === st.quality) {
        localStream = prewarmed.stream
        prewarmed = null
        dbg('accept using pre-warmed media')
      } else {
        localStream = await acquireLocalMedia(st.kind, st.quality)
      }
    } catch (err) {
      dbg('getUserMedia failed on accept', err)
      resetIdle()
      erk.pushToast('error', mediaErrorMessage(err, st.kind) + ' — CALL DECLINED')
      rtCallHangup(st.callId, 'UNAVAILABLE')
      return
    }
    micTrack = localStream.getAudioTracks()[0] ?? null
    camTrack = localStream.getVideoTracks()[0] ?? null
    // PRIVACY: anonymize the outgoing video before joining the mesh.
    if (st.kind === 'video' && useErkama.getState().privacyClient.callFaceBlur) {
      try {
        await attachCallAnonymizer()
      } catch (err) {
        dbg('anonymizer attach failed at accept', err)
      }
    }
    const local = {
      mic: !!micTrack?.enabled,
      cam: !!camTrack?.enabled,
      screen: false,
    }

    set({
      phase: 'live',
      local,
      localStream,
      screenStream: null,
      startedAt: Date.now(),
      muted: !local.mic,
      error: null,
    })
    nativeCallStarted()

    rtCallJoin(st.callId)
    // Announce our media state to everyone in the conversation.
    rtCallState(st.callId, local.mic, local.cam, local.screen)

    // Mesh: connect to the originator + everyone who joined before us
    // (their 'erk:call:joined' events were buffered into the roster).
    for (const uid of Object.keys(roster)) {
      if (uid === me.id) continue
      ensurePeer(uid, displayNameFor(uid, roster[uid] ?? 'PEER'))
    }
    playSound('doto', { volume: 0.6 })
    vibratePattern('join')
  },

  // ── DECLINE ──
  declineCall() {
    const st = get()
    if (st.phase !== 'ringing-in' || !st.callId) return
    const callId = st.callId
    logCallOnce(callId, 'declined', {
      direction: 'in',
      startedAt: null,
      kind: st.kind,
      conversationId: st.conversationId,
      fallbackTitle: st.fromDisplayName ?? 'CALL',
    })
    resetIdle()
    rtCallHangup(callId, 'DECLINED')
    playSound('ghost', { volume: 0.4 })
  },

  // ── TEARDOWN ──
  hangup(reason) {
    const st = get()
    if (st.phase === 'idle') return
    const callId = st.callId
    const wasInCall = st.phase === 'live'
    if (!callId) {
      resetIdle()
      return
    }
    logCallOnce(callId, wasInCall ? 'completed' : 'cancelled', {
      direction: 'out',
      startedAt: st.startedAt,
      kind: st.kind,
      conversationId: st.conversationId,
      fallbackTitle: st.fromDisplayName ?? 'CALL',
    })
    if (wasInCall && conns.size > 0) {
      // LIVE EXIT — mesh-scoped 'leave': surviving group participants keep
      // the call; the last peer standing broadcasts the final hangup.
      rtCallLeave(callId)
    } else {
      // Ringing cancel/decline, or a live call that already lost every peer.
      rtCallHangup(callId, reason ?? (wasInCall ? 'EMPTY' : 'HANGUP'))
    }
    resetIdle()
    if (wasInCall) {
      useErkama.getState().triggerGlyph('confirm')
      playSound('dot-pulse', { volume: 0.5 })
      vibratePattern('end')
    }
  },

  // ── MIC ──
  async toggleMic() {
    const st = get()
    if (st.phase === 'idle' || !st.callId) return

    if (!micTrack) {
      // Audio was never acquired (permission refused earlier) — retry.
      try {
        const s = await navigator.mediaDevices.getUserMedia(AUDIO_ONLY_CONSTRAINTS)
        micTrack = s.getAudioTracks()[0] ?? null
        if (!localStream) localStream = s
        else {
          for (const t of s.getTracks()) localStream.addTrack(t)
        }
      } catch {
        // ROUND-1 BUGFIX: surface the failure in-call (the overlay banner
        // renders `error`) in addition to the toast that used to vanish
        // behind the fullscreen call UI.
        set({ error: '[MIC UNAVAILABLE — CHECK PERMISSIONS]' })
        useErkama.getState().pushToast('error', 'MIC UNAVAILABLE')
        return
      }
    }
    if (!micTrack) return

    const next = !st.local.mic
    micTrack.enabled = next
    set({ local: { ...st.local, mic: next }, muted: !next, localStream, error: null })
    rtCallState(st.callId, next, st.local.cam, st.local.screen)
    playSound(next ? 'dot-pulse' : 'ghost', { volume: 0.35 })
  },

  // ── CAM ──
  async toggleCam() {
    const st = get()
    if (st.phase === 'idle' || !st.callId) return

    if (!camTrack) {
      // Audio-only call → turn the camera ON mid-call (new video sender
      // per peer, triggers renegotiation through perfect negotiation).
      try {
        const s = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: mediaConstraints('video', st.quality).video as MediaTrackConstraints,
        })
        camTrack = s.getVideoTracks()[0] ?? null
        if (!camTrack) return
        try {
          camTrack.contentHint = 'motion'
        } catch {
          // optional hint
        }
        if (!localStream) localStream = new MediaStream()
        localStream.addTrack(camTrack)
        for (const conn of conns.values()) {
          conn.videoSender = conn.pc.addTrack(camTrack, localStream)
          applySenderEncodings(conn, st.quality)
        }
        set({ local: { ...st.local, cam: true }, localStream })
        rtCallState(st.callId, st.local.mic, true, st.local.screen)
        playSound('dot-pulse', { volume: 0.4 })
      } catch {
        // ROUND-1 BUGFIX: in-call banner surface (see toggleMic).
        set({ error: '[CAMERA UNAVAILABLE — CHECK PERMISSIONS]' })
        useErkama.getState().pushToast('error', 'CAMERA UNAVAILABLE')
      }
      return
    }

    const next = !st.local.cam
    camTrack.enabled = next
    set({ local: { ...st.local, cam: next }, localStream, error: null })
    rtCallState(st.callId, st.local.mic, next, st.local.screen)
    playSound(next ? 'dot-pulse' : 'ghost', { volume: 0.35 })
  },

  // ── SCREEN SHARE ──
  async toggleScreenShare() {
    const st = get()
    if (st.phase === 'idle' || !st.callId) return

    if (activeScreenStream) {
      await stopScreenShare(true)
      playSound('ghost', { volume: 0.4 })
      return
    }

    if (!navigator.mediaDevices?.getDisplayMedia) {
      const isMobile =
        typeof navigator !== 'undefined' &&
        (/android|iphone|ipad|ipod/i.test(navigator.userAgent) ||
          (typeof navigator.maxTouchPoints === 'number' && navigator.maxTouchPoints > 2 && /Mac/i.test(navigator.platform)))
      useErkama
        .getState()
        .pushToast(
          'error',
          isMobile
            ? 'SCREEN SHARE NOT SUPPORTED ON MOBILE BROWSERS — iOS/ANDROID WEBVIEW BLOCK IT. OPEN UCXP ON DESKTOP TO SHARE YOUR SCREEN'
            : 'SCREEN SHARE NOT SUPPORTED IN THIS BROWSER — USE DESKTOP CHROME, EDGE, OR FIREFOX',
        )
      return
    }
    try {
      const display = await navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: { ideal: 30 } },
        audio: false, // keep system audio OUT of the E2EE mesh by default
      })
      activeScreenStream = display
      const track = display.getVideoTracks()[0]
      if (!track) {
        activeScreenStream = null
        for (const t of display.getTracks()) t.stop()
        return
      }
      // Screens are mostly static text/UI — 'detail' preserves sharpness.
      try {
        track.contentHint = 'detail'
      } catch {
        // optional hint
      }
      // User pressed the browser's own "Stop sharing" bar.
      track.onended = () => void stopScreenShare(true)

      for (const conn of conns.values()) {
        if (conn.videoSender) {
          await conn.videoSender.replaceTrack(track) // swap cam → screen, same m-line
        } else {
          conn.videoSender = conn.pc.addTrack(track, display) // audio call: new m-line
        }
        applySenderEncodings(conn, st.quality)
      }
      useCall.setState((s) => ({
        screenStream: display,
        local: { ...s.local, screen: true },
      }))
      rtCallState(st.callId, st.local.mic, st.local.cam, true)
      playSound('cipher', { volume: 0.4 })
    } catch (err) {
      dbg('getDisplayMedia cancelled/failed', err)
      activeScreenStream = null
    }
  },

  // ── FRONT/BACK CAMERA FLIP (mobile) ──
  async switchCamera() {
    const st = get()
    if (st.phase === 'idle' || !st.callId) return false
    if (!navigator.mediaDevices?.getUserMedia) return false
    // Screen share owns the video m-line right now — flipping the lens
    // underneath it would silently replace the shared screen.
    if (activeScreenStream) {
      useErkama.getState().pushToast('error', 'STOP SCREEN SHARE FIRST')
      return false
    }

    const nextFacing: 'user' | 'environment' = camFacing === 'user' ? 'environment' : 'user'
    try {
      const fresh = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          facingMode: { ideal: nextFacing },
          width: { ideal: QUALITY_PROFILES[st.quality].width },
          height: { ideal: QUALITY_PROFILES[st.quality].height },
        },
      })
      const newCam = fresh.getVideoTracks()[0] ?? null
      if (!newCam) {
        for (const t of fresh.getTracks()) t.stop()
        return false
      }
      try {
        newCam.contentHint = 'motion'
      } catch {
        /* optional hint */
      }

      // Replace on every peer's video m-line; stop the superseded lens.
      // PRIVACY: when the anonymizer is attached, the new camera track is
      // routed through a FRESH anonymizer — the raw lens never reaches a
      // peer connection.
      const oldCam = camTrack
      if (callAnonymizer) {
        detachCallAnonymizer()
        if (oldCam && oldCam !== newCam) oldCam.stop()
        rawCamTrack = newCam
        camTrack = newCam
        if (localStream) {
          for (const t of localStream.getVideoTracks()) localStream.removeTrack(t)
          localStream.addTrack(newCam)
        } else {
          localStream = fresh
        }
        try {
          await attachCallAnonymizer()
        } catch (err) {
          dbg('anonymizer re-attach failed after flip', err)
        }
      } else {
        for (const conn of conns.values()) {
          if (conn.videoSender && newCam) {
            await conn.videoSender.replaceTrack(newCam)
          } else if (newCam) {
            conn.videoSender = conn.pc.addTrack(newCam, fresh)
          }
        }
        if (oldCam && oldCam !== newCam) oldCam.stop()

        // Swap the track inside the local mirror stream so the self-preview
        // and the store stay coherent.
        if (localStream) {
          for (const t of localStream.getVideoTracks()) localStream.removeTrack(t)
          localStream.addTrack(newCam)
        } else {
          localStream = fresh
        }
        camTrack = newCam
      }
      camFacing = nextFacing
      useCall.setState({
        localStream,
        local: { ...st.local, cam: true },
      })
      useErkama.getState().pushToast('ok', nextFacing === 'user' ? 'CAMERA :: FRONT' : 'CAMERA :: REAR')
      playSound('dot-pulse', { volume: 0.4 })
      return true
    } catch (err) {
      dbg('camera flip failed', err)
      useErkama.getState().pushToast('error', 'NO SECOND CAMERA — FLIP UNAVAILABLE')
      return false
    }
  },

  // ── LIVE QUALITY SWITCH ──
  async setQuality(q) {
    const st = get()
    if (st.quality === q) return
    if (st.phase !== 'live' && st.phase !== 'ringing-out') {
      set({ quality: q })
      return
    }
    try {
      const fresh = await acquireLocalMedia(st.kind, q)
      const newMic = fresh.getAudioTracks()[0] ?? micTrack
      const newCam = fresh.getVideoTracks()[0] ?? camTrack

      // Stop the superseded captures.
      if (micTrack && newMic !== micTrack) micTrack.stop()
      if (camTrack && newCam !== camTrack) camTrack.stop()

      for (const conn of conns.values()) {
        if (newMic && conn.audioSender) await conn.audioSender.replaceTrack(newMic)
        // Don't stomp the screen-share m-line — the new camera track
        // takes over when sharing stops (stopScreenShare).
        if (newCam && conn.videoSender && !activeScreenStream) {
          await conn.videoSender.replaceTrack(newCam)
        }
        // Re-pin encodings at the NEW profile bitrate/fps.
        applySenderEncodings(conn, q)
        // AUDIT F9: the user explicitly chose a new profile — reset the
        // congestion ladder so it re-learns the new link ceiling from zero.
        conn.downStep = 0
        conn.poorSamples = 0
        conn.goodSamples = 0
        conn.prevBytesSent = null
        conn.prevStatsAt = null
      }

      localStream = fresh
      micTrack = newMic ?? null
      camTrack = newCam ?? null
      useCall.setState({
        quality: q,
        localStream: fresh,
        muted: !(newMic?.enabled ?? false),
        local: { ...st.local, mic: newMic?.enabled ?? false, cam: newCam?.enabled ?? st.local.cam },
      })
      useErkama.getState().pushToast('ok', `VIDEO PROFILE :: ${QUALITY_PROFILES[q].label}`)
      playSound('dot-pulse', { volume: 0.4 })
    } catch (err) {
      dbg('quality switch failed', err)
      useErkama.getState().pushToast('error', 'COULD NOT SWITCH QUALITY — KEEPING CURRENT')
    }
  },
}))

// ─────────────────────────────────────────────────────────────
// Realtime event bindings — registered once at module init.
// (realtime.ts fans the six S2C call events in here.)
// ─────────────────────────────────────────────────────────────

rtOnCallEvent({
  // ── Someone is calling us ──
  onCallRing: (p) => {
    const st = useCall.getState()
    const erk = useErkama.getState()
    if (st.phase !== 'idle') {
      // AUDIT F11 — a call arriving DURING an active/other call used to be
      // silently dropped: the caller hung on the ring for the full 75-90 s
      // window with no reply at all. Reply BUSY so their side ends the ring
      // immediately with a clear reason instead of dead air.
      if (p.fromUserId !== erk.me?.id) rtCallHangup(p.callId, 'BUSY')
      return
    }
    if (!erk.me || p.fromUserId === erk.me.id) return // never ring from ourselves

    // The relay can only relay a placeholder name ('MEMBER') — resolve the
    // real display name from our local users directory.
    const displayName = displayNameFor(p.fromUserId, p.fromDisplayName)

    roster = { [p.fromUserId]: displayName }
    useCall.setState({
      phase: 'ringing-in',
      callId: p.callId,
      conversationId: p.conversationId,
      kind: p.kind,
      quality: p.quality,
      peers: {},
      peerStreams: {},
      netQuality: {},
      achievedRes: {},
      local: { mic: false, cam: false, screen: false },
      localStream: null,
      screenStream: null,
      startedAt: null,
      muted: false,
      fromUserId: p.fromUserId,
      fromDisplayName: displayName,
      error: null,
    })
    // APK shell: light the screen + full-screen-intent call alert (lock-screen safe).
    nativeIncomingCall(displayName, p.kind)

    // ROSTER SYNC — the ring may reference a conversation this device has
    // not loaded yet (fresh login; the chat was created after our boot).
    // Refresh the roster so the call stage resolves the peer's name and
    // avatar after accept instead of showing the "?" placeholder.
    void useErkama.getState().loadConversations()

    // PRE-WARM — capture mic/camera NOW, in parallel with the ring, so
    // ACCEPT goes live almost instantly. Best-effort: a denied/slow
    // permission just falls back to the old cold path on accept.
    void (async () => {
      try {
        if (!prewarmed) {
          const stream = await acquireLocalMedia(p.kind, p.quality)
          // only keep it if the ring is still for THIS call
          const s2 = useCall.getState()
          if (s2.phase === 'ringing-in' && s2.callId === p.callId) {
            prewarmed = { kind: p.kind, quality: p.quality, stream }
            dbg('media pre-warmed during ring')
          } else {
            for (const t of stream.getTracks()) t.stop()
          }
        }
      } catch {
        /* permission denied / device busy — accept() shows the real error */
      }
    })()

    // APK shell: the native MediaPlayer owns the ring — a second Web Audio
    // ring played over it made every incoming call sound doubled.
    if (!isNativeShell()) {
      stopRinging = startRingtone(settings().ringtone)
      vibratePattern('ring')
    }

    // ── Lock-screen system popup (requireInteraction — stays while ringing).
    // Respects backgroundAlerts; the Web Audio ringtone owns the sound.
    if (settings().backgroundAlerts) {
      void notifyIncomingCall({
        fromName: displayName,
        callKind: p.kind,
        conversationName: erk.conversations.find((c) => c.id === p.conversationId)?.name ?? null,
        ringSeconds: 45,
      })
    }

    // 45s unanswered → MISSED. The transient toast alone used to be the
    // whole record — a user returning to the device never learned someone
    // tried to reach them. The missed call is now also logged to the local
    // system event feed (device-local by design: E2EE means the server can
    // never hold call history) with the caller's name.
    const callId = p.callId
    ringTimeoutTimer = setTimeout(() => {
      const s = useCall.getState()
      if (s.phase === 'ringing-in' && s.callId === callId) {
        logCallOnce(callId, 'missed', {
          direction: 'in',
          startedAt: null,
          kind: s.kind,
          conversationId: s.conversationId,
          fallbackTitle: s.fromDisplayName ?? 'CALL',
        })
        resetIdle()
        rtCallHangup(callId, 'MISSED')
        const who = s.fromDisplayName ? ` — ${s.fromDisplayName}` : ''
        useErkama.getState().pushToast('info', `MISSED CALL${who}`)
        useErkama.getState().logLocalSystemEvent(`MISSED CALL${who}`)
        useErkama.getState().triggerGlyph('heartbeat')
      }
    }, 45_000)
  },

  // ── A participant joined the call ──
  onCallJoined: (p) => {
    const st = useCall.getState()
    const me = myId()
    if (!p.callId || p.callId !== st.callId) return // only OUR call
    if (p.userId === me) return // our own join echo

    roster[p.userId] = displayNameFor(p.userId, p.displayName)
    if (st.phase === 'ringing-in') {
      // Someone else picked up while we were still ringing — keep ringing
      // (group call), roster grows so accepting connects to them too.
      return
    }
    if (st.phase === 'ringing-out') {
      // First participant answered — the call goes LIVE.
      stopRingAndTimers()
      useCall.setState({ phase: 'live', startedAt: Date.now() })
      nativeCallStarted()
      ensurePeer(p.userId, roster[p.userId])
      playSound('doto', { volume: 0.6 })
      vibratePattern('join')
      return
    }
    if (st.phase === 'live') {
      ensurePeer(p.userId, roster[p.userId])
      playSound('doto', { volume: 0.5 })
    }
  },

  // ── A participant left ──
  onCallLeave: (p) => {
    const st = useCall.getState()
    if (!p.callId || p.callId !== st.callId) return

    // While we are still ringing: the ORIGINATOR leaving cancels our ring;
    // another early joiner leaving only shrinks the roster.
    if (st.phase === 'ringing-in') {
      if (p.userId === st.fromUserId) {
        resetIdle()
        // Caller gave up while we were still ringing — same device-local
        // missed-call record as the timeout path (see onCallRing).
        const who = st.fromDisplayName ? ` — ${st.fromDisplayName}` : ''
        useErkama.getState().pushToast('info', `CALL CANCELLED${who}`)
        useErkama.getState().logLocalSystemEvent(`MISSED CALL${who} (caller cancelled)`)
      } else {
        delete roster[p.userId]
      }
      return
    }

    if (st.phase !== 'live') return
    const conn = conns.get(p.userId)
    if (!conn) return
    try {
      conn.pc.close()
    } catch (err) {
      dbg('peer close on leave failed', err)
    }
    // AUDIT C1-F5: clear the per-peer timers BEFORE dropping the conn —
    // the 2.5s stats interval used to fire forever (its guard no-ops but
    // the interval itself never stopped) for every departed peer.
    if (conn.statsTimer) {
      clearInterval(conn.statsTimer)
      conn.statsTimer = null
    }
    if (conn.shieldWatchdog) {
      clearTimeout(conn.shieldWatchdog)
      conn.shieldWatchdog = null
    }
    if (conn.disconnectTimer) {
      clearTimeout(conn.disconnectTimer)
      conn.disconnectTimer = null
    }
    conns.delete(p.userId)
    delete roster[p.userId]
    dropPeer(p.userId)
    playSound('ghost', { volume: 0.35 })

    if (conns.size === 0) {
      // Last participant left — call over (spec: idle + glyph 'confirm').
      const callId = st.callId
      logCallOnce(callId, 'completed', {
        direction: 'out',
        startedAt: st.startedAt,
        kind: st.kind,
        conversationId: st.conversationId,
        fallbackTitle: 'CALL',
      })
      resetIdle()
      if (callId) rtCallHangup(callId, 'EMPTY')
      useErkama.getState().triggerGlyph('confirm')
      useErkama.getState().pushToast('info', 'CALL ENDED — CHANNEL EMPTY')
    }
  },

  // ── Whole call ended (hangup / decline / missed / empty) ──
  onCallHangup: (p) => {
    const st = useCall.getState()
    if (!p.callId || p.callId !== st.callId) return
    const reason = p.reason ?? 'HANGUP'
    // A busy reply from a callee who NEVER joined (another member declining
    // the same group ring) must not kill OUR live call.
    if (st.phase === 'live' && BUSY_REPLY_REASONS.has(reason)) return
    if (st.phase === 'ringing-in') {
      // CALL LOG — the remote end resolved our ring: missed / declined / busy.
      logCallOnce(
        p.callId,
        reason === 'BUSY' ? 'busy' : reason === 'DECLINED' ? 'declined' : 'missed',
        {
          direction: 'in',
          startedAt: null,
          kind: st.kind,
          conversationId: st.conversationId,
          fallbackTitle: st.fromDisplayName ?? 'CALL',
        },
      )
    } else if (st.phase === 'live') {
      logCallOnce(p.callId, 'completed', {
        direction: 'out',
        startedAt: st.startedAt,
        kind: st.kind,
        conversationId: st.conversationId,
        fallbackTitle: 'CALL',
      })
    }
    const wasLive = st.phase === 'live'
    resetIdle()
    const erk = useErkama.getState()
    erk.triggerGlyph('confirm')
    vibratePattern('end')
    if (reason === 'DECLINED') erk.pushToast('error', 'CALL DECLINED')
    else if (reason === 'BUSY') erk.pushToast('info', 'LINE BUSY — PEER ALREADY IN A CALL')
    else if (reason === 'MISSED') erk.pushToast('info', 'NO ANSWER')
    else if (reason === 'NO ANSWER') erk.pushToast('info', 'NO ANSWER — CALL CANCELLED')
    else if (wasLive || reason === 'EMPTY') erk.pushToast('info', 'CALL ENDED')
    // CALLEE MISSED-CALL RECORD (audit): a hangup landing while we were
    // still RINGING (caller hit their no-answer guard remotely) used to
    // vanish without a trace on this device. Caller name comes from the
    // ringing-in state — local-only, never leaves the device.
    if (st.phase === 'ringing-in' && (reason === 'MISSED' || reason === 'NO ANSWER' || reason === 'DECLINED')) {
      const who = st.fromDisplayName ? ` — ${st.fromDisplayName}` : ''
      erk.logLocalSystemEvent(`MISSED CALL${who}`)
      // APK shell: the browser path gets the missed-call popup via the
      // SW push re-alert loop — the WebView has no SW, so surface it
      // through the native message channel instead.
      if (reason === 'MISSED' || reason === 'NO ANSWER') {
        nativeNotification(
          'UCXP — MISSED CALL',
          `${st.fromDisplayName ?? 'UNKNOWN'}${st.kind === 'video' ? ' (VIDEO)' : ' (AUDIO)'}`,
        )
      }
    }
  },

  // ── WebRTC SDP / ICE relay ──
  onCallSignal: (p) => {
    const st = useCall.getState()
    const me = myId()
    if (!p.callId || p.callId !== st.callId) return
    if (!me || p.fromUserId === me) return // never process our own signals
    void handleSignal(p.fromUserId, p.data)
  },

  // ── Live peer media-state broadcast ──
  onCallState: (p) => {
    const st = useCall.getState()
    if (p.callId !== st.callId) return
    const cur = st.peers[p.userId]
    if (!cur) return
    useCall.setState({
      peers: {
        ...st.peers,
        [p.userId]: { ...cur, mic: p.mic, cam: p.cam, screen: p.screen },
      },
    })
  },

  // ── Socket re-authenticated while a call was live ──
  onCallReconnect: (callId) => {
    const st = useCall.getState()
    if (st.callId !== callId || st.phase !== 'live') return
    dbg('realtime reconnected mid-call — nudging ICE + rebroadcasting state', callId)
    // WebRTC media itself kept flowing (it does not need the socket); this
    // re-join re-syncs the roster and nudges renegotiation where needed.
    for (const conn of conns.values()) {
      try {
        conn.pc.restartIce()
      } catch (err) {
        dbg('reconnect ice restart failed', err)
      }
    }
    const local = st.local
    rtCallState(callId, local.mic, local.cam, local.screen)
  },
})

// ─────────────────────────────────────────────────────────────
// Page lifecycle —
//   visibilitychange: the call STAYS ALIVE (audio/video continue in
//   background tabs); we only let the UI re-sync when returning.
//   pagehide (real unload, not BFCache): full teardown + 'leave' so
//   peers' meshes do not hold dead connections.
// ─────────────────────────────────────────────────────────────

if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', (e) => {
    const st = useCall.getState()
    if (st.phase === 'idle' || !st.callId) return
    // Real unload — scoped exit when peers are live (surviving group peers
    // keep talking; the last peer standing broadcasts the final hangup).
    if (st.phase === 'live' && conns.size > 0) {
      rtCallLeave(st.callId)
    } else {
      rtCallHangup(st.callId, 'PAGE UNLOAD')
    }
    resetIdle()
    void e.persisted // BFCache restores later → the call store is reset regardless
  })
}

// ─────────────────────────────────────────────────────────────
// HONEST LIMITATIONS (documented, not hidden):
//   • No TURN server is deployed — peers behind symmetric NATs or
//     hard firewalls may fail to connect. STUN (Google) provides
//     reflexive candidates only; the IP SHIELD keeps host candidates
//     mDNS-only, which further relies on srflx paths.
//   • Group calls are a full mesh — every participant uploads one
//     stream per remote peer (N up-links); CPU/bandwidth grows with
//     the square of participant count. SFU/TURN relay is future work.
//   • The relay learns call membership + SDP/ICE metadata timing
//     (traffic analysis), though media payloads stay E2E encrypted
//     (DTLS-SRTP keys never leave the browsers).
//   • AudioContext autoplay policy: the incoming ringtone only sounds
//     after the browser unlocked audio via a prior user gesture; the
//     desktop Notification + vibration cover the first-run case.
// ─────────────────────────────────────────────────────────────

// ── APK notification actions ─────────────────────────────────
// The Android shell's Answer/Decline notification buttons dispatch this
// event (MainActivity.emitCallAction). Decline must work even when the
// WebView was frozen — the native side has already silenced the ring.
if (typeof window !== 'undefined') {
  window.addEventListener('ucxp:call-action', (ev) => {
    const detail = (ev as CustomEvent<string>).detail
    if (detail === 'decline') useCall.getState().declineCall()
    else if (detail === 'answer') void useCall.getState().acceptCall()
  })
}
