// ─────────────────────────────────────────────────────────────
// POST /api/team/auth/signin — `username@team` + password.
// Only ACTIVE members can sign in; INVITED members are told they
// await manager approval. Suspended/locked members are refused.
// ─────────────────────────────────────────────────────────────
import { NextRequest, NextResponse } from 'next/server'
import {
  HttpError,
  assertBoundedBody,
  assertSameOrigin,
  checkRate,
  coarseDeviceClass,
  errorResponse,
  hashPassword,
  rateKeyFromRequest,
  verifyPassword,
} from '@/lib/auth'
import { db, assertDatabaseConfigured } from '@/lib/db'
import {
  TEAM_LOCKOUT_MS,
  TEAM_LOCKOUT_THRESHOLD,
  attachTeamCookie,
  createTeamSession,
  parseTeamHandle,
  toTeamDTO,
  toTeamMemberDTO,
} from '@/lib/teams'

/** Constant-work dummy for unknown handles (anti-enumeration). */
let dummyHash: string | null = null
function getDummyHash(): string {
  if (!dummyHash) dummyHash = hashPassword('ucxp-team-anti-enumeration-dummy')
  return dummyHash
}

export async function POST(req: NextRequest) {
  try {
    assertDatabaseConfigured()
    assertSameOrigin(req)
    if (!checkRate(`team-login-ip:${rateKeyFromRequest(req)}`, 30, 15 * 60 * 1000)) {
      throw new HttpError(429, 'RATE LIMITED')
    }
    assertBoundedBody(req, 8_192)
    const body = (await req.json().catch(() => null)) as
      | { handle?: string; username?: string; team?: string; password?: string; rememberMe?: boolean }
      | null
    if (!body || typeof body !== 'object') throw new HttpError(400, 'INVALID BODY')

    const rawHandle =
      typeof body.handle === 'string'
        ? body.handle
        : typeof body.username === 'string' && typeof body.team === 'string'
          ? `${body.username}@${body.team}`
          : ''
    const handle = parseTeamHandle(rawHandle)
    const password = typeof body.password === 'string' ? body.password : ''
    if (!handle || !password) throw new HttpError(400, 'ENTER username@team AND PASSWORD')
    if (password.length > 1024) throw new HttpError(400, 'INVALID BODY')

    // AUDIT HIGH: keyed by ip:handle — the handle-only bucket let any client
    // deny a legitimate member sign-in from any IP.
    if (!checkRate(`team-login:${rateKeyFromRequest(req)}:${handle.username}@${handle.slug}`, 10, 15 * 60 * 1000)) {
      throw new HttpError(429, 'RATE LIMITED')
    }

    const team = await db.team.findUnique({ where: { slug: handle.slug } })
    const member = team
      ? await db.teamMember.findUnique({
          where: { teamId_username: { teamId: team.id, username: handle.username } },
        })
      : null

    if (!member || !verifyPassword(password, member.passwordHash)) {
      if (!member) verifyPassword(password, getDummyHash())
      if (member) {
        const updated = await db.teamMember.update({
          where: { id: member.id },
          data: { failedLoginCount: { increment: 1 } },
          select: { failedLoginCount: true },
        })
        if (updated.failedLoginCount >= TEAM_LOCKOUT_THRESHOLD) {
          // AUDIT HIGH: no unauthenticated session purge — it let anyone evict
          // a member from every device with 6 bad guesses. Lock new sign-ins
          // only, exactly like the personal login route.
          await db.teamMember.update({
            where: { id: member.id },
            data: { failedLoginCount: 0, lockedUntil: new Date(Date.now() + TEAM_LOCKOUT_MS) },
          })
          throw new HttpError(423, 'TOO MANY FAILED ATTEMPTS — TEAM ACCESS LOCKED FOR 15 MINUTES')
        }
      }
      throw new HttpError(401, 'INVALID CREDENTIALS')
    }

    if (!team || team.status !== 'ACTIVE') {
      throw new HttpError(403, 'THIS TEAM WORKSPACE IS SUSPENDED')
    }
    if (member.status === 'SUSPENDED') {
      throw new HttpError(403, 'YOUR TEAM ACCESS HAS BEEN SUSPENDED BY THE MANAGER')
    }
    if (member.status === 'INVITED') {
      throw new HttpError(403, 'AWAITING MANAGER APPROVAL — YOUR ACCOUNT IS NOT ACTIVE YET')
    }
    if (member.lockedUntil && member.lockedUntil.getTime() > Date.now()) {
      throw new HttpError(423, 'TEAM ACCESS LOCKED — TRY AGAIN LATER')
    }

    if (member.failedLoginCount > 0 || member.lockedUntil) {
      await db.teamMember.update({
        where: { id: member.id },
        data: { failedLoginCount: 0, lockedUntil: null, lastLoginAt: new Date() },
      })
    } else {
      await db.teamMember.update({ where: { id: member.id }, data: { lastLoginAt: new Date() } })
    }
    // FILE-FIRST VAULT: keep lastLoginAt mirrored so restored members keep
    // their login history. Fire-and-forget — a failed mirror never blocks
    // a successful sign-in.
    void import('@/lib/entity-store')
      .then(({ writeTeamMembersFile }) => writeTeamMembersFile(team.id))
      .catch(() => undefined)

    const rememberMe = body.rememberMe === true
    const { token } = await createTeamSession(
      member,
      rememberMe,
      coarseDeviceClass(req.headers.get('user-agent')),
    )

    // The session token travels ONLY in the httpOnly cookie — never in the
    // JSON body (audit L2: no raw token in JS-reachable response payloads).
    const res = NextResponse.json({
      team: toTeamDTO(team),
      member: toTeamMemberDTO(member, team.slug),
      mustChangePassword: member.mustChangePassword,
    })
    res.headers.set('Cache-Control', 'no-store')
    return attachTeamCookie(res, token, rememberMe, req)
  } catch (err) {
    return errorResponse(err)
  }
}
