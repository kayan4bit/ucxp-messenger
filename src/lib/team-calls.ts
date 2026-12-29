'use client'

// ─────────────────────────────────────────────────────────────
// UCXP TEAMS — WebRTC call engine for team workspaces.
//
// Mirrors the personal engine (src/lib/calls.ts) but lives entirely
// on the team identity: the socket authenticates with the HMAC relay
// token from /api/team/relay-token, and the relay resolves channels
// through /api/socket-auth's team fallback — so team calls ride the
// SAME signaling relay as personal calls (perfect negotiation mesh,
// IP shield, ICE watchdogs), with the team's violet surface styling
// handled by <TeamCallOverlay />.
//
// Media is PURE P2P (DTLS-SRTP): the relay only ever sees opaque SDP
// blobs + ICE candidates. The manager's TURN env (UCXP_TURN_URL) is
// honored identically.
// ─────────────────────────────────────────────────────────────

import { create } from 'zustand'
import type {
  CallKind,
  CallQualityProfile,
} from '@/lib/contracts'
import { candidatePassesShield, sanitizeCandidate } from '@/lib/calls'
import { recordCallLog, type CallLogOutcome } from '@/lib/call-log'
import { playSound, startRingtone, vibratePattern, primeNotifications } from '@/lib/sound'
import { nativeIncomingCall, nativeCallStarted, nativeCallEnded, nativeNotification, isNativeShell } from '@/lib/native-bridge'
import type { CallAnonymizerHandle, CallPrivacyStats } from '@/lib/privacy/call-anonymizer'
import { io, type Socket } from 'socket.io-client'

// ── Types ────────────────────────────────────────────────────

export type TeamCallPhase = 'idle' | 'ringing-out' | 'ringing-in' | 'live'

export interface TeamCallPeerMeta {
  displayName: string
  handle: string
  mic: boolean
  cam: boolean
  screen: boolean
  /** 'failed' = ICE exhausted — network blocked the media route (no TURN
   *  reachable). Distinct from 'ended' (peer actually left). */
  state: 'connecting' | 'live' | 'ended' | 'failed'
}

export interface TeamDirectoryEntry {
  id: string
  username: string
  displayName: string
  role: string
}

// ── TEAM REALTIME (chat messages + typing over the same socket) ──
// The team socket authenticates with the HMAC relay token and the relay
// resolves the member's channel memberships from /api/team/socket-auth —
// so `erk:message:new` and `erk:typing` fan-out works for team channels
// exactly like personal conversations. The chat page registers handlers
// here; the call engine owns the socket lifecycle.

export interface TeamRealtimeHandlers {
  /** A teammate posted a message into any channel this member belongs to. */
  onMessageNew?: (d: { conversationId: string; message: unknown }) => void
  /** A teammate started / stopped typing in a shared channel. */
  onTyping?: (d: { conversationId: string; userId: string; isTyping: boolean }) => void
}

let teamRealtimeHandlers: TeamRealtimeHandlers | null = null

/** Register (or replace with {} to clear) the chat realtime handlers. */
export function onTeamRealtimeEvent(handlers: TeamRealtimeHandlers): void {
  teamRealtimeHandlers = handlers
}

/** True when the team socket is live — the chat page can skip HTTP beacons. */
export function teamRtConnected(): boolean {
  return !!socket?.connected
}

/** Relay a freshly-posted E2EE message envelope to channel peers. */
export function teamRtMessage(conversationId: string, message: unknown): void {
  socket?.emit('erk:message', { conversationId, message })
}

/** Instant typing signal to channel peers (server beacon still fires for pollers). */
export function teamRtTyping(conversationId: string, isTyping: boolean): void {
  socket?.emit('erk:typing', { conversationId, isTyping })
}

/** Resolve a member id to a display name from the loaded directory (best effort). */
export function teamDisplayNameFor(memberId: string): string | null {
  return directory[memberId]?.displayName ?? null
}


interface PeerConn {
  userId: string
  pc: RTCPeerConnection
  polite: boolean
  makingOffer: boolean
  ignoreOffer: boolean
  settingRemoteAnswerPending: boolean
  pendingCandidates: RTCIceCandidateInit[]
  stream: MediaStream
  restarts: number
  watchdog: ReturnType<typeof setTimeout> | null
  disconnectTimer: ReturnType<typeof setTimeout> | null
  statsTimer: ReturnType<typeof setInterval> | null
  audioSender: RTCRtpSender | null
  videoSender: RTCRtpSender | null
}

export interface TeamCallState {
  phase: TeamCallPhase
  callId: string | null
  conversationId: string | null
  conversationName: string | null
  kind: CallKind
  quality: CallQualityProfile
  peers: Record<string, TeamCallPeerMeta>
  peerStreams: Record<string, MediaStream>
  local: { mic: boolean; cam: boolean; screen: boolean }
  localStream: MediaStream | null
  screenStream: MediaStream | null
  startedAt: number | null
  muted: boolean
  fromUserId: string | null
  fromDisplayName: string | null
  error: string | null
  /** Realtime relay reachability for the team socket. */
  realtimeOk: boolean
  /** FACE PRIVACY — identical plumbing to the personal engine. */
  callPrivacyOn: boolean
  callPrivacyStats: CallPrivacyStats | null

