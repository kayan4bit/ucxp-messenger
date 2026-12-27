'use client'

// ─────────────────────────────────────────────────────────────
// ERKAMA realtime transport — socket.io singleton via the
// Caddy gateway (XTransformPort). Server never sees plaintext;
// it relays opaque MessageDTO envelopes between members.
// ─────────────────────────────────────────────────────────────

import { io, Socket } from 'socket.io-client'
import type {
  C2SEvents,
  CallHangupPayload,
  CallJoinedPayload,
  CallLeavePayload,
  CallQualityProfile,
  CallRingPayload,
  CallSignalPayload,
  CallStatePayload,
  GlyphPattern,
  GlyphPayload,
  ConvRevokedPayload,
  MessageDTO,
  MessageNewPayload,
  PresencePayload,
  ReceiptPayload,
  S2CEvents,
  SocketAuthResult,
  TypingPayload,
  VerifiedPayload,
} from '@/lib/contracts'

let socket: Socket<S2CEvents, C2SEvents> | null = null

export interface RealtimeHandlers {
  onAuthOk?: (data: SocketAuthResult) => void
  onAuthError?: (data: { error: string }) => void
  onMessageNew?: (data: MessageNewPayload) => void
  onTyping?: (data: TypingPayload) => void
  onReceipt?: (data: ReceiptPayload) => void
  onPresence?: (data: PresencePayload) => void
  onVerified?: (data: VerifiedPayload) => void
  onGlyph?: (data: GlyphPayload) => void
  onConversationRevoked?: (data: ConvRevokedPayload) => void
  onConnectChange?: (connected: boolean) => void
}

/** Call-engine handlers — registered by src/lib/calls.ts via rtOnCallEvent(). */
export interface RealtimeCallHandlers {
  onCallRing?: (data: CallRingPayload) => void
  onCallJoined?: (data: CallJoinedPayload) => void
  onCallLeave?: (data: CallLeavePayload) => void
  onCallHangup?: (data: CallHangupPayload) => void
  onCallSignal?: (data: CallSignalPayload) => void
  onCallState?: (data: CallStatePayload) => void
  /** Fired when the socket re-authenticated after a reconnect while a call was live. */
  onCallReconnect?: (callId: string) => void
}

// Module-level registry — calls.ts subscribes at module init; socket listeners
// dispatch into it whenever they fire (events before registration are dropped,
// which is fine: the call UI itself imports calls.ts).
let callHandlers: RealtimeCallHandlers | null = null

/** Register the call-engine handlers (idempotent — last registration wins). */
export function rtOnCallEvent(handlers: RealtimeCallHandlers): void {
  callHandlers = handlers
}

// Tracks the call currently joined over this socket so a reconnect can re-join
// it automatically after the 'erk:auth' handshake completes (see connectRealtime).
let activeCallId: string | null = null

/** Connect (replacing any previous socket) and authenticate with the session token. */
export function connectRealtime(token: string, handlers: RealtimeHandlers): void {
  disconnectRealtime()

  const s: Socket<S2CEvents, C2SEvents> = io('/?XTransformPort=3005', {
    // TRANSPORT ORDER FIX — websocket-first was fine behind the production
    // gateway (serve.mjs pipes upgrades byte-for-byte), but against `next dev`
    // the WebSocket upgrade request HANGS (no upgrade handler in the dev
    // server). A hanging WS means engine.io never fires open/error, so the
    // client sat in an infinite connect loop and the UI was permanently
    // "REALTIME OFFLINE" in dev. Polling-first connects everywhere (the
    // next.config.ts rewrite forwards engine.io polling to the relay), then
    // upgrades to websocket where the host supports it (production).
    transports:
      process.env.NODE_ENV === 'development' ? ['polling', 'websocket'] : ['websocket', 'polling'],
    forceNew: true,
    reconnection: true,
    reconnectionAttempts: Infinity,
    reconnectionDelay: 1200,
    timeout: 10000,
  })
  socket = s

  s.on('connect', () => {
    handlers.onConnectChange?.(true)
    // Auth handshake required by the realtime service (10s window)
    s.emit('erk:auth', { token })
  })
  // Set when the relay evicts this socket for a REVOKED token — suppresses
  // the server-disconnect auto-reconnect below (a dead token would only be
  // rejected again on every retry).
  let evictedByRevocation = false
  s.on('disconnect', (reason) => {
    if (evictedByRevocation) return
    handlers.onConnectChange?.(false)
    // socket.io never auto-reconnects after a SERVER-initiated disconnect, and
    // the relay drops sockets whose auth timed out. Without this the UI stayed
    // "REALTIME OFFLINE" until a full page reload.
    if (reason === 'io server disconnect') {
      setTimeout(() => {
        if (socket === s) s.connect()
      }, 2500)
    }
  })
  // NOTE (audit wave 3): the manager-level 'reconnect' registration was
  // REMOVED — in socket.io-client 4.8.x BOTH 'connect' (socket-level) and
  // 'reconnect' (manager-level) fire on every reconnection, so the resync
  // in onConnectChange(true) ran TWICE per reconnect (two concurrent
  // openConversation fetches racing on markRead + thread writes). The
  // socket-level 'connect' handler above fires on initial connect AND on
  // every reconnect — it is the only resync trigger needed.

  s.on('erk:auth:ok', () => {
    // Socket re-authenticated (fresh connect OR reconnect). If a call was live
    // over this socket, re-join it so peers re-sync roster state and any
    // renegotiation traffic keeps flowing. The calls store decides what to do
    // with the echoed 'erk:call:joined' event (peer creation is idempotent).
    if (activeCallId) {
      s.emit('erk:call:join', { callId: activeCallId })
      callHandlers?.onCallReconnect?.(activeCallId)
    }
  })

  s.on('erk:auth:ok', (d) => handlers.onAuthOk?.(d))
  s.on('erk:auth:error', (d) => handlers.onAuthError?.(d))
  // Session-level revocation (logout / ban / revoke-all on ANOTHER device):
  // the relay evicted this socket because the token no longer validates.
  // Stop the auto-reconnect loop from hammering a dead token — the socket
  // would reconnect, re-emit erk:auth, and get evicted again forever.
  s.on('erk:auth:revoked', () => {
    evictedByRevocation = true
    try {
      s.io.reconnection(false)
    } catch {
      /* older socket.io client — plain disconnect is enough */
    }
    s.disconnect()
  })
  s.on('erk:message:new', (d) => handlers.onMessageNew?.(d))
  s.on('erk:typing', (d) => handlers.onTyping?.(d))
  s.on('erk:receipt', (d) => handlers.onReceipt?.(d))
  s.on('erk:presence', (d) => handlers.onPresence?.(d))
  s.on('erk:verified', (d) => handlers.onVerified?.(d))
  s.on('erk:glyph', (d) => handlers.onGlyph?.(d))
  // Server-side membership revocation: the relay has already removed this
  // socket from the room, so the client must drop the thread immediately.
  s.on('erk:conv:revoked', (d) => handlers.onConversationRevoked?.(d))

  // ── Call event fan-in → calls.ts registry ──
  s.on('erk:call:ring', (d) => callHandlers?.onCallRing?.(d))
  s.on('erk:call:joined', (d) => callHandlers?.onCallJoined?.(d))
  s.on('erk:call:leave', (d) => callHandlers?.onCallLeave?.(d))
  s.on('erk:call:hangup', (d) => callHandlers?.onCallHangup?.(d))
  s.on('erk:call:signal', (d) => callHandlers?.onCallSignal?.(d))
  s.on('erk:call:state', (d) => callHandlers?.onCallState?.(d))
}

