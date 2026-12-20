// GET /api/team/audit — the workspace audit trail (manager only).
import { NextRequest, NextResponse } from 'next/server'
import { errorResponse } from '@/lib/auth'
import { db } from '@/lib/db'
import { requireTeamManager } from '@/lib/teams'

export async function GET(req: NextRequest) {
  try {
    const { team } = await requireTeamManager(req)
    const rows = await db.teamAudit.findMany({
      where: { teamId: team.id },
      orderBy: { createdAt: 'desc' },
      take: 200,
    })
    return NextResponse.json({
      events: rows.map((r) => ({
        id: r.id,
        action: r.action,
        detail: r.detail,
        actorId: r.actorId,
        createdAt: r.createdAt.toISOString(),
      })),
    })
  } catch (err) {
    return errorResponse(err)
  }
}
