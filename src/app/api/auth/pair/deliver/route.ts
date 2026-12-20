// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — POST /api/auth/pair/deliver (UCXP-LINK-v1)
// TRUSTED device posts the vault payload ECIES-sealed to the joining
// device's key: ECDH(ephemeral, linkPub) → HKDF → AES-256-GCM. This
// server stores the envelope verbatim — it physically cannot read what
// it is relaying. Requires the single-use approveToken from /pair/approve
// (hashed at rest, bound to the approving account).
//
// AUDIT C6-F1: the JOINING device's session is NO LONGER created here.
// Storing its raw 30-day session token at rest (even briefly) meant any
// approved-but-never-polled row held live credentials in the DB. The
// session is now created at POLL time inside the single-use consume
// (audit C6-F5 CAS) — the raw token exists only in the poll response.
// ─────────────────────────────────────────────────────────────
import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import {
  HttpError,
  errorResponse,
  requireUser,
  assertSameOrigin,
  assertBoundedBody,
  tokenHash,
  logSecurityEvent,
} from '@/lib/auth'

interface DeliverBody {
  approveToken?: string
  ephPub?: { kty?: string; crv?: string; x?: string; y?: string }
  iv?: string
  ct?: string
}

const B64_RE = /^[A-Za-z0-9+/\-_]+={0,2}$/

export async function POST(req: NextRequest) {
  try {
    const user = await requireUser(req)
    assertSameOrigin(req)
    assertBoundedBody(req, 32_768)
    const body = (await req.json().catch(() => null)) as DeliverBody | null
    if (!body) throw new HttpError(400, 'INVALID BODY')
    const approveToken = (body.approveToken ?? '').trim()
    const jwk = body.ephPub
    if (
      !approveToken ||
      !jwk ||
      jwk.kty !== 'EC' ||
      jwk.crv !== 'P-256' ||
      typeof jwk.x !== 'string' ||
      typeof jwk.y !== 'string' ||
      jwk.x.length > 256 ||
      jwk.y.length > 256 ||
      typeof body.iv !== 'string' ||
      body.iv.length === 0 ||
      body.iv.length > 64 ||
      !B64_RE.test(body.iv) ||
      typeof body.ct !== 'string' ||
      body.ct.length === 0 ||
      body.ct.length > 16_384 ||
      !B64_RE.test(body.ct)
    ) {
      throw new HttpError(400, 'INVALID DELIVER PAYLOAD')
    }

    const row = await db.pairingCode.findFirst({
      where: { approveToken: tokenHash(approveToken) },
    })
    if (!row || row.status !== 'PENDING') throw new HttpError(404, 'PAIRING NOT ARMED')
    if (row.expiresAt.getTime() <= Date.now()) throw new HttpError(410, 'PAIRING EXPIRED')
    if (row.userId !== user.id) throw new HttpError(403, 'PAIRING BELONGS TO ANOTHER ACCOUNT')

    // Approve WITHOUT creating any session — the joining device's session
    // is minted at poll time (C6-F1: no raw session token at rest).
    await db.pairingCode.update({
      where: { id: row.id },
      data: {
        status: 'APPROVED',
        wrappedVault: JSON.stringify({ ephPub: jwk, iv: body.iv, ct: body.ct }),
        approveToken: null,
      },
    })
    logSecurityEvent(user.id, 'LINK_DELIVERED', 'QR LINK device sealed and linked')

    return NextResponse.json({ ok: true, expiresAt: row.expiresAt.toISOString() })
  } catch (err) {
    return errorResponse(err)
  }
}
