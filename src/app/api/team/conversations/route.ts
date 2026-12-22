// ─────────────────────────────────────────────────────────────
// GET  /api/team/conversations — channels this member belongs to.
// POST /api/team/conversations — create a channel (manager, or any
//      member when the manager enabled allowMemberChannelCreate).
// Every query is scoped by the SESSION's teamId — a member of team A
// can never enumerate team B.
// ─────────────────────────────────────────────────────────────
import { NextRequest, NextResponse } from 'next/server'
import { HttpError, assertBoundedBody, assertSameOrigin, errorResponse } from '@/lib/auth'
import { db } from '@/lib/db'
import { writeTeamConversationsFile } from '@/lib/entity-store'
import { requireTeamMember, toTeamConversationDTO } from '@/lib/teams'

export async function GET(req: NextRequest) {
  try {
    const { member, team } = await requireTeamMember(req)
    const rows = await db.teamConversation.findMany({
      where: { teamId: team.id, members: { some: { memberId: member.id } } },
      orderBy: { updatedAt: 'desc' },
      include: {
        _count: { select: { members: true } },
        members: { where: { memberId: member.id }, select: { lastReadAt: true } },
      },
    })
    const conversations = await Promise.all(
      rows.map(async (row) => {
        const lastReadAt = row.members[0]?.lastReadAt ?? row.createdAt
        const unread = await db.teamMessage.count({
          where: { conversationId: row.id, createdAt: { gt: lastReadAt } },
        })
        return { ...toTeamConversationDTO(row, row._count.members), unread }
      }),
    )
    return NextResponse.json({ conversations })
  } catch (err) {
    return errorResponse(err)
  }
}

export async function POST(req: NextRequest) {
  try {
    assertSameOrigin(req)
    const { member, team } = await requireTeamMember(req)
    const canCreate = member.role === 'MANAGER' || team.allowMemberChannelCreate
    if (!canCreate) {
      throw new HttpError(403, 'THE MANAGER HAS DISABLED MEMBER CHANNEL CREATION')
    }
    assertBoundedBody(req, 8_192)
    const body = (await req.json().catch(() => null)) as
      | { name?: string; topic?: string }
      | null
    const name = typeof body?.name === 'string' ? body.name.trim() : ''
    if (name.length < 1 || name.length > 48) throw new HttpError(400, 'NAME MUST BE 1..48 CHARACTERS')
    const topic = typeof body?.topic === 'string' ? body.topic.trim().slice(0, 200) : null

    const created = await db.$transaction(async (tx) => {
      const conversation = await tx.teamConversation.create({
        data: {
          teamId: team.id,
          name,
          topic,
          kind: 'CHANNEL',
          createdBy: member.id,
        },
      })
      await tx.teamConversationMember.create({
        data: { conversationId: conversation.id, memberId: member.id },
      })
      await tx.teamAudit.create({
        data: {
          teamId: team.id,
          actorId: member.id,
          action: 'CHANNEL_CREATED',
          detail: name,
        },
      })
      return conversation
    })
    await writeTeamConversationsFile(team.id)
    return NextResponse.json({ conversation: toTeamConversationDTO(created, 1) })
  } catch (err) {
    return errorResponse(err)
  }
}
