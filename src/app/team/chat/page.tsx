'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Download, Phone, Search, Video } from 'lucide-react'
import { Alert, Card, TeamShell, buttonGhost, buttonPrimary, inputClass } from '@/components/team/team-shell'
import { teamApi, TeamApiError } from '@/lib/team-api'
import { useI18n } from '@/lib/i18n'
import { registerSW } from '@/lib/pwa'
import { ensureTeamPushSubscription, listenForNotifyOpen } from '@/lib/notify'
import {
  onTeamRealtimeEvent,
  teamDisplayNameFor,
  teamRtMessage,
  teamRtTyping,
  useTeamCall,
} from '@/lib/team-calls'
import TeamCallOverlay from '@/components/team/team-call'
import {
  clearTeamCrypto,
  currentChannelKey,
  forgetTeamPassword,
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
  TeamTypingDTO,
} from '@/lib/team-contracts'

const TTL_OPTIONS: Array<{ label: string; value: string }> = [
  // labels are i18n keys (team.ttl*) — the select renders t(label).
  { label: 'team.ttlOff', value: 'off' },
  { label: 'team.ttl30s', value: '30' },
  { label: 'team.ttl5m', value: '300' },
  { label: 'team.ttl1h', value: '3600' },
  { label: 'team.ttl24h', value: '86400' },
]

const POLL_MS = 5000
// The module has no websocket: composing fires a tiny HTTP beacon at most
// once per 2.5s, and the poll publishes beacons younger than 5s.
const TYPING_BEACON_MS = 2500
const NO_MESSAGES: TeamMessageDTO[] = []