export function disconnectRealtime(): void {
  activeCallId = null // no call is live on a torn-down socket
  if (socket) {
    socket.removeAllListeners()
    // SECURITY/bug (audit W-2): removeAllListeners() only clears the SOCKET's
    // listeners — the MANAGER-level 'reconnect' handler below survives and
    // could re-auth a half-dead socket with a stale captured token after
    // logout. Tear it down with the rest of the socket.
    socket.io.removeAllListeners()
    socket.disconnect()
    socket = null
  }
}

export function isConnected(): boolean {
  return !!socket?.connected
}

// ── Emit helpers (C2S) ──────────────────────────────────────

export function rtJoin(conversationId: string) {
  socket?.emit('erk:join', { conversationId })
}
/** Re-run the auth handshake on a live socket (transient auth-error retry). */
export function rtReauth(token: string) {
  socket?.emit('erk:auth', { token })
}
export function rtTyping(conversationId: string, isTyping: boolean) {
  socket?.emit('erk:typing', { conversationId, isTyping })
}
export function rtMessage(conversationId: string, message: MessageDTO) {
  socket?.emit('erk:message', { conversationId, message })
}
export function rtReceipt(conversationId: string, lastReadAt: string) {
  socket?.emit('erk:receipt', { conversationId, lastReadAt })
}
export function rtVerified(toUserId: string, byDisplayName: string) {
  socket?.emit('erk:verified', { toUserId, byDisplayName })
}
export function rtGlyph(toUserId: string, pattern: GlyphPattern) {
  socket?.emit('erk:glyph', { toUserId, pattern })
}

// ── Call emit helpers (C2S) ─────────────────────────────────

export function rtCallInvite(conversationId: string, callId: string, kind: 'audio' | 'video', quality: CallQualityProfile) {
  activeCallId = callId // the originator is "in" the call — enables reconnect re-join
  socket?.emit('erk:call:invite', { conversationId, callId, kind, quality })
}

export function rtCallJoin(callId: string) {
  activeCallId = callId
  socket?.emit('erk:call:join', { callId })
}

export function rtCallLeave(callId: string) {
  if (activeCallId === callId) activeCallId = null
  socket?.emit('erk:call:leave', { callId })
}

/**
 * Hangup. `reason` rides along as an optional extension field — the declared
 * CallHangupC2SPayload only carries { callId } (contracts.ts is owned by
 * another agent), so the extra property is added without breaking the type.
 */
export function rtCallHangup(callId: string, reason?: string) {
  if (activeCallId === callId) activeCallId = null
  const p: { callId: string; reason?: string } = { callId }
  if (reason) p.reason = reason
  socket?.emit('erk:call:hangup', p)
}

export function rtCallSignal(callId: string, toUserId: string, data: unknown) {
  socket?.emit('erk:call:signal', { callId, toUserId, data })
}

export function rtCallState(callId: string, mic: boolean, cam: boolean, screen: boolean) {
  socket?.emit('erk:call:state', { callId, mic, cam, screen })
}
