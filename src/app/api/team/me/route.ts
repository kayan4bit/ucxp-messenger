// GET /api/team/me — the signed-in team member + their workspace.
import { NextRequest, NextResponse } from 'next/server'
import { errorResponse } from '@/lib/auth'
import { requireTeamMember, toTeamDTO, toTeamMemberDTO } from '@/lib/teams'

export async function GET(req: NextRequest) {
  try {
    const { member, team } = await requireTeamMember(req)
    return NextResponse.json({
      team: toTeamDTO(team),
      member: toTeamMemberDTO(member, team.slug),
    })
  } catch (err) {
    return errorResponse(err)
  }
}
