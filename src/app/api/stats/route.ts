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
    const stats: StatsDTO = { registered, online: 0, conversations, messages }
    return NextResponse.json(stats)
  } catch (err) {
    return errorResponse(err)
  }
}
