// ─────────────────────────────────────────────────────────────
// TEAM MANAGER CONSOLE — roster + provisioning.
// Both verbs require the team's SINGLE MANAGER. A non-manager member
// gets 403 here and is also refused by the database policies/RPCs.
// ─────────────────────────────────────────────────────────────
import { NextRequest, NextResponse } from 'next/server'
import { randomBytes } from 'crypto'
import {
  HttpError,
  assertBoundedBody,
  assertSameOrigin,
  checkRate,
  errorResponse,
  hashPassword,
} from '@/lib/auth'
import { db } from '@/lib/db'
import { syncTeamFiles } from '@/lib/entity-store'
import {
  TEAM_USERNAME_RE,
  logTeamAudit,
  requireTeamManager,
  toTeamMemberDTO,
} from '@/lib/teams'

export async function GET(req: NextRequest) {
  try {
    const { team } = await requireTeamManager(req)
    const members = await db.teamMember.findMany({
      where: { teamId: team.id },
      orderBy: [{ role: 'asc' }, { createdAt: 'asc' }],
    })
    return NextResponse.json({
      members: members.map((m) => toTeamMemberDTO(m, team.slug)),
      maxMembers: team.maxMembers,
    })
  } catch (err) {
    return errorResponse(err)
  }
}

/** Readable, high-entropy temporary credential the manager hands over. */
function tempPassword(): string {
  return randomBytes(12).toString('base64url')
}

export async function POST(req: NextRequest) {
  try {
    assertSameOrigin(req)
    const { team, member: manager } = await requireTeamManager(req)
    if (!checkRate(`team-provision:${manager.id}`, 60, 60 * 60 * 1000)) {
      throw new HttpError(429, 'RATE LIMITED')
    }
    assertBoundedBody(req, 8_192)
    const body = (await req.json().catch(() => null)) as
      | { username?: string; displayName?: string; password?: string; activate?: boolean }
      | null
    if (!body || typeof body !== 'object') throw new HttpError(400, 'INVALID BODY')

    const username =
      typeof body.username === 'string' ? body.username.trim().toLowerCase().replace(/^@/, '') : ''
    if (!TEAM_USERNAME_RE.test(username)) {
      throw new HttpError(400, 'USERNAME MUST BE 3..24 CHARS: a-z, 0-9, _')
    }
    if (username.includes('@')) throw new HttpError(400, 'ENTER ONLY THE PART BEFORE @')

    const displayName =
      typeof body.displayName === 'string' && body.displayName.trim().length > 0
        ? body.displayName.trim().slice(0, 32)
        : username

    const supplied = typeof body.password === 'string' ? body.password : ''
    if (supplied && (supplied.length < 10 || supplied.length > 128)) {
      throw new HttpError(400, 'PASSWORD MUST BE 10..128 CHARACTERS')
    }
    const password = supplied || tempPassword()

    const count = await db.teamMember.count({ where: { teamId: team.id } })
    if (count >= team.maxMembers) {
      throw new HttpError(409, 'TEAM MEMBER LIMIT REACHED — RAISE IT IN TEAM SETTINGS')
    }

    const existing = await db.teamMember.findUnique({
      where: { teamId_username: { teamId: team.id, username } },
      select: { id: true },
    })
    if (existing) throw new HttpError(409, 'THAT TEAM USERNAME IS TAKEN')

    const status = body.activate === true || !team.requireMemberApproval ? 'ACTIVE' : 'INVITED'
    const created = await db.teamMember.create({
      data: {
        teamId: team.id,
        username,
        passwordHash: hashPassword(password),
        displayName,
        role: 'MEMBER',
        status,
        mustChangePassword: true,
        createdBy: manager.id,
      },
    })
    await logTeamAudit(
      team.id,
      manager.id,
      'MEMBER_PROVISIONED',
      `${username}@${team.slug} (${status})`,
    )
    await syncTeamFiles(team.id)

    // The temporary credential is returned ONCE, to the manager only,
    // over TLS. It is never logged and never stored in plaintext.
    const res = NextResponse.json({
      member: toTeamMemberDTO(created, team.slug),
      temporaryPassword: supplied ? undefined : password,
    })
    res.headers.set('Cache-Control', 'no-store')
    return res
  } catch (err) {
    return errorResponse(err)
  }
}
