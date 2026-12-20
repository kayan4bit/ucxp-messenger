'use client'

// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — call overlay.
// Incoming-call banner + active call window (audio & video).
// Media is DTLS-SRTP encrypted by the browser; the relay only
// ever saw signaling metadata (Wire's calling model).
// ─────────────────────────────────────────────────────────────

import { useEffect, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { Mic, MicOff, Phone, PhoneOff, Video, VideoOff } from 'lucide-react'
import { useCall } from '@/lib/wire/calls'
import { useApp } from '@/lib/wire/store'
import { convAccent, initialsOf } from './helpers'

function Elapsed({ since }: { since: number }) {
  const secs = Math.max(0, Math.floor((Date.now() - since) / 1000))
  const mm = String(Math.floor(secs / 60)).padStart(2, '0')
  const ss = String(secs % 60).padStart(2, '0')
  return <span className="tabular-nums">{`${mm}:${ss}`}</span>
}

function CallTimer({ startedAt }: { startedAt: number }) {
  const [, setTick] = useState(0)
  useEffect(() => {
    const t = setInterval(() => setTick(n => n + 1), 1000)
    return () => clearInterval(t)
  }, [])
  return <Elapsed since={startedAt} />
}

function VideoTile({ stream, muted }: { stream: MediaStream | null; muted?: boolean }) {
  const ref = useRef<HTMLVideoElement>(null)
  useEffect(() => {
    if (ref.current && stream) {
      ref.current.srcObject = stream
    }
  }, [stream])
  if (!stream) return null
  return <video ref={ref} autoPlay playsInline muted={muted} className="h-full w-full rounded-xl object-cover" />
}

export function CallOverlay() {
  const call = useCall()
  const users = useApp(s => s.users)
  const conversations = useApp(s => s.conversations)

  const incomingUser = call.incomingFrom ? users[call.incomingFrom] : null
  const incomingConv = conversations.find(c => c.id === call.conversationId)
  const incomingTitle = incomingUser?.displayName || incomingConv?.name || 'Unknown caller'
  const active = call.status === 'active' || call.status === 'connecting' || call.status === 'outgoing'
  const peerEntries = Object.entries(call.peers)

  return (
    <AnimatePresence>
      {/* incoming banner */}
      {call.status === 'incoming' && (
        <motion.div
          initial={{ y: -80, opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          exit={{ y: -80, opacity: 0 }}
          transition={{ type: 'spring', stiffness: 300, damping: 26 }}
          className="fixed left-1/2 top-4 z-50 -translate-x-1/2"
          role="alertdialog"
          aria-label={`Incoming call from ${incomingTitle}`}
        >
          <div className="flex items-center gap-4 rounded-2xl border border-white/60 bg-white/90 px-5 py-3.5 shadow-[0_20px_50px_-15px_rgba(120,90,200,0.45)] backdrop-blur-2xl">
            <div className={`flex size-11 items-center justify-center rounded-full text-sm font-bold text-white ${convAccent(call.incomingFrom ?? '')}`}>
              {initialsOf(incomingTitle)}
            </div>
            <div className="min-w-40">
              <p className="animate-pulse text-[10px] font-bold tracking-[0.18em] text-[#8f7bff]">
                {call.video ? 'VIDEO CALL' : 'VOICE CALL'}
              </p>
              <p className="text-sm font-semibold text-foreground">{incomingTitle}</p>
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                aria-label="Reject call"
                onClick={call.rejectIncoming}
                className="flex size-11 items-center justify-center rounded-full bg-red-500 text-white shadow-lg transition-transform hover:scale-105 active:scale-95"
              >
                <PhoneOff className="size-5" />
              </button>
              <button
                type="button"
                aria-label="Accept call"
                onClick={() => void call.acceptIncoming()}
                className="flex size-11 items-center justify-center rounded-full bg-emerald-500 text-white shadow-lg transition-transform hover:scale-105 active:scale-95"
              >
                <Phone className="size-5" />
              </button>
            </div>
          </div>
        </motion.div>
      )}

      {/* active call window */}
      {active && (
        <motion.div
          initial={{ opacity: 0, scale: 0.94 }}
          animate={{ opacity: 1, scale: 1 }}
          exit={{ opacity: 0, scale: 0.94 }}
          transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1] }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-md"
          role="dialog"
          aria-label="Active call"
        >
          <div className="relative flex h-[82vh] w-[min(920px,92vw)] flex-col overflow-hidden rounded-3xl border border-white/30 bg-[#17151f]/90 shadow-2xl">
            {/* header */}
            <div className="flex items-center justify-between px-6 py-4">
              <div>
                <p className="text-sm font-semibold text-white">{call.conversationName}</p>
                <p className="text-[11px] tracking-wide text-white/50">
                  {call.status === 'outgoing' ? 'Ringing…' : call.status === 'connecting' ? 'Connecting…' : call.startedAt ? <CallTimer startedAt={call.startedAt} /> : 'Connected'}
                </p>
              </div>
              <span className="rounded-full border border-emerald-400/30 bg-emerald-400/10 px-3 py-1 text-[10px] font-bold tracking-[0.16em] text-emerald-300">
                DTLS-SRTP ENCRYPTED
              </span>
            </div>

            {/* media grid */}
            <div className="grid flex-1 grid-cols-1 place-content-center gap-3 px-6 pb-2 sm:grid-cols-2">
              {peerEntries.length === 0 && (
                <div className="flex flex-col items-center justify-center py-16 text-white/40">
                  <span className="size-2 animate-pulse rounded-full bg-white/40" />
                  <p className="mt-3 text-xs tracking-wide">waiting for peers…</p>
                </div>
              )}
              {peerEntries.map(([userId, peer]) => (
                <div key={userId} className="relative aspect-video overflow-hidden rounded-xl bg-black/60">
                  {call.video && peer.stream ? (
                    <VideoTile stream={peer.stream} />
                  ) : (
                    <div className="flex h-full flex-col items-center justify-center gap-2">
                      <div className={`flex size-16 items-center justify-center rounded-full text-lg font-bold text-white ${convAccent(userId)}`}>
                        {initialsOf(users[userId]?.displayName ?? 'Peer')}
                      </div>
                      <p className="text-xs text-white/60">
                        {call.video ? 'video connecting…' : users[userId]?.displayName ?? 'Peer'}
                      </p>
                    </div>
                  )}
                  <span className="absolute bottom-2 left-2 rounded-full bg-black/50 px-2 py-0.5 text-[10px] text-white/80">
                    {users[userId]?.displayName ?? 'Peer'}
                  </span>
                </div>
              ))}
              {/* self view */}
              {call.video && (
                <div className="relative aspect-video overflow-hidden rounded-xl bg-black/60 ring-1 ring-white/20">
                  <VideoTile stream={call.localStream} muted />
                  <span className="absolute bottom-2 left-2 rounded-full bg-black/50 px-2 py-0.5 text-[10px] text-white/80">You</span>
                </div>
              )}
            </div>

            {/* controls */}
            <div className="flex items-center justify-center gap-3 pb-6 pt-2">
              <button
                type="button"
                aria-label={call.muted ? 'Unmute microphone' : 'Mute microphone'}
                onClick={call.toggleMute}
                className={`flex size-12 items-center justify-center rounded-full transition-colors ${call.muted ? 'bg-white text-black' : 'bg-white/15 text-white hover:bg-white/25'}`}
              >
                {call.muted ? <MicOff className="size-5" /> : <Mic className="size-5" />}
              </button>
              <button
                type="button"
                aria-label={call.cameraOff ? 'Turn camera on' : 'Turn camera off'}
                onClick={call.toggleCamera}
                className={`flex size-12 items-center justify-center rounded-full transition-colors ${call.cameraOff ? 'bg-white text-black' : 'bg-white/15 text-white hover:bg-white/25'}`}
              >
                {call.cameraOff ? <VideoOff className="size-5" /> : <Video className="size-5" />}
              </button>
              <button
                type="button"
                aria-label="Hang up"
                onClick={call.hangUp}
                className="flex size-14 items-center justify-center rounded-full bg-red-500 text-white shadow-lg transition-transform hover:scale-105 active:scale-95"
              >
                <PhoneOff className="size-6" />
              </button>
            </div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
