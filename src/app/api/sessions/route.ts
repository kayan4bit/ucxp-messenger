import { NextRequest, NextResponse } from 'next/server'
import { HttpError, requireUser, readToken, errorResponse, tokenHash } from '@/lib/auth'
import { SessionDTO } from '@/lib/contracts'
import { db } from '@/lib/db'

function currentToken(req: NextRequest): string {
  const token = readToken(req)
  if (!token) throw new HttpError(401, 'AUTHENTICATION REQUIRED')
  return token
}

// ── GET /api/sessions — list own sessions, current flagged ────
export async function GET(req: NextRequest) {
  try {
    const me = await requireUser(req)
    const token = currentToken(req)

    const rows = await db.session.findMany({
      where: { userId: me.id },
      orderBy: { createdAt: 'desc' },
      // BOUND (2026-12-30 audit L): no natural cap existed — a long-lived
      // account with a session leak could return tens of thousands of rows.
      take: 200,
    })

    const sessions: SessionDTO[] = rows.map((s) => ({
      id: s.id,
      userAgent: s.userAgent,
      createdAt: s.createdAt.toISOString(),
      lastUsedAt: s.lastUsedAt.toISOString(),
      expiresAt: s.expiresAt.toISOString(),
      // Session rows store tokenHash(rawToken) — compare hash-to-hash.
      // Comparing raw would always be false and DELETE would revoke the
      // caller's own live session along with the others.
      current: s.token === tokenHash(token),
    }))
    return NextResponse.json<SessionDTO[]>(sessions)
  } catch (err) {
    return errorResponse(err)
  }
}

// ── DELETE /api/sessions — revoke every session except the current one ──
export async function DELETE(req: NextRequest) {
  try {
    const me = await requireUser(req)
    const token = currentToken(req)

    const result = await db.session.deleteMany({
      where: { userId: me.id, NOT: { token: tokenHash(token) } },
    })
    return NextResponse.json({ revoked: result.count })
  } catch (err) {
    return errorResponse(err)
  }
}
