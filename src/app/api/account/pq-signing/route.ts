// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — POST /api/account/pq-signing (authenticated)
// Publishes the account's ML-DSA-65 public key for an EXISTING account
// (new accounts send it with /register). The private half never leaves
// the sealed device vault. Required once per device after the pure-PQ
// upgrade; idempotent.
// ─────────────────────────────────────────────────────────────
import { NextRequest, NextResponse } from 'next/server'
import {
  HttpError,
  requireUser,
  errorResponse,
  logSecurityEvent,
  checkRate,
  assertBoundedBody,
  sanitizeDSAPublicKey,
} from '@/lib/auth'
import { db } from '@/lib/db'

export async function POST(req: NextRequest) {
  try {
    const me = await requireUser(req)
    if (!checkRate(`pq-signing:${me.id}`, 10, 60 * 60_000)) {
      throw new HttpError(429, 'RATE LIMITED')
    }
    assertBoundedBody(req, 16_384)
    const body = (await req.json().catch(() => null)) as {
      pqSigningPublicKey?: string
    } | null
    if (!body || typeof body !== 'object') throw new HttpError(400, 'INVALID BODY')

    const canonical =
      typeof body.pqSigningPublicKey === 'string'
        ? sanitizeDSAPublicKey(body.pqSigningPublicKey)
        : null
    if (!canonical) throw new HttpError(400, 'INVALID PQ SIGNING KEY')

    await db.user.update({ where: { id: me.id }, data: { pqSigningPubKey: canonical } })
    logSecurityEvent(me.id, 'PQ_SIGNING_PUBLISHED', 'ML-DSA-65 PUBLIC SIGNING KEY PUBLISHED (PURE POST-QUANTUM UPGRADE)')
    return NextResponse.json({ ok: true, publishedAt: new Date().toISOString() })
  } catch (err) {
    return errorResponse(err)
  }
}
