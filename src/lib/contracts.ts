// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER BY KAYAN ERKAMA — shared contracts (client + server)
// Single source of truth for DTOs, API payloads and socket events.
// ─────────────────────────────────────────────────────────────

/** JSON Web Key (SPKI-derived JWK for public, PKCS8-derived for private). */
export interface ErJWK {
  kty: string
  crv: string
  x?: string
  y?: string
  d?: string
  ext?: boolean
  key_ops?: string[]
}

export const DEFAULT_SETTINGS: UserSettings = {
  theme: 'light', // base mode (light | dark) — the 42-theme registry layers on top
  themeId: 'silk', // id in the theme registry (see src/lib/themes.ts) — the owner's design language
  ringtone: 'real-ring', // incoming call ringtone (real sample pack; synth ids remain)
  notificationSound: 'real-ping', // message notification sound id (real sample pack)
  backgroundAlerts: true, // desktop notifications + sound when tab hidden
  ipShield: true, // privacy mode: hide emails, relay-only call transport, no IP logging
  callQuality: '1080p', // default WebRTC call profile (720p | 1080p | 2160p)
  readReceipts: true,
  typingIndicators: true,
  presence: true,
  glyphPulses: true,
  defaultTtl: 0, // 0 = never self-destruct; otherwise seconds
  cipherScope: true,
  privacyCurtain: true, // blur conversation content when the tab is unfocused (privacy-first default)
  ghostMode: false, // GHOST MODE — hide online presence + last-seen from everyone
  autoLockMinutes: 0, // PANIC LOCK idle auto-reseal (0 = off; user opt-in)
  notifPrivacy: 'full', // notification content tier (full | sender | stealth)
}

export interface UserSettings {
  /** Base mode preference. Persisted so a custom session restores the look. */
  theme: 'light' | 'dark'
  /** Registry theme id — one of ~40 themes (src/lib/themes.ts). */
  themeId: string
  /** Web-Audio ringtone id for incoming calls. */
  ringtone: string
  /** Web-Audio notification sound id for incoming messages. */
  notificationSound: string
  /** Sound + desktop notification when the tab is in the background. */
  backgroundAlerts: boolean
  /** IP SHIELD — privacy mode: emails hidden behind usernames, no IP logging, relay-only calls. */
  ipShield: boolean
  /** Default call quality profile for WebRTC calls. */
  callQuality: '720p' | '1080p' | '2160p'
  readReceipts: boolean
  typingIndicators: boolean
  presence: boolean
  glyphPulses: boolean
  defaultTtl: number
  cipherScope: boolean
  /** PRIVACY CURTAIN — blur conversation content whenever the tab loses focus. */
  privacyCurtain?: boolean
  /** GHOST MODE — never broadcast presence/last-seen; you appear offline always. */
  ghostMode?: boolean
  /** PANIC LOCK — re-seal the vault automatically after N idle minutes
   *  (0 = never; pointer/key/scroll activity resets the idle timer). */
  autoLockMinutes?: number
  /** NOTIFICATION PRIVACY — how much a system notification may reveal:
   *  'full' (sender + chat), 'sender' (name only, no chat),
   *  'stealth' (generic UCXP alert — not even the sender's name). */
  notifPrivacy?: 'full' | 'sender' | 'stealth'
  /** WALK-BY GUARD — on-device bystander shield: when enabled the front
   *  camera is opened (low-res, never uploaded) and the on-device face
   *  DETECTOR veils the chat whenever a non-baseline face is seen
   *  (someone walking by / leaning over). Detection-only, opt-in. */
  walkByGuard?: boolean
  /** UI ZOOM (accessibility) — scales the whole app surface: 90 / 100 / 110. */
  uiZoom?: '90' | '100' | '110'
  /** SEND WITH ENTER — on (default): Enter sends, Shift+Enter adds a line.
   *  Off: Enter adds a line and only Ctrl/Cmd+Enter sends — the classic
   *  "I sent a half-finished message" guard (Slack / Telegram behaviour). */
  sendWithEnter?: boolean
  /** REDUCE MOTION — disables non-essential transitions and animations
   *  (also honours the OS prefers-reduced-motion setting). */
  reducedMotion?: boolean
  /** COMPACT CHATS — tighter message rows and list spacing for power users. */
  compactChats?: boolean
  /** MARKDOWN-LITE — render **bold** / *italic* / ~~/code/```/links in
   *  bubbles. Escape-free React-node renderer (never injects HTML). */
  markdown?: boolean
  /** CHAT FONT SCALE — accessibility bubble text size. */
  fontScale?: 's' | 'm' | 'l' | 'xl'
  /** 24-HOUR CLOCK in message timestamps. */
  clock24?: boolean
  /** COMPOSER SPELLCHECK textarea attribute (default on). */
  spellcheck?: boolean
}