  init: (opts: { relayToken: string; selfId: string; selfName: string }) => void
  setDirectory: (members: TeamDirectoryEntry[]) => void
  /** Register channel names so device-local call-log titles are human. */
  setChannelNames: (convs: Array<{ id: string; name: string }>) => void
  startCall: (conversationId: string, conversationName: string, kind: CallKind) => Promise<void>
  acceptCall: () => Promise<void>
  declineCall: () => void
  hangup: () => void
  toggleMic: () => void
  toggleCam: () => void
  setCallFaceBlur: (on: boolean) => Promise<void>
}

// ── Module-level engine state ────────────────────────────────

const STUN_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun.cloudflare.com:3478' },
]

// TURN stays opt-in via env — the same contract as the personal engine.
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
const ICE_SERVERS: RTCIceServer[] = [...STUN_SERVERS, ...TURN_SERVERS]

const QUALITY: Record<CallQualityProfile, { width: number; height: number; fps: number; maxBitrate: number }> = {
  '720p': { width: 1280, height: 720, fps: 30, maxBitrate: 2_500_000 },
  '1080p': { width: 1920, height: 1080, fps: 30, maxBitrate: 5_000_000 },
  '2160p': { width: 3840, height: 2160, fps: 30, maxBitrate: 18_000_000 },
}

const conns = new Map<string, PeerConn>()
let socket: Socket | null = null
let localStream: MediaStream | null = null
let micTrack: MediaStreamTrack | null = null
let camTrack: MediaStreamTrack | null = null
let activeScreenStream: MediaStream | null = null
let roster: Record<string, string> = {}
let ringTimeoutTimer: ReturnType<typeof setTimeout> | null = null
let noAnswerTimer: ReturnType<typeof setTimeout> | null = null
let stopRinging: (() => void) | null = null
let prewarmed: { kind: CallKind; stream: MediaStream } | null = null
let anonymizer: CallAnonymizerHandle | null = null
let anonymizerUnsub: (() => void) | null = null
let rawCamTrack: MediaStreamTrack | null = null

/** Set by init() from the team chat page. */
let selfId = ''
let selfName = 'ME'
let relayToken: string | null = null
let directory: Record<string, TeamDirectoryEntry> = {}
/** channel id → name — registered by the team chat page for call-log titles. */
let channelNames: Record<string, string> = {}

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
      scope: 'team',
      conversationId: opts.conversationId,
      title: opts.conversationId ? (channelNames[opts.conversationId] ?? opts.fallbackTitle) : opts.fallbackTitle,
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

function dbg(...args: unknown[]) {
  console.debug('[ERK TEAM CALL]', ...args)
}

function nameFor(userId: string, fallback = 'MEMBER'): string {
  const fromRoster = roster[userId]
  if (fromRoster && fromRoster !== 'MEMBER') return fromRoster
  return directory[userId]?.displayName ?? fromRoster ?? fallback
}

function handleFor(userId: string): string {
  const d = directory[userId]
  if (d) return d.username
  const n = roster[userId]
  if (n && n !== 'MEMBER') return n
  return 'member'
}

function setPeerState(peer: string, state: TeamCallPeerMeta['state']): void {
  useTeamCall.setState((s) => {
    const cur = s.peers[peer]
    if (!cur) return {}
    return { peers: { ...s.peers, [peer]: { ...cur, state } } }
  })
}

/**
 * AUTO-END an unreachable team call — every remote peer stuck 'failed'
 * (ICE exhausted) or gone while we are still 'live'. A short grace lets a
 * late remote answer win the race; otherwise surface WHY it died instead
 * of stranding the caller in an empty silent room.
 */
let unreachableEndTimer: ReturnType<typeof setTimeout> | null = null
function maybeAutoEndUnreachable(): void {
  const st = useTeamCall.getState()
  if (st.phase !== 'live') return
  const peers = Object.values(st.peers)
  if (peers.length === 0 || !peers.every((p) => p.state === 'failed' || p.state === 'ended')) return
  if (unreachableEndTimer) clearTimeout(unreachableEndTimer)
  unreachableEndTimer = setTimeout(() => {
    unreachableEndTimer = null
    const now = useTeamCall.getState()
    if (now.phase !== 'live') return
    const remote = Object.values(now.peers)
    if (remote.length === 0 || !remote.every((p) => p.state === 'failed' || p.state === 'ended')) return
    useTeamCall.setState({ error: 'COULD NOT CONNECT MEDIA — the network blocked the direct route (try another network)' })
    useTeamCall.getState().hangup()
  }, 3000)
}

function setPeerStream(peer: string, stream: MediaStream): void {
  useTeamCall.setState((s) => ({ peerStreams: { ...s.peerStreams, [peer]: stream } }))
}

