'use client'

// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — calling engine.
// Wire's model: calling is client-side WebRTC; the backend only
// relays signaling metadata (SDP offers/answers, ICE candidates).
// Media flows peer-to-peer and is DTLS-SRTP encrypted by the
// browser itself. 1:1 and group (mesh) calls supported.
// ─────────────────────────────────────────────────────────────

import { create } from 'zustand'
import { rtCall, type CallSignal } from './realtime'
import type { ConversationDTO } from './types'

export type CallStatus = 'idle' | 'outgoing' | 'incoming' | 'connecting' | 'active'

interface CallPeer {
  userId: string
  pc: RTCPeerConnection
  stream: MediaStream | null
  audioLevel: number
}

interface CallState {
  status: CallStatus
  conversationId: string | null
  conversationName: string
  video: boolean
  muted: boolean
  cameraOff: boolean
  incomingFrom: string | null
  peers: Record<string, { connected: boolean; stream: MediaStream | null }>
  startedAt: number | null
  localStream: MediaStream | null
  remoteMainStream: MediaStream | null
}

interface CallActions {
  startCall: (conv: ConversationDTO, myUserId: string, video: boolean) => Promise<void>
  acceptIncoming: () => Promise<void>
  rejectIncoming: () => void
  hangUp: () => void
  toggleMute: () => void
  toggleCamera: () => void
  handleSignal: (sig: CallSignal & { from: string }) => Promise<void>
}

type Store = CallState & CallActions

let peers: Map<string, CallPeer> = new Map()
let localStream: MediaStream | null = null
let pendingIncoming: { conversationId: string; from: string; video: boolean } | null = null

const ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:global.stun.twilio.com:3478' },
]

async function acquireMedia(video: boolean): Promise<MediaStream> {
  return navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: true, noiseSuppression: true },
    video: video ? { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: 'user' } : false,
  })
}

function createPeer(
  remoteUserId: string,
  conversationId: string,
  video: boolean,
  isInitiator: boolean,
  onConnected: () => void,
): CallPeer {
  const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS })
  const peer: CallPeer = { userId: remoteUserId, pc, stream: null, audioLevel: 0 }

  if (localStream) {
    for (const track of localStream.getTracks()) pc.addTrack(track, localStream)
  }

  pc.onicecandidate = evt => {
    if (evt.candidate) {
      rtCall({
        type: 'ice',
        conversationId,
        to: remoteUserId,
        video,
        candidate: evt.candidate.toJSON(),
      })
    }
  }

  pc.ontrack = evt => {
    peer.stream = evt.streams[0] ?? new MediaStream([evt.track])
    useCall.setState(s => ({
      peers: { ...s.peers, [remoteUserId]: { connected: true, stream: peer.stream } },
      remoteMainStream: peer.stream ?? s.remoteMainStream,
    }))
  }

  pc.onconnectionstatechange = () => {
    if (pc.connectionState === 'connected') {
      onConnected()
    } else if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
      dropPeer(remoteUserId)
    }
  }

  if (isInitiator) {
    // Fire the negotiation once the event loop settles.
    void (async () => {
      const offer = await pc.createOffer()
      await pc.setLocalDescription(offer)
      rtCall({ type: 'offer', conversationId, to: remoteUserId, video, sdp: pc.localDescription?.sdp })
    })()
  }

  return peer
}

function dropPeer(userId: string): void {
  const peer = peers.get(userId)
  if (peer) {
    peer.pc.close()
    peers.delete(userId)
  }
  useCall.setState(s => {
    const next = { ...s.peers }
    delete next[userId]
    const firstStream = Object.values(next).find(p => p.stream)?.stream ?? null
    return { peers: next, remoteMainStream: firstStream }
  })
}

function teardown(): void {
  for (const [, peer] of peers) peer.pc.close()
  peers = new Map()
  if (localStream) {
    for (const track of localStream.getTracks()) track.stop()
    localStream = null
  }
  pendingIncoming = null
  useCall.setState({
    status: 'idle',
    conversationId: null,
    conversationName: '',
    incomingFrom: null,
    peers: {},
    startedAt: null,
    localStream: null,
    remoteMainStream: null,
    muted: false,
    cameraOff: false,
  })
}

