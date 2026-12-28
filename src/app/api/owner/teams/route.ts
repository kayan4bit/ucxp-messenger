// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — /api/owner/teams
// OWNER-ONLY team workspaces console (username ∈ OWNER_USERNAMES).
//
//   GET   — every team with member/channel/message counts, so the
//           owner can see what actually lives in the database.
//   POST  — { action: 'purge', slug } irreversibly deletes the whole
//           workspace: Team row + cascades out of the database and the
//           data/teams/<slug>/ vault folder off the disk (the pg-vault
//           bridge tombstones the remote Postgres rows on its next
//           pass, so the deletion survives redeploys).
//
// Teams are a separate identity universe from consumer accounts — this
// route is the owner's window into it. Read route is read-only; the
// purge is rate limited, same-origin and audited via the deployment
// log ([TEAM-PURGE] receipt line).
// ─────────────────────────────────────────────────────────────
import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import {
  requireUser,
  isOwnerUser,
  HttpError,
  errorResponse,
  assertSameOrigin,
  checkRate,
  rateKeyFromRequest,
  assertBoundedBody,
} from '@/lib/auth'
import { purgeTeamBySlug, validTeamSlug } from '@/lib/team-purge'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export async function GET(req: NextRequest) {
  try {
    const me = await requireUser(req)
    if (!isOwnerUser(me)) throw new HttpError(403, 'OWNER CONSOLE — ACCESS RESTRICTED')
    if (!checkRate(`owner-teams:${rateKeyFromRequest(req)}`, 60, 60 * 1000)) {
      throw new HttpError(429, 'TOO MANY REQUESTS')
    }

    const teams = await db.team.findMany({
      orderBy: { createdAt: 'asc' },
      select: {
        id: true,
        slug: true,
        name: true,
        status: true,
        currentKeyEpoch: true,
        rotationRequired: true,
        createdAt: true,
        _count: { select: { members: true, conversations: true, messages: true } },
      },
    })

    return NextResponse.json({
      teams: teams.map((t) => ({
        id: t.id,
        slug: t.slug,
        name: t.name,
        status: t.status,
        currentKeyEpoch: t.currentKeyEpoch,
        rotationRequired: t.rotationRequired,
        createdAt: t.createdAt.toISOString(),
        members: t._count.members,
        conversations: t._count.conversations,
        messages: t._count.messages,
      })),
    })
  } catch (err) {
    return errorResponse(err)
  }
}

export async function POST(req: NextRequest) {
  try {
    assertSameOrigin(req)
    const me = await requireUser(req)
    if (!isOwnerUser(me)) throw new HttpError(403, 'OWNER CONSOLE — ACCESS RESTRICTED')
    if (!checkRate(`owner-team-purge:${rateKeyFromRequest(req)}`, 5, 60 * 1000)) {
      throw new HttpError(429, 'TOO MANY REQUESTS')
    }

    assertBoundedBody(req, 4_096)
    const body = (await req.json().catch(() => null)) as
      | { action?: string; slug?: string }
      | null
    if (body?.action !== 'purge') throw new HttpError(400, 'action MUST BE "purge"')
    if (!validTeamSlug(body?.slug)) {
      throw new HttpError(400, 'INVALID slug (3..32 chars: a-z, 0-9, -)')
    }

    const result = await purgeTeamBySlug(body.slug)
    if (!result.found) throw new HttpError(404, 'TEAM NOT FOUND')

    return NextResponse.json({
      ok: true,
      purged: {
        slug: result.slug,
        teamId: result.teamId,
        name: result.name,
        removedCounts: result.removedCounts,
      },
    })
  } catch (err) {
    return errorResponse(err)
  }
}
