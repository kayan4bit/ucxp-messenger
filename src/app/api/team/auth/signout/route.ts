import { NextRequest, NextResponse } from 'next/server'
import { assertSameOrigin, errorResponse } from '@/lib/auth'
import { db } from '@/lib/db'
import { clearTeamCookie, readTeamToken, teamTokenHash } from '@/lib/teams'

// POST /api/team/auth/signout — revoke THIS team session only.
export async function POST(req: NextRequest) {
  try {
    assertSameOrigin(req)
    const token = readTeamToken(req)
    if (token) {
      await db.teamSession
        .deleteMany({ where: { token: teamTokenHash(token) } })
        .catch(() => undefined)
    }
    return clearTeamCookie(NextResponse.json({ ok: true }), req)
  } catch (err) {
    return errorResponse(err)
  }
}
