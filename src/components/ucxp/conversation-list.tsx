'use client'

// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — conversation list column (FIGMA "Messages"
// frame). Big title + compose, search well, All/Unread/Groups
// chips, STATUS rail, live conversation rows from the real E2EE
// store. Plaintext previews are read from the in-memory thread
// store only — never from the relay.
// ─────────────────────────────────────────────────────────────

import * as React from 'react'
import { format, isToday } from 'date-fns'
import { motion } from 'framer-motion'
import { MessageSquare, Search, SquarePen } from 'lucide-react'
import { useErkama } from '@/lib/store'
import { useI18n } from '@/lib/i18n'
import type { ConversationDTO, MessageDTO } from '@/lib/contracts'
import { ErAvatar } from './primitives'
import { GlassContextMenu, useGlassDrag } from '@/components/glass/glass'
import StatusStrip from './status-hub'

function otherMember(conv: ConversationDTO, meId: string | null) {
  return conv.members.find((m) => m.id !== meId) ?? conv.members[0]
}

function timeLabel(iso: string): string {
  const d = new Date(iso)
  return isToday(d) ? format(d, 'HH:mm') : format(d, 'dd MMM')
}

function Preview({ conv, plaintext }: { conv: ConversationDTO; plaintext: string | null | undefined }) {
  const { t } = useI18n()
  const lm: MessageDTO | null = conv.lastMessage
  if (!lm) return <span className="text-erk-dim">{t('sidebar.noMessagesYet')}</span>
  // SUPER-APP kinds: the plaintext is a structured envelope whose text must
  // NEVER leak into the conversation list — always show the kind label.
  if (lm.kind === 'REACTION') return <span className="truncate">{`[·] ${t('sidebar.reacted')}`}</span>
  if (lm.kind === 'VOTE' || lm.kind === 'SIGNAL') {
    return <span className="text-[11px] font-semibold text-erk-dim">{t('bubble.encryptedMessage')}</span>
  }
  if (
    lm.kind === 'INK' ||
    lm.kind === 'CAPSULE' ||
    lm.kind === 'BURN' ||
    lm.kind === 'POLL' ||
    lm.kind === 'ROLL' ||
    lm.kind === 'IOU'
  ) {
    const label =
      lm.kind === 'INK'
        ? t('preview.ink')
        : lm.kind === 'CAPSULE'
          ? t('preview.capsule')
          : lm.kind === 'BURN'
            ? t('preview.burn')
            : lm.kind === 'POLL'
              ? t('preview.poll')
              : lm.kind === 'ROLL'
                ? t('preview.roll')
                : t('preview.iou')
    return <span className="truncate">{label}</span>
  }
  if (typeof plaintext === 'string' && plaintext.length > 0) {
    if (lm.kind === 'IMAGE') {
      let caption = ''
      let name = ''
      try {
        const parsed = JSON.parse(plaintext) as { caption?: string; name?: string }
        caption = parsed.caption ?? ''
        name = parsed.name ?? ''
      } catch {
        /* sealed payload */
      }
      return <span className="truncate">{`📷 ${caption || name || t('bubble.photo')}`}</span>
    }
    if (lm.kind === 'FILE') {
      let name = ''
      let isVoice = false
      try {
        const parsed = JSON.parse(plaintext) as { name?: string; t?: string }
        name = parsed.name ?? ''
        isVoice = parsed.t === 'voice'
      } catch {
        /* sealed payload */
      }
      if (isVoice) return <span className="truncate">{`🎙 ${t('sidebar.voice')}`}</span>
      return <span className="truncate">{`📎 ${name || t('bubble.file')}`}</span>
    }
    if (lm.replyToId) return <span className="truncate">{`↩ ${plaintext}`}</span>
    return <span className="truncate">{plaintext}</span>
  }
  return <span className="text-[11px] font-semibold text-erk-dim">{t('bubble.encryptedMessage')}</span>
}

type ListFilter = 'all' | 'unread' | 'groups'

