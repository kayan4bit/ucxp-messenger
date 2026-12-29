'use client'

// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — conversation list (sidebar column), exact
// Figma layout: "Messages" title + compose button, search
// field, All/Unread/Groups chips, live rows with the white
// active card.
// ─────────────────────────────────────────────────────────────

import * as React from 'react'
import { Archive, ArchiveRestore, BellOff, BellRing, MoreVertical, Pencil, Pin, PinOff, Search, ShieldCheck } from 'lucide-react'
import { useErkama } from '@/lib/store'
import { useI18n } from '@/lib/i18n'
import type { ConversationDTO } from '@/lib/contracts'
import { Avatar, GroupAvatar } from '../chrome'
import { toggleArchived, toggleMuted, togglePinned } from '@/lib/conv-prefs'
import { ListEmpty, ListSkeleton } from './list-states'

export type ListFilter = 'all' | 'unread' | 'groups' | 'archived' | 'saved'

/** Last-message preview line (sealed kinds never leak text). */
export function previewFor(m: {
  kind: string
  plaintext?: string | null
  senderName?: string
  t: (k: string) => string
}): string {
  const { t } = m
  let body = m.plaintext ?? null
  if (typeof body === 'string' && body.length > 0) {
    try {
      const obj = JSON.parse(body) as { t?: string; caption?: string; name?: string; question?: string; emoji?: string }
      if (obj && typeof obj === 'object') {
        if (obj.t === 'voice') return t('preview.voice')
        if (obj.t === 'ink') return t('preview.ink')
        if (obj.t === 'capsule') return t('preview.capsule')
        if (obj.t === 'burn') return t('preview.burn')
        if (obj.t === 'poll') return obj.question ?? t('preview.poll')
        if (obj.t === 'roll') return t('preview.roll')
        if (obj.t === 'iou') return t('preview.iou')
        // REACTION envelope — show the emoji only, never raw JSON (the
        // metadata-grade payload leaked into the sidebar preview).
        if (obj.t === 'reaction') return typeof obj.emoji === 'string' && obj.emoji ? `${obj.emoji} ${t('preview.reaction')}` : t('preview.reaction')
        // Signal/ack envelopes are never previewed either.
        if (obj.t === 'burnack' || obj.t === 'signal') return ''
        if (typeof obj.caption === 'string') return obj.caption
        if (typeof obj.name === 'string') return obj.name
      }
    } catch {
      /* plain text */
    }
    return body.replace(/\n+/g, ' ')
  }
  switch (m.kind) {
    case 'IMAGE':
      return t('preview.photo')
    case 'FILE':
      return t('preview.file')
    case 'REACTION':
    case 'VOTE':
    case 'SIGNAL':
      return ''
    default:
      return t('bubble.encryptedMessage')
  }
}

function timeLabel(iso: string, t: (k: string) => string): string {
  const d = new Date(iso)
  const now = new Date()
  const sameDay = d.toDateString() === now.toDateString()
  if (sameDay) {
    return d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
  }
  const yesterday = new Date(now)
  yesterday.setDate(now.getDate() - 1)
  if (d.toDateString() === yesterday.toDateString()) return t('time.yesterday')
  if (now.getTime() - d.getTime() < 6 * 864e5) {
    return d.toLocaleDateString(undefined, { weekday: 'short' })
  }
  return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })
}

