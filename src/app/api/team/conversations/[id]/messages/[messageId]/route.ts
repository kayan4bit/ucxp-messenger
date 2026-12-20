// DELETE /api/team/conversations/[id]/messages/[messageId]
// Authors may delete their own message; the manager may delete any
// message in the workspace. Everyone else gets 403.
import { NextRequest, NextResponse } from 'next/server'
import { HttpError, assertSameOrigin, errorResponse } from '@/lib/auth'
import { db } from '@/lib/db'
import { assertConversationMembership, logTeamAudit, requireTeamMember } from '@/lib/teams'

export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string; messageId: string }> },
) {
  try {
    assertSameOrigin(req)
    const { member, team } = await requireTeamMember(req)
    const { id, messageId } = await params
    await assertConversationMembership(id, member.id, team.id)

    const row = await db.teamMessage.findFirst({
      where: { id: messageId, conversationId: id, teamId: team.id },
      select: { id: true, senderId: true },
    })
    if (!row) throw new HttpError(404, 'MESSAGE NOT FOUND')
    if (row.senderId !== member.id && member.role !== 'MANAGER') {
      throw new HttpError(403, 'ONLY THE AUTHOR OR THE TEAM MANAGER CAN DELETE THIS')
    }
    await db.teamMessage.delete({ where: { id: row.id } })
    if (row.senderId !== member.id) {
      await logTeamAudit(team.id, member.id, 'MESSAGE_REMOVED_BY_MANAGER', row.id)
    }
    return NextResponse.json({ deleted: true })
  } catch (err) {
    return errorResponse(err)
  }
}