export function parseSettings(raw: string | null | undefined): UserSettings {
  if (!raw) return { ...DEFAULT_SETTINGS }
  try {
    return { ...DEFAULT_SETTINGS, ...JSON.parse(raw) }
  } catch {
    return { ...DEFAULT_SETTINGS }
  }
}

/** Account status — ACTIVE or BANNED (on-device 6/6 verification + server
 *  secondary validation; see /api/moderation/report). */
export type UserStatus = 'ACTIVE' | 'BANNED'

/** Publicly visible user record (public keys included, secrets never).
 *  PRIVACY: accounts are USERNAME-ONLY — no email addresses exist anywhere
 *  in the system. Discovery happens through @usernames. */
export interface PublicUser {
  id: string
  /** Public @handle for discovery — lowercase [a-z0-9_], searchable. */
  username: string | null
  displayName: string
  bio: string | null
  accent: string
  /** Profile picture — public data-URL image (≤ 400 KB), null = monogram avatar. */
  avatar: string | null
  publicIdentityKey: ErJWK
  signingPublicKey: ErJWK
  /** Post-quantum public key (ML-KEM-1024) — JSON {k:'ml-kem-1024',pk} or null
   *  when the account has not upgraded yet. Peers use it for hybrid wraps. */
  pqPublicKey?: { k: string; pk: string } | null
  /** PURE POST-QUANTUM SIGNING — ML-DSA-65 public key (FIPS 204). */
  pqSigningPublicKey?: { k: string; pk: string } | null
  createdAt: string
  lastSeenAt: string | null
  /** Moderation state (additive) — always present on auth payloads / profiles. */
  status?: UserStatus
  /** TRUE only for structural owner handles (ucxpofficial / legacy ucxp) —
  *  lets the client render owner surfaces without hardcoding names. */
  isOwner?: boolean
  /** Populated when the account is BANNED — the enforcement reason. */
  bannedReason?: string | null
  /** GROUP conversations the requester and this user are BOTH members of
   *  (only populated on GET /api/users/[id]). */
  mutualGroups?: MutualGroupDTO[]
}

/** A group shared between the requester and a target user. */
export interface MutualGroupDTO {
  id: string
  name: string | null
  /** Group avatar — public data-URL image, null = monogram. */
  avatar: string | null
}

/** Auth / me response. `vault` enables SSSS-style key restore on new devices.
 *  `sessionToken` lets the client authenticate to the realtime mini-service (socket.io).
 *  TOTP LOGIN STAGE 1: when the account has 2FA enabled the login route answers
 *  200 { totpRequired: true, loginToken } — no user, no session yet. The client
 *  must exchange the 120-second single-use loginToken + a valid authenticator
 *  code at /api/auth/totp (action verify-login) to receive the real AuthPayload. */
export interface AuthPayload {
  user: PublicUser & { settings: UserSettings }
  vault: { blob: string; salt: string } | null
  sessionToken?: string
  totpRequired?: boolean
  loginToken?: string
}

/** TOTP LOGIN STAGE 1 response shape — { totpRequired: true, loginToken }
 *  with NO user/session yet. api.login returns this union; the store
 *  branches on `totpRequired` before any `user` access. */
export type LoginResponse = AuthPayload | { totpRequired: true; loginToken: string }

export interface SessionDTO {
  id: string
  userAgent: string | null
  createdAt: string
  lastUsedAt: string
  expiresAt: string
  current: boolean
}

export type MessageKind =
  | 'TEXT'
  | 'IMAGE'
  | 'FILE'
  | 'REACTION'
  // ── SUPER-APP WAVE kinds (all sealed E2EE envelopes, relay-blind) ──
  | 'INK' // SECRET INK — hold-to-reveal text {t:'ink', text}
  | 'CAPSULE' // TIME CAPSULE — sealed until unlockAt {t:'capsule', text, unlockAt}
  | 'BURN' // BURN AFTER READ — melts on read {t:'burn', text}
  | 'SIGNAL' // client protocol signals {t:'burnack', targetId} — never rendered
  | 'POLL' // mini-app poll {t:'poll', qid, question, options[]}
  | 'VOTE' // poll vote envelope {t:'vote', qid, optionIdx} — metadata-grade
  | 'ROLL' // provably fair game {t:'roll', game, sides?, value, salt, commit}
  | 'IOU' // E2EE wallet {t:'iou', op, amountCents, currency, who, note, uid}
  | 'SYSTEM'

