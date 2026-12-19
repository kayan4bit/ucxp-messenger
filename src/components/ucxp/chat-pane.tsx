'use client'

import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { Loader2, LockOpen, MessageCircle, NotebookText, PanelLeft, Send, Shield, Users, X } from 'lucide-react'
import { useApp } from '@/lib/wire/store'
import type { ChatMessage, ConversationDTO } from '@/lib/wire/types'
import { Avatar } from '@/components/ui/avatar'
import { Button } from '@/components/ui/button'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Textarea } from '@/components/ui/textarea'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'
import { convTitle, formatDay, formatTime, isGroup, isSelfChat } from './helpers'

const SPRING = { type: 'spring', stiffness: 260, damping: 26 } as const
const EMPTY: ChatMessage[] = []

interface ChatPaneProps {
  onToggleSidebar?: () => void
}

export default function ChatPane({ onToggleSidebar }: ChatPaneProps) {
  const me = useApp(s => s.me)
  const conversations = useApp(s => s.conversations)
  const activeConvId = useApp(s => s.activeConvId)
  const messagesMap = useApp(s => s.messages)
  const typingMap = useApp(s => s.typing)
  const actionError = useApp(s => s.actionError)
  const setActionError = useApp(s => s.setActionError)

  const conv: ConversationDTO | null = conversations.find(c => c.id === activeConvId) ?? null
  const messages = activeConvId ? (messagesMap[activeConvId] ?? EMPTY) : EMPTY
  const typists = activeConvId
    ? (typingMap[activeConvId] ?? []).filter(id => id !== me?.id)
    : []

  const bottomRef = useRef<HTMLDivElement | null>(null)
  const prevConvId = useRef<string | null>(null)

  // Auto-scroll: instant on conversation switch, smooth on new messages.
  useEffect(() => {
    const changed = prevConvId.current !== activeConvId
    prevConvId.current = activeConvId
    const el = bottomRef.current
    if (!el) return
    el.scrollIntoView({ behavior: changed ? 'auto' : 'smooth', block: 'end' })
  }, [messages.length, activeConvId])

  // Group messages by day for centered dividers.
  const grouped = useMemo(() => {
    const buckets: Array<{ day: string; items: ChatMessage[] }> = []
    for (const msg of messages) {
      const day = formatDay(msg.createdAt)
      const bucket = buckets[buckets.length - 1]
      if (!bucket || bucket.day !== day) buckets.push({ day, items: [msg] })
      else bucket.items.push(msg)
    }
    return buckets
  }, [messages])

  if (!conv) {
    return (
      <div className="relative flex flex-1 flex-col items-center justify-center gap-4 overflow-hidden">
        <div aria-hidden className="aurora-blob left-[12%] top-[16%] size-64 bg-[#c9b8ff]/60" />
        <div
          aria-hidden
          className="aurora-blob bottom-[10%] right-[14%] size-72 bg-[#ffd2e0]/50"
          style={{ animationDelay: '-14s' }}
        />
        <h2 className="wordmark-shimmer select-none text-5xl font-bold tracking-[0.16em]">UCXP</h2>
        <p className="text-sm text-muted-foreground">Select or start a conversation</p>
      </div>
    )
  }

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col">
      {/* ── Chat header ──────────────────────────────────────── */}
      <header className="flex h-14 shrink-0 items-center gap-2 border-b border-white/60 px-3 sm:px-5">
        {onToggleSidebar && (
          <Button
            variant="ghost"
            size="icon"
            className="shrink-0 md:hidden"
            aria-label="Open conversations panel"
            onClick={onToggleSidebar}
          >
            <PanelLeft className="size-5" />
          </Button>
        )}

        <span
          className="glass-inset flex size-9 shrink-0 items-center justify-center rounded-full text-primary"
          aria-hidden
        >
          {isSelfChat(conv) ? (
            <NotebookText className="size-4.5" />
          ) : isGroup(conv) ? (
            <Users className="size-4.5" />
          ) : (
            <MessageCircle className="size-4.5" />
          )}
        </span>

        <div className="min-w-0">
          <h2 className="truncate text-sm font-semibold leading-tight">{convTitle(conv, me)}</h2>
          {isGroup(conv) && (
            <p className="text-[11px] leading-tight text-muted-foreground">
              {conv.members?.length ?? 0} members
            </p>
          )}
        </div>

        <div className="ml-auto shrink-0">
          <Tooltip>
            <TooltipTrigger asChild>
              <span
                tabIndex={0}
                className="glass-inset inline-flex cursor-default items-center gap-1.5 rounded-full px-3 py-1.5 text-[10px] font-semibold tracking-wider text-primary"
              >
                <Shield className="size-3.5" aria-hidden />
                <span className="hidden sm:inline">E2EE</span>
              </span>
            </TooltipTrigger>
            <TooltipContent>Messages are Proteus-encrypted on this device</TooltipContent>
          </Tooltip>
        </div>
      </header>

      {/* ── Message stream ───────────────────────────────────── */}
      <ScrollArea className="min-h-0 flex-1">
        <div className="mx-auto flex w-full max-w-2xl flex-col px-4 py-4 sm:px-6">
          {grouped.map(bucket => (
            <div key={bucket.day} className="flex flex-col gap-1">
              <div className="glass-inset mx-auto my-3 rounded-full px-3 py-1 text-[11px] font-medium text-muted-foreground">
                {bucket.day}
              </div>
              {bucket.items.map(msg => (
                <MessageBubble
                  key={msg.id}
                  msg={msg}
                  mine={msg.senderUserId === me?.id}
                  showSender={isGroup(conv) && msg.senderUserId !== me?.id}
                />
              ))}
            </div>
          ))}

          <AnimatePresence>
            {typists.length > 0 && (
              <motion.div
                key="typing"
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0 }}
                transition={SPRING}
                className="mt-2 flex items-center gap-2"
              >
                <span className="glass-inset flex items-center gap-1.5 rounded-2xl rounded-bl-md px-3.5 py-2.5">
                  {[0, 1, 2].map(i => (
                    <span
                      key={i}
                      className="size-1.5 animate-typing-dot rounded-full bg-primary"
                      style={{ animationDelay: `${i * 140}ms` }}
                    />
                  ))}
                </span>
                <span className="text-[11px] italic text-muted-foreground">{'typing\u2026'}</span>
              </motion.div>
            )}
          </AnimatePresence>

          <div ref={bottomRef} className="h-1 shrink-0" aria-hidden />
        </div>
      </ScrollArea>

      {/* ── Composer (keyed: resets when switching conversations). */}
      <div className="shrink-0 px-3 pb-3 pt-2 sm:px-5 sm:pb-4">
        {actionError && (
          <p
            role="alert"
            className="mb-2 flex items-center gap-2 rounded-xl border border-destructive/30 bg-destructive/10 px-4 py-2 text-xs text-destructive"
          >
            <span className="min-w-0 flex-1">{actionError}</span>
            <button
              type="button"
              aria-label="Dismiss error"
              onClick={() => setActionError(null)}
              className="flex size-6 shrink-0 items-center justify-center rounded-full transition-colors duration-200 hover:bg-destructive/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-destructive/60"
            >
              <X className="size-3.5" />
            </button>
          </p>
        )}

        <Composer key={conv.id} convId={conv.id} />
      </div>
    </div>
  )
}

