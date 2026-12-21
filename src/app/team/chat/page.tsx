'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Alert, Card, TeamShell, buttonGhost, buttonPrimary, inputClass } from '@/components/team/team-shell'
import { teamApi, TeamApiError } from '@/lib/team-api'
import type {
  TeamConversationSummaryDTO,
  TeamDTO,
  TeamMemberDTO,
  TeamMessageDTO,
} from '@/lib/team-contracts'

const TTL_OPTIONS: Array<{ label: string; value: string }> = [
  { label: 'No self-destruct', value: 'off' },
  { label: '30 seconds', value: '30' },
  { label: '5 minutes', value: '300' },
  { label: '1 hour', value: '3600' },
  { label: '24 hours', value: '86400' },
]

const POLL_MS = 5000
const NO_MESSAGES: TeamMessageDTO[] = []

export default function TeamChatPage() {
  const router = useRouter()
  const [team, setTeam] = useState<TeamDTO | null>(null)
  const [me, setMe] = useState<TeamMemberDTO | null>(null)
  const [conversations, setConversations] = useState<TeamConversationSummaryDTO[]>([])
  const [activeId, setActiveId] = useState<string | null>(null)
  // Messages are stored WITH the channel they belong to. Switching channel
  // therefore renders an empty thread instead of the previous channel's
  // messages, with no state reset needed inside an effect.
  const [thread, setThread] = useState<{ id: string | null; items: TeamMessageDTO[] }>({
    id: null,
    items: NO_MESSAGES,
  })
  const [roster, setRoster] = useState<TeamMemberDTO[]>([])
  const [draft, setDraft] = useState('')
  const [ttl, setTtl] = useState<string>('off')
  const [replyTo, setReplyTo] = useState<TeamMessageDTO | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [sending, setSending] = useState(false)
  const [newChannel, setNewChannel] = useState('')
  const bottomRef = useRef<HTMLDivElement | null>(null)
  const activeIdRef = useRef<string | null>(null)

  useEffect(() => {
    activeIdRef.current = activeId
  }, [activeId])

  useEffect(() => {
    let alive = true
    void (async () => {
      try {
        const session = await teamApi.me()
        if (!alive) return
        setTeam(session.team)
        setMe(session.member)
        if (session.member.role === 'MANAGER') {
          const rosterResult = await teamApi.members()
          if (alive) setRoster(rosterResult.members)
        }
        const list = await teamApi.conversations()
        if (!alive) return
        setConversations(list.conversations)
        setActiveId((current) => current ?? list.conversations[0]?.id ?? null)
      } catch (err) {
        if (err instanceof TeamApiError && err.status === 401) {
          router.replace('/team/signin')
          return
        }
        if (alive) setError(err instanceof TeamApiError ? err.message : 'COULD NOT LOAD TEAM CHAT')
      } finally {
        if (alive) setLoading(false)
      }
    })()
    return () => {
      alive = false
    }
  }, [router])

  const loadMessages = useCallback(async (conversationId: string, quiet = false) => {
    try {
      const result = await teamApi.messages(conversationId)
      // A response for a channel the user already left must never land.
      if (activeIdRef.current !== conversationId) return
      setThread((prev) => {
        const confirmed = new Set(result.messages.map((m) => m.id))
        const pending = (prev.id === conversationId ? prev.items : []).filter(
          (m) => m.id.startsWith('pending:') && !confirmed.has(m.id),
        )
        return { id: conversationId, items: [...result.messages, ...pending] }
      })
      if (!quiet) setError(null)
    } catch (err) {
      if (quiet) return
      setError(err instanceof TeamApiError ? err.message : 'COULD NOT LOAD MESSAGES')
    }
  }, [])

  useEffect(() => {
    if (!activeId) return
    void (async () => {
      await Promise.resolve()
      setReplyTo(null)
      await loadMessages(activeId)
    })()
    void teamApi.markRead(activeId).catch(() => undefined)
    // One interval per channel; disposed on switch and on unmount, so
    // listeners can never stack up or duplicate deliveries.
    const timer = window.setInterval(() => {
      void loadMessages(activeId, true)
    }, POLL_MS)
    return () => window.clearInterval(timer)
  }, [activeId, loadMessages])

  const messages = thread.id === activeId ? thread.items : NO_MESSAGES

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ block: 'end' })
  }, [messages.length])

  const activeConversation = useMemo(
    () => conversations.find((conversation) => conversation.id === activeId) ?? null,
    [conversations, activeId],
  )

  const send = async () => {
    const text = draft.trim()
    if (!text || !activeId || !me) return
    const conversationId = activeId
    const ttlSeconds = ttl === 'off' ? null : Number(ttl)
    const optimistic: TeamMessageDTO = {
      id: `pending:${Date.now()}`,
      conversationId,
      senderId: me.id,
      senderName: me.displayName,
      senderHandle: me.handle,
      kind: 'TEXT',
      body: text,
      replyToId: replyTo?.id ?? null,
      ttlSeconds,
      expiresAt: null,
      createdAt: new Date().toISOString(),
    }
    setDraft('')
    setReplyTo(null)
    setSending(true)
    setThread((prev) => ({
      id: conversationId,
      items: prev.id === conversationId ? [...prev.items, optimistic] : [optimistic],
    }))
    try {
      const result = await teamApi.send(conversationId, {
        body: text,
        ttlSeconds,
        replyToId: optimistic.replyToId,
      })
      setThread((prev) => ({
        id: prev.id,
        items: prev.items.map((m) => (m.id === optimistic.id ? result.message : m)),
      }))
      setConversations((prev) =>
        prev.map((conversation) =>
          conversation.id === conversationId
            ? { ...conversation, updatedAt: result.message.createdAt }
            : conversation,
        ),
      )
    } catch (err) {
      setThread((prev) => ({ id: prev.id, items: prev.items.filter((m) => m.id !== optimistic.id) }))
      setError(err instanceof TeamApiError ? err.message : 'MESSAGE FAILED TO SEND')
    } finally {
      setSending(false)
    }
  }

  const removeMessage = async (message: TeamMessageDTO) => {
    if (!activeId) return
    try {
      await teamApi.deleteMessage(activeId, message.id)
      setThread((prev) => ({ id: prev.id, items: prev.items.filter((m) => m.id !== message.id) }))
    } catch (err) {
      setError(err instanceof TeamApiError ? err.message : 'COULD NOT DELETE THE MESSAGE')
    }
  }

  const createChannel = async (event: React.FormEvent) => {
    event.preventDefault()
    const name = newChannel.trim()
    if (!name) return
    try {
      const result = await teamApi.createConversation({ name })
      setNewChannel('')
      const list = await teamApi.conversations()
      setConversations(list.conversations)
      setActiveId(result.conversation.id)
      setNotice(`Channel #${name} created.`)
    } catch (err) {
      setError(err instanceof TeamApiError ? err.message : 'COULD NOT CREATE THE CHANNEL')
    }
  }

  const addMemberToChannel = async (memberId: string) => {
    if (!activeId) return
    try {
      await teamApi.addToChannel(activeId, memberId)
      setNotice('Member added to this channel.')
    } catch (err) {
      setError(err instanceof TeamApiError ? err.message : 'COULD NOT ADD THE MEMBER')
    }
  }

  if (loading) {
    return (
      <div className="grid min-h-dvh place-items-center bg-[#0b1020]">
        <p className="text-[13px] font-bold text-[#98a3bd]">Loading team workspace…</p>
      </div>
    )
  }

  if (!team || !me) {
    return (
      <div className="grid min-h-dvh place-items-center bg-[#0b1020] px-5">
        <div className="w-full max-w-sm space-y-3">
          {error && <Alert tone="error">{error}</Alert>}
          <Link href="/team/signin" className={buttonPrimary}>
            Go to team sign-in
          </Link>
        </div>
      </div>
    )
  }

  return (
    <TeamShell team={team} member={me} active="chat">
      <div className="grid gap-4 lg:grid-cols-[280px_1fr]">
        <div className="space-y-3">
          <Card title="Channels" subtitle={`${team.name} · ${team.slug}`}>
            {conversations.length === 0 ? (
              <p className="text-[12.5px] text-[#6f7a95]">No channels yet.</p>
            ) : (
              <ul className="space-y-1">
                {conversations.map((conversation) => (
                  <li key={conversation.id}>
                    <button
                      type="button"
                      onClick={() => setActiveId(conversation.id)}
                      className={`flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-left text-[13px] font-bold transition ${
                        conversation.id === activeId
                          ? 'bg-[#8b6cff] text-white'
                          : 'text-[#a6b0c9] hover:bg-black/5'
                      }`}
                    >
                      <span className="truncate">#{conversation.name}</span>
                      {conversation.unread > 0 && conversation.id !== activeId && (
                        <span className="rounded-full bg-[#8b6cff] px-1.5 text-[10px] font-black text-white">
                          {conversation.unread}
                        </span>
                      )}
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {(me.role === 'MANAGER' || team.allowMemberChannelCreate) && (
              <form onSubmit={createChannel} className="mt-3 flex gap-2">
                <input
                  className={inputClass}
                  value={newChannel}
                  onChange={(event) => setNewChannel(event.target.value)}
                  placeholder="new-channel"
                  maxLength={48}
                  aria-label="New channel name"
                />
                <button type="submit" className={buttonGhost}>
                  Add
                </button>
              </form>
            )}
          </Card>

          {me.role === 'MANAGER' && activeConversation && roster.length > 0 && (
            <Card title="Channel access" subtitle="Only you can change who is in a channel.">
              <ul className="max-h-56 space-y-1 overflow-y-auto">
                {roster
                  .filter((member) => member.status === 'ACTIVE' && member.id !== me.id)
                  .map((member) => (
                    <li key={member.id} className="flex items-center justify-between gap-2 text-[12.5px]">
                      <span className="truncate font-semibold text-[#a6b0c9]">{member.handle}</span>
                      <button
                        type="button"
                        className={buttonGhost}
                        onClick={() => void addMemberToChannel(member.id)}
                      >
                        Add
                      </button>
                    </li>
                  ))}
              </ul>
            </Card>
          )}
        </div>

        <Card
          title={activeConversation ? `#${activeConversation.name}` : 'Team chat'}
          subtitle={
            activeConversation?.topic ??
            'Team messages are encrypted in transit and sealed at rest; they are not end-to-end encrypted.'
          }
        >
          {error && <Alert tone="error">{error}</Alert>}
          {notice && <Alert tone="ok">{notice}</Alert>}

          {!activeId ? (
            <p className="mt-3 text-[13px] text-[#6f7a95]">
              No channel selected.{' '}
              {me.role === 'MANAGER'
                ? 'Create one on the left.'
                : 'Ask your manager to add you to a channel.'}
            </p>
          ) : (
            <>
              <div className="mt-3 h-[42vh] space-y-2.5 overflow-y-auto rounded-xl bg-[#0f1524] p-3 ring-1 ring-black/5">
                {messages.length === 0 ? (
                  <p className="text-[12.5px] text-[#6f7a95]">No messages yet — say hello.</p>
                ) : (
                  messages.map((message) => {
                    const mine = message.senderId === me.id
                    const pending = message.id.startsWith('pending:')
                    const replyTarget = message.replyToId
                      ? messages.find((candidate) => candidate.id === message.replyToId)
                      : null
                    return (
                      <div key={message.id} className={`flex ${mine ? 'justify-end' : 'justify-start'}`}>
                        <div
                          className={`max-w-[78%] rounded-2xl px-3 py-2 text-[13px] shadow-sm ${
                            mine ? 'bg-[#8b6cff] text-white' : 'bg-[#0f1524] text-[#eef1fb]'
                          } ${pending ? 'opacity-70' : ''}`}
                        >
                          {!mine && (
                            <p className="mb-0.5 text-[10.5px] font-black uppercase tracking-[0.08em] text-[#b3a2ff]">
                              {message.senderName}
                            </p>
                          )}
                          {replyTarget && (
                            <p
                              className={`mb-1 truncate border-l-2 pl-2 text-[11px] ${
                                mine ? 'border-white/50 text-white/80' : 'border-[#0078fc] text-[#98a3bd]'
                              }`}
                            >
                              {replyTarget.senderName}: {replyTarget.body}
                            </p>
                          )}
                          <p className="whitespace-pre-wrap break-words">{message.body}</p>
                          <div
                            className={`mt-1 flex items-center gap-2 text-[10px] ${
                              mine ? 'text-white/70' : 'text-[#6f7a95]'
                            }`}
                          >
                            <span>{new Date(message.createdAt).toLocaleTimeString()}</span>
                            {message.ttlSeconds ? <span>· burns in {message.ttlSeconds}s</span> : null}
                            <button
                              type="button"
                              className="font-bold underline"
                              onClick={() => setReplyTo(message)}
                            >
                              reply
                            </button>
                            {(mine || me.role === 'MANAGER') && !pending && (
                              <button
                                type="button"
                                className="font-bold underline"
                                onClick={() => void removeMessage(message)}
                              >
                                delete
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    )
                  })
                )}
                <div ref={bottomRef} />
              </div>

              <div className="mt-3 space-y-2">
                {replyTo && (
                  <div className="flex items-center justify-between gap-2 rounded-lg bg-[#8b6cff]/8 px-3 py-1.5 text-[11.5px] font-semibold text-[#0060c8]">
                    <span className="truncate">
                      Replying to {replyTo.senderName}: {replyTo.body}
                    </span>
                    <button type="button" className="font-bold underline" onClick={() => setReplyTo(null)}>
                      cancel
                    </button>
                  </div>
                )}
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    className="rounded-xl border border-black/10 bg-[#0f1524] px-2.5 py-2 text-[12px] font-bold text-[#a6b0c9]"
                    value={ttl}
                    onChange={(event) => setTtl(event.target.value)}
                    aria-label="Self-destruct timer"
                  >
                    {TTL_OPTIONS.map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                  <input
                    className={`${inputClass} flex-1`}
                    value={draft}
                    onChange={(event) => setDraft(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' && !event.shiftKey) {
                        event.preventDefault()
                        void send()
                      }
                    }}
                    placeholder={`Message #${activeConversation?.name ?? ''}`}
                    maxLength={8000}
                    aria-label="Message"
                  />
                  <button
                    type="button"
                    className={buttonPrimary}
                    disabled={sending || draft.trim().length === 0}
                    onClick={() => void send()}
                  >
                    {sending ? 'Sending…' : 'Send'}
                  </button>
                </div>
              </div>
            </>
          )}
        </Card>
      </div>
    </TeamShell>
  )
}
