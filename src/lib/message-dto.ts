import { Prisma } from '@prisma/client'
import { ErJWK, MessageDTO, MessageKind } from '@/lib/contracts'

// ─────────────────────────────────────────────────────────────
// Canonical Message → DTO mapper.
//
// The conversations list, the conversation detail, the message list and the
// message PATCH endpoint all serialise the same row shape; they each carried
// their own copy, which is how a new DTO field (editedAt) can end up served
// by three of the four routes.
// ─────────────────────────────────────────────────────────────

export type MessageWithRels = Prisma.MessageGetPayload<{ include: { sender: true; media: true } }>

export function parseJwk(raw: string): ErJWK {
  try {
    return JSON.parse(raw) as ErJWK
  } catch {
    return { kty: 'EC', crv: 'P-256' }
  }
}

export function toMessageDTO(m: MessageWithRels): MessageDTO {
  return {
    id: m.id,
    conversationId: m.conversationId,
    senderId: m.senderId,
    kind: m.kind as MessageKind,
    replyToId: m.replyToId,
    ciphertext: m.ciphertext,
    iv: m.iv,
    signature: m.signature,
    mediaId: m.mediaId,
    media: m.media ? { id: m.media.id, mimeType: m.media.mimeType, size: m.media.size } : null,
    ttlSeconds: m.ttlSeconds,
    expiresAt: m.expiresAt ? m.expiresAt.toISOString() : null,
    createdAt: m.createdAt.toISOString(),
    editedAt: m.editedAt ? m.editedAt.toISOString() : null,
    sender: {
      id: m.sender.id,
      displayName: m.sender.displayName,
      accent: m.sender.accent,
      avatar: m.sender.avatar,
      publicIdentityKey: parseJwk(m.sender.publicIdentityKey),
      signingPublicKey: parseJwk(m.sender.signingPublicKey),
    },
  }
}
