// ─────────────────────────────────────────────────────────────
// TEAMS — shared DTOs (client + server). No server-only imports so
// client components can consume the same shapes the API returns.
// Credential columns (passwordHash, authUid, token) are never part
// of any DTO.
// ─────────────────────────────────────────────────────────────

export interface TeamMemberDTO {
  id: string
  username: string
  /** Full login handle: `alex@acme`. */
  handle: string
  displayName: string
  role: 'MANAGER' | 'MEMBER'
  status: 'INVITED' | 'ACTIVE' | 'SUSPENDED'
  mustChangePassword: boolean
  createdAt: string
  lastLoginAt: string | null
}

export interface TeamDTO {
  id: string
  slug: string
  name: string
  status: string
  messageRetentionDays: number
  requireMemberApproval: boolean
  allowMemberChannelCreate: boolean
  maxMembers: number
  defaultMessageTtlSeconds: number
  createdAt: string
}

export interface TeamConversationDTO {
  id: string
  name: string
  topic: string | null
  kind: string
  archived: boolean
  memberCount: number
  createdAt: string
  updatedAt: string
}

export interface TeamConversationSummaryDTO extends TeamConversationDTO {
  unread: number
}

export interface TeamMessageDTO {
  id: string
  conversationId: string
  senderId: string
  senderName: string
  senderHandle: string | null
  kind: string
  body: string
  /** 'e2ee-v1' (client-sealed ciphertext, open with the channel key) or
   *  legacy 'sealed-v1' (server-opened plaintext from pre-E2EE workspaces). */
  bodyFormat?: 'e2ee-v1' | 'sealed-v1'
  /** Channel-key epoch for 'e2ee-v1' bodies. */
  keyEpoch?: number | null
  replyToId: string | null
  ttlSeconds: number | null
  expiresAt: string | null
  createdAt: string
}

/** GET /api/team/conversations/[id]/messages — members whose typing beacon
 *  is younger than 5s (the caller excluded). Presence is a poll-published
 *  timestamp, not a connection: the team module has no websocket. */
export interface TeamTypingDTO {
  memberId: string
  displayName: string
}

interface TeamRow {
  id: string
  slug: string
  name: string
  status: string
  messageRetentionDays: number
  requireMemberApproval: boolean
  allowMemberChannelCreate: boolean
  maxMembers: number
  defaultMessageTtlSeconds: number
  createdAt: Date
}

interface TeamMemberRow {
  id: string
  username: string
  displayName: string
  role: string
  status: string
  mustChangePassword: boolean
  createdAt: Date
  lastLoginAt: Date | null
}

interface TeamConversationRow {
  id: string
  name: string
  topic: string | null
  kind: string
  archived: boolean
  createdAt: Date
  updatedAt: Date
}

export function toTeamDTO(team: TeamRow): TeamDTO {
  return {
    id: team.id,
    slug: team.slug,
    name: team.name,
    status: team.status,
    messageRetentionDays: team.messageRetentionDays,
    requireMemberApproval: team.requireMemberApproval,
    allowMemberChannelCreate: team.allowMemberChannelCreate,
    maxMembers: team.maxMembers,
    defaultMessageTtlSeconds: team.defaultMessageTtlSeconds,
    createdAt: team.createdAt.toISOString(),
  }
}

export function toTeamMemberDTO(member: TeamMemberRow, slug: string): TeamMemberDTO {
  return {
    id: member.id,
    username: member.username,
    handle: `${member.username}@${slug}`,
    displayName: member.displayName,
    role: member.role === 'MANAGER' ? 'MANAGER' : 'MEMBER',
    status:
      member.status === 'ACTIVE'
        ? 'ACTIVE'
        : member.status === 'SUSPENDED'
          ? 'SUSPENDED'
          : 'INVITED',
    mustChangePassword: member.mustChangePassword,
    createdAt: member.createdAt.toISOString(),
    lastLoginAt: member.lastLoginAt ? member.lastLoginAt.toISOString() : null,
  }
}

export function toTeamConversationDTO(
  conversation: TeamConversationRow,
  memberCount: number,
): TeamConversationDTO {
  return {
    id: conversation.id,
    name: conversation.name,
    topic: conversation.topic,
    kind: conversation.kind,
    archived: conversation.archived,
    memberCount,
    createdAt: conversation.createdAt.toISOString(),
    updatedAt: conversation.updatedAt.toISOString(),
  }
}

export interface TeamKeyWrapDTO {
  epoch: number
  ephPub: string
  iv: string
  ct: string
}

/** GET /api/team/keys — everything a member needs to unlock the workspace. */
export interface TeamKeysPayload {
  currentEpoch: number
  role: 'MANAGER' | 'MEMBER'
  memberId: string
  hasPublicKey: boolean
  myWrappedPrivateKey: string | null
  myPrivateKeySalt: string | null
  wraps: TeamKeyWrapDTO[]
  unwrappedMembers: Array<{ id: string; displayName: string; hasPublicKey: boolean }>
  rotationNeeded: boolean
  members: Array<{ id: string; displayName: string; status: string; hasPublicKey: boolean }>
}
