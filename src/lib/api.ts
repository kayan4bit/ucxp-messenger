'use client'

// ─────────────────────────────────────────────────────────────
// ERKAMA REST client — typed fetch helpers (same-origin only)
// ─────────────────────────────────────────────────────────────

import type {
  AuthPayload,
  ConversationDTO,
  RecoveryStatusPayload,
  ResetConfirmBody,
  ResetRequestResponse,
  ResetRequestBody,
  SaveRecoveryBody,
  DuressArmBody,
  CreateConversationBody,
  CreateKeyBackupBody,
  DeleteMessageResponse,
  DisbandResponse,
  GroupPatchBody,
  KeyBackupStatus,
  MediaDTO,
  MessageDTO,
  ModerationReportBody,
  ModerationReportResponse,
  PostKeysBody,
  PairApproveBody,
  PairApproveResponse,
  PairDeliverBody,
  PairLookupResponse,
  PairPollResponse,
  PairRequestResponse,
  ProfilePatchBody,
  PublicUser,
  ErJWK,
  RegisterBody,
  LoginBody,
  RemoveMemberResponse,
  AddMemberResponse,
  ReprovisionBody,
  RotateKeysBody,
  SecurityEventDTO,
  SecurityMonitorDTO,
  SendMessageBody,
  SessionDTO,
  UploadFinalizeBody,
  UploadFinalizeResponse,
  UploadInitBody,
  UploadInitResponse,
  UploadMediaBody,
  WrappedKeyDTO,
} from '@/lib/contracts'
import type { PrivacyStateDto, BlockedUserDto } from '@/lib/privacy/contracts'

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message)
  }
}

// ── BEARER SESSION (reload-logout fix) ───────────────────────
// SameSite=Lax cookies are not sent from cross-site iframes (the sandboxed
// preview panel), so cookie-only auth logged the user out on every reload.
// The client now carries the session token from storage as a Bearer header;
// the server prefers the Authorization header over the cookie (readToken).
let authToken: string | null = null

export function setAuthToken(token: string | null): void {
  authToken = token
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const headers: Record<string, string> = {
    ...((init?.headers as Record<string, string> | undefined) ?? {}),
  }
  if (init?.body && !headers['Content-Type']) headers['Content-Type'] = 'application/json'
  if (authToken && !headers['Authorization']) headers['Authorization'] = `Bearer ${authToken}`
  const res = await fetch(path, {
    credentials: 'same-origin',
    headers,
    ...init,
  })
  const data = (await res.json().catch(() => ({}))) as T & { error?: string }
  if (!res.ok) throw new ApiError(res.status, data?.error ?? `HTTP ${res.status}`)
  return data
}

