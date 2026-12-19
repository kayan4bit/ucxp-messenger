// POST /api/logout — revokes ONLY the session backing this token.
import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { errorResponse, requireUser, tokenHash } from '@/lib/server/auth'
import { bearerToken } from '@/lib/server/http'

export async function POST(req: NextRequest) {
  try {
    await requireUser(req)
    await db.session.deleteMany({ where: { tokenHash: tokenHash(bearerToken(req)) } })
    return NextResponse.json({ ok: true })
  } catch (err) {
    return errorResponse(err)
  }
}
