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
import { useCall } from './calls'
import {
  applyContentOp,
  encodeContent,
  opToChat,
  parseContent,
  render,
  sealAsset,
  type Content,
  type RenderedMessage,
} from './content'
import type { ChatMessage, ConversationDTO, EnvelopeDTO, PublicUserDTO, StatsDTO } from './types'

export type Phase = 'boot' | 'auth' | 'app'

interface AppState {
  phase: Phase
  bootError: string | null
  me: StoredUser | null
  box: Cryptobox | null
  conversations: ConversationDTO[]
  activeConvId: string | null
  messages: Record<string, RenderedMessage[]>
  uploading: boolean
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
  updateProfile: (patch: { displayName?: string; accent?: string; picture?: string | null }) => Promise<boolean>
  refreshStats: () => Promise<void>
  refreshConversations: () => Promise<void>
  openConversation: (id: string) => Promise<void>
  createConversation: (memberIds: string[], name?: string | null) => Promise<string | null>
  sendMessage: (conversationId: string, text: string) => Promise<boolean>
  sendContent: (conversationId: string, content: Content) => Promise<boolean>
  sendMedia: (conversationId: string, file: File, kind: 'photo' | 'gif' | 'voice', dur?: number) => Promise<boolean>
  react: (conversationId: string, refMessageId: string, emoji: string) => Promise<void>
  editMessage: (conversationId: string, refMessageId: string, body: string) => Promise<boolean>
  deleteMessage: (conversationId: string, refMessageId: string) => Promise<boolean>
  refreshMessages: (conversationId: string) => Promise<void>
  refreshMessagesImpl: (conversationId: string) => Promise<void>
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

/** StoredUser (session chip) → PublicUserDTO roster shape. */
function toPublicUser(u: StoredUser): PublicUserDTO {
  return {
    id: u.id,
    username: u.username,
    displayName: u.displayName,
    accent: u.accent,
    picture: u.picture ?? null,
    createdAt: '',
  }
}

/** Registers the realtime handlers once per session and connects. */
function setupRealtime(get: () => AppState): void {
  rtSetHandlers({
    onNotify: data => {
      const st = get()
      if (
        data.type === 'conversation.new' ||
        data.type === 'presence.update' ||
        data.type === 'user.update'
      ) {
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
    onCall: sig => {
      const me = useApp.getState().me
      if (!me) return
      useCall.getState().handleSignal(sig).catch(() => {})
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

/** In-flight refreshes per conversation — the read-cache → write-cache
 *  cycle must never race itself (dropped updates otherwise). */
const refreshing = new Map<string, Promise<void>>()

/** Natural pixel dimensions of an image file (for asset w/h hints). */
async function imageDims(file: File): Promise<{ w: number; h: number }> {
  const url = URL.createObjectURL(file)
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image()
      el.onload = () => resolve(el)
      el.onerror = () => reject(new Error('DECODE FAILED'))
      el.src = url
    })
    return { w: img.naturalWidth, h: img.naturalHeight }
  } finally {
    URL.revokeObjectURL(url)
  }
}

export const useApp = create<AppState>((set, get) => ({
  phase: 'boot',
  bootError: null,
  me: null,
  box: null,
  conversations: [],
  activeConvId: null,
  messages: {},
  uploading: false,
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

  /** PATCH /api/me — update own display name / profile picture, then
   *  propagate into every roster snapshot the UI holds. */
  updateProfile: async patch => {
    set({ actionError: null })
    try {
      const { user } = await wireApi.updateMe(patch)
      const me = get().me
      setStoredUser({ ...user })
      if (me) {
        const users = { ...get().users, [user.id]: toPublicUser(user) }
        set({ me: { ...user }, users })
        // Rewrite the sender chip on my own cached messages so history
        // shows the fresh name/picture after reloads.
        const messages = { ...get().messages }
        for (const [convId, list] of Object.entries(messages)) {
          messages[convId] = list.map(m =>
            m.senderUserId === user.id
              ? { ...m, sender: m.sender ? { ...m.sender, displayName: user.displayName, picture: user.picture } : m.sender }
              : m,
          )
        }
        const box = get().box
        if (box) for (const [convId, list] of Object.entries(messages)) box.writeCache(convId, list as unknown as ChatMessage[])
        set({ messages })
        await get().refreshConversations()
      } else {
        set({ me: { ...user } })
      }
      return true
    } catch (err) {
      set({ actionError: err instanceof Error ? err.message : 'PROFILE UPDATE FAILED' })
      return false
    }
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
      set({ messages: { ...get().messages, [id]: box.readCache(id).map(render) } })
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

  sendMessage: (conversationId, text) => get().sendContent(conversationId, { t: 'text', body: text }),

  /** Sends any structured content through the Proteus pipeline. */
  sendContent: async (conversationId, content) => {
    const payload = content.t === 'text' ? content.body : encodeContent(content)
    const { box, me, conversations } = get()
    if (!box || !me || !payload.trim()) return false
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
      const wireText = payload
      const recipients = await box.encryptFor(conversationId, targets, wireText)
      const res = await wireApi.sendMessage(conversationId, { sender: box.clientId, recipients })
      const selfEcho = targets.some(t => t.userId === me.id && t.clientId === box.clientId) && conv.kind === 0
      if (selfEcho || !targets.some(t => t.userId === me.id && t.clientId === box.clientId)) {
        // Optimistic local echo for the sender's current device. In
        // self-chats we ALWAYS echo locally: decrypting our own envelope
        // would clobber the sender-side ratchet state of the session.
        const optimistic: RenderedMessage = {
          id: res.id,
          conversationId,
          senderUserId: me.id,
          senderClientId: box.clientId,
          sender: { id: me.id, username: me.username, displayName: me.displayName, accent: me.accent, createdAt: '' },
          text: payload,
          content,
          reactions: {},
          edited: false,
          deleted: false,
          state: 0,
          createdAt: new Date().toISOString(),
          local: true,
        }
        const list = box.appendCache(conversationId, optimistic as unknown as ChatMessage).map(render)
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

  /** Photo / GIF / voice: seal with AES-GCM, upload blob, send key via E2EE. */
  sendMedia: async (conversationId, file, kind, dur) => {
    set({ uploading: true, actionError: null })
    try {
      const bytes = new Uint8Array(await file.arrayBuffer())
      const { blob, key, nonce } = await sealAsset(bytes)
      const uploaded = await wireApi.uploadAsset(blob)
      const dims = kind === 'voice' ? undefined : await imageDims(file).catch(() => undefined)
      const ok = await get().sendContent(conversationId, {
        t: 'asset',
        kind,
        id: uploaded.id,
        key,
        nonce,
        mime: file.type || 'application/octet-stream',
        name: file.name,
        dur,
        w: dims?.w,
        h: dims?.h,
      })
      set({ uploading: false })
      return ok
    } catch (err) {
      set({ uploading: false, actionError: err instanceof Error ? err.message : 'UPLOAD FAILED' })
      return false
    }
  },

  /** Reaction toggle — travels as an encrypted content op carrying the
   *  intended end-state so every device converges on the same view. */
  react: async (conversationId, ref, emoji) => {
    const list = get().messages[conversationId] ?? []
    const mine = get().me?.id
    const target = list.find(m => m.id === ref)
    let on = true
    if (target && mine) {
      const users = target.reactions[emoji] ?? []
      on = !users.includes(mine)
      const next = on ? [...users, mine] : users.filter(u => u !== mine)
      if (next.length) target.reactions[emoji] = next
      else delete target.reactions[emoji]
      const box = get().box
      if (box) box.writeCache(conversationId, list)
      set({ messages: { ...get().messages, [conversationId]: [...list] } })
    }
    await get().sendContent(conversationId, { t: 'react', ref, emoji, on })
  },

  editMessage: (conversationId, ref, body) =>
    get().sendContent(conversationId, { t: 'edit', ref, body: body.trim() }).then(ok => {
      if (ok) {
        const list = get().messages[conversationId] ?? []
        const target = list.find(m => m.id === ref)
        if (target) {
          target.text = body.trim()
          target.content = { t: 'text', body: body.trim() }
          target.edited = true
          set({ messages: { ...get().messages, [conversationId]: [...list] } })
      }
      }
      return ok
    }),

  deleteMessage: (conversationId, ref) =>
    get().sendContent(conversationId, { t: 'del', ref }).then(ok => {
      if (ok) {
        const list = get().messages[conversationId] ?? []
        const target = list.find(m => m.id === ref)
        if (target) {
          target.deleted = true
          target.text = ''
          target.content = null
          set({ messages: { ...get().messages, [conversationId]: [...list] } })
        }
      }
      return ok
    }),

  refreshMessages: conversationId => {
    const existing = refreshing.get(conversationId)
    if (existing) return existing
    const job = get()
      .refreshMessagesImpl(conversationId)
      .finally(() => refreshing.delete(conversationId))
    refreshing.set(conversationId, job)
    return job
  },

  refreshMessagesImpl: async conversationId => {
    const { box } = get()
    if (!box) return
    const cached = box.readCache(conversationId).map(render)
    // Overlap window: the cursor rides on locally-echoed timestamps
    // (client clock), while the server stamps envelopes with its own
    // clock. A 90s overlap plus the messageId dedupe below makes
    // clock skew unable to ever strand an envelope outside the window.
    const lastAt = cached.length ? Date.parse(cached[cached.length - 1].createdAt) : NaN
    const since = Number.isNaN(lastAt)
      ? undefined
      : new Date(lastAt - 90_000).toISOString()
    try {
      const envelopes = await wireApi.envelopes(conversationId, box.clientId, since)
      if (!envelopes.length) {
        if (!get().messages[conversationId]) set({ messages: { ...get().messages, [conversationId]: cached } })
        return
      }
      const users = { ...get().users }
      const list: RenderedMessage[] = [...cached]
      const seen = new Set(list.map(m => m.id))
      for (const env of envelopes) {
        if (seen.has(env.messageId)) continue
        let text = ''
        try {
          text = await box.decrypt(env)
        } catch {
          // Un-decryptable envelope (missed session state) — keep a
          // placeholder instead of dropping the row silently.
          text = '[undecryptable message]'
        }
        const content = parseContent(text)
        const base = envelopeToChat(env, users)
        if (content && (content.t === 'edit' || content.t === 'react' || content.t === 'del')) {
          // Content op — apply onto the cache and keep the row so
          // reactions/edits survive reloads.
          applyContentOp(list, content, env.senderUserId)
          list.push(render(opToChat(content, base)))
        } else {
          const chat = render({ ...base, text: content && content.t === 'text' ? content.body : text })
          if (content && content.t === 'asset') chat.content = content
          list.push(chat)
        }
      }
      box.writeCache(conversationId, list as unknown as ChatMessage[])
      set({ messages: { ...get().messages, [conversationId]: list } })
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
    const current = messages[conversationId] ?? box.readCache(conversationId).map(render)
    const list = current.map(m => (m.state === 0 ? { ...m, state: 1 } : m))
    box.writeCache(conversationId, list)
    set({ messages: { ...get().messages, [conversationId]: list } })
  },
}))

export { setupRealtime }

// Diagnostic bridge: lets the support console inspect live app state.
if (typeof window !== 'undefined') {
  ;(window as unknown as Record<string, unknown>).__ucxpStore = useApp
}
