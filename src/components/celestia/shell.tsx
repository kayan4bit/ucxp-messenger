'use client'

// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — Celestia shell.
// The macOS window: aurora field, traffic-light titlebar with
// live stats, vibrancy sidebar + chat pane. Footer sticks to the
// bottom edge on short viewports.
// ─────────────────────────────────────────────────────────────

import { useState } from 'react'
import { motion } from 'framer-motion'
import { useApp } from '@/lib/wire/store'
import { useCall } from '@/lib/wire/calls'
import { Sidebar } from './sidebar'
import { ChatPane } from './chat-pane'
import { CallOverlay } from './call-overlay'
import { NewChatDialog } from './new-chat-dialog'

export function Shell() {
  const me = useApp(s => s.me)
  const stats = useApp(s => s.stats)
  const realtime = useApp(s => s.realtime)
  const conversations = useApp(s => s.conversations)
  const refreshStats = useApp(s => s.refreshStats)
  const startCall = useCall(s => s.startCall)

  const [newChatOpen, setNewChatOpen] = useState(false)

  function openCall(video: boolean) {
    const conv = conversations.find(c => c.id === useApp.getState().activeConvId)
    if (conv && me) void startCall(conv, me.id, video)
  }

  return (
    <div className="relative flex min-h-screen flex-col overflow-hidden bg-background">
      {/* aurora field */}
      <div className="pointer-events-none fixed inset-0" aria-hidden>
        <div className="animate-aurora-drift absolute -top-40 -left-32 size-[600px] rounded-full bg-[#c9b8ff]/40 blur-[140px]" />
        <div className="animate-aurora-drift absolute top-1/4 -right-48 size-[560px] rounded-full bg-[#ffcfe0]/40 blur-[140px] [animation-delay:-10s]" />
        <div className="animate-aurora-drift absolute -bottom-48 left-1/3 size-[520px] rounded-full bg-[#ffe6bd]/35 blur-[140px] [animation-delay:-20s]" />
      </div>

      {/* window */}
      <motion.main
        initial={{ opacity: 0, y: 16, scale: 0.99 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ duration: 0.5, ease: [0.22, 1, 0.36, 1] }}
        className="relative z-10 mx-auto flex h-screen w-full max-w-[1440px] flex-col gap-3 p-3 sm:p-4 lg:p-5"
      >
        {/* traffic-light titlebar */}
        <header className="flex h-11 shrink-0 items-center gap-2 rounded-2xl border border-white/50 bg-white/55 px-4 shadow-sm backdrop-blur-2xl">
          <span className="size-3 rounded-full bg-[#ff5f57] shadow-inner" aria-hidden />
          <span className="size-3 rounded-full bg-[#febc2e] shadow-inner" aria-hidden />
          <span className="size-3 rounded-full bg-[#28c840] shadow-inner" aria-hidden />
          <span className="ml-3 text-[11px] font-semibold tracking-[0.18em] text-foreground/60">UCXP MESSENGER</span>
          <span className="hidden items-center gap-1.5 rounded-full bg-white/60 px-2.5 py-1 text-[10px] font-medium text-foreground/50 sm:flex">
            <span aria-hidden className={`size-1.5 rounded-full ${realtime ? 'bg-emerald-500' : 'bg-amber-500'}`} />
            {realtime ? 'LIVE' : 'RECONNECTING'}
          </span>
          {stats && (
            <span className="hidden text-[10px] tabular-nums tracking-wide text-foreground/35 md:block">
              {stats.registered} members · {stats.online} online · {stats.messages} sealed
            </span>
          )}
          <span className="ml-auto text-[10px] font-bold tracking-[0.22em] text-foreground/30">PROTEUS · WIRE ENGINE</span>
        </header>

        {/* panes */}
        <div className="flex min-h-0 flex-1 overflow-hidden rounded-2xl border border-white/50 bg-white/25 shadow-[0_30px_80px_-30px_rgba(120,90,200,0.35)] backdrop-blur-2xl">
          <div className="hidden w-72 shrink-0 sm:block lg:w-80">
            <Sidebar onNewChat={() => setNewChatOpen(true)} />
          </div>
          <div className="flex min-w-0 flex-1 sm:hidden" aria-hidden />
          <ChatPane onCall={openCall} />
        </div>

        {/* sticky footer — sits flush with the viewport bottom */}
        <footer className="mt-auto flex h-7 shrink-0 items-center justify-center gap-3 text-[10px] tracking-[0.14em] text-foreground/30">
          <span>UCXP MESSENGER · FORK OF WIRE</span>
          <span aria-hidden>·</span>
          <span>E2EE BY PROTEUS</span>
          <span aria-hidden>·</span>
          <button
            type="button"
            onClick={() => void refreshStats()}
            className="transition-colors hover:text-foreground/60"
          >
            {stats ? `GPL-3.0 · ${stats.conversations} CONVERSATIONS` : 'GPL-3.0'}
          </button>
        </footer>
      </motion.main>

      <NewChatDialog open={newChatOpen} onClose={() => setNewChatOpen(false)} />
      <CallOverlay />
    </div>
  )
}
