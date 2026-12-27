// GET /api/team/relay-token — mint a short-lived relay identity token.
//
// The realtime relay authenticates sockets by fetching /api/socket-auth
// with a Bearer token. Team sessions live ONLY in the httpOnly
// ucxp_team_session cookie (unreadable to browser JS), so a team client
// cannot pass its session to the relay directly. This route exchanges the
// cookie for an HMAC token signed with the machine key:
//
//     <b64url payload>.<b64url hmac>      payload = {v, memberId, teamId, exp}
//
// The token grants exactly ONE thing: the relay may resolve the member's
// conversation membership for socket-room routing (ring/join/signal fan-out).
// It never reads message content (E2EE), and /api/team/socket-auth re-checks
// member + team status in the database on EVERY presentation, so a suspended
// or removed member loses the rooms within one sweep window.
import { NextRequest, NextResponse } from 'next/server'
import { errorResponse } from '@/lib/auth'
import { requireTeamMember } from '@/lib/teams'
import { b64url, hmacSignAtRest } from '@/lib/at-rest'

/** Match the longest team session (remember-me, 14 days) — the token can
 *  never outlive the cookie workflow that keeps re-minting it anyway. */
const RELAY_TOKEN_TTL_MS = 1000 * 60 * 60 * 24 * 14

export async function GET(req: NextRequest) {
  try {
    const { member, team } = await requireTeamMember(req)
    const exp = Date.now() + RELAY_TOKEN_TTL_MS
    const payload = JSON.stringify({ v: 1, memberId: member.id, teamId: team.id, exp })
    const token = `${b64url(Buffer.from(payload, 'utf8'))}.${hmacSignAtRest(payload)}`
    return NextResponse.json({ token, expiresAt: new Date(exp).toISOString() })
  } catch (err) {
    return errorResponse(err)
  }
}