interface ComposerProps {
  convId: string
}

function Composer({ convId }: ComposerProps) {
  const sending = useApp(s => s.sending)
  const sendMessage = useApp(s => s.sendMessage)
  const emitTyping = useApp(s => s.emitTyping)
  const [draft, setDraft] = useState('')
  const composerRef = useRef<HTMLTextAreaElement | null>(null)
  const lastTypingAt = useRef(0)

  function autoGrow(el: HTMLTextAreaElement) {
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 132)}px`
  }

  function handleDraftChange(value: string) {
    setDraft(value)
    const now = Date.now()
    if (now - lastTypingAt.current > 2500) {
      lastTypingAt.current = now
      emitTyping(convId)
    }
  }

  async function handleSend() {
    const text = draft.trim()
    if (!text || sending) return
    setDraft('')
    if (composerRef.current) composerRef.current.style.height = 'auto'
    await sendMessage(convId, text)
  }

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault()
      void handleSend()
    }
  }

  return (
    <form
      className="glass-inset flex items-end gap-2 rounded-3xl p-2"
      onSubmit={e => {
        e.preventDefault()
        void handleSend()
      }}
    >
      <Textarea
        ref={composerRef}
        variant="composer"
        rows={1}
        value={draft}
        placeholder="Write a message…"
        aria-label="Message"
        className="min-h-11 max-h-[132px] flex-1 leading-relaxed"
        onChange={e => {
          handleDraftChange(e.target.value)
          autoGrow(e.target)
        }}
        onKeyDown={handleKeyDown}
      />
      <Button
        type="submit"
        size="icon"
        aria-label="Send message"
        disabled={sending || draft.trim().length === 0}
        className="mb-0.5 shrink-0"
      >
        {sending ? <Loader2 className="size-5 animate-spin" /> : <Send className="size-5" />}
      </Button>
    </form>
  )
}

interface MessageBubbleProps {
  msg: ChatMessage
  mine: boolean
  showSender: boolean
}

function MessageBubble({ msg, mine, showSender }: MessageBubbleProps) {
  const undecryptable = msg.text === '[undecryptable message]'
  return (
    <motion.div
      initial={{ opacity: 0, y: 10, scale: 0.97 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={SPRING}
      className={cn('flex w-full', mine ? 'justify-end' : 'justify-start')}
    >
      <div className={cn('flex max-w-[78%] flex-col sm:max-w-[70%]', mine && 'items-end')}>
        {showSender && (
          <span className="flex items-center gap-1.5 pb-0.5 pl-1 text-[11px] font-semibold text-primary/80">
            <Avatar userId={msg.senderUserId} name={msg.sender?.displayName} className="size-5" />
            {msg.sender?.displayName ?? 'Member'}
          </span>
        )}
        <div
          className={cn(
            'whitespace-pre-wrap break-words px-4 py-2 text-sm',
            mine
              ? 'rounded-2xl rounded-br-md bg-linear-to-br from-[#8b6dff] to-[#7c5cff] text-white shadow-[0_6px_18px_rgb(124_92_255/0.28)]'
              : 'rounded-2xl rounded-bl-md border border-white/70 bg-white/80 text-foreground shadow-[0_2px_10px_rgb(31_24_74/0.06)] backdrop-blur-xl',
          )}
        >
          {undecryptable ? (
            <span className="inline-flex items-center gap-1.5 italic text-muted-foreground">
              <LockOpen className="size-3.5 shrink-0" aria-hidden />
              (undecryptable message)
            </span>
          ) : (
            msg.text
          )}
        </div>
        <time className={cn('mt-0.5 px-1 text-[10px] text-muted-foreground', mine && 'text-right')}>
          {formatTime(msg.createdAt)}
        </time>
      </div>
    </motion.div>
  )
}
