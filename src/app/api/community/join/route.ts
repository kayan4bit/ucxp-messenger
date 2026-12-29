// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — POST /api/community/join
// Join a public community by its 6-char invite code (or id).
// Members receive wrapped room keys from existing members via
// E2EE key healing — the server never sees room keys.
// ─────────────────────────────────────────────────────────────
import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { requireUser, HttpError, errorResponse, checkRate, assertBoundedBody } from '@/lib/auth'
import { ConversationDTO, ConversationType } from '@/lib/contracts'
import { writeGroupFile } from '@/lib/entity-store'

export async function POST(req: NextRequest) {
  try {
    const me = await requireUser(req)
    // SECURITY (audit S-7): throttle join-code guessing — each attempt is a
    // DB lookup against a 6-char code space. 10/min per user keeps honest
    // joins instant and brute-force sweeps pointless.
    if (!checkRate(`join:${me.id}`, 10, 60_000)) throw new HttpError(429, 'RATE LIMITED')
    assertBoundedBody(req, 4096)
    const body = (await req.json().catch(() => null)) as { code?: string } | null
    const raw = typeof body?.code === 'string' ? body.code.trim().toUpperCase() : ''
    if (!raw || raw.length < 4 || raw.length > 32) throw new HttpError(400, 'INVALID CODE')

    const conv =
      (await db.conversation.findFirst({ where: { joinCode: raw, isPublic: true } })) ??
      (raw.length >= 20 ? await db.conversation.findUnique({ where: { id: raw } }) : null)
    if (!conv || !conv.isPublic) throw new HttpError(404, 'COMMUNITY NOT FOUND')

    const existing = await db.conversationMember.findUnique({
      where: { conversationId_userId: { conversationId: conv.id, userId: me.id } },
    })
    if (existing) {
      // AUD-PERF: the serializer below never reads members — the old
      // include pulled every member's FULL User row (vault blobs, backups)
      // for nothing. A plain fetch is enough.
      const full = await db.conversation.findUnique({ where: { id: conv.id } })
      return NextResponse.json({
        conversation: serialize(full ?? conv),
        joined: false,
      })
    }

    // Join = membership mutation: drop any stale wrapped keys for the
    // joiner and bump the epoch (rotation signal) so existing members
    // re-distribute a fresh room key, then mirror the group file.
    await db.conversationMember.create({
      data: { conversationId: conv.id, userId: me.id },
    })
    await db.conversationKey.deleteMany({ where: { conversationId: conv.id, forUserId: me.id } })
    await db.conversation.update({
      where: { id: conv.id },
      data: { keyEpoch: { increment: 1 }, updatedAt: new Date() },
    })
    await writeGroupFile(conv.id)

    const full = await db.conversation.findUnique({ where: { id: conv.id } })
    return NextResponse.json({ conversation: serialize(full ?? conv), joined: true })
  } catch (err) {
    return errorResponse(err)
  }
}

function serialize(
  conv: { id: string; type: string; name: string | null; isPublic: boolean; topic: string | null; joinCode: string | null; createdAt: Date; updatedAt: Date; keyEpoch?: number; members?: unknown[] },
): ConversationDTO {
  return {
    id: conv.id,
    type: conv.type as ConversationType,
    name: conv.name,
    isPublic: conv.isPublic,
    topic: conv.topic,
    joinCode: conv.joinCode,
    createdAt: conv.createdAt.toISOString(),
    updatedAt: conv.updatedAt.toISOString(),
    members: [],
    keyHolders: [],
    keyVersion: 0,
    keyEpoch: conv.keyEpoch ?? 1,
    lastMessage: null,
    unread: 0,
    lastReadAt: new Date().toISOString(),
  }
}
