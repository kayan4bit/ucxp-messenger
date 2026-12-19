'use client'

// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — application store (zustand).
// Owns: auth lifecycle, Cryptobox, conversations, decrypted
// message cache, realtime wiring. UI components subscribe and
// call actions; all crypto flows through the Cryptobox.
// ─────────────────────────────────────────────────────────────

import { create } from 'zustand'
import { getStoredUser, getToken, setToken, setStoredUser, wireApi, type StoredUser } from './api'
import { Cryptobox } from './cryptobox'
import { rtConnect, rtDisconnect, rtRead, rtSetHandlers, rtTyping, rtConnected } from './realtime'
import type { ChatMessage, ConversationDTO, EnvelopeDTO, PublicUserDTO, StatsDTO } from './types'

export type Phase = 'boot' | 'auth' | 'app'

interface AppState {
  phase: Phase
  bootError: string | null
  me: StoredUser | null
  box: Cryptobox | null
  conversations: ConversationDTO[]
  activeConvId: string | null
  messages: Record<string, ChatMessage[]>
  users: Record<string, PublicUserDTO>
  presence: Record<string, boolean>
  typing: Record<string, string[]>
  sending: boolean
  actionError: string | null
  actionInfo: string | null
  realtime: boolean
  stats: StatsDTO | null
  searchResults: PublicUserDTO[]
  searching: boolean

  boot: () => Promise<void>
  login: (username: string, password: string) => Promise<boolean>
  register: (username: string, password: string, displayName: string) => Promise<boolean>
  logout: () => Promise<void>
  refreshStats: () => Promise<void>
  refreshConversations: () => Promise<void>
  openConversation: (id: string) => Promise<void>
  createConversation: (memberIds: string[], name?: string | null) => Promise<string | null>
  sendMessage: (conversationId: string, text: string) => Promise<boolean>
  refreshMessages: (conversationId: string) => Promise<void>
  searchUsers: (q: string) => Promise<void>
  emitTyping: (conversationId: string) => void
  setActionError: (msg: string | null) => void
  setActionInfo: (msg: string | null) => void
  clearSession: () => void
  clearAccountData: () => void
  applyReadLocal: (conversationId: string) => void
}

function envelopeToChat(env: EnvelopeDTO, users: Record<string, PublicUserDTO>): ChatMessage {
  const sender = env.sender ?? users[env.senderUserId] ?? null
  return {
    id: env.messageId,
    conversationId: env.conversationId,
    senderUserId: env.senderUserId,
    senderClientId: env.senderClientId,
    sender,
    text: '',
    state: env.state,
    createdAt: env.createdAt,
    local: false,
  }
}

/** Registers the realtime handlers once per session and connects. */
function setupRealtime(get: () => AppState): void {
  rtSetHandlers({
    onNotify: data => {
      const st = get()
      if (data.type === 'conversation.new' || data.type === 'presence.update') {
        st.refreshConversations()
        return
      }
      if (data.type === 'conversation.message' && data.conversationId) {
        const active = st.activeConvId
        st.refreshConversations()
        st.refreshMessages(data.conversationId).then(() => {
          if (data.conversationId === active) {
            wireApi.markRead(data.conversationId).catch(() => {})
            st.applyReadLocal(data.conversationId)
          }
        })
      }
    },
    onTyping: data => {
      const typing = { ...get().typing }
      const list = new Set(typing[data.conversationId] ?? [])
      list.add(data.userId)
      typing[data.conversationId] = [...list]
      setTypingMap(typing)
    },
    onRead: data => {
      // Peer read my messages — no visual receipts in v1; still refresh state.
      get().refreshMessages(data.conversationId).catch(() => {})
    },
    onPresence: data => {
      const presence: Record<string, boolean> = {}
      for (const id of data.online ?? []) presence[id] = true
      setPresenceMap(presence)
    },
    onConnectChange: connected => {
      useApp.setState({ realtime: connected })
    },
    onAuthError: () => {
      useApp.setState({ realtime: false })
    },
  })
  rtConnect()
}

// Small helpers to keep handler closures light.
function setTypingMap(typing: Record<string, string[]>): void {
  useApp.setState({ typing })
}
function setPresenceMap(presence: Record<string, boolean>): void {
  useApp.setState({ presence })
}