/** What travels through the wire. The server can only store these opaque fields. */
export interface MessageDTO {
  id: string
  conversationId: string
  senderId: string
  kind: MessageKind
  /** WhatsApp-style reply: id of the quoted message (null = normal message). */
  replyToId: string | null
  ciphertext: string
  iv: string
  signature: string | null
  /** PURE POST-QUANTUM — ML-DSA-65 envelope signature. */
  signaturePq?: string | null
  mediaId: string | null
  media: { id: string; mimeType: string; size: number } | null
  ttlSeconds: number | null
  expiresAt: string | null
  createdAt: string
  /** Set when the sender re-sealed (edited) this message — "edited" marker.
   *  Optional so older cached clients keep parsing; null = never edited. */
  editedAt?: string | null
  /**
   * CLIENT-ONLY delivery state (optimistic-echo wave). Never leaves the
   * sender's device — the server and the wire never see these fields.
   *   pending → awaiting the server ack; bubble renders dimmed + clock
   *   failed  → server rejected / network died; bubble offers RETRY
   */
  pending?: boolean
  failed?: boolean
  sender: Pick<
    PublicUser,
    'id' | 'displayName' | 'accent' | 'avatar' | 'publicIdentityKey' | 'signingPublicKey' | 'pqSigningPublicKey'
  >
}

export type ConversationType = 'DIRECT' | 'GROUP'

export interface ConversationDTO {
  id: string
  type: ConversationType
  name: string | null
  isPublic: boolean
  topic: string | null
  /** 6-char join code — members may share it to let others join the community. */
  joinCode: string | null
  createdAt: string
  updatedAt: string
  members: PublicUser[]
  /** userIds holding a wrapped room key for the current keyVersion (key healing). */
  keyHolders: string[]
  keyVersion: number
  /** userId → ConversationMember.role (OWNER | ADMIN | MEMBER). Optional so
   *  older cached clients keep parsing; group governance UI reads it with a
   *  members[0]-is-creator fallback. */
  memberRoles?: Record<string, string>
  /** Server-side membership-change counter — a NEW value means the roster
   *  changed and remaining members must rotate the room session. */
  keyEpoch: number
  lastMessage: MessageDTO | null
  unread: number
  lastReadAt: string
}

export interface WrappedKeyDTO {
  id: string
  conversationId: string
  fromUserId: string
  forUserId: string
  wrappedKey: string
  iv: string
  /** ML-KEM-1024 ciphertext when this wrap is POST-QUANTUM HYBRID
  *  (KEK = HKDF(ECDH_ss || ML-KEM_ss)). null = classical-only legacy wrap. */
  pqCt?: string | null
  /** 'PQ' = pure ML-KEM KEK (no ECDH); null = legacy hybrid/classical. */
  wrapMode?: 'PQ' | 'HYBRID' | null
  keyVersion: number
  createdAt: string
}

// ── STATUS (WhatsApp-style 24h ephemeral updates, E2EE) ──────

/** A per-viewer ECDH-wrapped status content key (poster → viewer). */
export interface StatusKeyDTO {
  forUserId: string
  wrappedKey: string
  iv: string
  keyVersion: number
}

/** A status row — the server only ever holds ciphertext + wrapped keys. */
export interface StatusDTO {
  id: string
  userId: string
  user: PublicUser
  ciphertext: string
  iv: string
  /** Keys addressed to ME (my wrapped copy). For my OWN statuses the
   *  server returns every key so the client can unwrap with (self→self). */
  keys: StatusKeyDTO[]
  createdAt: string
  expiresAt: string
}

export interface StatusAudienceMemberDTO {
  id: string
  username: string
  displayName: string
  /** Public ECDH identity key (JWK JSON string) — null if the row is stale. */
  publicIdentityKey: string | null
}

export interface StatusFeedDTO {
  statuses: StatusDTO[]
  /** AUDIT F14: the MUTUAL status audience — everyone entitled to see my
   *  statuses = my contacts ∪ users who have ME as a contact. The poster
   *  wraps a content key for every member so reciprocal-but-not-stored
   *  contacts ("followers") are no longer silently excluded. */
  audience?: StatusAudienceMemberDTO[]
}

export interface PostStatusBody {
  /** Client-generated row id (crypto-random) — the HKDF domain the
   *  per-viewer key wraps are bound to, so it must exist BEFORE the
   *  keys are wrapped. */
  id: string
  ciphertext: string
  iv: string
  /** One wrapped content key per recipient (my contacts + myself). */
  keys: StatusKeyDTO[]
}

export interface MediaDTO {
  id: string
  mimeType: string
  size: number
  ciphertext: string
  iv: string
}

// ── API request bodies ──────────────────────────────────────

export interface RegisterBody {
  password: string
  displayName: string
  /** Optional public handle; auto-generated from displayName when omitted. */
  username?: string
  publicIdentityKey: ErJWK
  signingPublicKey: ErJWK
  vaultBlob: string
  vaultSalt: string
  /** Post-quantum ML-KEM-1024 public half (JSON {k:'ml-kem-1024',pk:base64}).
  *  The private half travels only inside the sealed vaultBlob. */
  pqPublicKey?: string
  /** ML-DSA-65 public signing key (canonical JSON). */
  pqSigningPublicKey?: string
  /** Optional device fingerprint token — registrations from a device with an
   *  ACTIVE BanRecord are blocked (ban enforcement survives deletion). */
  deviceToken?: string
  rememberMe?: boolean
}

