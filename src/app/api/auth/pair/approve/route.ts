// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — POST /api/auth/pair/approve (UCXP-LINK-v1)
// TRUSTED device (auth session required) arms the pairing: binds the
// row to THIS account and mints a single-use approveToken (hashed at
// rest, ≤ 60 s window enforced by the row's expiry). The actual key
// hand-over happens in /pair/deliver with the ECIES-sealed vault.
// ─────────────────────────────────────────────────────────────
import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import {
  HttpError,
  errorResponse,
  requireUser,
  assertSameOrigin,
  assertBoundedBody,
  checkRate,
  generateToken,
  tokenHash,
  logSecurityEvent,
} from '@/lib/auth'

export async function POST(req: NextRequest) {
  try {
    const user = await requireUser(req)
    assertSameOrigin(req)
    assertBoundedBody(req, 2_048)
    if (!checkRate(`pair:approve:${user.id}`, 12, 60_000)) {
      throw new HttpError(429, 'TOO MANY PAIRING ATTEMPTS — WAIT A MINUTE')
    }
    const body = (await req.json().catch(() => null)) as { code?: string } | null
    if (!body) throw new HttpError(400, 'INVALID BODY')
    const code = (body.code ?? '').trim().toUpperCase()
    if (!/^[A-Z2-9]{8}$/.test(code)) throw new HttpError(400, 'INVALID CODE FORMAT')

    const row = await db.pairingCode.findUnique({ where: { code } })
    if (!row || row.status !== 'PENDING') throw new HttpError(404, 'PAIRING CODE NOT FOUND')
    if (row.expiresAt.getTime() <= Date.now()) throw new HttpError(410, 'PAIRING CODE EXPIRED')

    const approveToken = generateToken()
    await db.pairingCode.update({
      where: { id: row.id },
      data: { approveToken: tokenHash(approveToken), userId: user.id },
    })
    logSecurityEvent(user.id, 'LINK_APPROVED', 'QR LINK pairing approved on this account')

    return NextResponse.json({ approveToken, expiresAt: row.expiresAt.toISOString() })
  } catch (err) {
    return errorResponse(err)
  }
}
