// ─────────────────────────────────────────────────────────────
// POST /api/team/auth/signup — create an isolated team workspace.
//
// The creator becomes the team's SINGLE MANAGER. Team identity is a
// separate universe from consumer accounts: nothing is written to
// User / Session / Conversation / Message.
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
} from '@/lib/auth'
import { db, assertDatabaseConfigured } from '@/lib/db'
import { syncTeamFiles } from '@/lib/entity-store'
import {
  TEAM_SLUG_RE,
  TEAM_USERNAME_RE,
  attachTeamCookie,
  createTeamSession,
  toTeamDTO,
  toTeamMemberDTO,
} from '@/lib/teams'

const TEAM_NAME_MAX = 64
const DISPLAY_NAME_MAX = 32
const PASSWORD_MIN = 10
const PASSWORD_MAX = 128

export async function POST(req: NextRequest) {
  try {
    assertDatabaseConfigured()
    assertSameOrigin(req)
    if (!checkRate(`team-signup:${rateKeyFromRequest(req)}`, 10, 60 * 60 * 1000)) {
      throw new HttpError(429, 'RATE LIMITED')
    }
    assertBoundedBody(req, 16_384)
    const body = (await req.json().catch(() => null)) as
      | {
          teamName?: string
          slug?: string
          username?: string
          displayName?: string
          password?: string
          rememberMe?: boolean
        }
      | null
    if (!body || typeof body !== 'object') throw new HttpError(400, 'INVALID BODY')

    const teamName = typeof body.teamName === 'string' ? body.teamName.trim() : ''
    if (teamName.length < 2 || teamName.length > TEAM_NAME_MAX) {
      throw new HttpError(400, `TEAM NAME MUST BE 2..${TEAM_NAME_MAX} CHARACTERS`)
    }
    const slug = typeof body.slug === 'string' ? body.slug.trim().toLowerCase() : ''
    if (!TEAM_SLUG_RE.test(slug)) {
      throw new HttpError(400, 'TEAM DOMAIN MUST BE 3..32 CHARS: a-z, 0-9, - (not first/last)')
    }
    const username =
      typeof body.username === 'string' ? body.username.trim().toLowerCase().replace(/^@/, '') : ''
    if (!TEAM_USERNAME_RE.test(username)) {
      throw new HttpError(400, 'USERNAME MUST BE 3..24 CHARS: a-z, 0-9, _')
    }
    const displayName = typeof body.displayName === 'string' ? body.displayName.trim() : ''
    if (displayName.length < 1 || displayName.length > DISPLAY_NAME_MAX) {
      throw new HttpError(400, `DISPLAY NAME MUST BE 1..${DISPLAY_NAME_MAX} CHARACTERS`)
    }
    const password = typeof body.password === 'string' ? body.password : ''
    if (password.length < PASSWORD_MIN) {
      throw new HttpError(400, `PASSWORD TOO SHORT (MIN ${PASSWORD_MIN})`)
    }
    if (password.length > PASSWORD_MAX) throw new HttpError(400, 'PASSWORD TOO LONG')

    const passwordHash = hashPassword(password)

    const created = await db.$transaction(async (tx) => {
      const taken = await tx.team.findUnique({ where: { slug }, select: { id: true } })
      if (taken) throw new HttpError(409, 'TEAM DOMAIN TAKEN')
      const team = await tx.team.create({ data: { slug, name: teamName } })
      const member = await tx.teamMember.create({
        data: {
          teamId: team.id,
          username,
          passwordHash,
          displayName,
          role: 'MANAGER',
          status: 'ACTIVE',
          mustChangePassword: false,
        },
      })
      const channel = await tx.teamConversation.create({
        data: {
          teamId: team.id,
          name: 'general',
          topic: 'Team-wide channel',
          kind: 'CHANNEL',
          createdBy: member.id,
        },
      })
      await tx.teamConversationMember.create({
        data: { conversationId: channel.id, memberId: member.id },
      })
      await tx.teamAudit.create({
        data: {
          teamId: team.id,
          actorId: member.id,
          action: 'TEAM_CREATED',
          detail: `manager ${username}@${slug}`,
        },
      })
      return { team, member }
    })

    // FILE-FIRST VAULT: the team gets its own folder (data/teams/<slug>/)
    // the moment it is created — team.jsonc + members.jsonc +
    // conversations.jsonc, git-mirrored and redeploy-proof.
    await syncTeamFiles(created.team.id)

    const rememberMe = body.rememberMe === true
    const { token } = await createTeamSession(
      created.member,
      rememberMe,
      coarseDeviceClass(req.headers.get('user-agent')),
    )

    // Token lives only in the httpOnly cookie — never in the JSON body.
    const res = NextResponse.json({
      team: toTeamDTO(created.team),
      member: toTeamMemberDTO(created.member, created.team.slug),
    })
    res.headers.set('Cache-Control', 'no-store')
    return attachTeamCookie(res, token, rememberMe, req)
  } catch (err) {
    return errorResponse(err)
  }
}
