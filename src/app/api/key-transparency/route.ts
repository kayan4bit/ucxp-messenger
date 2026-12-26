// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — GET /api/key-transparency
// Returns a user's append-only identity-key hash chain so ANY client
// can recompute SHA-256(prevHash|identity|signing) per entry and
// prove the server never silently swapped keys (auditable key
// directory — the WhatsApp-style transparency pattern).
// ─────────────────────────────────────────────────────────────
import { NextRequest, NextResponse } from 'next/server'
import { requireUser, HttpError, errorResponse } from '@/lib/auth'
import { db } from '@/lib/db'
import { createHash } from 'crypto'

export async function GET(req: NextRequest) {
  try {
    await requireUser(req)
    const userId = req.nextUrl.searchParams.get('userId') ?? ''
    if (!userId || userId.length > 64) throw new HttpError(400, 'INVALID userId')

    const entries = await db.keyTransparencyEntry.findMany({
      where: { userId },
      orderBy: { seq: 'asc' },
      take: 100,
    })

    // HONEST ATTESTATION (audit 6-a #20): chainOk was computed over only the
    // first 100 entries — a chain broken at entry 101+ still reported
    // chainOk: true. When the response is truncated, say so explicitly so
    // verifiers know the attestation does not cover the whole chain.
    const truncated = entries.length === 100

    // Recompute the chain server-side as a convenience integrity check.
    // AUDIT FIX (AUD-008): entries carry pqKey (the ML-KEM public half).
    // Legacy rows (pre-PQ) stored no pqKey and hashed 3 fields — they
    // recompute with 'none' as the fourth, which reproduces the ORIGINAL
    // hash only when the entry was written by a pre-PQ build. Entries
    // written by the current build always pass 4 fields; a malicious
    // server tampering with pqKey breaks the chain and is caught here.
    let chainOk = true
    let prev = 'GENESIS'
    for (const e of entries) {
      const pq = e.pqKey ?? 'none'
      const expect = createHash('sha256')
        .update(`${prev}|${e.identityKey}|${e.signingKey}|${pq}`)
        .digest('hex')
      if (e.prevHash !== prev || e.hash !== expect) {
        chainOk = false
        break
      }
      prev = e.hash
    }

    return NextResponse.json({
      userId,
      entries: entries.map((e) => ({
        seq: e.seq,
        identityKey: e.identityKey,
        signingKey: e.signingKey,
        pqKey: e.pqKey ?? 'none',
        prevHash: e.prevHash,
        hash: e.hash,
        createdAt: e.createdAt.toISOString(),
      })),
      chainOk,
      truncated,
      headHash: prev === 'GENESIS' ? null : prev,
    })
  } catch (err) {
    return errorResponse(err)
  }
}