export const useCall = create<Store>((set, get) => ({
  status: 'idle',
  conversationId: null,
  conversationName: '',
  video: false,
  muted: false,
  cameraOff: false,
  incomingFrom: null,
  peers: {},
  startedAt: null,
  localStream: null,
  remoteMainStream: null,

  startCall: async (conv, myUserId, video) => {
    const others = (conv.members ?? []).filter(m => m.id !== myUserId)
    if (others.length === 0) return
    // Never leak an in-flight call's peer connections: a second
    // start while one is active tears the first one down first.
    if (get().status !== 'idle') {
      get().hangUp()
    }
    try {
      localStream = await acquireMedia(video)
    } catch {
      set({ status: 'idle' })
      throw new Error('MIC/CAMERA UNAVAILABLE')
    }
    peers = new Map()
    set({
      status: 'outgoing',
      conversationId: conv.id,
      conversationName: conv.name || others[0]?.displayName || others[0]?.username || 'Call',
      video,
      localStream,
      peers: {},
      startedAt: null,
      incomingFrom: null,
      muted: false,
      cameraOff: false,
    })
    for (const member of others) {
      const peer = createPeer(member.id, conv.id, video, true, () => {
        set(s => ({
          status: s.status === 'active' ? 'active' : 'connecting',
          startedAt: s.startedAt ?? Date.now(),
        }))
      })
      peers.set(member.id, peer)
    }
  },

  acceptIncoming: async () => {
    const incoming = pendingIncoming
    if (!incoming) return
    try {
      localStream = await acquireMedia(incoming.video)
    } catch {
      rtCall({
        type: 'reject',
        conversationId: incoming.conversationId,
        to: incoming.from,
        video: incoming.video,
      })
      teardown()
      throw new Error('MIC/CAMERA UNAVAILABLE')
    }
    set({
      status: 'connecting',
      conversationId: incoming.conversationId,
      video: incoming.video,
      localStream,
      startedAt: null,
      incomingFrom: null,
      muted: false,
      cameraOff: false,
    })
    // Answer the pending offer.
    const sig = pendingOffer
    if (sig) {
      const peer = createPeer(sig.from, sig.conversationId, sig.video, false, () => {
        set(s => ({ status: 'active', startedAt: s.startedAt ?? Date.now() }))
      })
      peers.set(sig.from, peer)
      await peer.pc.setRemoteDescription({ type: 'offer', sdp: sig.sdp! })
      const answer = await peer.pc.createAnswer()
      await peer.pc.setLocalDescription(answer)
      rtCall({
        type: 'answer',
        conversationId: sig.conversationId,
        to: sig.from,
        video: sig.video,
        sdp: peer.pc.localDescription?.sdp,
      })
      pendingOffer = null
    }
    rtCall({
      type: 'accept',
      conversationId: incoming.conversationId,
      to: incoming.from,
      video: incoming.video,
    })
  },

  rejectIncoming: () => {
    const incoming = pendingIncoming
    if (incoming) {
      rtCall({ type: 'reject', conversationId: incoming.conversationId, to: incoming.from, video: incoming.video })
    }
    teardown()
  },

  hangUp: () => {
    const { conversationId, peers: connectedPeers } = get()
    for (const userId of Object.keys(connectedPeers)) {
      rtCall({ type: 'hangup', conversationId: conversationId ?? '', to: userId, video: false })
    }
    teardown()
  },

  toggleMute: () => {
    const stream = localStream
    if (!stream) return
    const muted = !get().muted
    for (const track of stream.getAudioTracks()) track.enabled = !muted
    set({ muted })
  },

  toggleCamera: () => {
    const stream = localStream
    if (!stream) return
    const cameraOff = !get().cameraOff
    for (const track of stream.getVideoTracks()) track.enabled = !cameraOff
    set({ cameraOff })
  },

  handleSignal: async sig => {
    const state = get()
    switch (sig.type) {
      case 'offer': {
        if (state.status === 'active' || state.status === 'connecting' || state.status === 'outgoing') {
          rtCall({ type: 'busy', conversationId: sig.conversationId, to: sig.from, video: sig.video })
          return
        }
        pendingIncoming = {
          conversationId: sig.conversationId,
          from: sig.from,
          video: sig.video,
        }
        pendingOffer = sig
        set({
          status: 'incoming',
          conversationId: sig.conversationId,
          incomingFrom: sig.from,
          video: sig.video,
        })
        return
      }
      case 'answer': {
        const peer = peers.get(sig.from)
        if (peer && sig.sdp) {
          if (peer.pc.signalingState === 'have-local-offer') {
            await peer.pc.setRemoteDescription({ type: 'answer', sdp: sig.sdp })
          }
        }
        set(s => ({ status: s.status === 'outgoing' ? 'connecting' : s.status }))
        return
      }
      case 'ice': {
        const peer = peers.get(sig.from)
        if (peer && sig.candidate) {
          try {
            await peer.pc.addIceCandidate(sig.candidate)
          } catch {
            // Candidate after negotiation settled — non-fatal.
          }
        }
        return
      }
      case 'accept': {
        // Callee accepted (group mesh): (re)send our offer directly.
        const peer = peers.get(sig.from)
        if (peer) {
          const offer = await peer.pc.createOffer()
          await peer.pc.setLocalDescription(offer)
          rtCall({
            type: 'offer',
            conversationId: sig.conversationId,
            to: sig.from,
            video: state.video,
            sdp: peer.pc.localDescription?.sdp,
          })
        }
        set({ status: 'connecting' })
        return
      }
      case 'reject':
      case 'busy': {
        dropPeer(sig.from)
        if (Object.keys(get().peers).length === 0 && state.status !== 'incoming') teardown()
        return
      }
      case 'hangup': {
        dropPeer(sig.from)
        if (Object.keys(get().peers).length === 0) teardown()
        return
      }
    }
  },
}))

let pendingOffer: (CallSignal & { from: string }) | null = null
