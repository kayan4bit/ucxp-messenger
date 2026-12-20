// POST /api/team/conversations/[id]/read — move this member's read marker.
import { NextRequest, NextResponse } from 'next/server'
import { assertSameOrigin, errorResponse } from '@/lib/auth'
import { db } from '@/lib/db'
import { assertConversationMembership, requireTeamMember } from '@/lib/teams'

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    assertSameOrigin(req)
    const { member, team } = await requireTeamMember(req)
    const { id } = await params
    await assertConversationMembership(id, member.id, team.id)
    await db.teamConversationMember.update({
      where: { conversationId_memberId: { conversationId: id, memberId: member.id } },
      data: { lastReadAt: new Date() },
    })
    return NextResponse.json({ ok: true })
  } catch (err) {
    return errorResponse(err)
  }
}