export interface LoginBody {
  /** USERNAME ONLY — accounts have no email addresses. */
  username: string
  password: string
  rememberMe?: boolean
  /** Optional device fingerprint token — stored on the session row. */
  deviceToken?: string
}

// ── ZERO-KNOWLEDGE RECOVERY / RESET ──────────────────────────

/** GET /api/auth/recovery?username=… — the public reset surface.
 *  AUDIT FIX (AUD-010): the sealed wrap is released only AFTER a valid
 *  proof — this public lookup returns salts only. */
export interface RecoveryStatusPayload {
  hasRecovery: boolean
  /** Salt for the verifier derivation the client recomputes. */
  verifierSalt?: string
  /** Salt of the phrase-sealed wrap (needed to open it once earned). */
  wrapSalt?: string
}

/** POST /api/auth/reset {action:'request'} body + response. */
export interface ResetRequestBody {
  username: string
  /** Hex fingerprint of PBKDF2(phrase, verifierSalt) — proof of possession. */
  proof: string
}
export interface ResetRequestResponse {
  token: string
  expiresInSec: number
  /** Released with the token (valid proof earned it — AUD-010). */
  wrapBlob?: string
  wrapSalt?: string
}

/** POST /api/auth/reset {action:'confirm'} — completes the reset. */
export interface ResetConfirmBody {
  username: string
  token: string
  password: string
  vaultBlob: string
  vaultSalt: string
  /** PQ public key to (re)publish with the reset (JSON string). */
  pqPublicKey?: string
  /** ML-DSA-65 public signing key to (re)publish (JSON string). */
  pqSigningPublicKey?: string
}

/** POST /api/account/recovery — save the kit (authenticated). */
export interface SaveRecoveryBody {
  recoveryWrapBlob: string
  recoveryWrapSalt: string
  recoveryVerifier: string
  recoveryVerifierSalt: string
  /** Optional: publish / rotate the PQ public key with the same request. */
  pqPublicKey?: string
  /** Re-auth: rotating the reset kit must require the account password. */
  password: string
}

/** POST /api/account/duress {action:'arm'} — zero-knowledge PIN verifier. */
export interface DuressArmBody {
  verifier: string
  salt: string
}
export interface DuressFireBody {
  username: string
  proof: string
}

/** Identity re-provisioning: fresh E2EE keys + vault sealed with the login
 *  password, uploaded right after a login that found no server vault
 *  (owner-level password reset / irrecoverable blob). The account always
 *  survives — only the cryptographic identity is re-issued, and the change
 *  is recorded in the key-transparency chain + durability ledger. */
export interface ReprovisionBody {
  publicIdentityKey: ErJWK
  signingPublicKey: ErJWK
  vaultBlob: string
  vaultSalt: string
  /** ISA-003: re-authentication — login password (and TOTP if enabled). */
  password: string
  totp?: string
  /** Optional ML-KEM-1024 public key generated with the new identity. */
  pqPublicKey?: { k: string; pk: string } | null
  /** ML-DSA-65 public signing key generated with the new identity. */
  pqSigningPublicKey?: string
}

export interface ProfilePatchBody {
  displayName?: string
  bio?: string | null
  accent?: string
  /** Claim/replace the public handle (lowercase [a-z0-9_]{3,24}). */
  username?: string
  /** Profile picture as a data-URL image (≤ 400 KB); null removes it. */
  avatar?: string | null
  settings?: Partial<UserSettings>
}

export interface CreateConversationBody {
  type: ConversationType
  userIds: string[] // DIRECT: [other]; GROUP: [all others]
  name?: string
  /** GROUP only — listed in the public community directory, joinable by code. */
  isPublic?: boolean
  topic?: string
  /** GROUP only — group avatar as a data-URL image (≤ 400 KB). */
  avatar?: string | null
}

/** PATCH /api/conversations/[id] — GROUP metadata (OWNER/ADMIN only). */
export interface GroupPatchBody {
  name?: string
  /** Group avatar data-URL (≤ 400 KB); null removes it. */
  avatar?: string | null
}

/** POST /api/conversations/[id]/members — add a member (OWNER/ADMIN only). */
export interface AddMemberBody {
  userId: string
}

/** DELETE /api/conversations/[id]/members — { userId } kicks (OWNER/ADMIN),
 *  an empty body (or omitted userId) is a self-leave (OWNER leaving disbands). */
export interface RemoveMemberBody {
  userId?: string
}

/** DELETE /api/conversations/[id]/messages/[messageId] — retract handling.
 *  'EVERYONE' hard-deletes the row server-side (sender only);
 *  'ME' deletes it client-side only ({ deleted: true }). */
export interface DeleteMessageBody {
  mode: 'EVERYONE' | 'ME'
}

/** DELETE /api/conversations/[id] — OWNER-only disband. */
export interface DisbandResponse {
  deleted: boolean
  groupId: string
}

