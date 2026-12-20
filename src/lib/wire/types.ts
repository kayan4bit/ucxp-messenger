// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — shared Wire-protocol contracts.
// Wire-native shapes used by BOTH the Next.js API surface and the
// client. The server only ever handles OPAQUE base64 ciphertext;
// message content is Proteus-encrypted client-side (Wire's model).
// ─────────────────────────────────────────────────────────────

export const REALTIME_PORT = 3005
export const PREKEY_UPLOAD_COUNT = 24

/** Wire prekey bundle JSON ({id, key}) — opaque to the server. */
export interface PreKeyJSON {
  id: number
  key: string
}

/** Public user record (no secrets). */
export interface PublicUserDTO {
  id: string
  username: string
  displayName: string
  accent: string
  /** Public profile picture (data URL) — null when unset. */
  picture?: string | null
  createdAt: string
}

/** Registered Wire client (device) belonging to a user. */
export interface ClientDTO {
  clientId: string
  userId: string
  label: string
  identityPublic: string
  createdAt: string
}

/** Conversation roster entry (Wire conversation shape). */
export interface ConversationDTO {
  id: string
  kind: number // 0 self | 1 direct | 2 group
  name: string | null
  creatorId: string
  members: PublicUserDTO[]
  lastActivityAt: string
  createdAt: string
}

/** A received delivery row for MY client — plaintext never here. */
export interface EnvelopeDTO {
  id: string
  messageId: string
  conversationId: string
  senderUserId: string
  senderClientId: string
  sender: PublicUserDTO | null
  payload: string // opaque base64 Proteus ciphertext
  isPreKey: boolean
  state: number
  createdAt: string
}

/** POST /conversations/:id — Wire's per-client message envelope map:
 *  recipients: { [userId]: { [clientId]: { content, prekey } } } */
export interface WireRecipientContent {
  content: string
  prekey: boolean
}
export type WireRecipientsMap = Record<string, Record<string, WireRecipientContent>>

export interface SendMessageBody {
  sender: string // sender clientId
  recipients: WireRecipientsMap
}

/** Local decrypted message in the UI cache. */
export interface ChatMessage {
  id: string
  conversationId: string
  senderUserId: string
  senderClientId: string
  sender: PublicUserDTO | null
  text: string
  state: number
  createdAt: string
  local: boolean
}

/** NotificationEvent payload (Wire-style notification stream). */
export interface NotifyEvent {
  id: number
  type: 'conversation.new' | 'conversation.message' | 'conversation.read' | 'user.typing' | 'presence.update'
  conversationId?: string
  payload: string
  createdAt: string
}

/** GET /api/stats — public counters. */
export interface StatsDTO {
  registered: number
  online: number
  conversations: number
  messages: number
}

/** GET /api/socket-auth — realtime handshake (Bearer). */
export interface SocketAuthResponse {
  userId: string
  conversationIds: string[]
  members: Record<string, string[]>
}

export const APP_NAME = 'UCXP MESSENGER'
