// GET /api/socket-auth — realtime handshake payload: the caller's
// conversation ids plus each conversation's member user ids.
import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { errorResponse, requireUser } from '@/lib/server/auth'
import type { SocketAuthResponse } from '@/lib/wire/types'

export async function GET(req: NextRequest) {
  try {
    const me = await requireUser(req)
    const rows = await db.conversation.findMany({
      where: { members: { some: { userId: me.id } } },
      orderBy: [{ lastActivityAt: 'desc' }, { id: 'desc' }],
      include: { members: { select: { userId: true } } },
    })

    const members: Record<string, string[]> = {}
    for (const row of rows) members[row.id] = row.members.map(m => m.userId)

    const payload: SocketAuthResponse = {
      userId: me.id,
      conversationIds: rows.map(row => row.id),
      members,
    }
    return NextResponse.json(payload)
  } catch (err) {
    return errorResponse(err)
  }
}
