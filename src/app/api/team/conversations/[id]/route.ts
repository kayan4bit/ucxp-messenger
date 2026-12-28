// ─────────────────────────────────────────────────────────────
// /api/team/conversations/[id] — MANAGE one channel.
//
// The manager governs the workspace's channels (same rule as every
// other governance route: checked here AND in the audit-checked vault
// record):
//   PATCH  { name?, topic?, archived? } — rename / re-topic / archive.
//          Archiving is reversible; the channel stays for its members
//          with an ARCHIVED badge and cannot receive new messages while
//          archived.
//   DELETE — remove the channel entirely (messages + membership cascade).
//          The last remaining channel cannot be deleted: a workspace
//          without a channel is a dead workspace.
//
// Every mutation mirrors into the FILE-FIRST VAULT (writeTeamConversationsFile)
// so channels survive redeploys exactly like personal accounts do.
// ─────────────────────────────────────────────────────────────
import { NextRequest, NextResponse } from 'next/server'
import { HttpError, assertBoundedBody, assertSameOrigin, errorResponse } from '@/lib/auth'
import { db } from '@/lib/db'
import { writeTeamConversationsFile } from '@/lib/entity-store'
import { logTeamAudit, requireTeamManager } from '@/lib/teams'

async function assertChannel(teamId: string, conversationId: string) {
  const conversation = await db.teamConversation.findFirst({
    where: { id: conversationId, teamId },
  })
  if (!conversation) throw new HttpError(404, 'CONVERSATION NOT FOUND')
  return conversation
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    assertSameOrigin(req)
    const { team, member: manager } = await requireTeamManager(req)
    const { id } = await params
    const conversation = await assertChannel(team.id, id)
    assertBoundedBody(req, 8_192)
    const body = (await req.json().catch(() => null)) as
      | { name?: string; topic?: string; archived?: boolean }
      | null
    if (!body || typeof body !== 'object') throw new HttpError(400, 'INVALID BODY')

    const patch: { name?: string; topic?: string | null; archived?: boolean } = {}
    if (body.name !== undefined) {
      const name = typeof body.name === 'string' ? body.name.trim() : ''
      if (name.length < 1 || name.length > 48) {
        throw new HttpError(400, 'NAME MUST BE 1..48 CHARACTERS')
      }
      patch.name = name
    }
    if (body.topic !== undefined) {
      if (typeof body.topic !== 'string') throw new HttpError(400, 'INVALID topic')
      patch.topic = body.topic.trim().slice(0, 200) || null
    }
    if (body.archived !== undefined) {
      if (typeof body.archived !== 'boolean') throw new HttpError(400, 'INVALID archived')
      patch.archived = body.archived
    }
    if (Object.keys(patch).length === 0) throw new HttpError(400, 'NOTHING TO UPDATE')

    const updated = await db.teamConversation.update({
      where: { id },
      data: patch,
      include: { _count: { select: { members: true } } },
    })
    await logTeamAudit(
      team.id,
      manager.id,
      patch.archived === true
        ? 'CHANNEL_ARCHIVED'
        : patch.archived === false
          ? 'CHANNEL_UNARCHIVED'
          : 'CHANNEL_UPDATED',
      `#${conversation.name}`,
    )
    // FILE-FIRST VAULT: mirror the channel change like every other team row.
    await writeTeamConversationsFile(team.id)
    return NextResponse.json({
      conversation: {
        id: updated.id,
        name: updated.name,
        topic: updated.topic,
        kind: updated.kind,
        archived: updated.archived,
        memberCount: updated._count.members,
        createdAt: updated.createdAt.toISOString(),
        updatedAt: updated.updatedAt.toISOString(),
      },
    })
  } catch (err) {
    return errorResponse(err)
  }
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    assertSameOrigin(req)
    const { team, member: manager } = await requireTeamManager(req)
    const { id } = await params
    const conversation = await assertChannel(team.id, id)

    const remaining = await db.teamConversation.count({ where: { teamId: team.id } })
    if (remaining <= 1) {
      throw new HttpError(409, 'A WORKSPACE KEEPS AT LEAST ONE CHANNEL')
    }

    await db.teamConversation.delete({ where: { id } })
    await logTeamAudit(team.id, manager.id, 'CHANNEL_DELETED', `#${conversation.name}`)
    // FILE-FIRST VAULT: rebuild the mirror without the deleted channel.
    await writeTeamConversationsFile(team.id)
    return NextResponse.json({ deleted: true })
  } catch (err) {
    return errorResponse(err)
  }
}
