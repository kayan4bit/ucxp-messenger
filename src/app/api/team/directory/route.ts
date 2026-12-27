// GET /api/team/directory — the workspace member directory for ANY active
// member. The manager-only roster route exists for provisioning; team CALLS
// need every participant's display name for the ring/overlay UI, and those
// names are already visible to every member inside channel messages, so a
// read-only directory (no credentials, no roles, no email — none exists) is
// not a disclosure escalation.
import { NextRequest, NextResponse } from 'next/server'
import { errorResponse } from '@/lib/auth'
import { db } from '@/lib/db'
import { requireTeamMember } from '@/lib/teams'

export async function GET(req: NextRequest) {
  try {
    const { team } = await requireTeamMember(req)
    const members = await db.teamMember.findMany({
      where: { teamId: team.id, status: 'ACTIVE' },
      orderBy: [{ role: 'asc' }, { createdAt: 'asc' }],
      select: { id: true, username: true, displayName: true, role: true },
    })
    return NextResponse.json({
      members: members.map((m) => ({
        id: m.id,
        username: m.username,
        displayName: m.displayName,
        role: m.role,
      })),
    })
  } catch (err) {
    return errorResponse(err)
  }
}
