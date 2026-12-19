// /api/conversations — list rosters / create a conversation.
// Kind: 0 self | 1 direct | 2 group (Wire conversation semantics).
import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { errorResponse, HttpError, requireUser } from '@/lib/server/auth'
import { toConversationDTO } from '@/lib/server/dto'
import { parseBody } from '@/lib/server/http'
import { ConversationBodySchema } from '@/lib/server/schemas'
import { pushNotify } from '@/lib/server/notify'

export async function GET(req: NextRequest) {
  try {
    const me = await requireUser(req)
    const rows = await db.conversation.findMany({
      where: { members: { some: { userId: me.id } } },
      orderBy: [{ lastActivityAt: 'desc' }, { id: 'desc' }],
      include: { members: { include: { user: true } } },
    })
    return NextResponse.json(rows.map(row => toConversationDTO(row, row.members.map(m => m.user))))
  } catch (err) {
    return errorResponse(err)
  }
}

export async function POST(req: NextRequest) {
  try {
    const me = await requireUser(req)
    const body = await parseBody(req, ConversationBodySchema)

    const memberIds = Array.from(new Set([me.id, ...body.memberIds]))
    const users = await db.user.findMany({ where: { id: { in: memberIds } } })
    if (users.length !== memberIds.length) throw new HttpError(400, 'UNKNOWN MEMBER')

    let kind: number
    let name: string | null = null
    if (memberIds.length === 1) {
      kind = 0
    } else if (memberIds.length === 2) {
      kind = 1
    } else {
      kind = 2
      const trimmed = (body.name ?? '').trim()
      if (trimmed.length < 1 || trimmed.length > 64) throw new HttpError(400, 'GROUP NAME REQUIRED')
      name = trimmed
    }

    const conversation = await db.conversation.create({
      data: {
        kind,
        name,
        creatorId: me.id,
        members: { create: memberIds.map(userId => ({ userId })) },
      },
    })

    // Notify the other members so their roster refreshes live.
    const others = memberIds.filter(id => id !== me.id)
    if (others.length > 0) {
      await db.notificationEvent.createMany({
        data: others.map(userId => ({
          userId,
          type: 'conversation.new',
          payload: JSON.stringify({ conversationId: conversation.id }),
        })),
      })
      pushNotify({
        userIds: others,
        type: 'conversation.new',
        conversationId: conversation.id,
      })
    }
    return NextResponse.json(toConversationDTO(conversation, users), { status: 201 })
  } catch (err) {
    return errorResponse(err)
  }
}
