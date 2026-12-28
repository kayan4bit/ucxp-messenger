'use client'

// ─────────────────────────────────────────────────────────────
// Client for the team API. Same-origin only; the session travels in
// the httpOnly `ucxp_team_session` cookie, so no token is kept in JS.
// ─────────────────────────────────────────────────────────────

import type {
  TeamKeysPayload,
  TeamConversationDTO,
  TeamConversationSummaryDTO,
  TeamDTO,
  TeamMemberDTO,
  TeamMessageDTO,
  TeamTypingDTO,
} from '@/lib/team-contracts'

export class TeamApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message)
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const headers: Record<string, string> = {
    ...((init?.headers as Record<string, string> | undefined) ?? {}),
  }
  if (init?.body && !headers['Content-Type']) headers['Content-Type'] = 'application/json'
  const res = await fetch(path, { credentials: 'same-origin', headers, ...init })
  const data = (await res.json().catch(() => ({}))) as T & { error?: string }
  if (!res.ok) throw new TeamApiError(res.status, data?.error ?? `HTTP ${res.status}`)
  return data
}

export interface TeamSessionPayload {
  team: TeamDTO
  member: TeamMemberDTO
  mustChangePassword?: boolean
}

export const teamApi = {
  me: () => request<TeamSessionPayload>('/api/team/me'),

  signup: (body: {
    teamName: string
    slug: string
    username: string
    displayName: string
    password: string
    rememberMe?: boolean
  }) => request<TeamSessionPayload>('/api/team/auth/signup', { method: 'POST', body: JSON.stringify(body) }),

  signin: (body: { handle: string; password: string; rememberMe?: boolean }) =>
    request<TeamSessionPayload>('/api/team/auth/signin', { method: 'POST', body: JSON.stringify(body) }),

  signout: () => request<{ ok: boolean }>('/api/team/auth/signout', { method: 'POST' }),

  /** HMAC relay token for the realtime relay's socket handshake — the
   *  httpOnly session cookie cannot be read by JS, so the team client
   *  exchanges it for this token once per page load (see /api/team/relay-token). */
  relayToken: () => request<{ token: string; expiresAt: string }>('/api/team/relay-token'),

  /** Read-only ACTIVE-member directory (display names for the call UI). */
  directory: () =>
    request<{ members: Array<{ id: string; username: string; displayName: string; role: string }> }>(
      '/api/team/directory',
    ),

  changePassword: (body: {
    currentPassword: string
    newPassword: string
    /** E2EE: the member's private key re-sealed under the NEW password — the
     *  server refuses the change without it once the workspace is encrypted. */
    e2eePrivWrapped?: string
    e2eePrivSalt?: string
  }) =>
    request<{ ok: boolean }>('/api/team/auth/password', { method: 'POST', body: JSON.stringify(body) }),

  members: () => request<{ members: TeamMemberDTO[]; maxMembers: number }>('/api/team/members'),

  provision: (body: { username: string; displayName?: string; password?: string; activate?: boolean }) =>
    request<{ member: TeamMemberDTO; temporaryPassword?: string }>('/api/team/members', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  patchMember: (
    id: string,
    body: {
      status?: string
      displayName?: string
      password?: string
      e2eePubKey?: string
      e2eePrivWrapped?: string
      e2eePrivSalt?: string
      channelWrap?: { ephPub: string; iv: string; ct: string }
    },
  ) =>
    request<{ member: TeamMemberDTO }>(`/api/team/members/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),

  removeMember: (id: string) =>
    request<{ removed: boolean }>(`/api/team/members/${id}`, { method: 'DELETE' }),

  updateSettings: (body: {
    messageRetentionDays?: number
    requireMemberApproval?: boolean
    allowMemberChannelCreate?: boolean
    maxMembers?: number
    defaultMessageTtlSeconds?: number
  }) => request<{ team: TeamDTO }>('/api/team/settings', { method: 'PATCH', body: JSON.stringify(body) }),

  transfer: (memberId: string) =>
    request<{ ok: boolean; managerId: string }>('/api/team/transfer', {
      method: 'POST',
      body: JSON.stringify({ memberId }),
    }),

  audit: () =>
    request<{ events: Array<{ id: string; action: string; detail: string | null; createdAt: string }> }>(
      '/api/team/audit',
    ),

  conversations: () =>
    request<{ conversations: TeamConversationSummaryDTO[] }>('/api/team/conversations'),

  createConversation: (body: { name: string; topic?: string }) =>
    request<{ conversation: TeamConversationDTO }>('/api/team/conversations', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  /** Manager: rename / re-topic / archive or unarchive a channel. */
  updateConversation: (
    id: string,
    body: { name?: string; topic?: string; archived?: boolean },
  ) =>
    request<{ conversation: TeamConversationDTO }>(`/api/team/conversations/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),

  /** Manager: delete a channel (messages + membership cascade). */
  deleteConversation: (id: string) =>
    request<{ deleted: boolean }>(`/api/team/conversations/${id}`, { method: 'DELETE' }),

  messages: (conversationId: string, limit = 100) =>
    request<{
      messages: TeamMessageDTO[]
      currentEpoch?: number
      /** Members with a typing beacon younger than 5s (caller excluded). */
      typing?: TeamTypingDTO[]
    }>(`/api/team/conversations/${conversationId}/messages?limit=${limit}`),

  /** Fire-and-forget "I am typing" beacon. The client throttles it to one
   *  POST per 2.5s while composing; the messages poll publishes it. */
  typing: (conversationId: string) =>
    request<{ ok: boolean }>(`/api/team/conversations/${conversationId}/typing`, {
      method: 'POST',
      body: JSON.stringify({}),
    }),

  // ── END-TO-END ENCRYPTION (workspace channel keys) ──
  keys: () => request<TeamKeysPayload>('/api/team/keys'),

  registerKey: (body: { pubKey: string; privWrapped: string; privSalt: string }) =>
    request<{ ok: boolean }>('/api/team/keys', {
      method: 'POST',
      body: JSON.stringify({ action: 'register', ...body }),
    }),

  /** Manager: create the NEXT epoch from the supplied wraps (server assigns the number). */
  bootstrapKeys: (wraps: Array<{ memberId: string; ephPub: string; iv: string; ct: string }>) =>
    request<{ ok: boolean; epoch: number }>('/api/team/keys', {
      method: 'POST',
      body: JSON.stringify({ action: 'bootstrap', wraps }),
    }),

  /** Manager: seal the CURRENT epoch for one late-joining member. */
  wrapKeyForMember: (memberId: string, wrap: { ephPub: string; iv: string; ct: string }) =>
    request<{ ok: boolean; epoch: number }>('/api/team/keys', {
      method: 'POST',
      body: JSON.stringify({ action: 'wrap', memberId, ...wrap }),
    }),

  /** Manager only: one member's public key JWK (needed to seal a wrap to them). */
  memberPublicKey: (memberId: string) =>
    request<{ pubKey: string | null }>(`/api/team/keys?memberId=${encodeURIComponent(memberId)}`).then(
      (r) => r.pubKey,
    ),

  send: (conversationId: string, body: { body: string; bodyFormat?: 'e2ee-v1'; keyEpoch?: number; ttlSeconds?: number | null; replyToId?: string | null }) =>
    request<{ message: TeamMessageDTO }>(`/api/team/conversations/${conversationId}/messages`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  deleteMessage: (conversationId: string, messageId: string) =>
    request<{ deleted: boolean }>(`/api/team/conversations/${conversationId}/messages/${messageId}`, {
      method: 'DELETE',
    }),

  markRead: (conversationId: string) =>
    request<{ ok: boolean }>(`/api/team/conversations/${conversationId}/read`, { method: 'POST' }),

  addToChannel: (conversationId: string, memberId: string) =>
    request<{ ok: boolean }>(`/api/team/conversations/${conversationId}/members`, {
      method: 'POST',
      body: JSON.stringify({ memberId }),
    }),

  removeFromChannel: (conversationId: string, memberId: string) =>
    request<{ removed: boolean }>(
      `/api/team/conversations/${conversationId}/members?memberId=${encodeURIComponent(memberId)}`,
      { method: 'DELETE' },
    ),
}
