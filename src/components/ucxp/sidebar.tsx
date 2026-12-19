'use client'

import { useMemo, useState } from 'react'
import { motion } from 'framer-motion'
import { MessageCircle, NotebookText, Plus, Search, Users } from 'lucide-react'
import { useApp } from '@/lib/wire/store'
import type { ConversationDTO } from '@/lib/wire/types'
import { Avatar } from '@/components/ui/avatar'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { ScrollArea } from '@/components/ui/scroll-area'
import { cn } from '@/lib/utils'
import NewChatDialog from './new-chat-dialog'
import { convAccent, convTitle, formatStamp, isGroup, isSelfChat, otherMember, type MeLike } from './helpers'

const SPRING = { type: 'spring', stiffness: 260, damping: 26 } as const

interface SidebarProps {
  onConversationSelected?: () => void
}

export default function Sidebar({ onConversationSelected }: SidebarProps) {
  const me = useApp(s => s.me)
  const conversations = useApp(s => s.conversations)
  const messagesMap = useApp(s => s.messages)
  const activeConvId = useApp(s => s.activeConvId)
  const openConversation = useApp(s => s.openConversation)
  const [query, setQuery] = useState('')
  const [newChatOpen, setNewChatOpen] = useState(false)

  const visible = useMemo(() => {
    const sorted = [...conversations].sort((a, b) =>
      b.lastActivityAt.localeCompare(a.lastActivityAt),
    )
    const q = query.trim().toLowerCase()
    if (!q) return sorted
    return sorted.filter(c => convTitle(c, me).toLowerCase().includes(q))
  }, [conversations, query, me])

  function handleOpen(id: string) {
    if (id === activeConvId) {
      onConversationSelected?.()
      return
    }
    void openConversation(id)
    onConversationSelected?.()
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* Search + new chat. */}
      <div className="flex items-center gap-2 p-3">
        <div className="relative min-w-0 flex-1">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden
          />
          <Input
            value={query}
            onChange={e => setQuery(e.target.value)}
            placeholder="Search chats"
            aria-label="Search conversations"
            className="pl-9"
          />
        </div>
        <Button
          variant="ghost"
          size="icon"
          aria-label="New chat"
          onClick={() => setNewChatOpen(true)}
          className="text-primary"
        >
          <Plus className="size-5" />
        </Button>
      </div>

      {/* Conversation list. */}
      <ScrollArea className="min-h-0 flex-1">
        <div className="flex flex-col gap-1 px-3 pb-3">
          {visible.map(conv => {
            const list = messagesMap[conv.id]
            const last = list?.[list.length - 1]
            const unread =
              activeConvId === conv.id
                ? 0
                : (list?.filter(m => m.state === 0 && !m.local).length ?? 0)
            return (
              <ConversationRow
                key={conv.id}
                conv={conv}
                me={me}
                active={conv.id === activeConvId}
                unread={unread}
                preview={last?.text ?? ''}
                onOpen={handleOpen}
              />
            )
          })}

          {visible.length === 0 && (
            <div className="flex flex-col items-center gap-2 rounded-2xl px-4 py-10 text-center text-sm text-muted-foreground">
              {conversations.length === 0 ? (
                <span>No conversations yet &mdash; start one with +</span>
              ) : (
                <span>No chats match your search</span>
              )}
            </div>
          )}
        </div>
      </ScrollArea>

      <NewChatDialog
        open={newChatOpen}
        onOpenChange={setNewChatOpen}
        onCreated={() => onConversationSelected?.()}
      />
    </div>
  )
}

interface ConversationRowProps {
  conv: ConversationDTO
  me: MeLike | null
  active: boolean
  unread: number
  preview: string
  onOpen: (id: string) => void
}

function ConversationRow({ conv, me, active, unread, preview, onOpen }: ConversationRowProps) {
  const title = convTitle(conv, me)
  const other = otherMember(conv, me)

  return (
    <button
      type="button"
      onClick={() => onOpen(conv.id)}
      aria-current={active ? 'true' : undefined}
      className={cn(
        'relative flex w-full items-center gap-3 rounded-2xl px-3 py-2.5 text-left transition-colors duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60',
        active ? 'bg-primary/10 ring-1 ring-primary/25' : 'hover:bg-white/60',
      )}
    >
      {active && (
        <motion.span
          layoutId="conv-active-dot"
          transition={SPRING}
          className="absolute left-0 top-1/2 size-1.5 -translate-y-1/2 rounded-full bg-primary shadow-[0_0_6px_rgb(124_92_255/0.6)]"
          aria-hidden
        />
      )}

      {/* Avatar: other member (direct) / group icon / notes icon. */}
      {other ? (
        <Avatar userId={other.id} name={other.displayName} className="size-10" />
      ) : (
        <span
          className={cn(
            'flex size-10 shrink-0 items-center justify-center rounded-full',
            convAccent(me?.id ?? 'ucxp'),
          )}
          aria-hidden
        >
          {isSelfChat(conv) ? (
            <NotebookText className="size-5 text-[#453a8f]" />
          ) : isGroup(conv) ? (
            <Users className="size-5 text-[#453a8f]" />
          ) : (
            <MessageCircle className="size-5 text-[#453a8f]" />
          )}
        </span>
      )}

      <span className="min-w-0 flex-1">
        <span className="flex items-baseline justify-between gap-2">
          <span className="truncate text-sm font-semibold text-foreground/90">{title}</span>
          <time className="ml-auto shrink-0 text-[10px] text-muted-foreground">
            {formatStamp(conv.lastActivityAt)}
          </time>
        </span>
        <span className="mt-0.5 flex items-center justify-between gap-2">
          <span className="truncate text-xs text-muted-foreground">
            {preview || 'No messages yet'}
          </span>
          {unread > 0 && (
            <span
              className="ml-auto shrink-0 rounded-full bg-primary px-1.5 py-0.5 text-[10px] font-bold leading-none text-primary-foreground"
              aria-label={`${unread} unread messages`}
            >
              {unread > 99 ? '99+' : unread}
            </span>
          )}
        </span>
      </span>
    </button>
  )
}
