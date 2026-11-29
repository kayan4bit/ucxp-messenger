import { NextRequest, NextResponse } from 'next/server'
import { requireUser, errorResponse, toSettings } from '@/lib/auth'
import { SocketAuthResponse } from '@/lib/contracts'
import { db } from '@/lib/db'

/**
 * GET /api/socket-auth — realtime mini-service handshake.
 * requireUser() resolves the session from Bearer header OR cookie.
 * Returns the caller's id plus the conversations it may join and the
 * member roster per conversation (lets the relay fan messages out to
 * `user:<id>` rooms so members learn about brand-new conversations).
 */
export async function GET(req: NextRequest) {
  try {
    const me = await requireUser(req)

    const memberships = await db.conversationMember.findMany({
      where: { userId: me.id },
      select: { conversationId: true },
    })
    const conversationIds = memberships.map((m) => m.conversationId)

    const allMembers = await db.conversationMember.findMany({
      where: { conversationId: { in: conversationIds } },
      select: { conversationId: true, userId: true },
    })
    const members: Record<string, string[]> = {}
    for (const row of allMembers) {
      ;(members[row.conversationId] ??= []).push(row.userId)
    }

    const payload: SocketAuthResponse = {
      userId: me.id,
      conversationIds,
      members,
      // GHOST MODE — the relay uses this to exclude the identity from ALL
      // presence broadcasting (online counts, presence events, last-seen).
      ghostMode: (toSettings(me).ghostMode ?? false) === true,
    }
    return NextResponse.json(payload)
  } catch (err) {
    return errorResponse(err)
  }
}