export const useApp = create<AppState>((set, get) => ({
  phase: 'boot',
  bootError: null,
  me: null,
  box: null,
  conversations: [],
  activeConvId: null,
  messages: {},
  users: {},
  presence: {},
  typing: {},
  sending: false,
  actionError: null,
  actionInfo: null,
  realtime: false,
  stats: null,
  searchResults: [],
  searching: false,

  setActionError: msg => set({ actionError: msg }),
  setActionInfo: msg => set({ actionInfo: msg }),

  /** Drops ONLY the session (token + user chip). The cryptobox, device
   *  identity and local message cache survive — Wire device semantics:
   *  logging out must not destroy the keys that can decrypt history. */
  clearSession(): void {
    setToken(null)
    setStoredUser(null)
  },

  /** Full local wipe ("Wipe local data" action): destroys the cryptobox,
   *  message caches, session — everything this browser remembers. */
  clearAccountData: () => {
    const me = get().me
    if (me) {
      Cryptobox.wipe(me.id)
    }
    setToken(null)
    setStoredUser(null)
    try {
      for (let i = localStorage.length - 1; i >= 0; i--) {
        const k = localStorage.key(i)
        if (k?.startsWith('ucxp.')) localStorage.removeItem(k)
      }
    } catch {}
  },

  boot: async () => {
    set({ phase: 'boot', bootError: null })
    try {
      const stats = await wireApi.stats().catch(() => null)
      set({ stats })
      const token = getToken()
      const stored = getStoredUser()
      if (!token || !stored) {
        set({ phase: 'auth' })
        return
      }
      // Validate token server-side.
      const meRes = await wireApi.me()
      set({ me: meRes.user })
      setStoredUser(meRes.user)
      const box = await Cryptobox.open(meRes.user.id)
      set({ box })
      await get().refreshConversations()
      setupRealtime(get)
      set({ phase: 'app' })
    } catch {
      // Stale token — drop back to auth. The cryptobox survives so the
      // device can still decrypt history after re-login.
      get().clearSession()
      set({ phase: 'auth' })
    }
  },

  login: async (username, password) => {
    set({ actionError: null })
    try {
      const res = await wireApi.login(username.toLowerCase(), password)
      setToken(res.token)
      setStoredUser(res.user)
      set({ me: res.user })
      const box = await Cryptobox.open(res.user.id)
      set({ box })
      await get().refreshConversations()
      setupRealtime(get)
      set({ phase: 'app' })
      return true
    } catch (err) {
      const code = err instanceof Error ? err.message : 'LOGIN FAILED'
      set({ actionError: code })
      return false
    }
  },

  register: async (username, password, displayName) => {
    set({ actionError: null })
    try {
      const res = await wireApi.register(username.toLowerCase(), password, displayName)
      setToken(res.token)
      setStoredUser(res.user)
      set({ me: res.user })
      const box = await Cryptobox.open(res.user.id)
      set({ box })
      await get().refreshConversations()
      setupRealtime(get)
      set({ phase: 'app' })
      get().refreshStats().catch(() => {})
      return true
    } catch (err) {
      const code = err instanceof Error ? err.message : 'REGISTRATION FAILED'
      set({ actionError: code })
      return false
    }
  },

  logout: async () => {
    try {
      await wireApi.logout()
    } catch {}
    rtDisconnect()
    // Wire device semantics: keep the cryptobox + caches for this browser;
    // only the session ends. (Full wipe is the explicit "Wipe local data" action.)
    get().clearSession()
    set({ phase: 'auth', me: null, box: null, conversations: [], messages: {}, activeConvId: null, realtime: false, presence: {}, typing: {}, users: {} })
  },

  refreshStats: async () => {
    try {
      set({ stats: await wireApi.stats() })
    } catch {}
  },

  refreshConversations: async () => {
    const me = get().me
    if (!me) return
    try {
      const convs = await wireApi.conversations()
      const users: Record<string, PublicUserDTO> = { ...get().users }
      for (const c of convs) {
        for (const m of c.members ?? []) users[m.id] = m
      }
      set({ conversations: convs, users })
    } catch {}
  },

  openConversation: async id => {
    const { box } = get()
    if (!box) return
    set({ activeConvId: id, actionError: null })
    if (!get().messages[id]) {
      set({ messages: { ...get().messages, [id]: box.readCache(id) } })
    }
    await get().refreshMessages(id)
    wireApi.markRead(id).catch(() => {})
    get().applyReadLocal(id)
    rtRead(id)
  },

  createConversation: async (memberIds, name) => {
    try {
      const conv = await wireApi.createConversation(memberIds, name ?? null)
      await get().refreshConversations()
      await get().openConversation(conv.id)
      return conv.id
    } catch (err) {
      set({ actionError: err instanceof Error ? err.message : 'CONVERSATION FAILED' })
      return null
    }
  },

  sendMessage: async (conversationId, text) => {
    const { box, me, conversations } = get()
    if (!box || !me || !text.trim()) return false
    const conv = conversations.find(c => c.id === conversationId)
    if (!conv) return false
    set({ sending: true })
    try {
      // Gather every member's every client (Wire sends one envelope per client).
      const targets: Array<{ userId: string; clientId: string }> = []
      const myClients = await wireApi.me().then(r => r.clients).catch(() => [])
      for (const member of conv.members ?? []) {
        let clients
        if (member.id === me.id) {
          clients = myClients
        } else {
          clients = await wireApi.userClients(member.id)
        }
        for (const c of clients) {
          const isSelfCurrent = member.id === me.id && c.clientId === box.clientId
          // Exclude my CURRENT client unless self-chat (echo path).
          if (isSelfCurrent && conv.kind !== 0) continue
          targets.push({ userId: member.id, clientId: c.clientId })
        }
      }
      if (targets.length === 0) {
        set({ actionError: 'NO REGISTERED RECIPIENT CLIENTS', sending: false })
        return false
      }
      const recipients = await box.encryptFor(conversationId, targets, text)
      const res = await wireApi.sendMessage(conversationId, { sender: box.clientId, recipients })
      if (!targets.some(t => t.userId === me.id && t.clientId === box.clientId)) {
        // Optimistic local echo for the sender's current device.
        const optimistic: ChatMessage = {
          id: res.id,
          conversationId,
          senderUserId: me.id,
          senderClientId: box.clientId,
          sender: { id: me.id, username: me.username, displayName: me.displayName, accent: me.accent, createdAt: '' },
          text,
          state: 0,
          createdAt: new Date().toISOString(),
          local: true,
        }
        const list = box.appendCache(conversationId, optimistic)
        set({ messages: { ...get().messages, [conversationId]: list } })
      } else {
        await get().refreshMessages(conversationId)
      }
      set({ sending: false })
      return true
    } catch (err) {
      set({ sending: false, actionError: err instanceof Error ? err.message : 'SEND FAILED' })
      return false
    }
  },

  refreshMessages: async conversationId => {
    const { box } = get()
    if (!box) return
    const cached = box.readCache(conversationId)
    const since = cached.length ? cached[cached.length - 1].createdAt : undefined
    try {
      const envelopes = await wireApi.envelopes(conversationId, box.clientId, since)
      if (!envelopes.length) {
        if (!get().messages[conversationId]) set({ messages: { ...get().messages, [conversationId]: cached } })
        return
      }
      const users = { ...get().users }
      const existingIds = new Set(cached.map(m => m.id))
      for (const env of envelopes) {
        if (existingIds.has(env.messageId)) continue
        try {
          const text = await box.decrypt(env)
          const base = envelopeToChat(env, users)
          const chat: ChatMessage = { ...base, text }
          box.appendCache(conversationId, chat)
        } catch {
          // Un-decryptable envelope (missed session state) — keep a
          // placeholder instead of dropping the row silently.
          const base = envelopeToChat(env, users)
          box.appendCache(conversationId, { ...base, text: '[undecryptable message]' })
        }
      }
      const fresh = box.readCache(conversationId)
      set({ messages: { ...get().messages, [conversationId]: fresh } })
    } catch {}
  },

  searchUsers: async q => {
    if (!q.trim()) {
      set({ searchResults: [] })
      return
    }
    set({ searching: true })
    try {
      const results = await wireApi.searchUsers(q.trim())
      set({ searchResults: results })
    } catch {
      set({ searchResults: [] })
    } finally {
      set({ searching: false })
    }
  },

  emitTyping: conversationId => {
    if (rtConnected()) rtTyping(conversationId)
  },

  applyReadLocal: conversationId => {
    const { box, messages } = get()
    if (!box) return
    const current = messages[conversationId] ?? box.readCache(conversationId)
    const list = current.map(m => (m.state === 0 ? { ...m, state: 1 } : m))
    box.writeCache(conversationId, list)
    set({ messages: { ...get().messages, [conversationId]: list } })
  },
}))

export { setupRealtime }
