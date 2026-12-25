// POST /api/team/auth/password — a member rotates their own password.
// Manager-issued credentials carry mustChangePassword=true; this is the
// only self-service way to clear it (the manager can always reset again).
import { NextRequest, NextResponse } from 'next/server'
import {
  HttpError,
  assertBoundedBody,
  assertSameOrigin,
  checkRate,
  errorResponse,
  hashPassword,
  verifyPassword,
} from '@/lib/auth'
import { db } from '@/lib/db'
import { writeTeamMembersFile } from '@/lib/entity-store'
import { logTeamAudit, requireTeamMember } from '@/lib/teams'

export async function POST(req: NextRequest) {
  try {
    assertSameOrigin(req)
    const { member, team, session: ctxSession } = await requireTeamMember(req)
    if (!checkRate(`team-pw:${member.id}`, 10, 15 * 60 * 1000)) {
      throw new HttpError(429, 'RATE LIMITED')
    }
    assertBoundedBody(req, 8_192)
    const body = (await req.json().catch(() => null)) as
      | { currentPassword?: string; newPassword?: string }
      | null
    const current = typeof body?.currentPassword === 'string' ? body.currentPassword : ''
    const next = typeof body?.newPassword === 'string' ? body.newPassword : ''
    if (!current || !next) throw new HttpError(400, 'CURRENT AND NEW PASSWORD REQUIRED')
    if (next.length < 10) throw new HttpError(400, 'NEW PASSWORD TOO SHORT (MIN 10)')
    if (next.length > 128) throw new HttpError(400, 'NEW PASSWORD TOO LONG')
    if (!verifyPassword(current, member.passwordHash)) {
      throw new HttpError(401, 'CURRENT PASSWORD IS WRONG')
    }
    await db.teamMember.update({
      where: { id: member.id },
      data: { passwordHash: hashPassword(next), mustChangePassword: false },
    })
    // BUGFIX (audit): rotating your own password left every OTHER live team
    // session valid (14d remember-me) — a session hijacker could even rotate
    // the password to lock out the real member while staying connected.
    // Rotate = revoke all sessions except the one making this request.
    await db.teamSession.deleteMany({
      where: { memberId: member.id, id: { not: ctxSession.id } },
    })
    await logTeamAudit(team.id, member.id, 'PASSWORD_ROTATED', 'member rotated own credential (other sessions revoked)')
    await writeTeamMembersFile(team.id)
    return NextResponse.json({ ok: true })
  } catch (err) {
    return errorResponse(err)
  }
}
