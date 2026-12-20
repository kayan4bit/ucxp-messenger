// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — server-side DTO mappers.
// Every JSON body the API emits is shaped here, mirroring the
// Wire-native contracts in '@/lib/wire/types'. The server only
// ever serialises metadata — message content stays opaque.
// ─────────────────────────────────────────────────────────────
import type { ClientDevice, Conversation, Message, MessageEnvelope, User } from '@prisma/client'
import type { ClientDTO, ConversationDTO, EnvelopeDTO, PublicUserDTO } from '@/lib/wire/types'

/** Public user record — no secrets ever cross this boundary. */
export function toPublicUser(user: User): PublicUserDTO {
  return {
    id: user.id,
    username: user.username,
    displayName: user.displayName,
    accent: user.accent,
    picture: user.picture,
    createdAt: user.createdAt.toISOString(),
  }
}

/** Registered Wire client (device) belonging to a user. */
export function toClientDTO(client: ClientDevice): ClientDTO {
  return {
    clientId: client.clientId,
    userId: client.userId,
    label: client.label,
    identityPublic: client.identityPublic,
    createdAt: client.createdAt.toISOString(),
  }
}

/** Conversation roster entry; members ordered by displayName. */
export function toConversationDTO(conversation: Conversation, memberUsers: readonly User[]): ConversationDTO {
  const members = memberUsers.map(toPublicUser)
  members.sort((a, b) => a.displayName.localeCompare(b.displayName) || a.id.localeCompare(b.id))
  return {
    id: conversation.id,
    kind: conversation.kind,
    name: conversation.name,
    creatorId: conversation.creatorId,
    members,
    lastActivityAt: conversation.lastActivityAt.toISOString(),
    createdAt: conversation.createdAt.toISOString(),
  }
}

/** Delivery row → wire DTO; the sender is joined through Message. */
export function toEnvelopeDTO(
  envelope: MessageEnvelope & {
    message: Pick<Message, 'senderUserId' | 'senderClientId'> & { sender: User | null }
  },
): EnvelopeDTO {
  return {
    id: envelope.id,
    messageId: envelope.messageId,
    conversationId: envelope.conversationId,
    senderUserId: envelope.message.senderUserId,
    senderClientId: envelope.message.senderClientId,
    sender: envelope.message.sender ? toPublicUser(envelope.message.sender) : null,
    payload: envelope.payload,
    isPreKey: envelope.isPreKey,
    state: envelope.state,
    createdAt: envelope.createdAt.toISOString(),
  }
}
