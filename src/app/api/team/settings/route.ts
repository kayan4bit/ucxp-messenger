// PATCH /api/team/settings — team-level retention & security policy.
// Manager-only (the DB RPC enforces the same rule).
import { NextRequest, NextResponse } from 'next/server'
import { HttpError, assertBoundedBody, assertSameOrigin, errorResponse } from '@/lib/auth'
import { db } from '@/lib/db'
import { writeTeamFile } from '@/lib/entity-store'
import { logTeamAudit, requireTeamManager, toTeamDTO } from '@/lib/teams'

export async function PATCH(req: NextRequest) {
  try {
    assertSameOrigin(req)
    const { team, member: manager } = await requireTeamManager(req)
    assertBoundedBody(req, 8_192)
    const body = (await req.json().catch(() => null)) as
      | {
          messageRetentionDays?: number
          requireMemberApproval?: boolean
          allowMemberChannelCreate?: boolean
          maxMembers?: number
          defaultMessageTtlSeconds?: number
        }
      | null
    if (!body || typeof body !== 'object') throw new HttpError(400, 'INVALID BODY')

    const clampInt = (v: unknown, min: number, max: number, label: string): number | undefined => {
      if (v === undefined) return undefined
      const n = Number(v)
      if (!Number.isInteger(n) || n < min || n > max) {
        throw new HttpError(400, `${label} MUST BE ${min}..${max}`)
      }
      return n
    }

    const data = {
      messageRetentionDays: clampInt(body.messageRetentionDays, 0, 3650, 'RETENTION DAYS'),
      maxMembers: clampInt(body.maxMembers, 1, 10_000, 'MAX MEMBERS'),
      defaultMessageTtlSeconds: clampInt(body.defaultMessageTtlSeconds, 0, 86_400, 'DEFAULT TTL'),
      requireMemberApproval:
        typeof body.requireMemberApproval === 'boolean' ? body.requireMemberApproval : undefined,
      allowMemberChannelCreate:
        typeof body.allowMemberChannelCreate === 'boolean'
          ? body.allowMemberChannelCreate
          : undefined,
    }
    const patch = Object.fromEntries(
      Object.entries(data).filter(([, v]) => v !== undefined),
    ) as Record<string, number | boolean>
    if (Object.keys(patch).length === 0) throw new HttpError(400, 'NOTHING TO UPDATE')

    const updated = await db.team.update({ where: { id: team.id }, data: patch })
    await logTeamAudit(
      team.id,
      manager.id,
      'SETTINGS_UPDATED',
      JSON.stringify(patch),
    )
    await writeTeamFile(team.id)
    return NextResponse.json({ team: toTeamDTO(updated) })
  } catch (err) {
    return errorResponse(err)
  }
}
