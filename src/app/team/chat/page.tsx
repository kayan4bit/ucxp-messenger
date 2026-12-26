'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Alert, Card, TeamShell, buttonGhost, buttonPrimary, inputClass } from '@/components/team/team-shell'
import { teamApi, TeamApiError } from '@/lib/team-api'
import {
  clearTeamCrypto,
  currentChannelKey,
  openFromChannel,
  recalledTeamPassword,
  rememberTeamPassword,
  resealPrivateKey,
  sealForChannel,
  unlockTeamWorkspace,
} from '@/lib/team-crypto-client'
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
  // ── change password (with E2EE key re-seal) ──
  const [curPw, setCurPw] = useState('')
  const [newPw, setNewPw] = useState('')
  const [pwBusy, setPwBusy] = useState(false)
  const [pwDone, setPwDone] = useState<string | null>(null)
  const bottomRef = useRef<HTMLDivElement | null>(null)
  const activeIdRef = useRef<string | null>(null)
  // ── END-TO-END ENCRYPTION ──
  // epoch 0 = legacy workspace (not yet bootstrapped); > 0 = every new
  // message is sealed under the channel key of that epoch.
  const [epoch, setEpoch] = useState(0)
  const [unlocked, setUnlocked] = useState(false)
  const [unlocking, setUnlocking] = useState(false)
  const [unlockPassword, setUnlockPassword] = useState('')
  const [unlockError, setUnlockError] = useState<string | null>(null)
  const [decrypted, setDecrypted] = useState<Record<string, string>>({})

  const doUnlock = useCallback(async (password: string) => {
    setUnlocking(true)
    setUnlockError(null)
    try {
      const state = await unlockTeamWorkspace(password)
      rememberTeamPassword(password)
      setEpoch(state.currentEpoch)
      setUnlocked(state.ready)
      if (!state.ready && state.currentEpoch > 0) {
        setUnlockError(
          'You do not hold the channel key for this workspace yet — your manager grants it from the console.',
        )
      } else {
        setDecrypted({}) // re-decrypt the thread with the fresh key
      }
    } catch (err) {
      clearTeamCrypto()
      setUnlocked(false)
      setUnlockError(
        err instanceof Error && /KEY/.test(err.message)
          ? err.message
          : 'Could not unlock the encrypted workspace — check your password.',
      )
    } finally {
      setUnlocking(false)
    }
  }, [])

  // After the session loads: unlock with the password handed over from
  // sign-in, or show the unlock prompt. Members without a channel key yet
  // (manager has not bootstrapped) can still read legacy history.
  useEffect(() => {
    if (!me) return
    const pw = recalledTeamPassword()
    if (pw) void doUnlock(pw)
    else {
      void teamApi
        .keys()
        .then((k) => setEpoch(k.currentEpoch))
        .catch(() => undefined)
    }
  }, [me, doUnlock])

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

  // Open every 'e2ee-v1' body we have a key for (once per message id).
  useEffect(() => {
    if (!team || !activeId || epoch === 0) return
    let alive = true
    void (async () => {
      for (const m of messages) {
        if (m.bodyFormat !== 'e2ee-v1' || !m.keyEpoch || decrypted[m.id] !== undefined) continue
        try {
          const text = await openFromChannel(team.id, m.conversationId, m.keyEpoch, m.body)
          if (alive) setDecrypted((prev) => (prev[m.id] === text ? prev : { ...prev, [m.id]: text }))
        } catch {
          if (alive) {
            setDecrypted((prev) =>
              prev[m.id] === undefined ? { ...prev, [m.id]: '[encrypted — key for this epoch not held]' } : prev,
            )
          }
        }
      }
    })()
    return () => {
      alive = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [messages, team, activeId, epoch, unlocked])

  const bodyOf = (m: TeamMessageDTO): string =>
    m.bodyFormat === 'e2ee-v1' ? (decrypted[m.id] ?? 'Decrypting…') : m.body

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
      // END-TO-END: seal under the channel key; the server only ever sees
      // "iv|ct". Legacy (epoch 0) workspaces send plaintext until the
      // manager bootstraps the first key.
      const sealed =
        epoch > 0 && currentChannelKey()
          ? await sealForChannel(team!.id, conversationId, epoch, text)
          : null
      if (epoch > 0 && !sealed) throw new Error('WORKSPACE KEY NOT UNLOCKED')
      const result = await teamApi.send(conversationId, {
        body: sealed ? sealed.body : text,
        bodyFormat: sealed ? 'e2ee-v1' : undefined,
        keyEpoch: sealed ? sealed.keyEpoch : undefined,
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
      setDraft(text)
      setThread((prev) => ({ id: prev.id, items: prev.items.filter((m) => m.id !== optimistic.id) }))
      setError(err instanceof TeamApiError ? err.message : err instanceof Error ? err.message : 'MESSAGE FAILED TO SEND')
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

  const changePassword = async (event: React.FormEvent) => {
    event.preventDefault()
    const current = curPw
    const next = newPw.trim()
    if (!current || next.length < 10) return
    setPwBusy(true)
    setError(null)
    setPwDone(null)
    try {
      // E2EE: re-seal the private key under the NEW password first — the
      // server refuses the rotation without it, so the key can never end up
      // sealed under a password nobody knows.
      const resealed = epoch > 0 ? await resealPrivateKey(next) : undefined
      await teamApi.changePassword({
        currentPassword: current,
        newPassword: next,
        ...(resealed ?? {}),
      })
      rememberTeamPassword(next)
      setCurPw('')
      setNewPw('')
      setPwDone('Password changed. Your encryption key is now sealed under the new one.')
    } catch (err) {
      setError(err instanceof TeamApiError ? err.message : err instanceof Error ? err.message : 'COULD NOT CHANGE THE PASSWORD')
    } finally {
      setPwBusy(false)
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
      <div
        className="grid min-h-dvh place-items-center"
        style={{ background: 'linear-gradient(180deg,#07070c 0%,#040407 100%)' }}
      >
        <div className="flex items-center gap-3">
          <span
            className="h-4 w-4 animate-spin rounded-full"
            style={{ border: '2px solid rgba(255,255,255,0.12)', borderTopColor: '#8f74ff' }}
          />
          <p className="text-[13px] font-semibold text-white/40">Loading team workspace…</p>
        </div>
      </div>
    )
  }

  if (!team || !me) {
    return (
      <div
        className="grid min-h-dvh place-items-center px-5"
        style={{ background: 'linear-gradient(180deg,#07070c 0%,#040407 100%)' }}
      >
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
              <p className="text-[12.5px] text-white/35">No channels yet.</p>
            ) : (
              <ul className="space-y-1">
                {conversations.map((conversation) => (
                  <li key={conversation.id}>
                    <button
                      type="button"
                      onClick={() => setActiveId(conversation.id)}
                      className={`flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-left text-[13px] font-semibold transition-all duration-200 ${
                        conversation.id === activeId
                          ? 'bg-white/[0.08] text-white ring-1 ring-white/[0.08] shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]'
                          : 'text-white/50 hover:bg-white/[0.04] hover:text-white/80'
                      }`}
                    >
                      <span className="truncate">#{conversation.name}</span>
                      {conversation.unread > 0 && conversation.id !== activeId && (
                        <span
                          className="rounded-full px-1.5 text-[10px] font-bold text-white"
                          style={{ background: '#8f74ff' }}
                        >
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

          <Card
            title="Your account"
            subtitle={
              me.mustChangePassword
                ? 'You are signing in with a manager-issued temporary password — change it now.'
                : 'Change your sign-in password. Your encryption key is re-sealed under the new one.'
            }
          >
            <form className="space-y-3" onSubmit={changePassword}>
              <input
                className={inputClass}
                type="password"
                value={curPw}
                onChange={(e) => setCurPw(e.target.value)}
                placeholder="Current password"
                autoComplete="current-password"
                required
                aria-label="Current password"
              />
              <input
                className={inputClass}
                type="password"
                value={newPw}
                onChange={(e) => setNewPw(e.target.value)}
                placeholder="New password (min 10 chars)"
                minLength={10}
                maxLength={128}
                autoComplete="new-password"
                required
                aria-label="New password"
              />
              <button type="submit" className={buttonGhost} disabled={pwBusy || !curPw || newPw.trim().length < 10}>
                {pwBusy ? 'Changing…' : 'Change password'}
              </button>
              {pwDone && <p className="text-[12px] font-semibold text-[#2fc98d]">{pwDone}</p>}
              {me.mustChangePassword && (
                <p className="text-[11.5px] text-[#ffcf5c]">
                  Until you change it, the temporary password also opens your encryption key.
                </p>
              )}
            </form>
          </Card>

          {me.role === 'MANAGER' && activeConversation && roster.length > 0 && (
            <Card title="Channel access" subtitle="Only you can change who is in a channel.">
              <ul className="max-h-56 space-y-1 overflow-y-auto">
                {roster
                  .filter((member) => member.status === 'ACTIVE' && member.id !== me.id)
                  .map((member) => (
                    <li key={member.id} className="flex items-center justify-between gap-2 text-[12.5px]">
                      <span className="truncate font-medium text-white/60">{member.handle}</span>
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
            (epoch > 0
              ? `End-to-end encrypted · channel key epoch ${epoch} · the server stores ciphertext only.`
              : 'Not yet end-to-end encrypted — the manager turns it on from the console (one click).')
          }
        >
          {error && <Alert tone="error">{error}</Alert>}
          {notice && <Alert tone="ok">{notice}</Alert>}

          {epoch > 0 && !unlocked && (
            <Card title="Unlock the encrypted workspace" subtitle="Your password opens your private key, which opens the channel key. Nothing is sent except a password check.">
              <form
                className="flex flex-wrap items-center gap-2"
                onSubmit={(event) => {
                  event.preventDefault()
                  void doUnlock(unlockPassword)
                }}
              >
                <input
                  className={`${inputClass} flex-1`}
                  type="password"
                  value={unlockPassword}
                  onChange={(event) => setUnlockPassword(event.target.value)}
                  placeholder="Your team password"
                  autoComplete="current-password"
                  required
                  aria-label="Team password"
                />
                <button type="submit" className={buttonPrimary} disabled={unlocking || unlockPassword.length === 0}>
                  {unlocking ? 'Unlocking…' : 'Unlock'}
                </button>
              </form>
              {unlockError && <Alert tone="error">{unlockError}</Alert>}
            </Card>
          )}

          {!activeId ? (
            <p className="mt-3 text-[13px] text-white/40">
              No channel selected.{' '}
              {me.role === 'MANAGER'
                ? 'Create one on the left.'
                : 'Ask your manager to add you to a channel.'}
            </p>
          ) : (
            <>
              <div className="mt-3 h-[42vh] space-y-2.5 overflow-y-auto rounded-2xl bg-white/[0.02] p-3 ring-1 ring-white/[0.05]">
                {messages.length === 0 ? (
                  <p className="text-[12.5px] text-white/30">No messages yet — say hello.</p>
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
                          className={`max-w-[78%] rounded-[18px] px-3.5 py-2.5 text-[13px] leading-relaxed ${
                            mine
                              ? 'text-white [background:linear-gradient(180deg,#9a80ff_0%,#6d4aff_100%)] [box-shadow:0_8px_22px_-10px_rgba(143,116,255,0.55),inset_0_1px_0_rgba(255,255,255,0.2)]'
                              : 'bg-white/[0.05] text-white/90 ring-1 ring-white/[0.06]'
                          } ${pending ? 'opacity-60' : ''}`}
                        >
                          {!mine && (
                            <p className="mb-0.5 text-[10.5px] font-bold uppercase tracking-[0.1em] text-[#c9bcff]">
                              {message.senderName}
                            </p>
                          )}
                          {replyTarget && (
                            <p
                              className={`mb-1 truncate border-l-2 pl-2 text-[11px] ${
                                mine ? 'border-white/40 text-white/75' : 'border-[#8f74ff]/60 text-white/45'
                              }`}
                            >
                              {replyTarget.senderName}: {bodyOf(replyTarget)}
                            </p>
                          )}
                          <p className="whitespace-pre-wrap break-words">{bodyOf(message)}</p>
                          <div
                            className={`mt-1 flex items-center gap-2 text-[10px] ${
                              mine ? 'text-white/65' : 'text-white/30'
                            }`}
                          >
                            <span>{new Date(message.createdAt).toLocaleTimeString()}</span>
                            {message.bodyFormat === 'e2ee-v1' && <span title="End-to-end encrypted">🔒 E2EE</span>}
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
                  <div className="flex items-center justify-between gap-2 rounded-xl bg-[#8f74ff]/10 px-3 py-1.5 text-[11.5px] font-medium text-[#c9bcff] ring-1 ring-[#8f74ff]/20">
                    <span className="truncate">
                      Replying to {replyTo.senderName}: {bodyOf(replyTo)}
                    </span>
                    <button type="button" className="font-semibold underline" onClick={() => setReplyTo(null)}>
                      cancel
                    </button>
                  </div>
                )}
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    className="rounded-xl border border-white/[0.08] bg-white/[0.03] px-2.5 py-2 text-[12px] font-medium text-white/70 outline-none transition focus:border-[#8f74ff]/60"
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
                    disabled={sending || draft.trim().length === 0 || (epoch > 0 && !unlocked)}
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
