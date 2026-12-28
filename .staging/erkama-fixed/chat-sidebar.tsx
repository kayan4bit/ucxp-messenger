'use client'

// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — sidebar (Apple×Google UI): conversation list,
// contacts address book, search, presence, Matrix federation.
// Plaintext previews are read from the in-memory thread store only.
// ─────────────────────────────────────────────────────────────

import * as React from 'react'
import { format, isToday } from 'date-fns'
import { Globe, Settings2, SquarePen, Users } from 'lucide-react'
import { useErkama } from '@/lib/store'
import type { ConversationDTO, MessageDTO } from '@/lib/contracts'
import { ErAvatar, ErkBadge, ErkButton, ErkInput, NDotText } from './primitives'
import FederationPanel from './matrix/federation-panel'

function otherMember(conv: ConversationDTO, meId: string | null) {
  return conv.members.find((m) => m.id !== meId) ?? conv.members[0]
}

function timeLabel(iso: string): string {
  const d = new Date(iso)
  return isToday(d) ? format(d, 'HH:mm') : format(d, 'dd MMM')
}

function Preview({ conv, plaintext }: { conv: ConversationDTO; plaintext: string | null | undefined }) {
  const lm: MessageDTO | null = conv.lastMessage
  if (!lm) return <span className="text-erk-dim/60">No messages yet</span>
  if (typeof plaintext === 'string' && plaintext.length > 0) {
    if (lm.kind === 'IMAGE') {
      let caption = ''
      let name = ''
      try {
        const parsed = JSON.parse(plaintext) as { caption?: string; name?: string }
        caption = parsed.caption ?? ''
        name = parsed.name ?? ''
      } catch {
        /* sealed payload — fall through to name fallbacks */
      }
      return <span className="truncate">{`📷 ${caption || name || 'Photo'}`}</span>
    }
    if (lm.kind === 'FILE') {
      let name = ''
      try {
        const parsed = JSON.parse(plaintext) as { name?: string }
        name = parsed.name ?? ''
      } catch {
        /* sealed payload */
      }
      return <span className="truncate">{`📎 ${name || 'File'}`}</span>
    }
    if (lm.replyToId) {
      return <span className="truncate">{`↩ ${plaintext}`}</span>
    }
    return <span className="truncate">{plaintext}</span>
  }
  return <span className="text-[11px] font-semibold text-erk-dim/60">Encrypted message</span>
}

