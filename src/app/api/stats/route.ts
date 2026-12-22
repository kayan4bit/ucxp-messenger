import { NextRequest, NextResponse } from 'next/server'
import { checkRate, errorResponse, HttpError, rateKeyFromRequest } from '@/lib/auth'
import { assertDatabaseConfigured, db } from '@/lib/db'

// ─────────────────────────────────────────────────────────────
// GET /api/stats — PUBLIC live user counter.
//
// Returns { registered, online } with ZERO identity leakage:
//   • registered — count of ACTIVE accounts in the DB (a number,
//     never a list — enumeration impossible).
//   • online — the count the realtime relay pushes to
//     /api/internal/presence (socket-authenticated users). Falls
//     back to 0 when stale (>2min without a relay heartbeat).
//
// Powers the "N ACCOUNTS · M LIVE" line on the auth gate and the
// sidebar badge.
// ─────────────────────────────────────────────────────────────

const PRESENCE_TTL_MS = 2 * 60 * 1000

export async function GET(req: NextRequest) {
  try {
    // Per-client bucket (audit W-6): a single global bucket let one client
    // 429 the counter for everyone else.
    if (!checkRate(`stats:${rateKeyFromRequest(req)}`, 120, 60 * 1000)) {
      throw new HttpError(429, 'RATE LIMITED')
    }
    // Degraded-mode contract (same as every data route): when the deployment
    // has no database configured the answer is a readable 503, not a raw
    // Prisma error leaking a 500.
    assertDatabaseConfigured()
    // BUG SWEEP R2-F8: the old `Math.max(0, registered - banned)` was dead
    // arithmetic — `registered` already counts only ACTIVE accounts, so
    // subtracting the (disjoint) BANNED count could never change anything.
    // Return the documented contract directly and skip the extra query.
    const registered = await db.user.count({ where: { status: 'ACTIVE' } })
    const g = globalThis as unknown as { ucxOnlineCount?: number; ucxOnlineAt?: number }
    const fresh = g.ucxOnlineAt && Date.now() - g.ucxOnlineAt < PRESENCE_TTL_MS
    const online = fresh ? (g.ucxOnlineCount ?? 0) : 0
    return NextResponse.json(
      { registered, online },
      { headers: { 'cache-control': 'no-store' } },
    )
  } catch (err) {
    return errorResponse(err)
  }
}
