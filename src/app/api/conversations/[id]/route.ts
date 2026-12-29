// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — GET/PATCH/DELETE /api/conversations/[id]
// GET    — single conversation for the authenticated member.
// PATCH  — GROUP metadata { name?, avatar? } — OWNER/ADMIN only.
// DELETE — disband a GROUP — OWNER only; purges every member row,
//          message, wrapped key and media asset, then the group's
//          entity-store mirror file (SecurityEvent GROUP_DISBANDED).
// The server stores ONLY opaque ciphertext; it can never read
// message content. Small builders are duplicated per route file
// on purpose (task constraint: exactly these files).
// ─────────────────────────────────────────────────────────────
import { NextRequest, NextResponse } from 'next/server'
import { Prisma } from '@prisma/client'
import { rmSync } from 'fs'
import { db } from '@/lib/db'
import { requireUser, HttpError, errorResponse, toPublicUser, logSecurityEvent, validateAvatarDataUrl, assertBoundedBody, USER_PUBLIC_SELECT } from '@/lib/auth'
import {
  ConversationDTO,
  ConversationType,
  ErJWK,
  GroupPatchBody,
  MessageDTO,
  MessageKind,
} from '@/lib/contracts'
import { MESSAGE_WITH_RELS_INCLUDE } from '@/lib/serial-selects'
import { writeGroupFile, purgeGroupFile } from '@/lib/entity-store'

type MessageWithRels = Prisma.MessageGetPayload<{ include: typeof MESSAGE_WITH_RELS_INCLUDE }>
// AUD-PERF: members serialize through toPublicUser — select the public
// columns instead of full User rows (vault/backup blobs never needed here).
type ConversationWithRels = Prisma.ConversationGetPayload<{ include: typeof CONV_DETAIL_INCLUDE }>

const CONV_DETAIL_INCLUDE = {
  members: { select: { userId: true, role: true, lastReadAt: true, user: { select: USER_PUBLIC_SELECT } }, orderBy: { joinedAt: 'asc' as const } },
  messages: {
    where: { OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] },
    orderBy: { createdAt: 'desc' },
    take: 1,
    include: MESSAGE_WITH_RELS_INCLUDE,
  },
} satisfies Prisma.ConversationInclude

function parseJwk(raw: string): ErJWK {
  try {
    return JSON.parse(raw) as ErJWK
  } catch {
    return { kty: 'EC', crv: 'P-256' }
  }
}

function toMessageDTO(m: MessageWithRels): MessageDTO {
  return {
    id: m.id,
    conversationId: m.conversationId,
    senderId: m.senderId,
    kind: m.kind as MessageKind,
    ciphertext: m.ciphertext,
    iv: m.iv,
    signature: m.signature,
    mediaId: m.mediaId,
    replyToId: m.replyToId,
    media: m.media ? { id: m.media.id, mimeType: m.media.mimeType, size: m.media.size } : null,
    ttlSeconds: m.ttlSeconds,
    expiresAt: m.expiresAt ? m.expiresAt.toISOString() : null,
    createdAt: m.createdAt.toISOString(),
    sender: {
      id: m.sender.id,
      displayName: m.sender.displayName,
      accent: m.sender.accent,
      avatar: m.sender.avatar,
      publicIdentityKey: parseJwk(m.sender.publicIdentityKey),
      signingPublicKey: parseJwk(m.sender.signingPublicKey),
      pqSigningPublicKey: m.sender.pqSigningPubKey ? (JSON.parse(m.sender.pqSigningPubKey) as { k: string; pk: string }) : null,
    },
  }
}