/** POST /api/conversations/[id]/members response. */
export interface AddMemberResponse {
  added: boolean
  userId: string
  role: 'MEMBER' | 'ADMIN' | 'OWNER'
  keyEpoch: number
}

/** DELETE /api/conversations/[id]/members response. */
export interface RemoveMemberResponse {
  removed: boolean
  /** The conversation was fully disbanded (purged) instead. */
  disbanded?: boolean
  keyEpoch?: number
}

/** DELETE /api/conversations/[id]/messages/[messageId] response. */
export interface DeleteMessageResponse {
  deleted: boolean
  /** 'ME' retracts are client-local only — nothing was stored/removed. */
  mode?: 'EVERYONE' | 'ME'
}

// ── QR LINK (scan-to-sign-in device pairing) contracts ──────
// UCXP-LINK-v1: the JOINING device generates an ephemeral ECDH P-256 keypair,
// posts ONLY its public key and gets a short human-typeable code. An already
// unlocked device scans/types the code, verifies the QR-bound integrity
// fragment against the server-held public key, then seals the account's
// private identity keys (vault payload) to that key with ECIES:
//   ECDH(ephemeral, linkPub) → HKDF-SHA256 → AES-256-GCM.
// The relay stores ciphertext of the keys it can never open.

/** Payload encoded inside the QR image + shown as the manual code. */
export interface PairRequestResponse {
  /** 8-char A-Z (minus ambiguous) code — also rendered as text under the QR. */
  code: string
  /** ISO expiry (120 s window). */
  expiresAt: string
}

/** GET /api/auth/pair/poll — what the joining device sees while waiting. */
export type PairPollResponse =
  | { status: 'PENDING'; expiresAt: string }
  | {
      status: 'APPROVED'
      sessionToken: string
      /** Full auth-grade profile (settings included) — mirrors login. */
      user: PublicUser & { settings: UserSettings }
      /** ECIES envelope sealing the vault payload for the joining device. */
      wrapped: { ephPub: ErJWK; iv: string; ct: string }
    }
  | { status: 'EXPIRED' }

/** GET /api/auth/pair/lookup — trusted-device pre-approval verification. */
export interface PairLookupResponse {
  linkPub: ErJWK
  /** 16-hex fragment of SHA-256(canonical linkPub) — must match the QR. */
  frag: string
  createdAt: string
  expiresAt: string
}

/** POST /api/auth/pair/approve — arms the single-use deliver token. */
export interface PairApproveBody {
  code: string
}
export interface PairApproveResponse {
  /** One-shot token, valid ≤ 60 s, required by /pair/deliver. */
  approveToken: string
  expiresAt: string
}

/** POST /api/auth/pair/deliver — trusted device posts the ECIES-wrapped vault. */
export interface PairDeliverBody {
  approveToken: string
  ephPub: ErJWK
  iv: string
  ct: string
}

export interface SendMessageBody {
  kind: MessageKind
  ciphertext: string
  iv: string
  signature?: string
  /** PURE POST-QUANTUM — ML-DSA-65 signature over the same transcript. */
  signaturePq?: string
  ttlSeconds?: number
  mediaId?: string
  /** WhatsApp-style reply — id of the quoted message in the same conversation. */
  replyToId?: string
}

export interface PostKeysBody {
  keys: Array<{
    forUserId: string
    wrappedKey: string
    iv: string
    keyVersion?: number
    /** Optional ML-KEM-1024 ciphertext (hybrid wraps only). */
    pqCt?: string
    /** 'PQ' = pure ML-KEM KEK (no ECDH); omit = legacy hybrid. */
    wrapMode?: 'PQ' | 'HYBRID'
  }>
}

export interface UploadMediaBody {
  ciphertext: string
  iv: string
  size: number
}

// ── Socket events (mini-service on :3005) ───────────────────
// Client connects with io('/?XTransformPort=3005', { auth: { token } })

export interface SocketAuthResult {
  ok: boolean
  userId: string
  conversationIds: string[]
  onlineUserIds: string[]
}

export type GlyphPattern = 'pulse' | 'cylon' | 'heartbeat' | 'confirm'

// Socket payload types
export interface AuthTokenPayload { token: string }
export interface JoinPayload { conversationId: string }
export interface TypingC2SPayload { conversationId: string; isTyping: boolean }
export interface MessageNewPayload { conversationId: string; message: MessageDTO }
export interface TypingPayload { conversationId: string; userId: string; isTyping: boolean }
export interface ReceiptPayload { conversationId: string; userId: string; lastReadAt: string }
export interface ReceiptC2SPayload { conversationId: string; lastReadAt: string }
export interface PresencePayload { userId: string; online: boolean; onlineUserIds?: string[] }
export interface VerifiedC2SPayload { toUserId: string; byDisplayName: string }
export interface VerifiedPayload { byUserId: string; byDisplayName: string }
export interface GlyphC2SPayload { toUserId: string; pattern: GlyphPattern }
export interface GlyphPayload { fromUserId: string; pattern: GlyphPattern }
/** Emitted by the relay when this socket's membership was revoked server-side. */
export interface ConvRevokedPayload { conversationId: string }

