// DELETE /api/team/conversations/[id]/messages/[messageId]
// Authors may delete their own message; the manager may delete any
// message in the workspace. Everyone else gets 403.
import { NextRequest, NextResponse } from 'next/server'
import { HttpError, assertSameOrigin, checkRate, errorResponse } from '@/lib/auth'
import { db } from '@/lib/db'
import { syncTeamConversationFiles } from '@/lib/entity-store'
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
    if (!checkRate(`team-msg-del:${member.id}`, 60, 60_000)) throw new HttpError(429, 'RATE LIMITED')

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
    // VAULT MIRROR (audit ISA2-002): without this the deleted row resurrects
    // from conversations.jsonc on the next redeploy/restore — a moderation
    // delete that silently reverts.
    await syncTeamConversationFiles(id).catch(() => undefined)
    const res = NextResponse.json({ deleted: true })
    res.headers.set('Cache-Control', 'no-store')
    return res
  } catch (err) {
    return errorResponse(err)
  }
}
