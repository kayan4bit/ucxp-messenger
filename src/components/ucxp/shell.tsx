'use client'

import { useEffect, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { Fingerprint, LogOut, Trash2, Wifi } from 'lucide-react'
import { useApp } from '@/lib/wire/store'
import { Avatar } from '@/components/ui/avatar'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { cn } from '@/lib/utils'
import ChatPane from './chat-pane'
import Roster from './roster'
import Sidebar from './sidebar'

const SPRING = { type: 'spring', stiffness: 260, damping: 26 } as const

function shortFingerprint(fp: string | null | undefined): string {
  if (!fp) return ''
  return fp.length <= 16 ? fp : `${fp.slice(0, 10)}\u2026${fp.slice(-4)}`
}

export default function Shell() {
  const me = useApp(s => s.me)
  const box = useApp(s => s.box)
  const realtime = useApp(s => s.realtime)
  const logout = useApp(s => s.logout)
  const clearAccountData = useApp(s => s.clearAccountData)
  const [mobileNavOpen, setMobileNavOpen] = useState(false)

  useEffect(() => {
    // Covers the freshly-registered path (register() does not pre-load these).
    void useApp.getState().refreshConversations()
    void useApp.getState().refreshStats()
  }, [])

  function handleWipe() {
    clearAccountData()
    window.location.reload()
  }

  return (
    <div className="glass flex h-full w-full flex-col overflow-hidden rounded-3xl">
      {/* ── Titlebar ─────────────────────────────────────────── */}
      <header className="relative flex h-11 shrink-0 items-center justify-between border-b border-white/60 px-4">
        {/* Traffic lights (decorative, macOS-style). */}
        <div className="group flex items-center gap-2" aria-hidden>
          <span className="size-3 rounded-full bg-[#ff5f57] shadow-[inset_0_1px_2px_rgb(255_255_255/0.4)] transition duration-200 group-hover:brightness-110" />
          <span className="size-3 rounded-full bg-[#febc2e] shadow-[inset_0_1px_2px_rgb(255_255_255/0.4)] transition duration-200 group-hover:brightness-110" />
          <span className="size-3 rounded-full bg-[#28c840] shadow-[inset_0_1px_2px_rgb(255_255_255/0.4)] transition duration-200 group-hover:brightness-110" />
        </div>

        <div className="pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 select-none text-[10px] font-semibold tracking-[0.3em] text-muted-foreground/80">
          UCXP MESSENGER
        </div>

        <div className="flex items-center gap-2 sm:gap-3">
          {/* Realtime status pill. */}
          <span className="glass-inset hidden items-center gap-1.5 rounded-full px-3 py-1.5 text-[10px] font-semibold tracking-[0.12em] text-muted-foreground sm:inline-flex">
            <Wifi className="size-3.5 text-primary" aria-hidden />
            <span
              className={cn(
                'size-2 rounded-full transition-colors duration-300',
                realtime ? 'bg-[#28c840]' : 'animate-pulse bg-[#f5a623]',
              )}
            />
            {realtime ? 'SECURE LINK' : 'CONNECTING\u2026'}
          </span>

          {/* User chip + account menu. */}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                aria-label="Account menu"
                className="flex h-9 items-center gap-2 rounded-full pl-1 pr-2 transition-colors duration-200 hover:bg-accent/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
              >
                <Avatar userId={me?.id} name={me?.displayName} className="size-7" />
                <span className="hidden max-w-28 truncate text-xs font-medium sm:inline">
                  {me?.displayName}
                </span>
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" sideOffset={10}>
              <DropdownMenuLabel>{me?.displayName ?? 'Account'}</DropdownMenuLabel>
              {box?.fingerprint && (
                <DropdownMenuLabel
                  className="flex items-center gap-1.5 font-mono text-[11px] tracking-tight"
                  title={box.fingerprint}
                >
                  <Fingerprint className="size-3.5 shrink-0" aria-hidden />
                  {shortFingerprint(box.fingerprint)}
                </DropdownMenuLabel>
              )}
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={() => void logout()}>
                <LogOut aria-hidden />
                Logout
              </DropdownMenuItem>
              <DropdownMenuItem
                className="text-destructive focus:bg-destructive/10 focus:text-destructive"
                onClick={handleWipe}
              >
                <Trash2 aria-hidden />
                Wipe local data
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </header>

      {/* ── Three-pane body ──────────────────────────────────── */}
      <div className="relative flex min-h-0 flex-1">
        {/* Left: conversations (desktop inline). */}
        <aside className="hidden h-full w-72 shrink-0 flex-col border-r border-white/60 sm:w-80 md:flex">
          <Sidebar onConversationSelected={() => setMobileNavOpen(false)} />
        </aside>

        {/* Center: chat. */}
        <div className="flex min-w-0 flex-1 flex-col">
          <ChatPane onToggleSidebar={() => setMobileNavOpen(true)} />
        </div>

        {/* Right: roster / details (xl and up). */}
        <aside className="hidden h-full w-64 shrink-0 flex-col border-l border-white/60 xl:flex">
          <Roster />
        </aside>

        {/* Mobile overlay sidebar. */}
        <AnimatePresence>
          {mobileNavOpen && (
            <motion.div
              key="scrim"
              className="absolute inset-0 z-30 bg-[#1c1932]/25 backdrop-blur-sm md:hidden"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.2 }}
              onClick={() => setMobileNavOpen(false)}
            />
          )}
          {mobileNavOpen && (
            <motion.div
              key="panel"
              className="glass-strong absolute inset-y-0 left-0 z-40 flex w-80 max-w-[85vw] flex-col rounded-r-3xl md:hidden"
              initial={{ x: '-100%' }}
              animate={{ x: 0 }}
              exit={{ x: '-100%' }}
              transition={SPRING}
              role="dialog"
              aria-label="Conversations"
            >
              <Sidebar onConversationSelected={() => setMobileNavOpen(false)} />
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  )
}