export const api = {
  // auth
  register: (body: RegisterBody & { rememberMe?: boolean }) =>
    request<AuthPayload>('/api/auth/register', { method: 'POST', body: JSON.stringify(body) }),
  login: (body: LoginBody) =>
    request<AuthPayload>('/api/auth/login', { method: 'POST', body: JSON.stringify(body) }),
  logout: () => request<{ ok: boolean }>('/api/auth/logout', { method: 'POST' }),
  me: () => request<AuthPayload>('/api/auth/me'),
  /** PUBLIC live user counter — { registered, online }, no identities. */
  stats: () => request<{ registered: number; online: number }>('/api/stats'),
  /** Fresh E2EE identity + vault after a login without a server vault. */
  reprovision: (body: ReprovisionBody) =>
    request<{ user: AuthPayload['user'] }>('/api/account/reprovision', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  // ── QR LINK (UCXP-LINK-v1 scan-to-sign-in device pairing) ──
  /** Joining device: register an ephemeral link key → get the code/QR. */
  pairRequest: (body: { linkPub: ErJWK; deviceToken?: string }) =>
    request<PairRequestResponse>('/api/auth/pair/request', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  /** Joining device: poll for approval → session + ECIES-wrapped vault. */
  pairPoll: (code: string) =>
    request<PairPollResponse>(`/api/auth/pair/poll?code=${encodeURIComponent(code)}`),
  /** Trusted device: resolve a code to the joining device's key + frag. */
  pairLookup: (code: string) =>
    request<PairLookupResponse>(`/api/auth/pair/lookup?code=${encodeURIComponent(code)}`),
  /** Trusted device: arm the pairing → single-use approveToken. */
  pairApprove: (body: PairApproveBody) =>
    request<PairApproveResponse>('/api/auth/pair/approve', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  /** Trusted device: deliver the ECIES-sealed vault payload. */
  pairDeliver: (body: PairDeliverBody) =>
    request<{ ok: boolean }>('/api/auth/pair/deliver', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  // ── MODERATION — on-device safety verification report ──
  /** Reports severe-violation content from on-device verification; a
   *  passing report BANS the reporter's account and revokes its sessions.
   *  429 = rate limited (1/min), 400 = validation failure. */
  reportModeration: (body: ModerationReportBody) =>
    request<ModerationReportResponse>('/api/moderation/report', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  // users
  searchUsers: (q: string) =>
    request<PublicUser[]>(`/api/users?q=${encodeURIComponent(q)}`),
  patchProfile: (body: ProfilePatchBody) =>
    request<{ user: AuthPayload['user'] }>('/api/users', { method: 'PATCH', body: JSON.stringify(body) }),
  getUser: (id: string) => request<PublicUser>(`/api/users/${id}`),

  // ── PRIVACY CENTER (server-enforced settings + blocks + 2FA) ──
  getPrivacy: () => request<PrivacyStateDto>('/api/privacy'),
  putPrivacy: (body: { server?: Record<string, unknown>; client?: Record<string, unknown> }) =>
    request<PrivacyStateDto>('/api/privacy', { method: 'PUT', body: JSON.stringify(body) }),
  getBlocks: () => request<{ blocks: BlockedUserDto[] }>('/api/privacy/blocks'),
  blockUser: (userId: string, note?: string) =>
    request<{ ok: boolean }>('/api/privacy/blocks', {
      method: 'POST',
      body: JSON.stringify({ userId, note }),
    }),
  unblockUser: (userId: string) =>
    request<{ ok: boolean }>(`/api/privacy/blocks?userId=${encodeURIComponent(userId)}`, {
      method: 'DELETE',
    }),
  totpStatus: () => request<{ enabled: boolean; pending: boolean }>('/api/auth/totp'),
  totpSetup: () =>
    request<{ secret: string; otpauth: string }>('/api/auth/totp', {
      method: 'POST',
      body: JSON.stringify({ action: 'setup' }),
    }),
  totpEnable: (code: string) =>
    request<{ ok: boolean }>('/api/auth/totp', {
      method: 'POST',
      body: JSON.stringify({ action: 'enable', code }),
    }),
  totpDisable: (password: string, code?: string) =>
    request<{ ok: boolean }>('/api/auth/totp', {
      method: 'POST',
      body: JSON.stringify({ action: 'disable', password, code }),
    }),
  totpVerifyLogin: (loginToken: string, code: string, rememberMe?: boolean) =>
    request<AuthPayload>('/api/auth/totp', {
      method: 'POST',
      body: JSON.stringify({ action: 'verify-login', loginToken, code, rememberMe }),
    }),

  // ── ZERO-KNOWLEDGE RECOVERY / PASSWORD RESET ──
  /** Public: the sealed kit wrap + salts for a username (no phrase ever
   *  crosses the wire — only client-derived fingerprints do). */
  recoveryStatus: (username: string) =>
    request<RecoveryStatusPayload>(
      `/api/auth/recovery?username=${encodeURIComponent(username)}`,
    ),
  /** Step 1 — prove possession of the phrase, mint a single-use token. */
  resetRequest: (body: ResetRequestBody) =>
    request<ResetRequestResponse>('/api/auth/reset', {
      method: 'POST',
      body: JSON.stringify({ action: 'request', ...body }),
    }),
  /** Step 2 — consume the token, rotate password + vault, sign in. */
  resetConfirm: (body: ResetConfirmBody, rememberMe?: boolean) =>
    request<AuthPayload>('/api/auth/reset', {
      method: 'POST',
      body: JSON.stringify({ action: 'confirm', ...body, rememberMe }),
    }),
  /** Authenticated: save / rotate the recovery kit (+ optional PQ key). */
  saveRecoveryKit: (body: SaveRecoveryBody) =>
    request<{ savedAt: string; pqPublished: boolean }>('/api/account/recovery', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  /** Authenticated: arm / disarm the duress PIN (zero-knowledge). */
  duressArm: (body: DuressArmBody) =>
    request<{ armed: boolean }>('/api/account/duress', {
      method: 'POST',
      body: JSON.stringify({ action: 'arm', ...body }),
    }),
  duressDisarm: () =>
    request<{ armed: boolean }>('/api/account/duress', {
      method: 'POST',
      body: JSON.stringify({ action: 'disarm' }),
    }),

  // contacts (personal address book — own DB rows per user)
  contacts: () =>
    request<{ contacts: import('@/lib/contracts').ContactDTO[] }>('/api/contacts'),
  addContact: (body: import('@/lib/contracts').AddContactBody) =>
    request<{ contact: import('@/lib/contracts').ContactDTO }>('/api/contacts', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  removeContact: (userId: string) =>
    request<{ ok: boolean }>(`/api/contacts?userId=${encodeURIComponent(userId)}`, {
      method: 'DELETE',
    }),

  // ── STATUS — WhatsApp-style 24h ephemeral updates (E2EE) ──
  /** Feed: my statuses + every status a contact addressed to me. */
  getStatus: () => request<import('@/lib/contracts').StatusFeedDTO>('/api/status'),
  /** Post a sealed status (ciphertext + per-viewer wrapped keys only). */
  postStatus: (body: import('@/lib/contracts').PostStatusBody) =>
    request<import('@/lib/contracts').StatusFeedDTO>('/api/status', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  /** Delete my own status early (expiresAt < 24h). */
  deleteStatus: (id: string) =>
    request<{ ok: boolean }>(`/api/status?id=${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  // my data — live database pull for the signed-in user
  myData: () =>
    request<{ data: import('@/lib/contracts').MyDataDTO }>('/api/account/data'),

  // sessions
  sessions: () => request<SessionDTO[]>('/api/sessions'),
  revokeSession: (id: string) => request<{ ok: boolean }>(`/api/sessions/${id}`, { method: 'DELETE' }),
  revokeOtherSessions: () => request<{ revoked: number }>('/api/sessions', { method: 'DELETE' }),

  // conversations
  conversations: () => request<{ conversations: ConversationDTO[] } | ConversationDTO[]>(
    '/api/conversations',
  ),
  createConversation: (body: CreateConversationBody) =>
    request<{ conversation: ConversationDTO; created: boolean }>('/api/conversations', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  conversation: (id: string) =>
    request<{ conversation: ConversationDTO }>(`/api/conversations/${id}`),
  /** GROUP metadata (name / avatar) — OWNER/ADMIN only. */
  patchGroup: (id: string, body: GroupPatchBody) =>
    request<{
      conversation: { id: string; name: string | null; avatar: string | null; keyEpoch: number; updatedAt: string }
    }>(`/api/conversations/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),
  /** Disband a GROUP — OWNER only. Purges every member/message/key row. */
  disbandGroup: (id: string) =>
    request<DisbandResponse>(`/api/conversations/${id}`, { method: 'DELETE' }),
  /** Add a member to a GROUP (OWNER/ADMIN only) — bumps keyEpoch. */
  addGroupMember: (id: string, userId: string) =>
    request<AddMemberResponse>(`/api/conversations/${id}/members`, {
      method: 'POST',
      body: JSON.stringify({ userId }),
    }),
  /** Kick a member from a GROUP (OWNER/ADMIN only). */
  removeGroupMember: (id: string, userId: string) =>
    request<RemoveMemberResponse>(`/api/conversations/${id}/members`, {
      method: 'DELETE',
      body: JSON.stringify({ userId }),
    }),
  /** Self-leave a GROUP (the OWNER leaving disbands it entirely). */
  leaveGroup: (id: string) =>
    request<RemoveMemberResponse>(`/api/conversations/${id}/members`, {
      method: 'DELETE',
      body: JSON.stringify({}),
    }),
  messages: (id: string, limit = 200, before?: string, beforeId?: string) =>
    request<{ messages: MessageDTO[] }>(
      `/api/conversations/${id}/messages?limit=${limit}${
        before ? `&before=${encodeURIComponent(before)}${beforeId ? `&beforeId=${encodeURIComponent(beforeId)}` : ''}` : ''
      }`,
    ),
  sendMessage: (id: string, body: SendMessageBody) =>
    request<{ message: MessageDTO }>(`/api/conversations/${id}/messages`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  /** EDIT a message (sender only, 15-minute window) — re-sealed E2EE
   * ciphertext replaces the row; `editedAt` marks it in every client. */
  editMessage: (conversationId: string, messageId: string, body: SendMessageBody) =>
    request<{ ok: boolean; editedAt: string }>(
      `/api/conversations/${conversationId}/messages/${messageId}`,
      {
        method: 'PATCH',
        body: JSON.stringify(body),
      },
    ),
  /** Change the personal account password (keeps the current session,
   * revokes every other session). The vault blob/salt are the re-sealed
   * E2EE vault packed under the NEW password (ISA2-001: without them the
   * next fresh sign-in could never unlock the old-password-sealed vault). */
  changeAccountPassword: (
    currentPassword: string,
    newPassword: string,
    vault?: { blob: string; salt: string },
  ) =>
    request<{ ok: boolean }>('/api/account/password', {
      method: 'POST',
      body: JSON.stringify({
        currentPassword,
        newPassword,
        ...(vault ? { vaultBlob: vault.blob, vaultSalt: vault.salt } : {}),
      }),
    }),
  /** Retract a message EVERYWHERE (sender only) — hard-deletes the row. */
  deleteMessageEverywhere: (conversationId: string, messageId: string) =>
    request<DeleteMessageResponse>(
      `/api/conversations/${conversationId}/messages/${messageId}`,
      {
        method: 'DELETE',
        body: JSON.stringify({ mode: 'EVERYONE' }),
      },
    ),
  markRead: (id: string) =>
    request<{ lastReadAt: string }>(`/api/conversations/${id}/read`, { method: 'POST' }),
  keys: (id: string) => request<{ keys: WrappedKeyDTO[] }>(`/api/conversations/${id}/keys`),
  postKeys: (id: string, body: PostKeysBody) =>
    request<{ ok: boolean; stored: number }>(`/api/conversations/${id}/keys`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  // X3DH prekey bundles (public halves only; privates never leave the device)
  prekeyStatus: () =>
    request<{
      signedPrekeyId: number | null
      oneTimeRemaining: number
      consumedKeyIds: number[]
      pqSignedPrekeyId?: number | null
      pqOneTimeRemaining?: number
    }>('/api/prekeys?self=1'),
  uploadPrekeys: (body: {
    prekeys: Array<{
      keyId: number
      pubJwk: ErJWK
      signature: string
      isOneTime: boolean
      pqPubJwk?: { k: 'ml-kem-1024'; pk: string }
      pqSignature?: string
    }>
  }) =>
    request<{ ok: boolean; stored: number }>('/api/prekeys', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  fetchPrekeys: (userId: string) =>
    request<{
      identityKey: ErJWK
      signingKey: ErJWK
      signedPrekey: { keyId: number; pubJwk: ErJWK; signature: string }
      oneTimePrekey: { keyId: number; pubJwk: ErJWK } | null
      /** PQXDH: peer's ML-KEM-1024 public key (null for legacy accounts). */
      pqPubKey: { k: string; pk: string } | null
      /** PURE POST-QUANTUM — ML-DSA-65 public key + ML-KEM prekey halves. */
      pqSigningKey?: { k: string; pk: string } | null
      pqSignedPrekey?: { keyId: number; pubJwk: { k: string; pk: string }; signature?: string | null } | null
      pqOneTimePrekey?: { keyId: number; pubJwk: { k: string; pk: string }; signature?: string | null } | null
    }>(`/api/prekeys?userId=${encodeURIComponent(userId)}`),
  /** Publish the account's ML-DSA-65 public signing key (pure-PQ upgrade).
   *  pqPublicKey (device ML-KEM-1024) is optional-but-recommended: it is the
   *  wrap target for group keys + PQKEM-INIT payloads on devices that never
   *  re-provisioned. Idempotent. */
  publishPQSigning: (pqSigningPublicKey: string, pqPublicKey?: string) =>
    request<{ ok: boolean; publishedAt: string; kem: boolean }>('/api/account/pq-signing', {
      method: 'POST',
      body: JSON.stringify({ pqSigningPublicKey, ...(pqPublicKey ? { pqPublicKey } : {}) }),
    }),

  // media
  uploadMedia: (body: UploadMediaBody) =>
    request<{ id: string; mimeType: string; size: number }>('/api/media', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  media: (id: string) => request<MediaDTO>(`/api/media/${id}`),

  // ── 5 GB chunked uploads (disk-backed, survives updates) ──
  uploadInit: (body: UploadInitBody) =>
    request<UploadInitResponse>('/api/media/init', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  /** Sends one RAW encrypted chunk (ArrayBuffer). */
  uploadChunk: (uploadId: string, n: number, chunk: ArrayBuffer) =>
    fetch(`/api/media/chunk?uploadId=${uploadId}&n=${n}`, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: chunk,
    }).then(async (res) => {
      if (!res.ok) throw new ApiError(res.status, (await res.json().catch(() => ({}))).error ?? `HTTP ${res.status}`)
      return { ok: true as const, received: (chunk.byteLength || 0) }
    }),
  uploadFinalize: (body: UploadFinalizeBody) =>
    request<UploadFinalizeResponse>('/api/media/finalize', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  // ── Security monitor + breach intelligence ──
  securityMonitor: () => request<SecurityMonitorDTO>('/api/security/monitor'),
  securityEvents: (limit = 100) =>
    request<SecurityEventDTO[]>(`/api/security/events?limit=${limit}`),
  breachCatalog: (q?: string) =>
    request<{ breaches: import('@/lib/contracts').BreachInfoDTO[]; catalogSize: number; source: string }>(
      `/api/security/breaches${q ? `?q=${encodeURIComponent(q)}` : ''}`,
    ),
  // ── E2EE key backup + rotation ──
  keyBackupStatus: () => request<KeyBackupStatus>('/api/key-backup'),
  createKeyBackup: (body: CreateKeyBackupBody) =>
    request<KeyBackupStatus>('/api/key-backup', { method: 'POST', body: JSON.stringify(body) }),
  rotateKeys: (body: RotateKeysBody) =>
    request<{ ok: boolean; rotatedAt: string; roomsRekeyed: number }>('/api/key-backup', {
      method: 'PUT',
      body: JSON.stringify(body),
    }),

  // ── Irreversible account deletion ──
  /** DELETE /api/account — wipes the whole account. Real accounts must
   *  re-authenticate with their password (test artifacts skip it). */
  deleteAccount: (body: { password: string }) =>
    request<{ deleted: boolean }>('/api/account', {
      method: 'DELETE',
      body: JSON.stringify(body),
    }),

  // ── Account durability (permanent accounts — the database signal) ──
  durabilityStatus: () =>
    request<import('@/lib/contracts').DurabilityStatus>('/api/account/durability'),
  durabilityAction: (action: 'sync' | 'verify' | 'selftest') =>
    request<import('@/lib/contracts').DurabilityStatusExtended>('/api/account/durability', {
      method: 'POST',
      body: JSON.stringify({ action }),
    }),
  /** Download the personal recovery envelope (POST + password re-auth). */
  durabilityExport: async (body: { password: string; totp?: string }): Promise<Blob> => {
    const headers: Record<string, string> = { 'content-type': 'application/json' }
    if (authToken) headers.Authorization = `Bearer ${authToken}`
    const res = await fetch('/api/account/durability/export', {
      method: 'POST',
      credentials: 'same-origin',
      headers,
      body: JSON.stringify(body),
    })
    if (!res.ok) {
      const data = (await res.json().catch(() => ({}))) as { error?: string }
      throw new ApiError(res.status, data?.error ?? `HTTP ${res.status}`)
    }
    return res.blob()
  },

  // ── Public secure-chat community directory ──
  community: (q?: string) =>
    request<import('@/lib/contracts').CommunityDTO[]>(
      `/api/community${q ? `?q=${encodeURIComponent(q)}` : ''}`,
    ),
  createCommunity: (name: string, topic: string) =>
    request<{ conversation: import('@/lib/contracts').CommunityDTO }>('/api/community', {
      method: 'POST',
      body: JSON.stringify({ name, topic }),
    }),
  joinCommunity: (code: string) =>
    request<{ conversation: ConversationDTO; joined: boolean }>('/api/community/join', {
      method: 'POST',
      body: JSON.stringify({ code }),
    }),

  // ── Key transparency (auditable key directory) ──
  keyTransparency: (userId: string) =>
    request<{
      userId: string
      entries: Array<{
        seq: number
        identityKey: string
        signingKey: string
        prevHash: string
        hash: string
        createdAt: string
      }>
      chainOk: boolean
      headHash: string | null
    }>(`/api/key-transparency?userId=${encodeURIComponent(userId)}`),
}

/** Normalize the conversations list response (array or {conversations}). */
export function asConversationList(data: unknown): ConversationDTO[] {
  if (Array.isArray(data)) return data as ConversationDTO[]
  const obj = data as { conversations?: ConversationDTO[] }
  return obj?.conversations ?? []
}
