import { NextRequest, NextResponse } from 'next/server'
import { requireUser, errorResponse } from '@/lib/auth'
import { SecurityEventDTO } from '@/lib/contracts'
import { db } from '@/lib/db'

// ── GET /api/security/events — own local audit trail ─────────
export async function GET(req: NextRequest) {
  try {
    const me = await requireUser(req)
    // Clamp the take so malformed limits can't drive weird Prisma queries.
    const rawLimit = Number(req.nextUrl.searchParams.get('limit') ?? '100')
    const limit =
      Number.isInteger(rawLimit) && rawLimit > 0 ? Math.min(rawLimit, 200) : 100
    const events = await db.securityEvent.findMany({
      where: { userId: me.id },
      orderBy: { createdAt: 'desc' },
      take: limit,
    })
    return NextResponse.json<SecurityEventDTO[]>(
      events.map((e) => ({
        id: e.id,
        kind: e.kind as SecurityEventDTO['kind'],
        detail: e.detail,
        createdAt: e.createdAt.toISOString(),
      })),
    )
  } catch (err) {
    return errorResponse(err)
  }
}
