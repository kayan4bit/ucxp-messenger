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
    // Large enough for the optional E2EE key material (JWK + sealed key + wrap).
    assertBoundedBody(req, 16_384)
    const body = (await req.json().catch(() => null)) as
      | {
          username?: string
          displayName?: string
          password?: string
          activate?: boolean
          /** E2EE (optional): the manager's device generated this member's
           *  key pair and sealed the private key under the TEMPORARY
           *  password, so the member can recover it at first sign-in. */
          e2eePubKey?: string
          e2eePrivWrapped?: string
          e2eePrivSalt?: string
          /** E2EE (optional): the current channel-key epoch sealed to the
           *  new member, so they can read the workspace from day one. */
          channelWrap?: { ephPub?: string; iv?: string; ct?: string }
        }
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

    // ── E2EE key material (validated, never interpreted) ──
    const jwk = (raw: unknown) => {
      if (typeof raw !== 'string' || raw.length === 0 || raw.length > 1024) return null
      try {
        const j = JSON.parse(raw) as Record<string, unknown>
        return j.kty === 'EC' && j.crv === 'P-256' && typeof j.x === 'string' && typeof j.y === 'string'
          ? raw
          : null
      } catch {
        return null
      }
    }
    const b64 = (raw: unknown, max = 4096) =>
      typeof raw === 'string' && raw.length > 0 && raw.length <= max && /^[A-Za-z0-9+/=|]+$/.test(raw)
        ? raw
        : null
    const pubKey = jwk(body.e2eePubKey)
    const privWrapped = b64(body.e2eePrivWrapped)
    const privSalt =
      typeof body.e2eePrivSalt === 'string' && /^[A-Za-z0-9+/=]{16,64}$/.test(body.e2eePrivSalt)
        ? body.e2eePrivSalt
        : null
    const e2eeReady = !!(pubKey && privWrapped && privSalt)
    const cw = body.channelWrap
    const wrapFields = cw ? { eph: jwk(cw.ephPub), iv: b64(cw.iv), ct: b64(cw.ct) } : null
    const wrapReady = !!(wrapFields?.eph && wrapFields.iv && wrapFields.ct)
    // ROTATION PENDING (audit ISA2-003): while rotation is required the
    // current epoch is compromised (a removed member still holds it) —
    // refuse BEFORE creating the member so nothing half-provisions. The
    // manager bootstraps the next epoch, then provisions with the fresh key.
    if (wrapReady && team.currentKeyEpoch > 0 && team.rotationRequired) {
      throw new HttpError(409, 'ROTATION PENDING — BOOTSTRAP THE NEW EPOCH BEFORE ISSUING KEYS')
    }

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
        ...(e2eeReady
          ? { e2eePubKey: pubKey as string, e2eePrivWrapped: privWrapped as string, e2eePrivSalt: privSalt as string }
          : {}),
      },
    })
    // Hand the new member the CURRENT channel key epoch (if one exists).
    if (wrapReady && team.currentKeyEpoch > 0) {
      await db.teamKeyWrap.create({
        data: {
          teamId: team.id,
          epoch: team.currentKeyEpoch,
          memberId: created.id,
          ephPub: wrapFields!.eph as string,
          iv: wrapFields!.iv as string,
          ct: wrapFields!.ct as string,
        },
      })
    }
    await logTeamAudit(
      team.id,
      manager.id,
      'MEMBER_PROVISIONED',
      `${username}@${team.slug} (${status})${e2eeReady ? ' · e2ee key issued' : ''}`,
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
