// GET /api/stats — public instance counters (no auth).
import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { errorResponse } from '@/lib/server/auth'
import type { StatsDTO } from '@/lib/wire/types'

// Counters must always be fresh — never statically prerendered.
export const dynamic = 'force-dynamic'

export async function GET() {
  try {
    const [registered, conversations, messages] = await Promise.all([
      db.user.count(),
      db.conversation.count(),
      db.message.count(),
    ])
    // Live online count comes from the realtime relay's presence map
    // (sockets that completed ucxp:auth). Unreachable relay → 0.
    let online = 0
    try {
      const health = await fetch('http://127.0.0.1:3006/health', {
        signal: AbortSignal.timeout(1500),
        cache: 'no-store',
      })
      if (health.ok) online = ((await health.json()) as { online?: number }).online ?? 0
    } catch {}
    const stats: StatsDTO = { registered, online, conversations, messages }
    return NextResponse.json(stats)
  } catch (err) {
    return errorResponse(err)
  }
}
