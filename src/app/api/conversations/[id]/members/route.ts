// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — /api/conversations/[id]/members
// POST   { userId }        — add a member (OWNER/ADMIN only);
//                            bumps keyEpoch (Megolm-style rotation
//                            signal) and drops the joiner's wrapped
//                            keys so fresh distribution is required.
// DELETE { userId }        — kick a member (OWNER/ADMIN only).
// DELETE {}               — self-leave; the OWNER leaving (or the
//                            last member leaving) disbands the whole
//                            group with a full purge.
// The server stores ONLY opaque ciphertext; it can never read
// message content. Small builders are duplicated per route file
// on purpose (task constraint: exactly these files).
// ─────────────────────────────────────────────────────────────
import { NextRequest, NextResponse } from 'next/server'
import { rmSync } from 'fs'
import { db } from '@/lib/db'
import { requireUser, HttpError, errorResponse, logSecurityEvent, assertBoundedBody } from '@/lib/auth'
import { AddMemberBody, AddMemberResponse, RemoveMemberBody, RemoveMemberResponse } from '@/lib/contracts'
import { writeGroupFile, purgeGroupFile } from '@/lib/entity-store'
import { revokeRealtimeMembership } from '@/lib/realtime-revoke'
import { isBlockedPair, getOrCreatePrivacy, audienceAllows } from '@/lib/privacy-server'

async function getConversation(conversationId: string) {
  const conv = await db.conversation.findUnique({ where: { id: conversationId } })
  if (!conv) throw new HttpError(404, 'CONVERSATION NOT FOUND')
  return conv
}

async function getMyMember(conversationId: string, userId: string) {
  const member = await db.conversationMember.findUnique({
    where: { conversationId_userId: { conversationId, userId } },
  })
  if (!member) throw new HttpError(404, 'CONVERSATION NOT FOUND')
  return member
}

/**
 * Governance check: is the caller an OWNER/ADMIN? Legacy groups created
 * before roles existed have no OWNER/ADMIN — their earliest member (the
 * creator) acts as the governor.
 */
async function isGovernor(conversationId: string, userId: string): Promise<boolean> {
  const members = await db.conversationMember.findMany({
    where: { conversationId },
    orderBy: { joinedAt: 'asc' },
    select: { userId: true, role: true },
  })
  const mine = members.find((m) => m.userId === userId)
  if (!mine) return false
  if (mine.role === 'OWNER' || mine.role === 'ADMIN') return true
  const hasGovernor = members.some((m) => m.role === 'OWNER' || m.role === 'ADMIN')
  if (hasGovernor) return false
  return members[0]?.userId === userId
}

/** Resolves the acting OWNER (role OWNER, else earliest member). */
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

// ── POST: add a member (OWNER/ADMIN) ─────────────────────────

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const me = await requireUser(req)
    const { id } = await params

    await getMyMember(id, me.id)
    const conv = await getConversation(id)
    if (conv.type !== 'GROUP') throw new HttpError(400, 'MEMBERS CAN ONLY BE ADDED TO GROUPS')

    if (!(await isGovernor(id, me.id))) {
      throw new HttpError(403, 'ONLY OWNERS OR ADMINS CAN ADD MEMBERS')
    }

    assertBoundedBody(req, 16_384)
    const body = (await req.json().catch(() => null)) as Partial<AddMemberBody> | null
    if (!body || typeof body !== 'object' || typeof body.userId !== 'string' || !body.userId) {
      throw new HttpError(400, 'INVALID BODY — userId REQUIRED')
    }

    const target = await db.user.findUnique({ where: { id: body.userId }, select: { id: true, status: true } })
    if (!target) throw new HttpError(404, 'USER NOT FOUND')
    if (target.status === 'BANNED') throw new HttpError(403, 'ACCOUNT BANNED')

    // ── PRIVACY: the invitee controls who may add them to groups
    // (whoCanInvite) and hard blocks refuse the add entirely.
    if (await isBlockedPair(me.id, target.id)) {
      throw new HttpError(403, 'BLOCKED RELATIONSHIP — INVITE REFUSED')
    }
    const targetPrivacy = await getOrCreatePrivacy(target.id)
    if (!(await audienceAllows(targetPrivacy.whoCanInvite, me.id, target.id))) {
      throw new HttpError(403, 'USER DOES NOT ACCEPT GROUP INVITES FROM YOU')
    }

    const existing = await db.conversationMember.findUnique({
      where: { conversationId_userId: { conversationId: id, userId: body.userId } },
    })
    if (existing) throw new HttpError(409, 'USER IS ALREADY A MEMBER')

    // New member — fresh wrapped keys must be distributed for the new epoch.
    await db.conversationMember.create({
      data: { conversationId: id, userId: body.userId, role: 'MEMBER', joinedAt: new Date() },
    })
    await db.conversationKey.deleteMany({ where: { conversationId: id, forUserId: body.userId } })
    const updated = await db.conversation.update({
      where: { id },
      data: { keyEpoch: { increment: 1 }, updatedAt: new Date() },
    })

    // ENTITY-STORE mirror — the group tier carries the new roster.
    await writeGroupFile(id)

    const res: AddMemberResponse = {
      added: true,
      userId: body.userId,
      role: 'MEMBER',
      keyEpoch: updated.keyEpoch,
    }
    return NextResponse.json(res)
  } catch (err) {
    return errorResponse(err)
  }
}