/** client → server (listener-function form for socket.io typing) */
export interface C2SEvents {
  'erk:auth': (p: AuthTokenPayload) => void
  'erk:join': (p: JoinPayload) => void
  'erk:typing': (p: TypingC2SPayload) => void
  'erk:message': (p: MessageNewPayload) => void
  'erk:receipt': (p: ReceiptC2SPayload) => void
  'erk:verified': (p: VerifiedC2SPayload) => void
  'erk:glyph': (p: GlyphC2SPayload) => void
}

/** server → client (listener-function form for socket.io typing) */
export interface S2CEvents {
  'erk:auth:ok': (p: SocketAuthResult) => void
  'erk:auth:error': (p: { error: string }) => void
  'erk:message:new': (p: MessageNewPayload) => void
  'erk:typing': (p: TypingPayload) => void
  'erk:receipt': (p: ReceiptPayload) => void
  'erk:presence': (p: PresencePayload) => void
  'erk:verified': (p: VerifiedPayload) => void
  'erk:glyph': (p: GlyphPayload) => void
  'erk:conv:revoked': (p: ConvRevokedPayload) => void
  'erk:auth:revoked': (p: { reason: string }) => void
}

/** GET /api/socket-auth (Bearer token) — used by the realtime service to authenticate sockets. */
export interface SocketAuthResponse {
  userId: string
  conversationIds: string[]
  /** conversationId → member userIds (lets the relay fan out to user rooms). */
  members: Record<string, string[]>
  /** GHOST MODE — relay excludes this identity from all presence broadcasting. */
  ghostMode?: boolean
}

// ── Misc ────────────────────────────────────────────────────

export const SESSION_COOKIE = 'erkama_session'
export const REMEMBER_COOKIE = 'erkama_remember'

export interface CipherEnvelope {
  /** message id or local temp id */
  id: string
  conversationId: string
  fromUserId: string
  iv: string
  ciphertext: string
  bytes: number
  algorithm: string
  createdAt: number
  /** Set when the sender re-sealed (edited) this message — drives the
   *  "edited" marker; absent/null = never edited. */
  editedAt?: string | null
}

// ── Community directory (public GROUP conversations) ────────

/** Public community discoverable in the directory / joinable by code. */
export interface CommunityDTO {
  id: string
  name: string
  topic: string | null
  joinCode: string
  createdAt: string
  updatedAt: string
  memberCount: number
  isMember: boolean
}

export interface JoinCommunityBody {
  /** 6-char join code (or community id). */
  code: string
}

// ── CONTACTS (personal address book) ─────────────────────────

/** A saved contact — always pulls fresh from the database. */
export interface ContactDTO {
  id: string
  targetUserId: string
  nickname: string | null
  createdAt: string
  user: PublicUser
}

export interface AddContactBody {
  userId: string
  nickname?: string | null
}

// ── MY DATA (per-user database panel) ────────────────────────
/** Everything here is a LIVE pull from the database — the user's own
 *  place in it: profile row, conversations, messages, media, contacts,
 *  ledger anchor. Survives every update (see durability). */
export interface MyDataDTO {
  account: {
    id: string
    username: string | null
    displayName: string
    createdAt: string
    hasAvatar: boolean
    isTest: boolean
  }
  counts: {
    conversations: number
    direct: number
    groups: number
    messagesSent: number
    mediaAssets: number
    contacts: number
    sessions: number
    ledgerEntries: number
  }
  storage: {
    inlineBytes: number
    diskFiles: number
    diskBytes: number
  }
  ledger: {
    firstSignalAt: string | null
    lastSignalAt: string | null
    chainOk: boolean
    diskSnapshot: boolean
    permanent: boolean
  }
}

// ── Security monitor (auto lockdown + breach intelligence) ────

export type SecurityEventKind =
  | 'LOGIN_OK'
  | 'LOGIN_FAIL'
  | 'LOGIN_NEW_DEVICE'
  | 'LOCKDOWN'
  | 'UNLOCK'
  | 'KEY_ROTATION'
  | 'KEY_BACKUP'
  | 'KEY_BACKUP_RESTORE'
  | 'ACCOUNT_DELETION'
  | 'SESSIONS_PURGED'
  | 'BREACH_CHECK'
  | 'BAN_ENFORCED'
  | 'GROUP_DISBANDED'
  | 'TOTP_FAIL'
  | 'TOTP_ENABLED'
  | 'TOTP_DISABLED'
  | 'PRIVACY_CHANGED'
  | 'USER_BLOCKED'
  | 'USER_UNBLOCKED'
  | 'LINK_APPROVED'
  | 'LINK_DELIVERED'
  | 'OWNER_IMMUNITY_REVIEW'
  | 'OWNER_IMMUNITY_SELFHEAL'
  | 'OWNER_IMMUNITY_REPORT'
  | 'MOD_REVIEW_BAN'
  | 'MOD_REVIEW_PASS'
  | 'UNBAN_BY_OWNER'