async function buildConversationDTO(
  conv: ConversationWithRels,
  meId: string,
): Promise<ConversationDTO> {
  const now = new Date()
  const myMember = conv.members.find((m) => m.userId === meId)
  const lastReadAt = myMember ? myMember.lastReadAt : new Date(0)
  const unread = await db.message.count({
    where: {
      conversationId: conv.id,
      createdAt: { gt: lastReadAt },
      senderId: { not: meId },
      OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
    },
  })
  const last = conv.messages.length > 0 ? conv.messages[0] : null
  // Key healing roster: users holding a wrapped room key at the current version.
  const keys = await db.conversationKey.findMany({
    where: { conversationId: conv.id },
    select: { forUserId: true, keyVersion: true },
  })
  const keyVersion = keys.reduce((max, k) => Math.max(max, k.keyVersion), 0)
  const keyHolders = keys.filter((k) => k.keyVersion === keyVersion).map((k) => k.forUserId)
  return {
    id: conv.id,
    type: conv.type as ConversationType,
    name: conv.name,
    isPublic: conv.isPublic,
    topic: conv.topic,
    joinCode: conv.isPublic ? conv.joinCode : null,
    createdAt: conv.createdAt.toISOString(),
    updatedAt: conv.updatedAt.toISOString(),
    members: conv.members.map((m) => toPublicUser(m.user)),
    // AUDIT FIX (governance parity): the single-conversation DTO shipped NO
    // memberRoles — only the list route did — so the add/kick UI's fallback
    // (members[0] = creator) decided permissions here, and Prisma returns
    // members in unspecified order. Same contract as the list route now.
    memberRoles: Object.fromEntries(conv.members.map((m) => [m.userId, m.role])),
    keyHolders,
    keyVersion,
    keyEpoch: conv.keyEpoch,
    lastMessage: last ? toMessageDTO(last) : null,
    unread,
    lastReadAt: lastReadAt.toISOString(),
  }
}

async function assertMember(conversationId: string, userId: string): Promise<void> {
  const member = await db.conversationMember.findUnique({
    where: { conversationId_userId: { conversationId, userId } },
    select: { id: true },
  })
  if (!member) throw new HttpError(404, 'CONVERSATION NOT FOUND')
}

/**
 * Resolves the acting OWNER of a group: the member holding role OWNER,
 * falling back to the earliest-joined member for legacy groups created
 * before roles existed (their creator is the first member).
 */
async function resolveOwner(conversationId: string): Promise<string | null> {
  const members = await db.conversationMember.findMany({
    where: { conversationId },
    orderBy: { joinedAt: 'asc' },
    select: { userId: true, role: true },
  })
  if (members.length === 0) return null
  return members.find((m) => m.role === 'OWNER')?.userId ?? members[0].userId
}

/** Full group disband: conversation + members + messages + keys + media. */
async function disbandGroup(conversationId: string, actorId: string): Promise<void> {
  // Collect referenced media BEFORE the cascade deletes the rows.
  const messages = await db.message.findMany({
    where: { conversationId },
    select: { mediaId: true },
  })
  const mediaIds = [...new Set(messages.map((m) => m.mediaId).filter((x): x is string => !!x))]
  await db.conversation.delete({ where: { id: conversationId } }) // cascades members/keys/messages
  for (const mediaId of mediaIds) {
    try {
      // ISA-019: keep assets that another surviving message still references.
      if ((await db.message.count({ where: { mediaId } })) > 0) continue
      const asset = await db.mediaAsset.findUnique({ where: { id: mediaId } })
      if (asset) {
        if (asset.storagePath) {
          try {
            rmSync(asset.storagePath, { force: true })
          } catch {
            /* best-effort disk unlink */
          }
        }
        await db.mediaAsset.delete({ where: { id: mediaId } })
      }
    } catch {
      /* asset may already be gone */
    }
  }
  purgeGroupFile(conversationId)
  logSecurityEvent(actorId, 'GROUP_DISBANDED', `GROUP ${conversationId} DISBANDED — ALL ROWS AND DISK MIRROR PURGED`)
}

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const me = await requireUser(req)
    const { id } = await params

    await assertMember(id, me.id)

    const conv = await db.conversation.findUnique({
      where: { id },
      include: CONV_DETAIL_INCLUDE,
    })
    if (!conv) throw new HttpError(404, 'CONVERSATION NOT FOUND')

    return NextResponse.json({ conversation: await buildConversationDTO(conv, me.id) })
  } catch (err) {
    return errorResponse(err)
  }
}

