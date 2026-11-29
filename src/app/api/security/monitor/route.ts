import { NextRequest, NextResponse } from 'next/server'
import { requireUser, errorResponse } from '@/lib/auth'
import { SecurityMonitorDTO, SecurityEventDTO } from '@/lib/contracts'
import { db } from '@/lib/db'

// ── GET /api/security/monitor — the live security dashboard ──
// Surveillance-proof: computed from data that never contained IPs.
export async function GET(req: NextRequest) {
  try {
    const me = await requireUser(req)
    const [sessions, events] = await Promise.all([
      db.session.findMany({ where: { userId: me.id, expiresAt: { gt: new Date() } } }),
      db.securityEvent.findMany({
        where: { userId: me.id },
        orderBy: { createdAt: 'desc' },
        take: 30,
      }),
    ])

    const dto: SecurityMonitorDTO = {
      failedLoginCount: me.failedLoginCount,
      lockedUntil: me.lockedUntil ? me.lockedUntil.toISOString() : null,
      locked: !!me.lockedUntil && me.lockedUntil.getTime() > Date.now(),
      activeSessions: sessions.length,
      keyBackupAt: me.keyBackupAt ? me.keyBackupAt.toISOString() : null,
      keyBackupHint: me.keyBackupHint,
      lastEvents: events.map<SecurityEventDTO>((e) => ({
        id: e.id,
        kind: e.kind as SecurityEventDTO['kind'],
        detail: e.detail,
        createdAt: e.createdAt.toISOString(),
      })),
    }
    return NextResponse.json(dto)
  } catch (err) {
    return errorResponse(err)
  }
}
