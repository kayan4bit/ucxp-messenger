'use client'

// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — API client for the Wire-shaped REST surface.
// Bearer-token auth; the server is a store-and-forward relay.
// ─────────────────────────────────────────────────────────────

import type {
  ClientDTO,
  ConversationDTO,
  EnvelopeDTO,
  PreKeyJSON,
  PublicUserDTO,
  SendMessageBody,
  SocketAuthResponse,
  StatsDTO,
} from './types'

const TOKEN_KEY = 'ucxp.token'
const USER_KEY = 'ucxp.user'

export interface StoredUser {
  id: string
  username: string
  displayName: string
  accent: string
  picture?: string | null
}

export function getToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_KEY)
  } catch {
    return null
  }
}

export function setToken(token: string | null): void {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token)
    else localStorage.removeItem(TOKEN_KEY)
  } catch {}
}

export function getStoredUser(): StoredUser | null {
  try {
    const raw = localStorage.getItem(USER_KEY)
    return raw ? (JSON.parse(raw) as StoredUser) : null
  } catch {
    return null
  }
}

export function setStoredUser(user: StoredUser | null): void {
  try {
    if (user) localStorage.setItem(USER_KEY, JSON.stringify(user))
    else localStorage.removeItem(USER_KEY)
  } catch {}
}

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
  ) {
    super(code)
  }
}

async function api<T>(path: string, opts: { method?: string; json?: unknown; auth?: boolean } = {}): Promise<T> {
  const headers: Record<string, string> = { Accept: 'application/json' }
  if (opts.auth !== false) {
    const token = getToken()
    if (token) headers.Authorization = `Bearer ${token}`
  }
  let body: string | undefined
  if (opts.json !== undefined) {
    headers['Content-Type'] = 'application/json'
    body = JSON.stringify(opts.json)
  }
  const res = await fetch(path, { method: opts.method ?? (opts.json !== undefined ? 'POST' : 'GET'), headers, body })
  const text = await res.text()
  let data: unknown = null
  try {
    data = text ? JSON.parse(text) : null
  } catch {
    data = null
  }
  if (!res.ok) {
    const code = (data as { error?: string } | null)?.error ?? `HTTP ${res.status}`
    throw new ApiError(res.status, code)
  }
  return data as T
}

// ── Auth ─────────────────────────────────────────────────────
export interface AuthResult {
  id: string
  token: string
  user: StoredUser
}

export const wireApi = {
  register: (username: string, password: string, displayName: string) =>
    api<AuthResult>('/api/register', { json: { username, password, displayName }, auth: false }),

  login: (username: string, password: string) =>
    api<AuthResult>('/api/login', { json: { username, password }, auth: false }),

  logout: () => api<{ ok: true }>('/api/logout', { json: {} }),

  me: () => api<{ user: StoredUser; clients: ClientDTO[] }>('/api/me'),

  /** PATCH /api/me — self profile update (display name / picture). */
  updateMe: (patch: { displayName?: string; accent?: string; picture?: string | null }) =>
    api<{ user: StoredUser }>('/api/me', { method: 'PATCH', json: patch }),

  stats: () => api<StatsDTO>('/api/stats', { auth: false }),

  searchUsers: (q: string) => api<PublicUserDTO[]>(`/api/users?q=${encodeURIComponent(q)}`),

  userClients: (userId: string) => api<ClientDTO[]>(`/api/users/${userId}/clients`),

  /** Claims a one-shot prekey bundle for (userId, clientId). */
  claimPreKey: (userId: string, clientId: string) =>
    api<PreKeyJSON>(`/api/users/${userId}/prekeys/${encodeURIComponent(clientId)}`),

  replenishPreKeys: (clientId: string, prekeys: PreKeyJSON[]) =>
    api<{ ok: true; added: number }>(`/api/clients/${clientId}/prekeys`, { json: { prekeys } }),

  /** Registers this browser as a Wire client and uploads prekey bundles. */
  registerClient: (payload: { clientId: string; label: string; identityPublic: string; prekeys: PreKeyJSON[] }) =>
    api<ClientDTO>('/api/clients', { json: payload }),

  conversations: () => api<ConversationDTO[]>('/api/conversations'),

  createConversation: (memberIds: string[], name?: string | null) =>
    api<ConversationDTO>('/api/conversations', { json: { memberIds, name: name ?? null } }),

  /** Envelopes addressed to my client, in creation order. */
  envelopes: (conversationId: string, clientId: string, since?: string) =>
    api<EnvelopeDTO[]>(
      `/api/conversations/${conversationId}/messages?client=${encodeURIComponent(clientId)}${since ? `&since=${encodeURIComponent(since)}` : ''}`,
    ),

  sendMessage: (conversationId: string, body: SendMessageBody) =>
    api<{ id: string }>(`/api/conversations/${conversationId}/messages`, { json: body }),

  markRead: (conversationId: string) =>
    api<{ ok: true }>(`/api/conversations/${conversationId}/read`, { json: {} }),

  socketAuth: () => api<SocketAuthResponse>('/api/socket-auth'),

  deleteOwnAccount: () => api<{ ok: true }>('/api/account/delete', { json: {} }),

  // ── Encrypted assets (Wire asset pipeline) ─────────────────
  // Uploads an OPAQUE client-encrypted blob. The cleartext never
  // leaves this browser; the key travels inside the E2EE message.
  uploadAsset: async (bytes: Uint8Array) => {
    const token = getToken()
    const res = await fetch('/api/assets', {
      method: 'POST',
      headers: {
        Authorization: token ? `Bearer ${token}` : '',
        'Content-Type': 'application/octet-stream',
      },
      body: new Uint8Array(bytes), // plain ArrayBufferView body
    })
    if (!res.ok) throw new ApiError(res.status, await res.text().catch(() => 'UPLOAD FAILED'))
    return (await res.json()) as { id: string; mime: string; size: number }
  },

  fetchAsset: async (id: string) => {
    const token = getToken()
    const res = await fetch(`/api/assets/${encodeURIComponent(id)}`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    })
    if (!res.ok) throw new ApiError(res.status, 'ASSET NOT FOUND')
    return new Uint8Array(await res.arrayBuffer())
  },
}
