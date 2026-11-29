import { NextRequest, NextResponse } from 'next/server'
import {
  HttpError,
  requireUser,
  errorResponse,
  logSecurityEvent,
  appendKeyTransparency,
  toPublicUser,
  toSettings,
  checkRate,
  assertBoundedBody,
} from '@/lib/auth'
import { signalAccount } from '@/lib/account-durability'
import { writeUserFile } from '@/lib/entity-store'
import { ReprovisionBody } from '@/lib/contracts'
import { db } from '@/lib/db'

// ── POST /api/account/reprovision ────────────────────────────
// Identity re-provisioning after a login that found no sealed vault
// (owner-level password reset, or an irrecoverably lost blob).
//
// The ACCOUNT always survives — username, password, conversations and the
// durability anchor are untouched. Only the cryptographic identity is
// re-issued: new public keys + a vault sealed with the login password.
// Every change is auditable:
//   · KeyTransparencyEntry — the key change is appended to the user's
//     public hash chain (any client can verify keys were swapped ON
//     PURPOSE, not silently).
//   · SecurityEvent       — local audit trail.
//   · AccountLedger SYNC  — the durability snapshot now carries the new
//     identity so a future reconcile restores THIS one.

/** JWK must be a plain object with non-empty string kty / crv / x / y. */
function isPublicJWK(v: unknown): v is { kty: string; crv: string; x: string; y: string } {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false
  const o = v as Record<string, unknown>
  return (
    typeof o.kty === 'string' && o.kty.length > 0 &&
    typeof o.crv === 'string' && o.crv.length > 0 &&
    typeof o.x === 'string' && o.x.length > 0 &&
    typeof o.y === 'string' && o.y.length > 0
  )
}

/** AUDIT C6-L6: canonical wire format — only the four public EC fields are
 *  stored (parity with the register route's canonPublicJWK). */
function canonPublicJWK(v: { kty: string; crv: string; x: string; y: string }): string {
  return JSON.stringify({ kty: v.kty, crv: v.crv, x: v.x, y: v.y })
}

export async function POST(req: NextRequest) {
  try {
    const me = await requireUser(req)
    // SECURITY (audit M-2): re-provisioning force-appends a full snapshot
    // (vault + keys) to the append-only ledger. Legit flow happens at most
    // a couple of times per login — 6/hour stops ledger-growth loops.
    if (!checkRate(`reprovision:${me.id}`, 6, 60 * 60_000)) throw new HttpError(429, 'RATE LIMITED')
    // SECURITY (audit M-3): reprovision carries the sealed vault — 384KB bound.
    assertBoundedBody(req, 393_216)
    const body = (await req.json().catch(() => null)) as ReprovisionBody | null
    if (!body || typeof body !== 'object') throw new HttpError(400, 'INVALID BODY')
    if (!isPublicJWK(body.publicIdentityKey)) throw new HttpError(400, 'INVALID PUBLIC IDENTITY KEY')
    if (!isPublicJWK(body.signingPublicKey)) throw new HttpError(400, 'INVALID SIGNING PUBLIC KEY')
    const vaultBlob = typeof body.vaultBlob === 'string' ? body.vaultBlob : ''
    const vaultSalt = typeof body.vaultSalt === 'string' ? body.vaultSalt : ''
    if (!vaultBlob || !vaultSalt) throw new HttpError(400, 'INVALID VAULT')
    if (vaultBlob.length > 262_144) throw new HttpError(413, 'VAULT TOO LARGE')
    if (vaultSalt.length > 256) throw new HttpError(413, 'VAULT SALT TOO LARGE')

    const updated = await db.user.update({
      where: { id: me.id },
      data: {
        // AUDIT C6-L6: store the CANONICAL {kty,crv,x,y} wire format — parity
        // with register/key-backup. The old raw JSON.stringify shipped
        // arbitrary extra client fields straight into the public directory.
        publicIdentityKey: canonPublicJWK(body.publicIdentityKey),
        signingPublicKey: canonPublicJWK(body.signingPublicKey),
        vaultBlob,
        vaultSalt,
      },
    })

    logSecurityEvent(
      me.id,
      'KEY_ROTATION',
      'IDENTITY RE-PROVISIONED — fresh E2EE keys issued after vault-less login',
    )
    void appendKeyTransparency(
      me.id,
      JSON.stringify({ crv: body.publicIdentityKey.crv, kty: body.publicIdentityKey.kty, x: body.publicIdentityKey.x, y: body.publicIdentityKey.y }),
      JSON.stringify({ crv: body.signingPublicKey.crv, kty: body.signingPublicKey.kty, x: body.signingPublicKey.x, y: body.signingPublicKey.y }),
    )
    // Durability: anchor the NEW identity so reconcile restores this one.
    await signalAccount(updated, 'SYNC', { force: true })
    // ENTITY-STORE mirror — the user row carries the fresh keys/vault.
    await writeUserFile(me.id)

    return NextResponse.json({
      user: { ...toPublicUser(updated, true), settings: toSettings(updated) },
    })
  } catch (err) {
    return errorResponse(err)
  }
}
