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
import { Avatar, TileAvatar } from '../chrome'
import { toggleArchived, toggleMuted, togglePinned } from '@/lib/conv-prefs'

export type ListFilter = 'all' | 'unread' | 'groups' | 'archived'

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
      const obj = JSON.parse(body) as { t?: string; caption?: string; name?: string; question?: string }
      if (obj && typeof obj === 'object') {
        if (obj.t === 'voice') return t('preview.voice')
        if (obj.t === 'ink') return t('preview.ink')
        if (obj.t === 'capsule') return t('preview.capsule')
        if (obj.t === 'burn') return t('preview.burn')
        if (obj.t === 'poll') return obj.question ?? t('preview.poll')
        if (obj.t === 'roll') return t('preview.roll')
        if (obj.t === 'iou') return t('preview.iou')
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
  const threads = useErkama((s) => s.threads)
  const users = useErkama((s) => s.users)
  const presence = useErkama((s) => s.presence)
  const me = useErkama((s) => s.me)
  const openConversation = useErkama((s) => s.openConversation)
  const convPrefs = useErkama((s) => s.convPrefs)
  const applyConvPrefs = useErkama((s) => s.applyConvPrefs)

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

      <div className="ucxp-rows ucxp-scroll">
        {rows.length === 0 ? (
          <p
            style={{
              textAlign: 'center',
              fontSize: 13.5,
              color: 'var(--muted)',
              padding: '34px 14px',
              lineHeight: 1.5,
            }}
          >
            {t('shell.noConversations')}
          </p>
        ) : (
          rows.map((c) => (
            <ConversationRow
              key={c.id}
              conv={c}
              active={c.id === activeId}
              pinned={convPrefs.pinned.includes(c.id)}
              muted={convPrefs.muted.includes(c.id)}
              archived={convPrefs.archived.includes(c.id)}
              onTogglePin={() => applyConvPrefs((p) => togglePinned(p, c.id))}
              onToggleMute={() => applyConvPrefs((p) => toggleMuted(p, c.id))}
              onToggleArchive={() => applyConvPrefs((p) => toggleArchived(p, c.id))}
              plaintext={threads[c.id]?.plaintext?.[c.lastMessage?.id ?? ''] ?? null}
              senderName={
                c.lastMessage
                  ? c.lastMessage.sender?.displayName ??
                    users[c.lastMessage.senderId]?.displayName ??
                    ''
                  : ''
              }
              online={
                c.type === 'DIRECT'
                  ? presence[c.members.find((m) => m.id !== me?.id)?.id ?? ''] === true
                  : false
              }
              onOpen={() => void openConversation(c.id)}
              t={t}
            />
          ))
        )}
      </div>
    </div>
  )
}

function ConversationRow({
  conv,
  active,
  plaintext,
  senderName,
  online,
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
  plaintext: string | null
  senderName: string
  online: boolean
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
      className={`ucxp-row ${active ? 'is-active' : ''}`}
      onClick={onOpen}
      aria-current={active ? 'true' : undefined}
    >
      {conv.type === 'DIRECT' ? (
        <Avatar user={other} size={44} online={online} />
      ) : (
        <TileAvatar kind={conv.isPublic ? 'community' : 'group'} size={44} />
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
          <span className="ucxp-row-preview">
            {prefix}
            {preview}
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

export { ShieldCheck }