// ── PATCH: GROUP metadata (name / avatar) — OWNER/ADMIN only ──

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const me = await requireUser(req)
    const { id } = await params

    const myMember = await db.conversationMember.findUnique({
      where: { conversationId_userId: { conversationId: id, userId: me.id } },
    })
    if (!myMember) throw new HttpError(404, 'CONVERSATION NOT FOUND')

    const conv = await db.conversation.findUnique({ where: { id }, select: { type: true } })
    if (!conv) throw new HttpError(404, 'CONVERSATION NOT FOUND')
    if (conv.type !== 'GROUP') throw new HttpError(400, 'DIRECT CONVERSATIONS HAVE NO METADATA')

    // Governance: OWNER or ADMIN only (legacy groups with no OWNER/ADMIN
    // fall back to their earliest member — the creator).
    const members = await db.conversationMember.findMany({
      where: { conversationId: id },
      orderBy: { joinedAt: 'asc' },
      select: { userId: true, role: true },
    })
    const hasGovernor = members.some((m) => m.role === 'OWNER' || m.role === 'ADMIN')
    const isGovernor = myMember.role === 'OWNER' || myMember.role === 'ADMIN'
    const actingOwner = !hasGovernor && members[0]?.userId === me.id
    if (hasGovernor ? !isGovernor : !actingOwner) {
      throw new HttpError(403, 'ONLY OWNERS OR ADMINS CAN EDIT THIS GROUP')
    }

    // SECURITY (audit M-3): group PATCH can carry a ≤400KB avatar — 600KB bound.
    assertBoundedBody(req, 786_432)
    const body = (await req.json().catch(() => null)) as Partial<GroupPatchBody> | null
    if (!body || typeof body !== 'object') throw new HttpError(400, 'INVALID BODY')

    const data: { name?: string; avatar?: string | null; updatedAt?: Date } = {}

    if (body.name !== undefined) {
      const name = String(body.name).trim()
      if (name.length < 1 || name.length > 64) {
        throw new HttpError(400, 'NAME REQUIRED (1..64 CHARS)')
      }
      data.name = name
    }

    if (body.avatar !== undefined) {
      if (body.avatar === null || body.avatar === '') {
        data.avatar = null
      } else {
        const av = String(body.avatar)
        const avErr = validateAvatarDataUrl(av)
        if (avErr) throw new HttpError(400, avErr)
        if (av.length > 400_000) {
          throw new HttpError(400, 'GROUP AVATAR TOO LARGE (MAX 400 KB)')
        }
        data.avatar = av
      }
    }

    if (Object.keys(data).length === 0) throw new HttpError(400, 'NOTHING TO UPDATE')

    const updated = await db.conversation.update({
      where: { id },
      data: { ...data, updatedAt: new Date() },
    })

    // ENTITY-STORE mirror — the group tier carries the new metadata.
    await writeGroupFile(id)

    return NextResponse.json({ conversation: { id: updated.id, name: updated.name, avatar: updated.avatar, keyEpoch: updated.keyEpoch, updatedAt: updated.updatedAt.toISOString() } })
  } catch (err) {
    return errorResponse(err)
  }
}

// ── DELETE: disband a GROUP — OWNER (creator) only ────────────

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const me = await requireUser(req)
    const { id } = await params

    const myMember = await db.conversationMember.findUnique({
      where: { conversationId_userId: { conversationId: id, userId: me.id } },
    })
    if (!myMember) throw new HttpError(404, 'CONVERSATION NOT FOUND')

    const conv = await db.conversation.findUnique({ where: { id }, select: { type: true } })
    if (!conv) throw new HttpError(404, 'CONVERSATION NOT FOUND')
    if (conv.type !== 'GROUP') {
      throw new HttpError(400, 'DIRECT CONVERSATIONS CANNOT BE DISBANDED — DELETE YOUR ACCOUNT OR LEAVE BY REMOVING THE CHAT')
    }

    const ownerId = await resolveOwner(id)
    if (ownerId !== me.id) throw new HttpError(403, 'ONLY THE GROUP OWNER CAN DISBAND IT')

    await disbandGroup(id, me.id)

    return NextResponse.json({ deleted: true, groupId: id })
  } catch (err) {
    return errorResponse(err)
  }
}