// ── DELETE: kick { userId } / self-leave {} ───────────────────

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const me = await requireUser(req)
    const { id } = await params

    await getMyMember(id, me.id)
    const conv = await getConversation(id)
    if (conv.type !== 'GROUP') throw new HttpError(400, 'DIRECT CONVERSATIONS HAVE NO MEMBERS TO REMOVE')

    assertBoundedBody(req, 4096)
    const body = (await req.json().catch(() => ({}))) as Partial<RemoveMemberBody> | null
    const targetUserId =
      typeof body?.userId === 'string' && body.userId.length > 0 ? body.userId : null

    if (targetUserId) {
      // KICK — caller must be OWNER/ADMIN.
      if (!(await isGovernor(id, me.id))) {
        throw new HttpError(403, 'ONLY OWNERS OR ADMINS CAN REMOVE MEMBERS')
      }
      const target = await db.conversationMember.findUnique({
        where: { conversationId_userId: { conversationId: id, userId: targetUserId } },
      })
      if (!target) throw new HttpError(404, 'MEMBER NOT FOUND')
      const ownerId = await resolveOwner(id)
      if (targetUserId === ownerId) {
        throw new HttpError(403, 'THE OWNER CANNOT BE KICKED — ONLY DISBAND OR TRANSFER')
      }
    } else {
      // SELF-LEAVE — the OWNER leaving (or the last member) disbands.
      const ownerId = await resolveOwner(id)
      if (ownerId === me.id) {
        await disbandGroup(id, me.id)
        const res: RemoveMemberResponse = { removed: true, disbanded: true }
        return NextResponse.json(res)
      }
    }

    const leavingUserId = targetUserId ?? me.id
    await db.conversationMember.deleteMany({ where: { conversationId: id, userId: leavingUserId } })
    await db.conversationKey.deleteMany({ where: { conversationId: id, forUserId: leavingUserId } })

    // The row is gone, but the member's socket is still in the conversation
    // room — and a socket in the room passes the relay's membership check.
    // Evict now; the relay's TTL re-check is only the fallback.
    await revokeRealtimeMembership(leavingUserId, id)

    const remaining = await db.conversationMember.count({ where: { conversationId: id } })
    if (remaining === 0) {
      // Last member out — nothing left to protect; full purge.
      await disbandGroup(id, me.id)
      const res: RemoveMemberResponse = { removed: true, disbanded: true }
      return NextResponse.json(res)
    }

    // Rotation signal — the remaining room must re-key for the next epoch.
    const updated = await db.conversation.update({
      where: { id },
      data: { keyEpoch: { increment: 1 }, updatedAt: new Date() },
    })

    // ENTITY-STORE mirror — the group tier carries the new roster.
    await writeGroupFile(id)

    const res: RemoveMemberResponse = {
      removed: true,
      keyEpoch: updated.keyEpoch,
    }
    return NextResponse.json(res)
  } catch (err) {
    return errorResponse(err)
  }
}
