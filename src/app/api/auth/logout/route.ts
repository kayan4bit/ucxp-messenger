import { NextRequest, NextResponse } from 'next/server'
import { readToken, clearSessionCookie, errorResponse, assertSameOrigin, tokenHash } from '@/lib/auth'
import { db } from '@/lib/db'

/** Idempotent logout — works even without a valid session. */
export async function POST(req: NextRequest) {
  try {
    assertSameOrigin(req)
    const token = readToken(req)
    if (token) {
      // Sessions are stored hashed at rest (audit S-2); the raw-token arm
      // catches any legacy plaintext row not yet migrated.
      await db.session.deleteMany({ where: { token: { in: [tokenHash(token), token] } } })
    }
    return clearSessionCookie(NextResponse.json({ ok: true }), req)
  } catch (err) {
    return errorResponse(err)
  }
}