export default function ChatSidebar({
  onNewChat,
  onOpenSettings,
}: {
  onNewChat: () => void
  onOpenSettings: () => void
}) {
  const conversations = useErkama((s) => s.conversations)
  const activeId = useErkama((s) => s.activeId)
  const threads = useErkama((s) => s.threads)
  const presence = useErkama((s) => s.presence)
  const typing = useErkama((s) => s.typing)
  const verified = useErkama((s) => s.verified)
  const realtimeOk = useErkama((s) => s.realtimeOk)
  const me = useErkama((s) => s.me)
  const contacts = useErkama((s) => s.contacts)
  const openConversation = useErkama((s) => s.openConversation)
  const createDirect = useErkama((s) => s.createDirect)

  const [query, setQuery] = React.useState('')
  const [view, setView] = React.useState<'signals' | 'contacts' | 'federation'>('signals')
  const meId = me?.id ?? null
  const q = query.trim().toLowerCase()

  const visible = q
    ? conversations.filter((c) => {
        if ((c.name ?? '').toLowerCase().includes(q)) return true
        return c.members.some(
          (m) =>
            m.id !== meId &&
            (m.displayName.toLowerCase().includes(q) ||
              (m.username ?? '').toLowerCase().includes(q.replace(/^@/, ''))),
        )
      })
    : conversations

  const visibleContacts = q
    ? contacts.filter(
        (c) =>
          c.user.displayName.toLowerCase().includes(q) ||
          (c.nickname ?? '').toLowerCase().includes(q) ||
          (c.user.username ?? '').toLowerCase().includes(q.replace(/^@/, '')),
      )
    : contacts

  return (
    <div className="flex h-full w-full min-w-0 flex-col bg-erk-bg md:w-[360px] md:shrink-0 md:border-r md:border-erk-line">
      {/* ── header ── */}
      <div className="shrink-0 px-4 pb-2 pt-4">
        <div className="flex items-center gap-2.5">
          <ErAvatar name="UCXP" accent="#D71921" avatar={null} size={34} />
          <NDotText className="text-[19px] font-extrabold tracking-tight text-erk-bright" weight={800}>
            UCXP
          </NDotText>
          <div className="flex-1" />
          <button
            type="button"
            onClick={() => setView((v) => (v === 'federation' ? 'signals' : v === 'signals' ? 'contacts' : 'signals'))}
            title={view === 'federation' ? 'Matrix federation' : view === 'contacts' ? 'Contacts' : 'Conversations'}
            aria-label="Toggle view"
            aria-pressed={view !== 'signals'}
            className={`flex h-10 w-10 items-center justify-center rounded-full transition-all active:scale-95 ${
              view === 'federation'
                ? 'bg-erk-red/15 text-erk-red'
                : view === 'contacts'
                  ? 'bg-erk-red/15 text-erk-red'
                  : 'bg-erk/8 text-erk hover:bg-erk/16'
            }`}
          >
            {view === 'federation' ? <Globe size={18} /> : view === 'contacts' ? <Users size={18} /> : <Users size={18} />}
          </button>
          <button
            type="button"
            onClick={onNewChat}
            title="New chat"
            aria-label="New chat"
            className="flex h-10 w-10 items-center justify-center rounded-full bg-erk/8 text-erk transition-all hover:bg-erk/16 active:scale-95"
          >
            <SquarePen size={18} />
          </button>
          <button
            type="button"
            onClick={onOpenSettings}
            title="Settings"
            aria-label="Settings"
            className="flex h-10 w-10 items-center justify-center rounded-full bg-erk/8 text-erk transition-all hover:bg-erk/16 active:scale-95"
          >
            <Settings2 size={18} />
          </button>
        </div>

        {/* segmented view switch: chats · contacts · federation */}
        <div className="mt-3 flex items-center gap-1 rounded-full bg-erk/8 p-1" role="tablist" aria-label="Sidebar views">
          {([
            ['signals', 'Chats'],
            ['contacts', `Contacts${contacts.length > 0 ? ` (${contacts.length})` : ''}`],
            ['federation', 'Matrix'],
          ] as const).map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={view === id}
              onClick={() => setView(id as typeof view)}
              className={`h-8 flex-1 rounded-full text-[12px] font-semibold transition-colors ${
                view === id ? 'bg-erk-surface text-erk-bright shadow-sm' : 'text-erk-dim hover:text-erk'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="mt-2.5 flex items-center justify-between gap-2">
          {realtimeOk ? (
            <ErkBadge tone="dim">live · linked</ErkBadge>
          ) : (
            <ErkBadge tone="red" className="erk-blink">
              offline
            </ErkBadge>
          )}
          {me ? (
            <button
              type="button"
              onClick={onOpenSettings}
              className="flex min-w-0 items-center gap-2 rounded-full transition-colors hover:bg-erk/8"
              title="Your profile"
            >
              <ErAvatar name={me.displayName} accent={me.accent} avatar={me.avatar} size={24} />
              <span className="truncate text-[12px] font-semibold text-erk">{me.displayName}</span>
              <span className="hidden truncate text-[11px] text-erk-dim md:inline">
                {me.username ? `@${me.username}` : ''}
              </span>
            </button>
          ) : null}
        </div>
      </div>

      {view === 'federation' ? (
        /* ── Matrix federation — real E2EE bridge surface ── */
        <div className="erk-scroll min-h-0 flex-1 overflow-y-auto p-3">
          <FederationPanel />
        </div>
      ) : view === 'contacts' ? (
        /* ── contacts address book (per-user DB rows) ── */
        <>
          <div className="shrink-0 px-4 py-2.5">
            <ErkInput
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search contacts…"
              aria-label="Search contacts"
            />
          </div>
          <div className="erk-scroll min-h-0 flex-1 overflow-y-auto px-2 pb-4">
            {visibleContacts.length === 0 ? (
              <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
                <Users size={26} className="text-erk-dim/50" />
                <NDotText className="text-[13px] font-semibold text-erk-dim">No contacts yet</NDotText>
                <p className="max-w-[220px] text-[12px] leading-snug text-erk-dim/70">
                  Find people by their @username and save them — your address book lives in your own database rows.
                </p>
                <ErkButton size="sm" variant="ghost" onClick={onNewChat}>
                  Find people
                </ErkButton>
              </div>
            ) : (
              visibleContacts.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => void createDirect(c.targetUserId)}
                  className="flex w-full items-center gap-3 rounded-2xl px-3 py-2.5 text-left transition-colors hover:bg-erk/8 active:bg-erk/14"
                >
                  <div className="relative shrink-0">
                    <ErAvatar
                      name={c.nickname ?? c.user.displayName}
                      accent={c.user.accent}
                      avatar={c.user.avatar}
                      size={44}
                    />
                    {presence[c.user.id] ? (
                      <span className="absolute -bottom-[1px] -right-[1px] h-3 w-3 rounded-full border-2 border-erk-bg bg-erk-red" aria-hidden />
                    ) : null}
                  </div>
                  <div className="min-w-0 flex-1">
                    <span className="block truncate text-[14px] font-semibold text-erk-bright">
                      {c.nickname ?? c.user.displayName}
                    </span>
                    <span className="block truncate text-[12px] text-erk-dim">
                      {c.user.username ? `@${c.user.username}` : 'Direct chat ready'}
                    </span>
                  </div>
                  {verified[c.user.id] ? <ErkBadge tone="white">Verified</ErkBadge> : null}
                </button>
              ))
            )}
          </div>
        </>
      ) : (
        <>
          {/* ── search ── */}
          <div className="shrink-0 px-4 py-2.5">
            <ErkInput
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search conversations…"
              aria-label="Search conversations"
            />
          </div>

          {/* ── conversation list (rounded cards) ── */}
          <div className="erk-scroll min-h-0 flex-1 overflow-y-auto px-2 pb-4">
            {conversations.length === 0 ? (
              <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
                <SquarePen size={24} className="text-erk-dim/50" />
                <NDotText className="text-[13px] font-semibold text-erk-dim">No conversations</NDotText>
                <p className="max-w-[220px] text-[12px] leading-snug text-erk-dim/70">
                  Create your first encrypted chat
                </p>
                <ErkButton size="sm" variant="ghost" onClick={onNewChat}>
                  New chat
                </ErkButton>
              </div>
            ) : visible.length === 0 ? (
              <div className="px-3 py-6 text-center">
                <span className="text-[12px] font-semibold text-erk-dim/60">No matches</span>
              </div>
            ) : (
              visible.map((c) => {
                const other = c.type === 'DIRECT' ? otherMember(c, meId) : undefined
                const isActive = activeId === c.id
                const name = c.type === 'DIRECT' ? (other?.displayName ?? 'Direct') : (c.name ?? 'Group')
                const accent = c.type === 'DIRECT' ? (other?.accent ?? '#D71921') : (me?.accent ?? '#D71921')
                const avatar = c.type === 'DIRECT' ? other?.avatar : null
                const convTyping = typing[c.id]
                const isTyping = !!convTyping && Object.keys(convTyping).length > 0
                const isVerified = c.type === 'DIRECT' && other ? !!verified[other.id] : false
                return (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => void openConversation(c.id)}
                    className={`relative flex w-full items-center gap-3 rounded-2xl px-3 py-2.5 text-left transition-all active:scale-[0.99] ${
                      isActive ? 'bg-erk-surface shadow-sm' : 'hover:bg-erk/8'
                    }`}
                  >
                    <div className="relative shrink-0">
                      <ErAvatar name={name} accent={accent} avatar={avatar} size={46} />
                      {c.type === 'DIRECT' && other ? (
                        presence[other.id] ? (
                          <span className="absolute -bottom-[1px] -right-[1px] h-3 w-3 rounded-full border-2 border-erk-bg bg-erk-red" aria-hidden />
                        ) : null
                      ) : null}
                    </div>

                    <div className="min-w-0 flex-1">
                      <div className="flex items-baseline gap-2">
                        <span
                          className={`min-w-0 flex-1 truncate text-[14px] ${
                            c.unread > 0 ? 'font-bold text-erk-bright' : 'font-semibold text-erk'
                          }`}
                        >
                          {name}
                        </span>
                        {c.lastMessage ? (
                          <span className="shrink-0 text-[10.5px] font-medium text-erk-dim">
                            {timeLabel(c.lastMessage.createdAt)}
                          </span>
                        ) : null}
                      </div>
                      <div className="mt-0.5 flex items-center gap-2">
                        <div className="h-[17px] min-w-0 flex-1 truncate text-[12.5px] leading-[17px] text-erk-dim">
                          {isTyping ? (
                            <span className="flex items-center gap-1.5">
                              <span className="typing-dot inline-block h-[4px] w-[4px] rounded-full bg-erk-red" />
                              <span className="typing-dot inline-block h-[4px] w-[4px] rounded-full bg-erk-red" />
                              <span className="typing-dot inline-block h-[4px] w-[4px] rounded-full bg-erk-red" />
                              <span className="text-[11.5px] font-semibold text-erk-red">typing…</span>
                            </span>
                          ) : (
                            <Preview conv={c} plaintext={threads[c.id]?.plaintext?.[c.lastMessage?.id ?? '']} />
                          )}
                        </div>
                        {c.unread > 0 ? (
                          <span className="flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-erk-red px-1.5 text-[11px] font-bold text-white">
                            {c.unread}
                          </span>
                        ) : null}
                        {isVerified ? <ErkBadge tone="white">✓</ErkBadge> : null}
                        {c.lastMessage?.ttlSeconds ? (
                          <span className="shrink-0 text-[10px] font-bold text-erk-red" title="Self-destruct timer">
                            TTL
                          </span>
                        ) : null}
                      </div>
                    </div>
                  </button>
                )
              })
            )}
          </div>
        </>
      )}

      {/* ── footer ── */}
      <div className="hairline-t flex shrink-0 items-center justify-between px-4 py-2">
        <span className="text-[10px] font-semibold text-erk-dim/70">E2EE · Olm/Megolm style</span>
        <button
          type="button"
          onClick={onOpenSettings}
          title="Settings"
          aria-label="Settings"
          className="flex h-8 w-8 items-center justify-center rounded-full text-erk-dim transition-colors hover:bg-erk/10 hover:text-erk"
        >
          <Settings2 size={15} />
        </button>
      </div>
    </div>
  )
}
