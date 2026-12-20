'use client'

// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — Celestia sidebar (vibrancy roster).
// Conversation list with presence dots, stamps, typing state
// and the "new chat" affordance.
// ─────────────────────────────────────────────────────────────

import { useMemo, useState } from 'react'
import { motion } from 'framer-motion'
import { PenSquare, Lock } from 'lucide-react'
import { useApp } from '@/lib/wire/store'
import { convAccent, convTitle, formatStamp, isSelfChat } from './helpers'
import { UserAvatar } from './avatar'
import { ProfileDialog } from './profile-dialog'

interface SidebarProps {
  onNewChat: () => void
}

export function Sidebar({ onNewChat }: SidebarProps) {
  const me = useApp(s => s.me)
  const conversations = useApp(s => s.conversations)
  const activeConvId = useApp(s => s.activeConvId)
  const openConversation = useApp(s => s.openConversation)
  const messages = useApp(s => s.messages)
  const typing = useApp(s => s.typing)
  const presence = useApp(s => s.presence)
  const realtime = useApp(s => s.realtime)
  const logout = useApp(s => s.logout)
  const [profileOpen, setProfileOpen] = useState(false)

  const ordered = useMemo(
    () => [...conversations].sort((a, b) => (b.lastActivityAt > a.lastActivityAt ? 1 : -1)),
    [conversations],
  )

  return (
    <aside className="flex h-full w-full flex-col border-r border-white/40 bg-white/40 backdrop-blur-2xl">
      {/* header */}
      <header className="flex items-center justify-between gap-2 px-4 pb-3 pt-4">
        <button
          type="button"
          onClick={() => setProfileOpen(true)}
          aria-label="Edit profile"
          className="flex min-w-0 items-center gap-3 rounded-2xl p-1 pr-2 text-left transition-colors hover:bg-white/50"
        >
          <UserAvatar user={me} className="size-11" />
          <div className="min-w-0">
            <h2 className="truncate text-sm font-semibold text-foreground">{me?.displayName ?? 'Account'}</h2>
            <p className="flex items-center gap-1 text-[11px] text-foreground/45">
              <span
                aria-label={realtime ? 'Connected' : 'Reconnecting'}
                className={`size-1.5 rounded-full ${realtime ? 'bg-emerald-500' : 'bg-amber-500'}`}
              />
              @{me?.username ?? '…'}
            </p>
          </div>
        </button>
        <div className="flex items-center gap-1">
          <button
            type="button"
            aria-label="New chat"
            onClick={onNewChat}
            className="flex size-9 items-center justify-center rounded-full bg-linear-to-br from-[#a58bff] to-[#c99be0] text-white shadow-[0_6px_16px_-4px_rgba(150,120,255,0.7)] transition-transform hover:scale-105 active:scale-95"
          >
            <PenSquare className="size-4" />
          </button>
          <button
            type="button"
            aria-label="Sign out"
            onClick={() => void logout()}
            className="flex size-9 items-center justify-center rounded-full text-foreground/40 transition-colors hover:bg-black/5 hover:text-foreground/70"
          >
            <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
              <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
        </div>
      </header>

      {/* roster */}
      <nav className="flex-1 space-y-0.5 overflow-y-auto px-2 pb-3" aria-label="Conversations">
        {ordered.length === 0 && (
          <p className="px-4 py-8 text-center text-xs leading-relaxed text-foreground/40">
            No conversations yet.
            <br />
            Tap the pen to start one.
          </p>
        )}
        {ordered.map(conv => {
          const isActive = conv.id === activeConvId
          const typingHere = (typing[conv.id] ?? []).length > 0
          const visible = (messages[conv.id] ?? []).filter(
            m => !(m.content && (m.content.t === 'edit' || m.content.t === 'react' || m.content.t === 'del')),
          )
          const last = visible[visible.length - 1]
          const lastStamp = conv.lastActivityAt ? formatStamp(last?.createdAt ?? conv.lastActivityAt) : ''
          const other = conv.kind === 1 ? (conv.members ?? []).find(m => m.id !== me?.id) : null
          const online = other ? presence[other.id] : false
          const title = convTitle(conv, me)
          const preview = !last
            ? 'Encrypted'
            : last.deleted
              ? 'Message deleted'
              : last.content?.t === 'asset'
                ? last.content.kind === 'voice'
                  ? 'Voice message'
                  : last.content.kind === 'gif'
                    ? 'GIF'
                    : 'Photo'
                : last.text || 'Encrypted'
          return (
            <motion.button
              key={conv.id}
              layout
              type="button"
              onClick={() => void openConversation(conv.id)}
              whileTap={{ scale: 0.98 }}
              className={`flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition-colors ${
                isActive ? 'bg-white/80 shadow-sm' : 'hover:bg-white/50'
              }`}
            >
              <div className="relative shrink-0">
                {isSelfChat(conv) ? (
                  <div
                    className={`flex size-10 items-center justify-center rounded-full text-white ${convAccent(conv.id)}`}
                    aria-hidden
                  >
                    <Lock className="size-4" />
                  </div>
                ) : (
                  <UserAvatar user={other ?? { id: conv.id, displayName: title }} className="size-10 text-[13px]" />
                )}
                {online && <span className="absolute -bottom-0.5 -right-0.5 size-3 rounded-full border-2 border-white bg-emerald-500" aria-label="Online" />}
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-baseline justify-between gap-2">
                  <span className="truncate text-[13px] font-semibold text-foreground">{title}</span>
                  <span className="shrink-0 text-[10px] tabular-nums text-foreground/40">{lastStamp}</span>
                </div>
                <p className={`truncate text-xs ${typingHere ? 'font-medium text-[#8f7bff]' : 'text-foreground/45'}`}>
                  {typingHere ? 'typing…' : preview}
                </p>
              </div>
            </motion.button>
          )
        })}
      </nav>

      <footer className="border-t border-white/40 px-4 py-2.5">
        <p className="text-center text-[10px] font-medium tracking-[0.14em] text-foreground/30">PROTEUS E2EE · WIRE ENGINE</p>
      </footer>

      <ProfileDialog open={profileOpen} onClose={() => setProfileOpen(false)} />
    </aside>
  )
}