export interface SecurityEventDTO {
  id: string
  kind: SecurityEventKind
  detail: string | null
  createdAt: string
}

/** Lockdown status — GET /api/security/monitor. */
export interface SecurityMonitorDTO {
  failedLoginCount: number
  lockedUntil: string | null
  locked: boolean
  activeSessions: number
  keyBackupAt: string | null
  keyBackupHint: string | null
  lastEvents: SecurityEventDTO[]
}

/** One entry of the real public breach catalog (HaveIBeenPwned). */
export interface BreachInfoDTO {
  name: string
  domain: string
  breachDate: string
  addedDate: string
  pwnCount: number
  dataClasses: string[]
  verified: boolean
}

// ── E2EE key rotation + passphrase backup ────────────────────

/** GET /api/key-backup — status of the passphrase-sealed key backup. */
export interface KeyBackupStatus {
  hasBackup: boolean
  hint: string | null
  createdAt: string | null
}

export interface CreateKeyBackupBody {
  /** AES-GCM blob sealing the full key export, keyed by PBKDF2(passphrase). */
  backupBlob: string
  backupSalt: string
  /** Optional reminder (never the passphrase itself). */
  hint?: string | null
}

export interface RotateKeysBody {
  /** New SSSS vault sealed with the (new) password. */
  vaultBlob: string
  vaultSalt: string
  /** New public identity + signing keys (JWK JSON). */
  publicIdentityKey: ErJWK
  signingPublicKey: ErJWK
  /** Re-wrapped conversation keys under the new identity for every room. */
  wrappedKeys: Array<{
    conversationId: string
    forUserId: string
    wrappedKey: string
    iv: string
    keyVersion: number
    /** ML-KEM-1024 ciphertext when the member has a PQ public key. */
    pqCt?: string
  }>
  /** ISA-003: re-authentication — current login password (and TOTP if enabled). */
  password: string
  totp?: string
  /** Optional ML-KEM-1024 public key (preserved or freshly generated). */
  pqPublicKey?: { k: string; pk: string } | null
  /** Optionally also refresh the downloadable passphrase backup in the same action. */
  backupBlob?: string
  backupSalt?: string
  backupHint?: string | null
}

// ── Chunked E2EE file transport (up to 5 GB, disk-backed) ──────

export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024 * 1024 // 5 GB
export const CHUNK_BYTES = 4 * 1024 * 1024 // 4 MiB client chunks (raw encrypted bytes)

/** POST /api/media/init → begin a disk-backed upload session. */
export interface UploadInitBody {
  size: number
  chunkCount: number
}

export interface UploadInitResponse {
  uploadId: string
}

/** POST /api/media/finalize — close the upload and register the asset. */
export interface UploadFinalizeBody {
  uploadId: string
  iv: string // base64 IV of the first chunk (the file IV base)
  size: number
  chunkCount: number
}

export interface UploadFinalizeResponse {
  id: string
  mimeType: string
  size: number
}

// ── WebRTC calls (1:1 + group mesh over the realtime relay) ────

export type CallQualityProfile = '720p' | '1080p' | '2160p'
export type CallKind = 'audio' | 'video'

/** C2S — originate a call inside a conversation. */
export interface CallInviteC2SPayload {
  conversationId: string
  callId: string
  kind: CallKind
  quality: CallQualityProfile
}
/** S2C — members of the conversation receive the ring. */
export interface CallRingPayload extends CallInviteC2SPayload {
  fromUserId: string
  fromDisplayName: string
  ts: number
}
export interface CallJoinPayload { callId: string }
export interface CallJoinedPayload { callId: string; userId: string; displayName: string }
export interface CallLeavePayload { callId: string; userId: string }
export interface CallHangupC2SPayload { callId: string }
export interface CallHangupPayload { callId: string; reason: string }
/** Raw WebRTC SDP/ICE relayed peer-to-peer through the trusted relay. */
export interface CallSignalC2SPayload { callId: string; toUserId: string; data: unknown }
export interface CallSignalPayload { callId: string; fromUserId: string; data: unknown }
/** Live peer state broadcast inside an active call. */
export interface CallStateC2SPayload {
  callId: string
  mic: boolean
  cam: boolean
  screen: boolean
}
export interface CallStatePayload {
  callId: string
  userId: string
  mic: boolean
  cam: boolean
  screen: boolean
}

// ── Account durability (the registration database signal) ─────
// Every registration writes an append-only, hash-chained REGISTER signal
// containing the full restore snapshot (credentials included, never
// plaintext) + mirrors it to db/accounts/<id>.json. Boot reconcile replays
// both, so accounts survive updates/removals — usernames, passwords, keys
// and settings keep working (whole-school deployment guarantee).

