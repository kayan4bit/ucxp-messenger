'use client'

// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — realtime notification stream.
// Wire uses a WebSocket notification stream; UCXP does the same
// via socket.io through the gateway (XTransformPort=3005). The
// relay never sees plaintext — it forwards event notifications
// that tell clients to fetch their opaque envelopes.
// ─────────────────────────────────────────────────────────────

import { io, type Socket } from 'socket.io-client'
import { getToken } from './api'

export interface CallSignal {
  type: 'offer' | 'answer' | 'ice' | 'accept' | 'reject' | 'hangup' | 'busy'
  conversationId: string
  to: string
  video: boolean
  sdp?: string
  candidate?: RTCIceCandidateInit
}

export interface RealtimeHandlers {
  onNotify?: (data: { type: string; conversationId?: string; payload?: string }) => void
  onTyping?: (data: { conversationId: string; userId: string }) => void
  onRead?: (data: { conversationId: string }) => void
  onPresence?: (data: { online: string[] }) => void
  onCall?: (data: CallSignal & { from: string }) => void
  onConnectChange?: (connected: boolean) => void
  onAuthError?: () => void
}

let socket: Socket | null = null
let handlers: RealtimeHandlers = {}

export function rtSetHandlers(h: RealtimeHandlers): void {
  handlers = h
}

export function rtConnected(): boolean {
  return socket?.connected ?? false
}

export function rtConnect(): void {
  if (socket) return
  // Gateway contract: the realtime stream goes through the public
  // gateway with XTransformPort=3005 and path '/' (Caddy forwards).
  socket = io('/?XTransformPort=3005', {
    path: '/',
    transports: ['websocket', 'polling'],
    reconnectionDelay: 800,
    reconnectionDelayMax: 4000,
  })

  socket.on('connect', () => {
    const token = getToken()
    if (!token) return
    socket?.emit('ucxp:auth', { token })
  })

  socket.on('disconnect', () => {
    handlers.onConnectChange?.(false)
  })

  socket.on('connect_error', () => {
    handlers.onConnectChange?.(false)
  })

  socket.on('ucxp:auth-ok', () => {
    handlers.onConnectChange?.(true)
  })

  socket.on('ucxp:auth-error', () => {
    handlers.onAuthError?.()
  })

  socket.on('ucxp:notify', (data: { type: string; conversationId?: string; payload?: string }) => {
    handlers.onNotify?.(data)
  })

  socket.on('ucxp:typing', (data: { conversationId: string; userId: string }) => {
    handlers.onTyping?.(data)
  })

  socket.on('ucxp:read', (data: { conversationId: string }) => {
    handlers.onRead?.(data)
  })

  socket.on('ucxp:presence', (data: { online: string[] }) => {
    handlers.onPresence?.(data)
  })

  // Call signaling relay (WebRTC SDP/ICE — Wire's calling model:
  // metadata through the relay, media peer-to-peer).
  socket.on('ucxp:call', (data: CallSignal & { from: string }) => {
    handlers.onCall?.(data)
  })
}

export function rtTyping(conversationId: string): void {
  socket?.emit('ucxp:typing', { conversationId })
}

export function rtRead(conversationId: string): void {
  socket?.emit('ucxp:read', { conversationId })
}

/** Sends a call-signaling frame to a specific peer user. */
export function rtCall(signal: CallSignal): void {
  socket?.emit('ucxp:call', signal)
}

export function rtDisconnect(): void {
  socket?.removeAllListeners()
  socket?.disconnect()
  socket = null
}
