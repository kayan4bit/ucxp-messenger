// ─────────────────────────────────────────────────────────────
// Channel membership. The MANAGER decides who is in a channel;
// ordinary members cannot add or remove participants.
//   POST   { memberId }  add an ACTIVE member of the same team
//   DELETE ?memberId=    remove a member
// ─────────────────────────────────────────────────────────────
import { NextRequest, NextResponse } from 'next/server'
import { HttpError, assertBoundedBody, assertSameOrigin, errorResponse } from '@/lib/auth'
import { db } from '@/lib/db'
import { writeTeamConversationsFile } from '@/lib/entity-store'
import { logTeamAudit, requireTeamManager } from '@/lib/teams'

async function assertChannel(teamId: string, conversationId: string) {
  const conversation = await db.teamConversation.findFirst({
    where: { id: conversationId, teamId },
    select: { id: true, name: true },
  })
  if (!conversation) throw new HttpError(404, 'CONVERSATION NOT FOUND')
  return conversation
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    assertSameOrigin(req)
    const { team, member: manager } = await requireTeamManager(req)
    const { id } = await params
    const conversation = await assertChannel(team.id, id)
    assertBoundedBody(req, 4_096)
    const body = (await req.json().catch(() => null)) as { memberId?: string } | null
    const memberId = typeof body?.memberId === 'string' ? body.memberId : ''
    if (!memberId) throw new HttpError(400, 'memberId REQUIRED')

    const target = await db.teamMember.findFirst({
      where: { id: memberId, teamId: team.id },
      select: { id: true, status: true, username: true },
    })
    if (!target) throw new HttpError(404, 'MEMBER NOT FOUND IN THIS TEAM')
    if (target.status !== 'ACTIVE') {
      throw new HttpError(409, 'APPROVE THE MEMBER BEFORE ADDING THEM TO A CHANNEL')
    }
    const existing = await db.teamConversationMember.findUnique({
      where: { conversationId_memberId: { conversationId: id, memberId } },
      select: { id: true },
    })
    if (existing) throw new HttpError(409, 'ALREADY IN THIS CHANNEL')

    await db.teamConversationMember.create({ data: { conversationId: id, memberId } })
    await logTeamAudit(
      team.id,
      manager.id,
      'CHANNEL_MEMBER_ADDED',
      `${target.username} → ${conversation.name}`,
    )
    // FILE-FIRST VAULT: mirror the membership change so a restore keeps it
    // (the conversations file carries per-channel member rows).
    await writeTeamConversationsFile(team.id)
    return NextResponse.json({ ok: true })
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
    const memberId = req.nextUrl.searchParams.get('memberId') ?? ''
    if (!memberId) throw new HttpError(400, 'memberId REQUIRED')
    const removed = await db.teamConversationMember.deleteMany({
      where: { conversationId: id, memberId },
    })
    if (removed.count === 0) throw new HttpError(404, 'NOT IN THIS CHANNEL')
    await logTeamAudit(
      team.id,
      manager.id,
      'CHANNEL_MEMBER_REMOVED',
      `${memberId} ← ${conversation.name}`,
    )
    // FILE-FIRST VAULT: keep the mirrored membership in lockstep.
    await writeTeamConversationsFile(team.id)
    return NextResponse.json({ removed: true })
  } catch (err) {
    return errorResponse(err)
  }
}