export type LedgerKind = 'REGISTER' | 'SYNC' | 'RESTORED' | 'DELETED'

export interface DurabilityStatus {
  /** A REGISTER/SYNC signal exists for this account. */
  hasLedger: boolean
  kind: LedgerKind | null
  entries: number
  firstSignalAt: string | null
  lastSignalAt: string | null
  /** Recomputed hash chain — tampering is provable. */
  chainOk: boolean
  /** Disk mirror present + digest verified. */
  diskSnapshot: boolean
  diskSnapshotAt: string | null
  diskDigestOk: boolean
  /** Real accounts are permanent — deletion is blocked server-side. */
  permanent: boolean
  isTest: boolean
}

export interface DurabilityChainCheck {
  ok: boolean
  entries: number
  brokenAt: string | null
}

export interface DurabilitySelfTestStep {
  step: string
  pass: boolean
  detail?: string
}

export interface DurabilitySelfTestResult {
  ok: boolean
  steps: DurabilitySelfTestStep[]
  error?: string
}

export interface DurabilityStatusExtended extends DurabilityStatus {
  chain?: DurabilityChainCheck
  selfTest?: DurabilitySelfTestResult
}

// ── MODERATION / on-device safety verification report ────────

export type ModerationCategory = 'CSAM' | 'SEVERE_ABUSE' | 'TERRORISM' | 'EXPLOITATION'

/** POST /api/moderation/report (auth required) — the device's on-device
 *  safety verification passed 6/6 times on severe-violation content and
 *  reports it. The server re-validates and enforces the ban. */
export interface ModerationReportBody {
  deviceToken: string
  category: ModerationCategory
  /** EXACTLY 6 confidence scores — every score must be ≥ 0.85. */
  confidenceScores: number[]
  /** Opaque evidence metadata (no plaintext content) — stored as JSON. */
  evidenceMeta?: unknown
  /** Optional ECDSA P-256 / SHA-256 (base64) signature by the reporter's
   *  signing key over the canonical JSON {category,confidenceScores}. */
  signature?: string
}

export interface ModerationReportResponse {
  banned: boolean
  reason: string
  category: ModerationCategory
  confidence: number
}

// ── Web Audio sound registry ids ─────────────────────────────
// Two families:
//   'real-*'  — REAL recorded-style samples shipped from /sounds/real/*.mp3
//               (warm additive-synthesis masters, studio-tuned). Default pack.
//   (bare ids) — synthesized at runtime with the Web Audio API — zero assets.
// 'custom' = a user-uploaded ringtone (decoded with the Web Audio API,
// persisted locally on the device — never uploaded to any server).
export type SoundId =
  | 'none'
  | 'real-ping'
  | 'real-chime'
  | 'real-ring'
  | 'real-alarm'
  | 'real-pop'
  | 'real-swoosh'
  | 'glyph'
  | 'dot-pulse'
  | 'redalert'
  | 'ghost'
  | 'doto'
  | 'cipher'
  | 'heartbeat'
  | 'cylon'
  | 'custom'

export type RingtoneId = SoundId

/** Call events extend the realtime socket maps. */
export interface C2SEvents {
  'erk:auth': (p: AuthTokenPayload) => void
  'erk:join': (p: JoinPayload) => void
  'erk:typing': (p: TypingC2SPayload) => void
  'erk:message': (p: MessageNewPayload) => void
  'erk:receipt': (p: ReceiptC2SPayload) => void
  'erk:verified': (p: VerifiedC2SPayload) => void
  'erk:glyph': (p: GlyphC2SPayload) => void
  'erk:call:invite': (p: CallInviteC2SPayload) => void
  'erk:call:join': (p: CallJoinPayload) => void
  'erk:call:leave': (p: CallJoinPayload) => void
  'erk:call:hangup': (p: CallHangupC2SPayload) => void
  'erk:call:signal': (p: CallSignalC2SPayload) => void
  'erk:call:state': (p: CallStateC2SPayload) => void
}

/** server → client (listener-function form for socket.io typing) */
export interface S2CEvents {
  'erk:auth:ok': (p: SocketAuthResult) => void
  'erk:auth:error': (p: { error: string }) => void
  'erk:message:new': (p: MessageNewPayload) => void
  'erk:typing': (p: TypingPayload) => void
  'erk:receipt': (p: ReceiptPayload) => void
  'erk:presence': (p: PresencePayload) => void
  'erk:verified': (p: VerifiedPayload) => void
  'erk:glyph': (p: GlyphPayload) => void
  'erk:call:ring': (p: CallRingPayload) => void
  'erk:call:joined': (p: CallJoinedPayload) => void
  'erk:call:leave': (p: CallLeavePayload) => void
  'erk:call:hangup': (p: CallHangupPayload) => void
  'erk:call:signal': (p: CallSignalPayload) => void
  'erk:call:state': (p: CallStatePayload) => void
  'erk:auth:revoked': (p: { reason: string }) => void
}