export default function ConversationList({
  filter,
  onFilter,
  onNewChat,
}: {
  filter: ListFilter
  onFilter: (f: ListFilter) => void
  onNewChat: () => void
}) {
  const { t } = useI18n()
  const conversations = useErkama((s) => s.conversations)
  const activeId = useErkama((s) => s.activeId)
  // AUD-PERF MEDIUM: the list used to subscribe to the WHOLE threads/users/
  // presence/typing maps — every decrypt in ANY conversation, every presence
  // ping and every typing event re-rendered all rows. Rows now receive
  // atomic booleans/strings (plaintext, senderName, online, isTyping are
  // computed per row inside memoized RowWrapper below).
  const me = useErkama((s) => s.me)
  const openConversation = useErkama((s) => s.openConversation)
  const convPrefs = useErkama((s) => s.convPrefs)
  const applyConvPrefs = useErkama((s) => s.applyConvPrefs)
  const convLoading = useErkama((s) => s.convLoading)

  const [query, setQuery] = React.useState('')

  const rows = React.useMemo(() => {
    const q = query.trim().toLowerCase()
    const archived = convPrefs.archived
    return conversations
      .filter((c) => {
        if (filter === 'archived') return archived.includes(c.id)
        // Main list hides archived conversations.
        if (archived.includes(c.id)) return false
        if (filter === 'unread' && !(c.unread > 0)) return false
        if (filter === 'groups' && c.type !== 'GROUP') return false
        if (!q) return true
        const name =
          c.type === 'DIRECT'
            ? c.members.find((m) => m.id !== me?.id)?.displayName ?? c.name ?? ''
            : c.name ?? ''
        return name.toLowerCase().includes(q)
      })
      .slice()
      .sort((a, b) => {
        // PINNED conversations always sit on top (within: recency).
        const pa = convPrefs.pinned.includes(a.id) ? 1 : 0
        const pb = convPrefs.pinned.includes(b.id) ? 1 : 0
        if (pa !== pb) return pb - pa
        return new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
      })
  }, [conversations, filter, query, me?.id, convPrefs])

  return (
    <div className="ucxp-col ucxp-list-col">
      <div className="ucxp-list-head">
        <h1 className="ucxp-list-title">{t('shell.messages')}</h1>
        <button
          type="button"
          className="ucxp-iconbtn-sm"
          onClick={onNewChat}
          aria-label={t('chat.newChat')}
          title={t('chat.newChat')}
        >
          <Pencil strokeWidth={2.1} />
        </button>
      </div>

      <label className="ucxp-search">
        <Search strokeWidth={2.1} />
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t('shell.searchConversations')}
          spellCheck={false}
        />
      </label>

      <div className="ucxp-chips" role="tablist" aria-label={t('shell.filters')}>
        {(
          [
            ['all', t('shell.filterAll')],
            ['unread', t('shell.filterUnread')],
            ['groups', t('shell.filterGroups')],
            ['archived', t('shell.filterArchived')],
            ['saved', t('shell.filterSaved')],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={filter === id}
            className={`ucxp-chip ${filter === id ? 'is-active' : ''}`}
            onClick={() => onFilter(id as ListFilter)}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="ucxp-rows ucxp-scroll erk-stagger">
        {filter === 'saved' ? (
          <SavedMessages />
        ) : rows.length === 0 && convLoading && conversations.length === 0 ? (
          /* AUD-DEADUI B4-1: no skeleton loaders existed — the roster opened
             blank then popped. Five shimmer rows match the real row shape. */
          <ListSkeleton />
        ) : rows.length === 0 && query.trim().length > 0 ? (
          <ListEmpty
            variant="no-match"
            title={t('shell.searchNoMatchesList')}
            sub={t('shell.searchNoMatchesSub')}
          />
        ) : rows.length === 0 ? (
          <ListEmpty
            variant="empty"
            title={t('shell.noConversationsTitle')}
            sub={t('shell.noConversationsSub')}
          />
        ) : (
          rows.map((c) => (
            <RowWrapper
              key={c.id}
              conv={c}
              active={c.id === activeId}
              pinned={convPrefs.pinned.includes(c.id)}
              muted={convPrefs.muted.includes(c.id)}
              archived={convPrefs.archived.includes(c.id)}
              onTogglePin={() => applyConvPrefs((p) => togglePinned(p, c.id))}
              onToggleMute={() => applyConvPrefs((p) => toggleMuted(p, c.id))}
              onToggleArchive={() => applyConvPrefs((p) => toggleArchived(p, c.id))}
              onOpen={() => void openConversation(c.id)}
              t={t}
            />
          ))
        )}
      </div>
    </div>
  )
}

/** AUD-PERF: subscribes to per-row ATOMIC slices (this row's plaintext,
 *  this peer's presence, this conversation's typing count) so a background
 *  decrypt / presence ping / typing event only re-renders the rows it
 *  actually touches. Wraps the memoized ConversationRow. */
const RowWrapper = React.memo(function RowWrapper({
  conv,
  active,
  pinned,
  muted,
  archived,
  onTogglePin,
  onToggleMute,
  onToggleArchive,
  onOpen,
  t,
}: {
  conv: ConversationDTO
  active: boolean
  pinned: boolean
  muted: boolean
  archived: boolean
  onTogglePin: () => void
  onToggleMute: () => void
  onToggleArchive: () => void
  onOpen: () => void
  t: (k: string) => string
}) {
  const me = useErkama((s) => s.me)
  const lastId = conv.lastMessage?.id ?? ''
  const plaintext = useErkama((s) =>
    lastId ? (s.threads[conv.id]?.plaintext?.[lastId] ?? null) : null,
  )
  const senderName = conv.lastMessage
    ? conv.lastMessage.sender?.displayName ??
      useErkama.getState().users[conv.lastMessage.senderId]?.displayName ??
      ''
    : ''
  const otherId = conv.type === 'DIRECT' ? (conv.members.find((m) => m.id !== me?.id)?.id ?? '') : ''
  const online = useErkama((s) => (otherId ? s.presence[otherId] === true : false))
  const isTyping = useErkama((s) => Object.keys(s.typing[conv.id] ?? {}).length > 0)
  // DRAFT chip — read once per row render, not per keystroke (localStorage
  // access stays out of the render path of the parent list).
  const hasDraft = React.useMemo(() => {
    try {
      const uid = me?.id
      if (!uid) return false
      const map = JSON.parse(window.localStorage.getItem(`ucxp.drafts.${uid}`) ?? '{}') as Record<string, string>
      return !!(map[conv.id] && map[conv.id].length > 0)
    } catch {
      return false
    }
  }, [me?.id, conv.id, plaintext, isTyping, active])
  return (
    <ConversationRow
      conv={conv}
      active={active}
      plaintext={plaintext}
      senderName={senderName}
      online={online}
      isTyping={isTyping}
      pinned={pinned}
      muted={muted}
      archived={archived}
      hasDraft={hasDraft}
      onTogglePin={onTogglePin}
      onToggleMute={onToggleMute}
      onToggleArchive={onToggleArchive}
      onOpen={onOpen}
      t={t}
    />
  )
})

function ConversationRow({
  conv,
  active,
  plaintext,
  senderName,
  online,
  isTyping,
  pinned,
  muted,
  archived,
  hasDraft,
  onTogglePin,
  onToggleMute,
  onToggleArchive,
  onOpen,
  t,
}: {
  conv: ConversationDTO
  active: boolean
  plaintext: string | null
  senderName: string
  online: boolean
  isTyping: boolean
  pinned: boolean
  muted: boolean
  archived: boolean
  hasDraft: boolean
  onTogglePin: () => void
  onToggleMute: () => void
  onToggleArchive: () => void
  onOpen: () => void
  t: (k: string) => string
}) {
  const me = useErkama((s) => s.me)
  const [menuOpen, setMenuOpen] = React.useState(false)
  const [hover, setHover] = React.useState(false)
  const menuRef = React.useRef<HTMLDivElement | null>(null)

  // Close the row menu on any outside click.
  React.useEffect(() => {
    if (!menuOpen) return
    const close = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenuOpen(false)
    }
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [menuOpen])
  const other = conv.type === 'DIRECT' ? conv.members.find((m) => m.id !== me?.id) : undefined
  const name = conv.type === 'DIRECT' ? other?.displayName ?? conv.name ?? '' : conv.name ?? ''
  const last = conv.lastMessage
  const isMine = last ? last.senderId === me?.id : false
  const preview = last
    ? previewFor({ kind: last.kind, plaintext, t })
    : t('shell.noMessagesYet')
  const prefix =
    conv.type === 'GROUP' && last && !isMine && senderName ? `${senderName}: ` : ''

  return (
    <div
      className={`ucxp-row-wrap ${active ? 'is-active' : ''}`}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
    >
    <button
      type="button"
      className={`ucxp-row erk-sheen ${active ? 'is-active' : ''}`}
      onClick={onOpen}
      aria-current={active ? 'true' : undefined}
    >
      {conv.type === 'DIRECT' ? (
        <Avatar user={other} size={48} online={online} />
      ) : (
        <GroupAvatar members={conv.members.filter((m) => m.id !== me?.id)} size={48} />
      )}
      <span className="ucxp-row-main">
        <span className="ucxp-row-line1">
          <span className="ucxp-row-name">
            {pinned ? <Pin size={11} className="ucxp-row-pin" aria-label={t('list.pinned')} /> : null}
            {name || t('shell.unnamedGroup')}
          </span>
          <span className="ucxp-row-time">
            {muted ? <BellOff size={11} className="ucxp-row-mute" aria-label={t('list.muted')} /> : null}
            {last ? timeLabel(last.createdAt, t) : ''}
          </span>
        </span>
        <span className="ucxp-row-line2">
          <span className={`ucxp-row-preview${isTyping ? ' is-typing' : ''}`}>
            {isTyping ? (
              <>
                <span className="typing-dot" aria-hidden />
                <span className="typing-dot" aria-hidden />
                <span className="typing-dot" aria-hidden />
                <span className="ucxp-typing-label">{t('common.typing')}</span>
              </>
            ) : (
              <>
                {hasDraft ? (
                  <span
                    style={{
                      display: 'inline-block',
                      fontSize: 9,
                      fontWeight: 800,
                      letterSpacing: '0.08em',
                      color: 'var(--blue)',
                      border: '1px solid color-mix(in srgb, var(--blue) 45%, transparent)',
                      borderRadius: 5,
                      padding: '0 4px',
                      marginRight: 5,
                      verticalAlign: 'baseline',
                    }}
                  >
                    DRAFT
                  </span>
                ) : null}
                {prefix}
                {preview}
              </>
            )}
          </span>
          {conv.unread > 0 ? <span className="ucxp-row-badge">{conv.unread}</span> : null}
        </span>
      </span>
    </button>
    {(hover || menuOpen) && !menuOpen ? (
      <button
        type="button"
        className="ucxp-row-more"
        aria-label={t('list.rowActions')}
        onClick={(e) => {
          e.stopPropagation()
          setMenuOpen(true)
        }}
      >
        <MoreVertical size={14} />
      </button>
    ) : null}
    {menuOpen ? (
      <div ref={menuRef} className="ucxp-row-menu" role="menu">
        <RowAction icon={<Pin size={13} />} label={pinned ? t('list.unpin') : t('list.pin')} onClick={() => { setMenuOpen(false); onTogglePin() }} />
        <RowAction icon={muted ? <BellRing size={13} /> : <BellOff size={13} />} label={muted ? t('list.unmute') : t('list.mute')} onClick={() => { setMenuOpen(false); onToggleMute() }} />
        <RowAction
          icon={archived ? <ArchiveRestore size={13} /> : <Archive size={13} />}
          label={archived ? t('list.unarchive') : t('list.archive')}
          onClick={() => { setMenuOpen(false); onToggleArchive() }}
        />
      </div>
    ) : null}
    </div>
  )
}

function RowAction({ icon, label, onClick }: { icon: React.ReactNode; label: string; onClick: () => void }) {
  return (
    <button type="button" role="menuitem" className="ucxp-row-menu-item" onClick={onClick}>
      {icon}
      <span>{label}</span>
    </button>
  )
}

/** SAVED MESSAGES — every starred message across all conversations,
 *  decrypted (from the local thread plaintext map), newest first. */
function SavedMessages() {
  const { t } = useI18n()
  const threads = useErkama((s) => s.threads)
  const conversations = useErkama((s) => s.conversations)
  const users = useErkama((s) => s.users)
  const convPrefs = useErkama((s) => s.convPrefs)
  const applyConvPrefs = useErkama((s) => s.applyConvPrefs)
  const openConversation = useErkama((s) => s.openConversation)

  const saved = React.useMemo(() => {
    const out: Array<{
      id: string
      convId: string
      convName: string
      senderName: string
      text: string
      at: string
    }> = []
    for (const conv of conversations) {
      const thread = threads[conv.id]
      if (!thread) continue
      for (const m of thread.messages) {
        if (!convPrefs.stars.includes(m.id)) continue
        const pt = thread.plaintext?.[m.id]
        if (typeof pt !== 'string' || !pt) continue
        const name =
          conv.type === 'DIRECT'
            ? conv.members.find((x) => x.id !== m.senderId)?.displayName ?? conv.name ?? ''
            : conv.name ?? ''
        out.push({
          id: m.id,
          convId: conv.id,
          convName: name,
          senderName: users[m.senderId]?.displayName ?? m.sender?.displayName ?? '',
          text: pt.replace(/\s+/g, ' ').slice(0, 90),
          at: m.createdAt,
        })
      }
    }
    return out.sort((a, b) => (a.at < b.at ? 1 : -1))
  }, [conversations, threads, users, convPrefs.stars])

  if (saved.length === 0) {
    return (
      <p style={{ textAlign: 'center', fontSize: 13.5, color: 'var(--muted)', padding: '34px 14px', lineHeight: 1.5 }}>
        {t('list.noSaved')}
      </p>
    )
  }

  return (
    <>
      {saved.map((m) => (
        <div key={m.id} className="ucxp-row saved-row" style={{ display: 'flex', flexDirection: 'column', alignItems: 'stretch', gap: 3, padding: '10px 12px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'baseline' }}>
            <span style={{ fontSize: 13, fontWeight: 700, color: 'var(--ink)' }}>{m.convName || m.senderName}</span>
            <button
              type="button"
              className="ucxp-msg-action"
              aria-label={t('common.unstar')}
              title={t('common.unstar')}
              onClick={() => applyConvPrefs((p) => ({ ...p, stars: p.stars.filter((x) => x !== m.id) }))}
              style={{ color: 'var(--blue)' }}
            >
              <Pin size={11} aria-hidden />
            </button>
          </div>
          <button
            type="button"
            onClick={() => void openConversation(m.convId)}
            style={{ textAlign: 'start', background: 'none', border: 0, padding: 0, cursor: 'pointer' }}
          >
            <span style={{ display: 'block', fontSize: 12, color: 'var(--faint)' }}>{m.senderName}</span>
            <span style={{ display: 'block', fontSize: 13.5, color: 'var(--muted)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{m.text}</span>
          </button>
        </div>
      ))}
    </>
  )
}

export { ShieldCheck }
