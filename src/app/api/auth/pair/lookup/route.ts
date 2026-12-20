// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — GET /api/auth/pair/lookup?code=… (UCXP-LINK-v1)
// TRUSTED-device pre-approval check: resolves a scanned/typed code to
// the joining device's ephemeral public key + QR-bound integrity
// fragment. The scanner verifies SHA-256(canonical linkPub) starts
// with the QR's frag before showing the confirm dialog — a relay that
// swaps the stored key breaks the binding and is rejected. Secrets
// (approveToken/wrappedVault/sessionToken) never appear here.
// ─────────────────────────────────────────────────────────────
import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { HttpError, errorResponse, requireUser } from '@/lib/auth'

export async function GET(req: NextRequest) {
  try {
    await requireUser(req)
    const raw = (req.nextUrl.searchParams.get('code') ?? '').trim().toUpperCase()
    if (!/^[A-Z2-9]{8}$/.test(raw)) throw new HttpError(400, 'INVALID CODE FORMAT')

    const row = await db.pairingCode.findUnique({ where: { code: raw } })
    if (!row || row.status === 'CONSUMED' || row.status === 'EXPIRED') {
      throw new HttpError(404, 'PAIRING CODE NOT FOUND')
    }
    if (row.expiresAt.getTime() <= Date.now()) throw new HttpError(410, 'PAIRING CODE EXPIRED')

    return NextResponse.json({
      linkPub: JSON.parse(row.linkPub),
      frag: row.linkFrag,
      createdAt: row.createdAt.toISOString(),
      expiresAt: row.expiresAt.toISOString(),
    })
  } catch (err) {
    return errorResponse(err)
  }
}
