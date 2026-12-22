// POST /api/team/transfer — hand the single-manager role to another
// ACTIVE member. Old manager becomes a MEMBER; the partial unique index
// guarantees the workspace never has two managers, and the guard trigger
// guarantees it never has zero.
import { NextRequest, NextResponse } from 'next/server'
import { HttpError, assertBoundedBody, assertSameOrigin, errorResponse } from '@/lib/auth'
import { db } from '@/lib/db'
import { syncTeamFiles } from '@/lib/entity-store'
import { logTeamAudit, requireTeamManager } from '@/lib/teams'

export async function POST(req: NextRequest) {
  try {
    assertSameOrigin(req)
    const { team, member: manager } = await requireTeamManager(req)
    assertBoundedBody(req, 4_096)
    const body = (await req.json().catch(() => null)) as { memberId?: string } | null
    const memberId = typeof body?.memberId === 'string' ? body.memberId : ''
    if (!memberId) throw new HttpError(400, 'memberId REQUIRED')
    if (memberId === manager.id) throw new HttpError(400, 'YOU ARE ALREADY THE MANAGER')

    const target = await db.teamMember.findFirst({
      where: { id: memberId, teamId: team.id },
    })
    if (!target) throw new HttpError(404, 'MEMBER NOT FOUND IN THIS TEAM')
    if (target.status !== 'ACTIVE') {
      throw new HttpError(409, 'THE NEW MANAGER MUST BE AN ACTIVE MEMBER')
    }

    await db.$transaction(async (tx) => {
      await tx.teamMember.update({ where: { id: manager.id }, data: { role: 'MEMBER' } })
      await tx.teamMember.update({ where: { id: target.id }, data: { role: 'MANAGER' } })
      await tx.teamAudit.create({
        data: {
          teamId: team.id,
          actorId: manager.id,
          action: 'MANAGER_TRANSFERRED',
          detail: `${manager.username} → ${target.username}`,
        },
      })
    })
    await syncTeamFiles(team.id)
    return NextResponse.json({ ok: true, managerId: target.id })
  } catch (err) {
    return errorResponse(err)
  }
}