export default function TeamChatPage() {
  const router = useRouter()
  const { t } = useI18n()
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
  // ── CHANNEL MANAGEMENT (manager) — rename / archive / delete ──
  const [manageOpen, setManageOpen] = useState(false)
  const [renameValue, setRenameValue] = useState('')
  const [channelBusy, setChannelBusy] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  // ── presence + in-channel search ──
  const [typing, setTyping] = useState<TeamTypingDTO[]>([])
  /** Socket-driven typing overlay: memberId → expiry (ms). Instant signals
   *  from online teammates; expires after 4s without a refresh. */
  const [typingOverlay, setTypingOverlay] = useState<Record<string, number>>({})
  const [search, setSearch] = useState('')
  const lastTypingBeaconRef = useRef(0)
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
  const epochRef = useRef(0)
  // ── TEAM CALLS (WebRTC via the shared relay + HMAC relay token) ──
  const teamCallPhase = useTeamCall((s) => s.phase)
  const teamCallBusy = teamCallPhase !== 'idle'
  const teamCallError = useTeamCall((s) => s.error)
  const startTeamCall = useTeamCall((s) => s.startCall)

  const doUnlock = useCallback(async (password: string) => {
    setUnlocking(true)
    setUnlockError(null)
    try {
      const state = await unlockTeamWorkspace(password)
      void rememberTeamPassword(password)
      epochRef.current = state.currentEpoch
      setEpoch(state.currentEpoch)
      setUnlocked(state.ready)
      if (!state.ready && state.currentEpoch > 0) {
        setUnlockError(t('team.noChannelKeyYet'))
      } else {
        setDecrypted({}) // re-decrypt the thread with the fresh key
      }
    } catch (err) {
      clearTeamCrypto()
      setUnlocked(false)
      setUnlockError(
        err instanceof Error && /KEY/.test(err.message)
          ? err.message
          : t('team.unlockFailed'),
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
    let alive = true
    void (async () => {
      const pw = await recalledTeamPassword()
      if (!alive) return
      if (pw) void doUnlock(pw)
      else {
        void teamApi
          .keys()
          .then((k) => setEpoch(k.currentEpoch))
          .catch(() => undefined)
      }
    })()
    return () => {
      alive = false
    }
  }, [me, doUnlock])

  useEffect(() => {
    activeIdRef.current = activeId
  }, [activeId])

  // ── WEB PUSH (lock-screen / closed-tab notifications) ──
  // SW registration at mount + a ONE-TIME first-gesture flow: every
  // engine only honors the permission prompt from a real user gesture,
  // so the ask (and the subscribe that follows it) piggybacks on the
  // first pointer/key event. Best-effort — failures degrade to the
  // in-app banners and sounds, never to an error.
  useEffect(() => {
    registerSW()
    const onGesture = () => {
      void (async () => {
        try {
          if (typeof Notification !== 'undefined' && typeof Notification.requestPermission === 'function') {
            await Notification.requestPermission()
          }
        } catch {
          /* prompt unavailable — degrade silently */
        }
        await ensureTeamPushSubscription()
      })()
    }
    window.addEventListener('pointerdown', onGesture, { once: true })
    window.addEventListener('keydown', onGesture, { once: true })
    return () => {
      window.removeEventListener('pointerdown', onGesture)
      window.removeEventListener('keydown', onGesture)
    }
  }, [])

  // Notification tap routing (SW postMessage 'ucxp:notify-open' → open
  // that team channel). Only channels this member actually belongs to are
  // selectable; unknown ids (personal-universe taps) are ignored.
  useEffect(() => {
    const off = listenForNotifyOpen((conversationId) => {
      if (!conversationId) return
      if (!conversations.some((c) => c.id === conversationId)) return
      setActiveId(conversationId)
    })
    return off
  }, [conversations])

  // Keep the team-call engine's channel-name map fresh for the device-local
  // call log titles (initial load + the periodic 4th-tick list refresh).
  useEffect(() => {
    useTeamCall.getState().setChannelNames(
      conversations.map((c) => ({ id: c.id, name: c.name })),
    )
  }, [conversations])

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

        // Push deep link `?conv=<id>` (notification tap opened this page):
        // consume it once the channel list resolves — select the target
        // when it exists, then strip the param so reloads stay clean.
        let deepTarget: string | null = null
        try {
          deepTarget = new URLSearchParams(window.location.search).get('conv')
        } catch {
          deepTarget = null
        }
        if (deepTarget && list.conversations.some((c) => c.id === deepTarget)) {
          setActiveId(deepTarget)
          try {
            const url = new URL(window.location.href)
            url.searchParams.delete('conv')
            window.history.replaceState(null, '', url.pathname + url.search)
          } catch {
            /* URL unavailable — the channel still opens */
          }
        } else {
          setActiveId((current) => current ?? list.conversations[0]?.id ?? null)
        }

        // TEAM CALLS boot: HMAC relay token (cookie → token exchange) + the
        // member directory for ring/overlay display names. Best-effort: a
        // failure here only disables calling, never the chat itself.
        void (async () => {
          try {
            const relay = await teamApi.relayToken()
            if (!alive) return
            useTeamCall.getState().init({
              relayToken: relay.token,
              selfId: session.member.id,
              selfName: session.member.displayName,
            })
            const dir = await teamApi.directory()
            if (alive) useTeamCall.getState().setDirectory(dir.members)
          } catch {
            /* calling unavailable — chat still works */
          }
        })()
      } catch (err) {
        if (err instanceof TeamApiError && err.status === 401) {
          router.replace('/team/signin')
          return
        }
        if (alive) setError(err instanceof TeamApiError ? err.message : t('team.loadChatFailed'))
      } finally {
        if (alive) setLoading(false)
      }
    })()
    return () => {
      alive = false
    }
  }, [router])

  const loadMessages = useCallback(
    async (conversationId: string, quiet = false) => {
    try {
      const result = await teamApi.messages(conversationId)
      // A response for a channel the user already left must never land.
      if (activeIdRef.current !== conversationId) return
      setTyping(result.typing ?? [])
      setThread((prev) => {
        const confirmed = new Set(result.messages.map((m) => m.id))
        const pending = (prev.id === conversationId ? prev.items : []).filter(
          (m) => m.id.startsWith('pending:') && !confirmed.has(m.id),
        )
        return { id: conversationId, items: [...result.messages, ...pending] }
      })
      // Rotation notice: if the manager rotated the key while this tab was
      // open, our epoch is stale — messages we send from here would be
      // unreadable to everyone who joined after the rotation. Re-unlock
      // (re-opens the new wrap) and wipe the decrypt cache so the thread
      // re-renders under the new epoch.
      if (typeof result.currentEpoch === 'number' && result.currentEpoch !== epochRef.current) {
        epochRef.current = result.currentEpoch
        setEpoch(result.currentEpoch)
        setUnlocked(false)
        setDecrypted({})
        const pw = await recalledTeamPassword()
        if (pw) void doUnlock(pw)
      }
      if (!quiet) setError(null)
    } catch (err) {
      // A dead session is terminal: bouncing to sign-in beats silently
      // polling forever with the raw 401 only appearing on the next Send.
      if (err instanceof TeamApiError && err.status === 401) {
        forgetTeamPassword()
        clearTeamCrypto()
        router.replace('/team/signin')
        return
      }
      if (quiet) return
      setError(err instanceof TeamApiError ? err.message : t('team.loadMessagesFailed'))
    }
  },
  [router, doUnlock],
  )

  useEffect(() => {
    if (!activeId) return
    void (async () => {
      await Promise.resolve()
      setReplyTo(null)
      setNotice(null) // a stale "channel created" pill must not follow the user
      setTyping([]) // … and neither may the previous channel's typers
      setSearch('') // the search is scoped to one channel
      lastTypingBeaconRef.current = 0
      await loadMessages(activeId)
    })()
    void teamApi.markRead(activeId).catch(() => undefined)
    // One interval per channel; disposed on switch and on unmount, so
    // listeners can never stack up or duplicate deliveries. Every 4th tick
    // the conversation list also refreshes — otherwise unread badges and
    // channel order go stale until a full reload.
    let tick = 0
    const timer = window.setInterval(() => {
      void loadMessages(activeId, true)
      if (++tick % 4 === 0) {
        void teamApi
          .conversations()
          .then((list) => setConversations(list.conversations))
          .catch(() => undefined)
      }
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
              prev[m.id] === undefined ? { ...prev, [m.id]: t('team.encryptedNoKey') } : prev,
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
    m.bodyFormat === 'e2ee-v1' ? (decrypted[m.id] ?? t('team.decrypting')) : m.body

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ block: 'end' })
  }, [messages.length])

  const activeConversation = useMemo(
    () => conversations.find((conversation) => conversation.id === activeId) ?? null,
    [conversations, activeId],
  )

  // Typing beacon — leading-edge throttle: the first keystroke fires at
  // once, anything within the next 2.5s is swallowed, fire-and-forget so a
  // dead network never blocks the composer. The socket event reaches
  // online peers instantly; the HTTP beacon keeps the server-side list
  // fresh for pollers without a live socket.
  const signalTyping = useCallback(() => {
    if (!activeId) return
    const now = Date.now()
    if (now - lastTypingBeaconRef.current < TYPING_BEACON_MS) return
    lastTypingBeaconRef.current = now
    teamRtTyping(activeId, true)
    void teamApi.typing(activeId).catch(() => undefined)
  }, [activeId])

  // ── REALTIME FAN-IN (socket events via the team relay) ──
  // Instant delivery: a teammate's send reaches this tab in milliseconds
  // instead of the next 5s poll tick. The thread refresh only fires for
  // the OPEN channel; the conversation list (unread badges, order)
  // refreshes for messages in any channel.
  useEffect(() => {
    onTeamRealtimeEvent({
      onMessageNew: (d) => {
        if (d.conversationId === activeIdRef.current) {
          void loadMessages(d.conversationId, true)
        }
        void teamApi
          .conversations()
          .then((list) => setConversations(list.conversations))
          .catch(() => undefined)
      },
      onTyping: (d) => {
        if (d.conversationId !== activeIdRef.current) return
        if (d.isTyping) {
          setTypingOverlay((prev) => ({ ...prev, [d.userId]: Date.now() + 4000 }))
        } else {
          setTypingOverlay((prev) => {
            if (!(d.userId in prev)) return prev
            const next = { ...prev }
            delete next[d.userId]
            return next
          })
        }
      },
    })
    return () => onTeamRealtimeEvent({})
  }, [loadMessages])

  // Socket typing overlay expiry — entries vanish 4s after the last
  // signal; the 5s poll then re-publishes the server view (beacon TTL 5s)
  // so the two sources converge without flicker.
  useEffect(() => {
    const timer = window.setInterval(() => {
      setTypingOverlay((prev) => {
        const now = Date.now()
        const next: Record<string, number> = {}
        let changed = false
        for (const [id, exp] of Object.entries(prev)) {
          if (exp > now) next[id] = exp
          else changed = true
        }
        return changed ? next : prev
      })
    }, 1500)
    return () => window.clearInterval(timer)
  }, [])

  // Merged typing view: server beacons + live socket overlay (self excluded).
  const liveTyping = useMemo(() => {
    const now = Date.now()
    const byId = new Map<string, TeamTypingDTO>()
    for (const t of typing) {
      if (t.memberId !== me?.id) byId.set(t.memberId, t)
    }
    for (const [memberId, exp] of Object.entries(typingOverlay)) {
      if (exp <= now || memberId === me?.id) continue
      if (!byId.has(memberId)) {
        byId.set(memberId, {
          memberId,
          displayName: teamDisplayNameFor(memberId) ?? 'Teammate',
        })
      }
    }
    return [...byId.values()]
  }, [typing, typingOverlay, me])

  // In-channel search — DERIVED over `messages` (never a copied list), so
  // the 5s poll simply re-derives it and the two can never fight: the filter
  // is a pure function of the live thread and the decrypted bodies.
  const searchQuery = search.trim().toLowerCase()
  const visibleMessages = useMemo(() => {
    if (!searchQuery) return messages
    return messages.filter(
      (m) =>
        m.senderName.toLowerCase().includes(searchQuery) ||
        bodyOf(m).toLowerCase().includes(searchQuery),
    )
    // bodyOf reads the decrypt cache; re-derive when it changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [messages, searchQuery, decrypted])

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
      // RELAY FAN-OUT — push the sealed envelope to online channel peers
      // so their thread + unread badges refresh instantly (no 5s wait).
      teamRtMessage(conversationId, result.message)
      setConversations((prev) =>
        prev.map((conversation) =>
          conversation.id === conversationId
            ? { ...conversation, updatedAt: result.message.createdAt }
            : conversation,
        ),
      )
    } catch (err) {
      if (err instanceof TeamApiError && err.status === 401) {
        forgetTeamPassword()
        clearTeamCrypto()
        router.replace('/team/signin')
        return
      }
      setDraft(text)
      setThread((prev) => ({ id: prev.id, items: prev.items.filter((m) => m.id !== optimistic.id) }))
      setError(err instanceof TeamApiError ? err.message : err instanceof Error ? err.message : t('team.sendFailed'))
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
      setError(err instanceof TeamApiError ? err.message : t('team.deleteMessageFailed'))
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
      void rememberTeamPassword(next)
      setCurPw('')
      setNewPw('')
      setPwDone(t('team.passwordChangedKeyResealed'))
    } catch (err) {
      setError(err instanceof TeamApiError ? err.message : err instanceof Error ? err.message : t('team.changePasswordFailed'))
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
      setNotice(t('team.channelCreated', { name }))
    } catch (err) {
      setError(err instanceof TeamApiError ? err.message : t('team.createChannelFailed'))
    }
  }

  const addMemberToChannel = async (memberId: string) => {
    if (!activeId) return
    try {
      await teamApi.addToChannel(activeId, memberId)
      setNotice(t('team.memberAdded'))
    } catch (err) {
      setError(err instanceof TeamApiError ? err.message : t('team.addMemberFailed'))
    }
  }

  // ── CHANNEL MANAGEMENT (manager) — rename / archive / delete ──
  // Every mutation refreshes the channel list from the API and keeps the
  // selection stable; deleting the ACTIVE channel falls back to the first
  // remaining channel (or none).
  const refreshChannels = useCallback(async () => {
    const list = await teamApi.conversations()
    setConversations(list.conversations)
    return list.conversations
  }, [])

  const renameChannel = async () => {
    if (!activeId || !activeConversation) return
    const name = renameValue.trim()
    if (!name || name === activeConversation.name) return
    setChannelBusy(true)
    setError(null)
    try {
      await teamApi.updateConversation(activeId, { name })
      await refreshChannels()
      setNotice(t('team.channelRenamed', { name }))
      setRenameValue('')
    } catch (err) {
      setError(err instanceof TeamApiError ? err.message : t('team.channelUpdateFailed'))
    } finally {
      setChannelBusy(false)
    }
  }

  const toggleArchiveChannel = async () => {
    if (!activeId || !activeConversation) return
    setChannelBusy(true)
    setError(null)
    try {
      await teamApi.updateConversation(activeId, { archived: !activeConversation.archived })
      await refreshChannels()
      setNotice(
        activeConversation.archived ? t('team.channelUnarchived') : t('team.channelArchived'),
      )
    } catch (err) {
      setError(err instanceof TeamApiError ? err.message : t('team.channelUpdateFailed'))
    } finally {
      setChannelBusy(false)
    }
  }

  const deleteChannel = async () => {
    if (!activeId) return
    setChannelBusy(true)
    setError(null)
    try {
      await teamApi.deleteConversation(activeId)
      const remaining = await refreshChannels()
      setActiveId(remaining[0]?.id ?? null)
      setNotice(t('team.channelDeleted'))
      setManageOpen(false)
      setConfirmDelete(false)
    } catch (err) {
      setError(err instanceof TeamApiError ? err.message : t('team.channelDeleteFailed'))
    } finally {
      setChannelBusy(false)
    }
  }

  // Export — a .txt of the DECRYPTED thread built on this device only:
  // header block (team, channel, exported date, count), then one
  // `[time] sender: body` line per message. Bodies never opened here stay
  // '[encrypted]'; nothing is uploaded, and the blob URL dies after 30s.
  const exportTranscript = () => {
    if (!team || !me || !activeConversation) return
    const lines: string[] = [
      t('team.exportHeader'),
      t('team.exportTeam', { name: team.name, slug: team.slug }),
      t('team.exportChannel', { name: activeConversation.name }),
      t('team.exportedAt', { time: new Date().toLocaleString() }),
      t('team.exportMessages', { n: messages.length }),
      '',
      '──────────────────────────────────────────────────────',
    ]
    for (const m of messages) {
      const text = m.bodyFormat === 'e2ee-v1' ? (decrypted[m.id] ?? t('team.exportEncrypted')) : m.body
      lines.push(`[${new Date(m.createdAt).toLocaleString()}] ${m.senderName}: ${text}`)
    }
    const blob = new Blob([lines.join('\n')], { type: 'text/plain;charset=utf-8' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = `ucxp-team-${team.slug}-${activeConversation.name
      .replace(/[^a-z0-9]+/gi, '-')
      .toLowerCase()}-${Date.now()}.txt`
    document.body.appendChild(a)
    a.click()
    a.remove()
    setTimeout(() => URL.revokeObjectURL(a.href), 30_000)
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
          <p className="text-[13px] font-semibold text-white/40">{t('team.loadingChat')}</p>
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
            {t('team.goToSignin')}
          </Link>
        </div>
      </div>
    )
  }

  return (
    <TeamShell team={team} member={me} active="chat">
      {/* TEAM CALLS — fullscreen overlay (ring / live) above the chat */}
      <TeamCallOverlay />
      {teamCallError && teamCallPhase === 'idle' && !error ? (
        <div className="mb-2">
          <Alert tone="error">{teamCallError}</Alert>
        </div>
      ) : null}
      <div className="grid gap-4 lg:grid-cols-[280px_1fr]">
        <div className="space-y-3">
          <Card title={t('team.channels')} subtitle={`${team.name} · ${team.slug}`}>
            {conversations.length === 0 ? (
              <p className="text-[12.5px] text-white/35">{t('team.noChannels')}</p>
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
                      <span className="flex min-w-0 items-center gap-1.5">
                        <span className="truncate">#{conversation.name}</span>
                        {conversation.archived && (
                          <span
                            className="shrink-0 rounded-full bg-white/[0.06] px-1.5 text-[9px] font-bold uppercase tracking-wide text-white/45 ring-1 ring-white/[0.08]"
                            title={t('team.archivedBadge')}
                          >
                            {t('team.archivedBadge')}
                          </span>
                        )}
                      </span>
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
                  aria-label={t('team.newChannelName')}
                />
                <button type="submit" className={buttonGhost}>
                  {t('team.add')}
                </button>
              </form>
            )}
            {me.role === 'MANAGER' && activeConversation && (
              <div className="mt-3 rounded-xl bg-white/[0.03] p-3 ring-1 ring-white/[0.06]">
                <button
                  type="button"
                  className="flex w-full items-center justify-between text-[12px] font-bold text-white/60 transition hover:text-white/90"
                  onClick={() => {
                    setManageOpen((open) => !open)
                    setConfirmDelete(false)
                    setRenameValue(activeConversation.name)
                  }}
                  aria-expanded={manageOpen}
                >
                  <span>{t('team.manageChannelTitle', { name: activeConversation.name })}</span>
                  <span aria-hidden="true">{manageOpen ? '−' : '+'}</span>
                </button>
                {manageOpen && (
                  <div className="mt-2.5 space-y-2">
                    <div className="flex gap-2">
                      <input
                        className={inputClass}
                        value={renameValue}
                        onChange={(event) => setRenameValue(event.target.value)}
                        maxLength={48}
                        aria-label={t('team.renameChannelLabel')}
                        placeholder={activeConversation.name}
                      />
                      <button
                        type="button"
                        className={buttonGhost}
                        onClick={() => void renameChannel()}
                        disabled={
                          channelBusy ||
                          renameValue.trim().length === 0 ||
                          renameValue.trim() === activeConversation.name
                        }
                      >
                        {t('team.rename')}
                      </button>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        className={buttonGhost}
                        onClick={() => void toggleArchiveChannel()}
                        disabled={channelBusy}
                      >
                        {activeConversation.archived ? t('team.unarchive') : t('team.archive')}
                      </button>
                      {conversations.length > 1 && (
                        confirmDelete ? (
                          <button
                            type="button"
                            className="rounded-xl bg-red-500/90 px-3.5 py-2 text-[12px] font-bold text-white transition hover:bg-red-500 disabled:opacity-40"
                            onClick={() => void deleteChannel()}
                            disabled={channelBusy}
                          >
                            {t('team.deleteChannelConfirm', { name: activeConversation.name })}
                          </button>
                        ) : (
                          <button
                            type="button"
                            className="rounded-xl px-3.5 py-2 text-[12px] font-bold text-red-300/90 ring-1 ring-red-400/30 transition hover:bg-red-400/10"
                            onClick={() => setConfirmDelete(true)}
                          >
                            {t('team.deleteChannel')}
                          </button>
                        )
                      )}
                    </div>
                    <p className="text-[10.5px] text-white/35">{t('team.manageChannelHint')}</p>
                  </div>
                )}
              </div>
            )}
          </Card>

          <Card
            title={t('team.yourAccount')}
            subtitle={
              me.mustChangePassword
                ? t('team.tempPasswordNotice')
                : t('team.changePasswordHint')
            }
          >
            <form className="space-y-3" onSubmit={changePassword}>
              <input
                className={inputClass}
                type="password"
                value={curPw}
                onChange={(e) => setCurPw(e.target.value)}
                placeholder={t('team.currentPassword')}
                autoComplete="current-password"
                required
                aria-label={t('team.currentPassword')}
              />
              <input
                className={inputClass}
                type="password"
                value={newPw}
                onChange={(e) => setNewPw(e.target.value)}
                placeholder={t('team.newPasswordPlaceholder')}
                minLength={10}
                maxLength={128}
                autoComplete="new-password"
                required
                aria-label={t('team.newPassword')}
              />
              <button type="submit" className={buttonGhost} disabled={pwBusy || !curPw || newPw.trim().length < 10}>
                {pwBusy ? t('team.changing') : t('team.changePasswordAction')}
              </button>
              {pwDone && <p className="text-[12px] font-semibold text-[#2fc98d]">{pwDone}</p>}
              {me.mustChangePassword && (
                <p className="text-[11.5px] text-[#ffcf5c]">
                  {t('team.tempPasswordAlsoUnlocksKey')}
                </p>
              )}
            </form>
          </Card>

          {me.role === 'MANAGER' && activeConversation && roster.length > 0 && (
            <Card title={t('team.channelAccess')} subtitle={t('team.channelAccessHint')}>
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
                        {t('team.add')}
                      </button>
                    </li>
                  ))}
              </ul>
            </Card>
          )}
        </div>

        <Card
          title={activeConversation ? `#${activeConversation.name}` : t('team.teamChat')}
          subtitle={
            activeConversation?.topic ??
            (epoch > 0
              ? t('team.e2eeActive', { epoch })
              : t('team.e2eeInactive'))
          }
          actions={
            activeConversation && (
              <div className="flex flex-wrap items-center gap-2">
                <div className="flex items-center gap-2">
                  <Search className="h-4 w-4 shrink-0 text-white/30" strokeWidth={2.2} aria-hidden="true" />
                  <div className="w-[200px] max-w-full">
                    <input
                      className={inputClass}
                      value={search}
                      onChange={(event) => setSearch(event.target.value)}
                      placeholder={t('team.searchInChannel')}
                      maxLength={120}
                      aria-label={t('team.searchInChannel')}
                    />
                  </div>
                  {searchQuery && (
                    <>
                      <span className="whitespace-nowrap rounded-full bg-[#8f74ff]/10 px-2.5 py-1 text-[10.5px] font-bold text-[#c9bcff] ring-1 ring-[#8f74ff]/25">
                        {visibleMessages.length === 1
                          ? t('team.searchMatch', { n: visibleMessages.length })
                          : t('team.searchMatches', { n: visibleMessages.length })}
                      </span>
                      <button
                        type="button"
                        aria-label={t('team.clearSearch')}
                        className="grid h-7 w-7 place-items-center rounded-full text-[12px] text-white/45 ring-1 ring-white/[0.08] transition-all duration-200 hover:bg-white/[0.06] hover:text-white/85"
                        onClick={() => setSearch('')}
                      >
                        ✕
                      </button>
                    </>
                  )}
                </div>
                <button type="button" className={buttonGhost} onClick={exportTranscript}>
                  <Download className="h-[14px] w-[14px]" strokeWidth={2.2} aria-hidden="true" />
                  {t('team.exportTranscript')}
                </button>
                {/* TEAM CALLS — encrypted audio/video into this channel */}
                {activeConversation && (
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      className="grid h-8 w-8 place-items-center rounded-full text-white/60 ring-1 ring-white/[0.08] transition-all duration-200 hover:bg-white/[0.06] hover:text-white/90 disabled:cursor-not-allowed disabled:opacity-40"
                      onClick={() =>
                        void startTeamCall(activeConversation.id, activeConversation.name, 'audio')
                      }
                      disabled={teamCallBusy}
                      title="Start encrypted voice call in this channel"
                      aria-label="Start encrypted voice call in this channel"
                    >
                      <Phone className="h-[14px] w-[14px]" strokeWidth={2.2} aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      className="grid h-8 w-8 place-items-center rounded-full text-white/60 ring-1 ring-white/[0.08] transition-all duration-200 hover:bg-white/[0.06] hover:text-white/90 disabled:cursor-not-allowed disabled:opacity-40"
                      onClick={() =>
                        void startTeamCall(activeConversation.id, activeConversation.name, 'video')
                      }
                      disabled={teamCallBusy}
                      title="Start encrypted video call in this channel"
                      aria-label="Start encrypted video call in this channel"
                    >
                      <Video className="h-[14px] w-[14px]" strokeWidth={2.2} aria-hidden="true" />
                    </button>
                  </div>
                )}
              </div>
            )
          }
        >
          {error && <Alert tone="error">{error}</Alert>}
          {notice && <Alert tone="ok">{notice}</Alert>}

          {epoch > 0 && !unlocked && (
            <Card title={t('team.unlockWorkspaceKey')} subtitle={t('team.unlockSubtitle')}>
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
                  placeholder={t('team.teamPasswordPlaceholder')}
                  autoComplete="current-password"
                  required
                  aria-label={t('team.teamPassword')}
                />
                <button type="submit" className={buttonPrimary} disabled={unlocking || unlockPassword.length === 0}>
                  {unlocking ? t('team.unlocking') : t('team.unlockAction')}
                </button>
              </form>
              {unlockError && <Alert tone="error">{unlockError}</Alert>}
            </Card>
          )}

          {!activeId ? (
            <p className="mt-3 text-[13px] text-white/40">
              {t('team.noChannelSelected')}{' '}
              {me.role === 'MANAGER' ? t('team.noChannelManager') : t('team.noChannelMember')}
            </p>
          ) : (
            <>
              {liveTyping.length > 0 && (
                <p className="mt-3 text-[11.5px] italic text-[#c9bcff]">
                  {liveTyping.length === 1
                    ? t('team.isTyping', { name: liveTyping[0].displayName })
                    : t('team.andMoreTyping', { name: liveTyping[0].displayName, n: liveTyping.length - 1 })}
                </p>
              )}
              <div className="mt-3 h-[42vh] space-y-2.5 overflow-y-auto rounded-2xl bg-white/[0.02] p-3 ring-1 ring-white/[0.05]">
                {messages.length === 0 ? (
                  <p className="text-[12.5px] text-white/30">{t('team.noMessages')}</p>
                ) : visibleMessages.length === 0 ? (
                  <p className="text-[12.5px] text-white/30">{t('team.noSearchMatches')}</p>
                ) : (
                  visibleMessages.map((message) => {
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
                            {message.bodyFormat === 'e2ee-v1' && <span title={t('team.e2eeTooltip')}>🔒 E2EE</span>}
                            {message.ttlSeconds ? <span>· {t('team.burnsIn', { n: message.ttlSeconds })}</span> : null}
                            <button
                              type="button"
                              className="font-bold underline"
                              onClick={() => setReplyTo(message)}
                            >
                              {t('team.reply')}
                            </button>
                            {(mine || me.role === 'MANAGER') && !pending && (
                              <button
                                type="button"
                                className="font-bold underline"
                                onClick={() => void removeMessage(message)}
                              >
                                {t('team.delete')}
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
                {activeConversation?.archived && (
                  <div className="rounded-xl bg-white/[0.04] px-3 py-2 text-[12px] font-semibold text-white/55 ring-1 ring-white/[0.08]">
                    {t('team.channelArchivedReadonly')}
                  </div>
                )}
                {replyTo && (
                  <div className="flex items-center justify-between gap-2 rounded-xl bg-[#8f74ff]/10 px-3 py-1.5 text-[11.5px] font-medium text-[#c9bcff] ring-1 ring-[#8f74ff]/20">
                    <span className="truncate">
                      {t('team.replyingTo', { name: replyTo.senderName })} {bodyOf(replyTo)}
                    </span>
                    <button type="button" className="font-semibold underline" onClick={() => setReplyTo(null)}>
                      {t('team.cancel')}
                    </button>
                  </div>
                )}
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    className="rounded-xl border border-white/[0.08] bg-white/[0.03] px-2.5 py-2 text-[12px] font-medium text-white/70 outline-none transition focus:border-[#8f74ff]/60"
                    value={ttl}
                    onChange={(event) => setTtl(event.target.value)}
                    aria-label={t('team.selfDestructTimer')}
                  >
                    {TTL_OPTIONS.map((option) => (
                      <option key={option.value} value={option.value}>
                        {t(option.label)}
                      </option>
                    ))}
                  </select>
                  <input
                    className={`${inputClass} flex-1`}
                    value={draft}
                    onChange={(event) => {
                      setDraft(event.target.value)
                      signalTyping()
                    }}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' && !event.shiftKey) {
                        event.preventDefault()
                        void send()
                      }
                    }}
                    placeholder={t('team.messageChannel', { name: activeConversation?.name ?? '' })}
                    maxLength={8000}
                    aria-label={t('team.messageLabel')}
                    disabled={activeConversation?.archived === true}
                  />
                  <button
                    type="button"
                    className={buttonPrimary}
                    disabled={
                      sending ||
                      draft.trim().length === 0 ||
                      activeConversation?.archived === true ||
                      (epoch > 0 && !unlocked)
                    }
                    onClick={() => void send()}
                  >
                    {sending ? t('team.sending') : t('team.send')}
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
