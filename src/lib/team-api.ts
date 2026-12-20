'use client'

// ─────────────────────────────────────────────────────────────
// Client for the team API. Same-origin only; the session travels in
// the httpOnly `ucxp_team_session` cookie, so no token is kept in JS.
// ─────────────────────────────────────────────────────────────

import type {
  TeamConversationDTO,
  TeamConversationSummaryDTO,
  TeamDTO,
  TeamMemberDTO,
  TeamMessageDTO,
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
  sessionToken?: string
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

  changePassword: (body: { currentPassword: string; newPassword: string }) =>
    request<{ ok: boolean }>('/api/team/auth/password', { method: 'POST', body: JSON.stringify(body) }),

  members: () => request<{ members: TeamMemberDTO[]; maxMembers: number }>('/api/team/members'),

  provision: (body: { username: string; displayName?: string; password?: string; activate?: boolean }) =>
    request<{ member: TeamMemberDTO; temporaryPassword?: string }>('/api/team/members', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  patchMember: (id: string, body: { status?: string; displayName?: string; password?: string }) =>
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

  messages: (conversationId: string, limit = 100) =>
    request<{ messages: TeamMessageDTO[] }>(
      `/api/team/conversations/${conversationId}/messages?limit=${limit}`,
    ),

  send: (conversationId: string, body: { body: string; ttlSeconds?: number | null; replyToId?: string | null }) =>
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