function Row({
  conv,
  isActive,
  name,
  accent,
  avatar,
  meId,
  isTyping,
  plaintext,
  onOpen,
  onContextMenu,
}: {
  conv: ConversationDTO
  isActive: boolean
  name: string
  accent: string
  avatar?: string | null
  meId: string | null
  isTyping: boolean
  plaintext: string | null | undefined
  onOpen: () => void
  onContextMenu: (e: React.MouseEvent) => void
}) {
  const { t } = useI18n()
  const presence = useErkama((s) => s.presence)
  const drag = useGlassDrag<HTMLDivElement>({ onSwipeRight: onOpen })
  const other = conv.type === 'DIRECT' ? otherMember(conv, meId) : undefined
  const online = conv.type === 'DIRECT' && other ? !!presence[other.id] : false
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onOpen}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          onOpen()
        }
      }}
      onContextMenu={onContextMenu}
      {...drag}
      data-active={isActive}
      className="shell-row cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-erk/50"
      aria-current={isActive ? 'true' : undefined}
    >
      <div className="relative shrink-0">
        <ErAvatar name={name} accent={accent} avatar={avatar} size={46} />
        {online ? (
          <span
            className="absolute -bottom-[1px] -end-[1px] h-3 w-3 rounded-full border-2 border-erk-bg bg-erk-ok"
            aria-hidden
          />
        ) : null}
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline gap-2">
          <span
            className={`min-w-0 flex-1 truncate text-[14px] leading-tight ${
              conv.unread > 0 ? 'font-bold text-erk-bright' : 'font-semibold text-erk-fg'
            }`}
          >
            {name}
          </span>
          {conv.lastMessage ? (
            <span className="shrink-0 text-[10.5px] font-medium text-erk-dim">
              {timeLabel(conv.lastMessage.createdAt)}
            </span>
          ) : null}
        </div>
        <div className="mt-1 flex items-center gap-2">
          <div className="h-[17px] min-w-0 flex-1 truncate text-[12.5px] leading-[17px] text-erk-dim">
            {isTyping ? (
              <span className="flex items-center gap-1.5">
                <span className="typing-dot inline-block h-[4px] w-[4px] rounded-full bg-erk-ok" />
                <span className="typing-dot inline-block h-[4px] w-[4px] rounded-full bg-erk-ok" />
                <span className="typing-dot inline-block h-[4px] w-[4px] rounded-full bg-erk-ok" />
                <span className="text-[11.5px] font-semibold text-erk-accent">{t('common.typing')}</span>
              </span>
            ) : (
              <Preview conv={conv} plaintext={plaintext} />
            )}
          </div>
          {conv.unread > 0 ? (
            <motion.span
              initial={{ scale: 0.4, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              transition={{ type: 'spring', stiffness: 500, damping: 22 }}
              className="flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-erk-accent px-1.5 text-[11px] font-bold text-white"
            >
              {conv.unread > 99 ? '99+' : conv.unread}
            </motion.span>
          ) : null}
          {conv.lastMessage?.ttlSeconds ? (
            <span className="shrink-0 text-[10px] font-bold text-erk-red" title="Self-destruct timer">
              TTL
            </span>
          ) : null}
        </div>
      </div>
    </div>
  )
}

