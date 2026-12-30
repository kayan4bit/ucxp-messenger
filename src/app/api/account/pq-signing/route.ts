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
  sanitizePQPublicKey,
} from '@/lib/auth'
import { db } from '@/lib/db'

export async function POST(req: NextRequest) {
  try {
    const me = await requireUser(req)
    if (!checkRate(`pq-signing:${me.id}`, 10, 60 * 60_000)) {
      throw new HttpError(429, 'RATE LIMITED')
    }
    assertBoundedBody(req, 32_768)
    const body = (await req.json().catch(() => null)) as {
      pqSigningPublicKey?: string
      pqPublicKey?: string
    } | null
    if (!body || typeof body !== 'object') throw new HttpError(400, 'INVALID BODY')

    const canonical =
      typeof body.pqSigningPublicKey === 'string'
        ? sanitizeDSAPublicKey(body.pqSigningPublicKey)
        : null
    if (!canonical) throw new HttpError(400, 'INVALID PQ SIGNING KEY')

    // Optional device ML-KEM-1024 public key (pure-PQ wrap target for group
    // keys and PQKEM-INIT payloads). Idempotent: absent → untouched.
    const kem =
      typeof body.pqPublicKey === 'string' ? sanitizePQPublicKey(body.pqPublicKey) : null

    await db.user.update({
      where: { id: me.id },
      data: {
        pqSigningPubKey: canonical,
        ...(kem ? { pqPubKey: kem } : {}),
      },
    })
    logSecurityEvent(
      me.id,
      'PQ_SIGNING_PUBLISHED',
      kem
        ? 'ML-DSA-65 SIGNING + ML-KEM-1024 KEM PUBLIC KEYS PUBLISHED (PURE POST-QUANTUM UPGRADE)'
        : 'ML-DSA-65 PUBLIC SIGNING KEY PUBLISHED (PURE POST-QUANTUM UPGRADE)',
    )
    return NextResponse.json({ ok: true, publishedAt: new Date().toISOString(), kem: !!kem })
  } catch (err) {
    return errorResponse(err)
  }
}