function dropPeer(peer: string): void {
  useTeamCall.setState((s) => {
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

function teardownMedia(): void {
  for (const conn of conns.values()) {
    try {
      if (conn.watchdog) clearTimeout(conn.watchdog)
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
  detachAnonymizer()
  for (const t of localStream?.getTracks() ?? []) t.stop()
  for (const t of activeScreenStream?.getTracks() ?? []) t.stop()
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
}

function resetIdle(): void {
  stopRingAndTimers()
  teardownMedia()
  nativeCallEnded() // APK shell: stop the foreground call service + wake locks
  useTeamCall.setState({
    phase: 'idle',
    callId: null,
    conversationId: null,
    conversationName: null,
    peers: {},
    peerStreams: {},
    local: { mic: false, cam: false, screen: false },
    localStream: null,
    screenStream: null,
    startedAt: null,
    muted: false,
    fromUserId: null,
    fromDisplayName: null,
    callPrivacyOn: false,
    callPrivacyStats: null,
    error: null,
  })
}

// ── FACE PRIVACY (same anonymizer as personal calls) ─────────

async function attachAnonymizer(): Promise<void> {
  if (anonymizer) return
  const rawVideo = rawCamTrack ?? camTrack
  if (!rawVideo || !localStream) return
  rawCamTrack = rawVideo
  const { attachCallAnonymizer: attach, defaultCallPrivacyOptions } = await import(
    '@/lib/privacy/call-anonymizer'
  )
  const opts = {
    ...defaultCallPrivacyOptions(),
    mode: 'blur' as const,
    strength: 6,
    sensitivity: 0.4,
    failClosed: true,
  }
  const rawStream = new MediaStream([rawVideo, ...localStream.getAudioTracks()])
  const handle = await attach(rawStream, opts)
  anonymizer = handle
  anonymizerUnsub = handle.onStats((s) => useTeamCall.setState({ callPrivacyStats: s }))
  const processed = handle.processedStream
  const processedVideo = processed.getVideoTracks()[0] ?? null
  localStream = processed
  camTrack = processedVideo
  for (const conn of conns.values()) {
    if (conn.videoSender && processedVideo) {
      void conn.videoSender
        .replaceTrack(processedVideo)
        .catch((err) => dbg('privacy replaceTrack failed', err))
    }
  }
  useTeamCall.setState({ localStream: processed, callPrivacyOn: true })
  dbg('team call privacy: anonymizer ATTACHED')
}

function detachAnonymizer(): void {
  if (!anonymizer) return
  const raw = rawCamTrack
  for (const conn of conns.values()) {
    if (conn.videoSender && raw && raw.readyState === 'live') {
      void conn.videoSender.replaceTrack(raw).catch((err) => dbg('privacy restore failed', err))
    }
  }
  try {
    anonymizer.dispose()
  } catch {
    /* noop */
  }
  anonymizer = null
  anonymizerUnsub?.()
  anonymizerUnsub = null
  if (raw && raw.readyState === 'live' && localStream) {
    const rawStream = new MediaStream([raw, ...localStream.getAudioTracks()])
    localStream = rawStream
    camTrack = raw
    useTeamCall.setState({ localStream: rawStream, callPrivacyOn: false })
  } else {
    useTeamCall.setState({ callPrivacyOn: false })
  }
  dbg('team call privacy: anonymizer DETACHED')
}

// ── Media ────────────────────────────────────────────────────

const AUDIO_ONLY: MediaStreamConstraints = {
  audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
  video: false,
}

async function acquireMedia(kind: CallKind, quality: CallQualityProfile): Promise<MediaStream> {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error('MEDIA_DEVICES_UNAVAILABLE')
  const q = QUALITY[quality]
  const constraints: MediaStreamConstraints = {
    audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    video:
      kind === 'video'
        ? { facingMode: 'user', width: { ideal: q.width }, height: { ideal: q.height }, frameRate: { ideal: q.fps } }
        : false,
  }
  let stream: MediaStream
  try {
    stream = await navigator.mediaDevices.getUserMedia(constraints)
  } catch (err) {
    const name = err instanceof DOMException ? err.name : ''
    if (kind === 'video' && (name === 'OverconstrainedError' || name === 'NotAllowedError' || name === 'NotReadableError' || name === 'NotFoundError')) {
      const relaxed: MediaStreamConstraints = {
        audio: constraints.audio,
        video: { width: { ideal: q.width }, height: { ideal: q.height } },
      }
      stream = await navigator.mediaDevices.getUserMedia(relaxed)
    } else {
      throw err
    }
  }
  if (kind === 'video') {
    const vt = stream.getVideoTracks()[0]
    if (vt) {
      try { vt.contentHint = 'motion' } catch { /* optional */ }
    }
  }
  return stream
}

function applySenderEncodings(conn: PeerConn, quality: CallQualityProfile): void {
  const q = QUALITY[quality]
  try {
    if (conn.videoSender) {
      const p = conn.videoSender.getParameters()
      if (!p.encodings || p.encodings.length === 0) p.encodings = [{}]
      p.encodings[0].maxBitrate = q.maxBitrate
      p.encodings[0].scaleResolutionDownBy = 1
      p.encodings[0].maxFramerate = q.fps
      void conn.videoSender.setParameters(p).catch((err) => dbg('video params rejected', err))
    }
    if (conn.audioSender) {
      const p = conn.audioSender.getParameters()
      if (!p.encodings || p.encodings.length === 0) p.encodings = [{}]
      p.encodings[0].maxBitrate = 64_000
      void conn.audioSender.setParameters(p).catch((err) => dbg('audio params rejected', err))
    }
  } catch (err) {
    dbg('sender params failed', err)
  }
}

// ── Signaling emit helpers ───────────────────────────────────

function emitInvite(conversationId: string, callId: string, kind: CallKind, quality: CallQualityProfile): void {
  socket?.emit('erk:call:invite', { conversationId, callId, kind, quality })
}
function emitJoin(callId: string): void {
  socket?.emit('erk:call:join', { callId })
}
function emitLeave(callId: string): void {
  socket?.emit('erk:call:leave', { callId })
}
function emitHangup(callId: string, reason?: string): void {
  const p: { callId: string; reason?: string } = { callId }
  if (reason) p.reason = reason
  socket?.emit('erk:call:hangup', p)
}
function emitSignal(callId: string, toUserId: string, data: unknown): void {
  socket?.emit('erk:call:signal', { callId, toUserId, data })
}
function emitState(callId: string, mic: boolean, cam: boolean, screen: boolean): void {
  socket?.emit('erk:call:state', { callId, mic, cam, screen })
}

// ── Peer creation + perfect negotiation ──────────────────────

function ensurePeer(remoteId: string): PeerConn {
  const existing = conns.get(remoteId)
  if (existing) return existing

  const pc = new RTCPeerConnection({
    iceServers: ICE_SERVERS,
    iceCandidatePoolSize: 4,
    bundlePolicy: 'max-bundle',
    rtcpMuxPolicy: 'require',
  })
  const conn: PeerConn = {
    userId: remoteId,
    pc,
    polite: selfId < remoteId,
    makingOffer: false,
    ignoreOffer: false,
    settingRemoteAnswerPending: false,
    pendingCandidates: [],
    stream: new MediaStream(),
    restarts: 0,
    watchdog: null,
    disconnectTimer: null,
    statsTimer: null,
    audioSender: null,
    videoSender: null,
  }
  conns.set(remoteId, conn)

  if (localStream) {
    for (const t of localStream.getAudioTracks()) conn.audioSender = pc.addTrack(t, localStream)
    for (const t of localStream.getVideoTracks()) conn.videoSender = pc.addTrack(t, localStream)
    applySenderEncodings(conn, useTeamCall.getState().quality)
  }

  pc.onnegotiationneeded = async () => {
    const callId = useTeamCall.getState().callId
    if (!callId) return
    try {
      conn.makingOffer = true
      await pc.setLocalDescription()
      emitSignal(callId, remoteId, { description: pc.localDescription })
    } catch (err) {
      dbg('negotiationneeded failed', remoteId, err)
    } finally {
      conn.makingOffer = false
    }
  }

  pc.onicecandidate = ({ candidate }) => {
    if (!candidate) return
    // IP SHIELD — team calls keep the same posture as personal calls: raw
    // host-candidate IPs are stripped (mDNS .local survives), srflx/relay
    // pass so connectivity works.
    if (!candidatePassesShield(candidate.candidate, true)) return
    const callId = useTeamCall.getState().callId
    if (!callId) return
    emitSignal(callId, remoteId, { candidate: candidate.toJSON() })
  }

  pc.ontrack = (e) => {
    const stream = conn.stream
    if (e.track.kind === 'video') for (const t of stream.getVideoTracks()) stream.removeTrack(t)
    if (e.track.kind === 'audio') for (const t of stream.getAudioTracks()) stream.removeTrack(t)
    stream.addTrack(e.track)
    setPeerStream(remoteId, stream)
  }

  const forceIceRestart = (c: PeerConn, reason: string) => {
    const callId = useTeamCall.getState().callId
    if (!callId) return
    if (c.polite) {
      try { c.pc.restartIce() } catch (err) { dbg(reason, 'polite restartIce failed', err) }
      return
    }
    void (async () => {
      try {
        if (c.pc.signalingState !== 'stable') return
        c.pc.restartIce()
        const offer = await c.pc.createOffer({ iceRestart: true })
        if (c.pc.signalingState !== 'stable') return
        await c.pc.setLocalDescription(offer)
        applySenderEncodings(c, useTeamCall.getState().quality)
        emitSignal(callId, c.userId, { description: c.pc.localDescription })
        dbg(reason, 'renegotiation offer sent', c.userId)
      } catch (err) {
        dbg(reason, 'renegotiation failed', err)
      }
    })()
  }

  const armDisconnectGrace = (c: PeerConn) => {
    if (c.disconnectTimer) clearTimeout(c.disconnectTimer)
    c.disconnectTimer = setTimeout(() => {
      if (conns.get(c.userId) !== c) return
      const st = c.pc.connectionState
      if (st === 'connected' || st === 'closed') return
      forceIceRestart(c, 'disconnect-grace')
    }, 7000)
  }

  let ticks = 0
  const scheduleWatchdog = () => {
    if (conn.watchdog) clearTimeout(conn.watchdog)
    conn.watchdog = setTimeout(() => {
      if (conns.get(remoteId) !== conn) return
      const state = conn.pc.connectionState
      if (state === 'connected' || state === 'closed') return
      ticks++
      if (ticks > 6) return
      for (const c of conns.values()) forceIceRestart(c, 'watchdog-restart')
      scheduleWatchdog()
    }, ticks === 0 ? 2500 : 3000)
  }

  pc.onconnectionstatechange = () => {
    if (pc.connectionState === 'connected') {
      if (conn.watchdog) { clearTimeout(conn.watchdog); conn.watchdog = null }
      if (conn.disconnectTimer) { clearTimeout(conn.disconnectTimer); conn.disconnectTimer = null }
      setPeerState(remoteId, 'live')
    } else if (pc.connectionState === 'failed') {
      if (conn.watchdog) { clearTimeout(conn.watchdog); conn.watchdog = null }
      if (conn.disconnectTimer) { clearTimeout(conn.disconnectTimer); conn.disconnectTimer = null }
      if (conn.restarts < 4) {
        conn.restarts += 1
        forceIceRestart(conn, 'failed-restart')
        setPeerState(remoteId, 'connecting')
        scheduleWatchdog()
      } else {
        setPeerState(remoteId, 'failed')
        maybeAutoEndUnreachable()
      }
    } else if (pc.connectionState === 'disconnected') {
      armDisconnectGrace(conn)
    }
  }
  scheduleWatchdog()

  useTeamCall.setState((s) => ({
    peers: {
      ...s.peers,
      [remoteId]: {
        displayName: nameFor(remoteId),
        handle: handleFor(remoteId),
        mic: true,
        cam: s.kind === 'video',
        screen: false,
        state: 'connecting',
      },
    },
  }))

  return conn
}

async function handleSignal(fromUserId: string, data: unknown): Promise<void> {
  const d = data as { description?: RTCSessionDescriptionInit; candidate?: RTCIceCandidateInit } | null
  if (!d || (!d.description && !d.candidate)) return
  let conn = conns.get(fromUserId)
  if (!conn) {
    const st = useTeamCall.getState()
    if (d.description?.type !== 'offer' || st.phase !== 'live') return
    conn = ensurePeer(fromUserId)
  }
  const pc = conn.pc
  const callId = useTeamCall.getState().callId
  try {
    if (d.description) {
      const description = d.description
      const readyForOffer =
        !conn.makingOffer && (pc.signalingState === 'stable' || conn.settingRemoteAnswerPending)
      const offerCollision = description.type === 'offer' && !readyForOffer
      conn.ignoreOffer = !conn.polite && offerCollision
      if (conn.ignoreOffer) return
      if (description.type === 'answer') conn.settingRemoteAnswerPending = true
      await pc.setRemoteDescription(description)
      conn.settingRemoteAnswerPending = false
      const queued = conn.pendingCandidates.splice(0)
      for (const cand of queued) await pc.addIceCandidate(cand)
      if (description.type === 'offer') {
        await pc.setLocalDescription()
        if (callId) emitSignal(callId, fromUserId, { description: pc.localDescription })
      }
    } else if (d.candidate) {
      const safe = sanitizeCandidate(d.candidate, true)
      if (!safe) return
      if (!pc.remoteDescription) {
        conn.pendingCandidates.push(safe)
        return
      }
      await pc.addIceCandidate(safe)
    }
  } catch (err) {
    dbg('signal handling error', fromUserId, err)
  }
}

function stopScreenShare(): void {
  const stream = activeScreenStream
  activeScreenStream = null
  if (stream) for (const t of stream.getTracks()) t.stop()
  const st = useTeamCall.getState()
  if (st.phase === 'idle') return
  for (const conn of conns.values()) {
    try {
      if (camTrack && conn.videoSender) void conn.videoSender.replaceTrack(camTrack)
    } catch (err) {
      dbg('screen unshare failed', err)
    }
  }
  useTeamCall.setState((s) => ({ screenStream: null, local: { ...s.local, screen: false } }))
  if (st.callId) emitState(st.callId, st.local.mic, st.local.cam, false)
}

// ── The store ────────────────────────────────────────────────

export const useTeamCall = create<TeamCallState>()((set, get) => ({
  phase: 'idle',
  callId: null,
  conversationId: null,
  conversationName: null,
  kind: 'audio',
  quality: '1080p',
  peers: {},
  peerStreams: {},
  local: { mic: false, cam: false, screen: false },
  localStream: null,
  screenStream: null,
  startedAt: null,
  muted: false,
  fromUserId: null,
  fromDisplayName: null,
  error: null,
  realtimeOk: false,
  callPrivacyOn: false,
  callPrivacyStats: null,

  init({ relayToken: token, selfId: id, selfName: name }) {
    relayToken = token
    selfId = id
    selfName = name
    if (socket) return // already connected — token refresh handled by reconnect
    const s: Socket = io('/?XTransformPort=3005', {
      transports: ['websocket', 'polling'],
      forceNew: true,
      reconnection: true,
      reconnectionDelay: 1200,
      timeout: 10000,
    })
    socket = s
    s.on('connect', () => {
      s.emit('erk:auth', { token })
    })
    s.on('disconnect', () => set({ realtimeOk: false }))
    let revoked = false
    s.on('erk:auth:revoked', () => {
      revoked = true
      try { s.io.reconnection(false) } catch { /* older client */ }
      s.disconnect()
    })
    s.io.on('reconnect', () => {
      // A dead/expired token would fail auth forever — mint a fresh one via
      // the page (fetch /api/team/relay-token with the cookie) before retry.
      if (revoked) return
      void (async () => {
        try {
          const res = await fetch('/api/team/relay-token', { credentials: 'same-origin' })
          if (!res.ok) return
          const data = (await res.json()) as { token: string }
          relayToken = data.token
        } catch {
          /* keep the old token — auth will fail visibly */
        }
      })()
    })
    s.on('erk:auth:ok', () => {
      set({ realtimeOk: true })
      // Nothing to rejoin here: an in-flight team call re-broadcasts below
      // via onCallReconnect (mirrors the personal engine).
      const st = get()
      if (st.callId && st.phase === 'live') {
        emitJoin(st.callId)
        emitState(st.callId, st.local.mic, st.local.cam, st.local.screen)
        for (const conn of conns.values()) {
          try { conn.pc.restartIce() } catch { /* noop */ }
        }
      }
    })
    s.on('erk:auth:error', () => set({ realtimeOk: false }))

    // ── Chat realtime fan-in (opaque E2EE envelopes + typing) ──
    s.on('erk:message:new', (d) => teamRealtimeHandlers?.onMessageNew?.(d))
    s.on('erk:typing', (d) => teamRealtimeHandlers?.onTyping?.(d))

    // ── Call event fan-in (same six events as personal calls) ──
    s.on('erk:call:ring', (p) => {
      const st = get()
      if (st.phase !== 'idle') {
        if (p.fromUserId !== selfId) emitHangup(p.callId, 'BUSY')
        return
      }
      if (!p.fromUserId || p.fromUserId === selfId) return
      if (p.kind !== 'audio' && p.kind !== 'video') return
      const quality: CallQualityProfile =
        p.quality === '720p' || p.quality === '2160p' ? p.quality : '1080p'
      roster = { [p.fromUserId]: nameFor(p.fromUserId, p.fromDisplayName ?? 'MEMBER') }
      set({
        phase: 'ringing-in',
        callId: p.callId,
        conversationId: p.conversationId,
        conversationName: channelNames[p.conversationId] ?? null,
        kind: p.kind,
        quality,
        peers: {},
        peerStreams: {},
        local: { mic: false, cam: false, screen: false },
        localStream: null,
        screenStream: null,
        startedAt: null,
        muted: false,
        fromUserId: p.fromUserId,
        fromDisplayName: nameFor(p.fromUserId, p.fromDisplayName ?? 'MEMBER'),
        error: null,
      })
      // APK shell: the native MediaPlayer owns the ring — a second Web Audio
      // ring played over it made every incoming call sound doubled.
      if (!isNativeShell()) {
        stopRinging = startRingtone('real-ring')
        vibratePattern('ring')
      }
      void primeNotifications()
      // APK shell: light the screen + full-screen-intent call alert (lock-screen safe).
      nativeIncomingCall(nameFor(p.fromUserId, p.fromDisplayName ?? 'MEMBER'), 'video')

      // PRE-WARM media while ringing so ACCEPT is instant.
      void (async () => {
        try {
          if (!prewarmed) {
            const stream = await acquireMedia(p.kind, p.quality)
            const s2 = get()
            if (s2.phase === 'ringing-in' && s2.callId === p.callId) {
              prewarmed = { kind: p.kind, stream }
              dbg('team media pre-warmed during ring')
            } else {
              for (const t of stream.getTracks()) t.stop()
            }
          }
        } catch {
          /* permission denied — accept() shows the real error */
        }
      })()

      const callId = p.callId
      ringTimeoutTimer = setTimeout(() => {
        const cur = get()
        if (cur.phase === 'ringing-in' && cur.callId === callId) {
          logCallOnce(callId, 'missed', {
            direction: 'in',
            startedAt: null,
            kind: cur.kind,
            conversationId: cur.conversationId,
            fallbackTitle: cur.fromDisplayName ?? 'CHANNEL CALL',
          })
          resetIdle()
          emitHangup(callId, 'MISSED')
        }
      }, 45_000)
    })

    s.on('erk:call:joined', (p) => {
      const st = get()
      if (!p.callId || p.callId !== st.callId) return
      if (p.userId === selfId) return
      roster[p.userId] = nameFor(p.userId, p.displayName && p.displayName !== 'MEMBER' ? p.displayName : 'MEMBER')
      if (st.phase === 'ringing-in') return
      if (st.phase === 'ringing-out') {
        stopRingAndTimers()
        set({ phase: 'live', startedAt: Date.now() })
        nativeCallStarted()
        ensurePeer(p.userId)
        playSound('doto', { volume: 0.6 })
        vibratePattern('join')
        return
      }
      if (st.phase === 'live') {
        ensurePeer(p.userId)
        playSound('doto', { volume: 0.5 })
      }
    })

    s.on('erk:call:leave', (p) => {
      const st = get()
      if (!p.callId || p.callId !== st.callId) return
      if (st.phase === 'ringing-in') {
        if (p.userId === st.fromUserId) resetIdle()
        else delete roster[p.userId]
        return
      }
      if (st.phase !== 'live') return
      const conn = conns.get(p.userId)
      if (!conn) return
      try { conn.pc.close() } catch { /* noop */ }
      if (conn.statsTimer) { clearInterval(conn.statsTimer); conn.statsTimer = null }
      if (conn.watchdog) { clearTimeout(conn.watchdog); conn.watchdog = null }
      if (conn.disconnectTimer) { clearTimeout(conn.disconnectTimer); conn.disconnectTimer = null }
      conns.delete(p.userId)
      delete roster[p.userId]
      dropPeer(p.userId)
      playSound('ghost', { volume: 0.35 })
      if (conns.size === 0) {
        const callId = st.callId
        logCallOnce(callId, 'completed', {
          direction: 'out',
          startedAt: st.startedAt,
          kind: st.kind,
          conversationId: st.conversationId,
          fallbackTitle: st.conversationName ?? 'CHANNEL CALL',
        })
        resetIdle()
        if (callId) emitHangup(callId, 'EMPTY')
      }
    })

    s.on('erk:call:hangup', (p) => {
      const st = get()
      if (!p.callId || p.callId !== st.callId) return
      const reason = p.reason ?? 'HANGUP'
      if (st.phase === 'live' && ['DECLINED', 'MISSED', 'UNAVAILABLE', 'NO ANSWER', 'BUSY'].includes(reason)) return
      if (st.phase === 'ringing-in') {
        logCallOnce(
          p.callId,
          reason === 'BUSY' ? 'busy' : reason === 'DECLINED' ? 'declined' : 'missed',
          {
            direction: 'in',
            startedAt: null,
            kind: st.kind,
            conversationId: st.conversationId,
            fallbackTitle: st.fromDisplayName ?? 'CHANNEL CALL',
          },
        )
      } else if (st.phase === 'live') {
        logCallOnce(p.callId, 'completed', {
          direction: 'out',
          startedAt: st.startedAt,
          kind: st.kind,
          conversationId: st.conversationId,
          fallbackTitle: st.conversationName ?? 'CHANNEL CALL',
        })
      }
      const wasRinging = st.phase === 'ringing-in'
      resetIdle()
      vibratePattern('end')
      if (reason === 'DECLINED') playSound('ghost', { volume: 0.4 })
      if (wasRinging && ['MISSED', 'NO ANSWER'].includes(reason)) {
        // silent — team calls intentionally keep no local call log.
        // APK shell: still surface a native missed-call alert (no SW
        // push loop exists in the WebView to do it).
        nativeNotification(
          'UCXP — MISSED CALL',
          `${st.conversationName ?? 'CHANNEL'}${st.kind === 'video' ? ' (VIDEO)' : ' (AUDIO)'}`,
        )
      }
    })

    s.on('erk:call:signal', (p) => {
      const st = get()
      if (!p.callId || p.callId !== st.callId) return
      if (!p.fromUserId || p.fromUserId === selfId) return
      void handleSignal(p.fromUserId, p.data)
    })

    s.on('erk:call:state', (p) => {
      const st = get()
      if (p.callId !== st.callId) return
      const cur = st.peers[p.userId]
      if (!cur) return
      set({
        peers: {
          ...st.peers,
          [p.userId]: { ...cur, mic: p.mic, cam: p.cam, screen: p.screen },
        },
      })
    })
  },

  setDirectory(members) {
    const map: Record<string, TeamDirectoryEntry> = {}
    for (const m of members) map[m.id] = m
    directory = map
    // Patch any live peer labels with the resolved names.
    useTeamCall.setState((s) => {
      const peers = { ...s.peers }
      let changed = false
      for (const [id, meta] of Object.entries(peers)) {
        const resolved = directory[id]?.displayName
        if (resolved && meta.displayName !== resolved) {
          peers[id] = { ...meta, displayName: resolved, handle: directory[id]?.username ?? meta.handle }
          changed = true
        }
      }
      return changed ? { peers } : {}
    })
  },

  setChannelNames(convs) {
    const map: Record<string, string> = { ...channelNames }
    for (const c of convs) map[c.id] = c.name
    channelNames = map
  },

  async startCall(conversationId, conversationName, kind) {
    const st = get()
    if (!selfId) {
      set({ error: 'TEAM CALL ENGINE NOT READY' })
      return
    }
    if (st.phase !== 'idle') return
    const quality: CallQualityProfile = '1080p'
    const callId =
      typeof crypto !== 'undefined' && 'randomUUID' in crypto
        ? crypto.randomUUID()
        : `tcall-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`

    try {
      localStream = await acquireMedia(kind, quality)
    } catch (err) {
      resetIdle()
      const name = err instanceof DOMException ? err.name : ''
      const want = kind === 'video' ? 'CAMERA + MICROPHONE' : 'MICROPHONE'
      set({
        error:
          name === 'NotAllowedError'
            ? `${want} BLOCKED — GRANT ACCESS IN THE ADDRESS BAR AND RETRY`
            : `NO ${want} DEVICE AVAILABLE`,
      })
      return
    }
    micTrack = localStream.getAudioTracks()[0] ?? null
    camTrack = localStream.getVideoTracks()[0] ?? null

    roster = { [selfId]: selfName }
    set({
      phase: 'ringing-out',
      callId,
      conversationId,
      conversationName,
      kind,
      quality,
      peers: {},
      peerStreams: {},
      local: { mic: !!micTrack?.enabled, cam: !!camTrack?.enabled, screen: false },
      localStream,
      screenStream: null,
      startedAt: null,
      muted: !micTrack?.enabled,
      fromUserId: null,
      fromDisplayName: null,
      error: null,
    })

    emitInvite(conversationId, callId, kind, quality)
    // WEB PUSH RING (fire-and-forget) — the server Web-Pushes a real
    // lock-screen popup to every other channel member whose browser is
    // LOCKED or CLOSED. Cookie-authenticated (team session), best-effort:
    // a failed POST never breaks the in-app call flow.
    void fetch('/api/team/push/call-ring', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ conversationId, callId, callKind: kind, ringSeconds: 75 }),
    }).catch(() => undefined)
    playSound('real-pop', { volume: 0.5 })
    if (!isNativeShell()) {
      stopRinging = startRingtone('real-ring', { volume: 0.45 })
    }
    void primeNotifications()
    noAnswerTimer = setTimeout(() => {
      const cur = get()
      if (cur.phase === 'ringing-out' && cur.callId === callId) {
        logCallOnce(callId, 'no-answer', {
          direction: 'out',
          startedAt: null,
          kind,
          conversationId,
          fallbackTitle: conversationName,
        })
        emitHangup(callId, 'NO ANSWER')
        resetIdle()
      }
    }, 90_000)
  },

  async acceptCall() {
    const st = get()
    if (st.phase !== 'ringing-in' || !st.callId) return
    stopRingAndTimers()
    try {
      if (prewarmed && prewarmed.kind === st.kind) {
        localStream = prewarmed.stream
        prewarmed = null
        dbg('team accept using pre-warmed media')
      } else {
        localStream = await acquireMedia(st.kind, st.quality)
      }
    } catch (err) {
      resetIdle()
      const name = err instanceof DOMException ? err.name : ''
      set({
        error:
          name === 'NotAllowedError'
            ? 'MEDIA BLOCKED — CALL DECLINED'
            : 'MEDIA UNAVAILABLE — CALL DECLINED',
      })
      emitHangup(st.callId, 'UNAVAILABLE')
      return
    }
    micTrack = localStream.getAudioTracks()[0] ?? null
    camTrack = localStream.getVideoTracks()[0] ?? null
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
    emitJoin(st.callId)
    emitState(st.callId, local.mic, local.cam, local.screen)
    for (const uid of Object.keys(roster)) {
      if (uid === selfId) continue
      ensurePeer(uid)
    }
    playSound('doto', { volume: 0.6 })
    vibratePattern('join')
  },

  declineCall() {
    const st = get()
    if (st.phase !== 'ringing-in' || !st.callId) return
    const callId = st.callId
    logCallOnce(callId, 'declined', {
      direction: 'in',
      startedAt: null,
      kind: st.kind,
      conversationId: st.conversationId,
      fallbackTitle: st.fromDisplayName ?? 'CHANNEL CALL',
    })
    resetIdle()
    emitHangup(callId, 'DECLINED')
    playSound('ghost', { volume: 0.4 })
  },

  hangup() {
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
      fallbackTitle: st.fromDisplayName ?? st.conversationName ?? 'CHANNEL CALL',
    })
    if (wasInCall && conns.size > 0) {
      emitLeave(callId)
    } else {
      emitHangup(callId, wasInCall ? 'EMPTY' : 'HANGUP')
    }
    resetIdle()
    if (wasInCall) {
      playSound('dot-pulse', { volume: 0.5 })
      vibratePattern('end')
    }
  },

  toggleMic() {
    const st = get()
    if (st.phase === 'idle' || !st.callId) return
    if (!micTrack) {
      void (async () => {
        try {
          const s = await navigator.mediaDevices.getUserMedia(AUDIO_ONLY)
          micTrack = s.getAudioTracks()[0] ?? null
          if (!localStream) localStream = s
          else for (const t of s.getTracks()) localStream.addTrack(t)
          if (!micTrack) return
          micTrack.enabled = true
          useTeamCall.setState((cur) => ({
            local: { ...cur.local, mic: true },
            muted: false,
            localStream,
          }))
        } catch {
          useTeamCall.setState({ error: 'MIC UNAVAILABLE — CHECK PERMISSIONS' })
        }
      })()
      return
    }
    const next = !st.local.mic
    micTrack.enabled = next
    set({ local: { ...st.local, mic: next }, muted: !next, error: null })
    if (st.callId) emitState(st.callId, next, st.local.cam, st.local.screen)
    playSound(next ? 'dot-pulse' : 'ghost', { volume: 0.35 })
  },

  toggleCam() {
    const st = get()
    if (st.phase === 'idle' || !st.callId) return
    if (!camTrack) {
      void (async () => {
        try {
          const q = QUALITY[st.quality]
          const s = await navigator.mediaDevices.getUserMedia({
            audio: false,
            video: { width: { ideal: q.width }, height: { ideal: q.height } },
          })
          camTrack = s.getVideoTracks()[0] ?? null
          if (!camTrack) return
          try { camTrack.contentHint = 'motion' } catch { /* optional */ }
          if (!localStream) localStream = new MediaStream()
          localStream.addTrack(camTrack)
          for (const conn of conns.values()) {
            conn.videoSender = conn.pc.addTrack(camTrack, localStream)
            applySenderEncodings(conn, st.quality)
          }
          useTeamCall.setState({ local: { ...st.local, cam: true }, localStream })
          if (st.callId) emitState(st.callId, st.local.mic, true, st.local.screen)
          playSound('dot-pulse', { volume: 0.4 })
        } catch {
          useTeamCall.setState({ error: 'CAMERA UNAVAILABLE — CHECK PERMISSIONS' })
        }
      })()
      return
    }
    const next = !st.local.cam
    camTrack.enabled = next
    set({ local: { ...st.local, cam: next }, error: null })
    if (st.callId) emitState(st.callId, st.local.mic, next, st.local.screen)
    playSound(next ? 'dot-pulse' : 'ghost', { volume: 0.35 })
  },

  async setCallFaceBlur(on) {
    if (on) {
      // Same honest no-camera path as the personal engine.
      const hasCamera = !!(rawCamTrack ?? camTrack)
      if (!hasCamera) {
        set({ error: 'NO CAMERA STREAM — FACE PRIVACY APPLIES TO YOUR NEXT VIDEO CALL' })
        return
      }
      try {
        await attachAnonymizer()
      } catch (err) {
        dbg('team anonymizer attach failed', err)
        set({ error: 'FACE PRIVACY UNAVAILABLE ON THIS DEVICE' })
        return
      }
    } else {
      detachAnonymizer()
    }
  },
}))

// ── Page lifecycle: real unload → scoped exit ────────────────
if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', () => {
    const st = useTeamCall.getState()
    if (st.phase === 'idle' || !st.callId) return
    if (st.phase === 'live' && conns.size > 0) emitLeave(st.callId)
    else emitHangup(st.callId, 'PAGE UNLOAD')
    resetIdle()
  })
}

// Re-export nothing: the overlay reads the store directly.

// ── APK notification actions ─────────────────────────────────
// The Android shell's Answer/Decline notification buttons dispatch this
// event (MainActivity.emitCallAction). Decline must work even when the
// WebView was frozen — the native side has already silenced the ring.
if (typeof window !== 'undefined') {
  window.addEventListener('ucxp:call-action', (ev) => {
    const detail = (ev as CustomEvent<string>).detail
    if (detail === 'decline') useTeamCall.getState().declineCall()
    else if (detail === 'answer') void useTeamCall.getState().acceptCall()
  })
}