export default function ConversationList({
  onNewChat,
  onOpenSettings,
}: {
  onNewChat: () => void
  onOpenSettings: () => void
}) {
  const conversations = useErkama((s) => s.conversations)
  const convLoading = useErkama((s) => s.convLoading)
  const activeId = useErkama((s) => s.activeId)
  const threads = useErkama((s) => s.threads)
  const typing = useErkama((s) => s.typing)
  const me = useErkama((s) => s.me)
  const openConversation = useErkama((s) => s.openConversation)
  const { t } = useI18n()

  const [query, setQuery] = React.useState('')
  const [filter, setFilter] = React.useState<ListFilter>('all')
  const meId = me?.id ?? null
  const q = query.trim().toLowerCase()

  const [convMenu, setConvMenu] = React.useState<{ x: number; y: number; convId: string } | null>(null)
  const openConvMenu = (e: React.MouseEvent, convId: string) => {
    e.preventDefault()
    setConvMenu({ x: e.clientX, y: e.clientY, convId })
  }
  const convMenuItems = React.useMemo(() => {
    if (!convMenu) return []
    return [
      {
        label: t('sidebar.chats'),
        icon: <MessageSquare size={15} />,
        onSelect: () => void openConversation(convMenu.convId),
      },
      {
        label: t('sidebar.newChat'),
        icon: <SquarePen size={15} />,
        onSelect: () => onNewChat(),
      },
      {
        label: t('common.settings'),
        icon: <SquarePen size={15} />,
        onSelect: onOpenSettings,
      },
    ]
  }, [convMenu, t, openConversation, onNewChat, onOpenSettings])

  const visible = React.useMemo(() => {
    let list = conversations
    if (q) {
      list = list.filter((c) => {
        if ((c.name ?? '').toLowerCase().includes(q)) return true
        return c.members.some(
          (m) =>
            m.id !== meId &&
            (m.displayName.toLowerCase().includes(q) ||
              (m.username ?? '').toLowerCase().includes(q.replace(/^@/, ''))),
        )
      })
    }
    if (filter === 'unread') list = list.filter((c) => c.unread > 0)
    if (filter === 'groups') list = list.filter((c) => c.type === 'GROUP')
    return list
  }, [conversations, q, filter, meId])

  return (
    <div className="flex h-full min-h-0 w-full flex-col max-md:rounded-[22px]">
      {/* ── title row ── */}
      <div className="flex shrink-0 items-center justify-between gap-2 px-5 pb-3 pt-5">
        <h1 className="text-[24px] font-extrabold tracking-tight text-erk-bright">
          {t('shell.messages')}
        </h1>
        <button
          type="button"
          onClick={onNewChat}
          title={t('sidebar.newChat')}
          aria-label={t('sidebar.newChat')}
          className="shell-icon-btn h-9 w-9 outline-none focus-visible:ring-2 focus-visible:ring-erk/60"
        >
          <SquarePen size={16} strokeWidth={1.9} />
        </button>
      </div>

      {/* ── search ── */}
      <div className="shrink-0 px-4 pb-2.5">
        <div className="shell-search">
          <Search size={15} strokeWidth={2} aria-hidden />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t('sidebar.searchConversations')}
            aria-label={t('sidebar.searchConversations')}
          />
        </div>
      </div>

      {/* ── filter chips ── */}
      <div className="flex shrink-0 items-center gap-1 px-4 pb-2.5" role="tablist" aria-label="Filters">
        {([
          ['all', t('shell.filterAll')],
          ['unread', t('shell.filterUnread')],
          ['groups', t('shell.filterGroups')],
        ] as const).map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={filter === id}
            onClick={() => setFilter(id)}
            data-active={filter === id}
            className="shell-chip outline-none focus-visible:ring-2 focus-visible:ring-erk/50"
          >
            {label}
          </button>
        ))}
      </div>

      {/* ── STATUS rail (E2EE ephemeral updates) ── */}
      <div className="shrink-0 px-3 pb-1">
        <StatusStrip />
      </div>

      {/* ── rows ── */}
      <div className="erk-scroll min-h-0 flex-1 overflow-y-auto px-3 pb-4 pt-1">
        {conversations.length === 0 && convLoading ? (
          <div className="space-y-2 px-1 pb-4 pt-1" aria-hidden>
            {Array.from({ length: 5 }).map((_, i) => (
              <div key={i} className="h-14 animate-pulse rounded-2xl bg-erk/8" />
            ))}
          </div>
        ) : conversations.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
            <SquarePen size={24} className="text-erk-dim/50" />
            <p className="text-[13px] font-semibold text-erk-dim">{t('sidebar.noConversations')}</p>
            <p className="max-w-[220px] text-[12px] leading-snug text-erk-dim/70">
              {t('sidebar.createFirstChat')}
            </p>
            <button type="button" onClick={onNewChat} className="shell-chip mt-1 bg-erk-accent text-white" data-active="true">
              {t('sidebar.newChat')}
            </button>
          </div>
        ) : visible.length === 0 ? (
          <div className="px-3 py-6 text-center">
            <span className="text-[12px] font-semibold text-erk-dim">{t('sidebar.noMatches')}</span>
          </div>
        ) : (
          visible.map((c) => {
            const other = c.type === 'DIRECT' ? otherMember(c, meId) : undefined
            const name =
              c.type === 'DIRECT'
                ? (other?.displayName ?? t('sidebar.direct'))
                : (c.name ?? t('sidebar.group'))
            const accent =
              c.type === 'DIRECT' ? (other?.accent ?? '#D71921') : (me?.accent ?? '#D71921')
            const avatar = c.type === 'DIRECT' ? other?.avatar : null
            const convTyping = typing[c.id]
            const isTyping = !!convTyping && Object.keys(convTyping).length > 0
            return (
              <Row
                key={c.id}
                conv={c}
                isActive={activeId === c.id}
                name={name}
                accent={accent}
                avatar={avatar}
                meId={meId}
                isTyping={isTyping}
                plaintext={threads[c.id]?.plaintext?.[c.lastMessage?.id ?? '']}
                onOpen={() => void openConversation(c.id)}
                onContextMenu={(e) => openConvMenu(e, c.id)}
              />
            )
          })
        )}
      </div>

      {convMenu ? (
        <GlassContextMenu
          x={convMenu.x}
          y={convMenu.y}
          items={convMenuItems}
          onClose={() => setConvMenu(null)}
        />
      ) : null}
    </div>
  )
}
