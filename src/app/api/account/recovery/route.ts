// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — POST /api/account/recovery (authenticated)
// Saves/rotates the ZERO-KNOWLEDGE recovery kit:
//   {recoveryWrapBlob, recoveryWrapSalt, recoveryVerifier,
//    recoveryVerifierSalt, pqPublicKey?}
// The phrase-derived verifier is a one-way fingerprint — the server can
// check possession later but can NEVER reconstruct the phrase. Rotating
// the kit (new phrase) is the same call with fresh values.
// ─────────────────────────────────────────────────────────────
import { NextRequest, NextResponse } from 'next/server'
import {
  HttpError,
  requireUser,
  errorResponse,
  logSecurityEvent,
  checkRate,
  assertBoundedBody,
  sanitizePQPublicKey,
  verifyPassword,
} from '@/lib/auth'
import { signalAccount } from '@/lib/account-durability'
import { db } from '@/lib/db'

const HEX64_RE = /^[0-9a-f]{64}$/

export async function POST(req: NextRequest) {
  try {
    const me = await requireUser(req)
    // Kit writes are rare, heavy (durability snapshot refresh).
    if (!checkRate(`recovery-save:${me.id}`, 10, 60 * 60_000)) throw new HttpError(429, 'RATE LIMITED')
    assertBoundedBody(req, 524_288)
    const body = (await req.json().catch(() => null)) as {
      recoveryWrapBlob?: string
      recoveryWrapSalt?: string
      recoveryVerifier?: string
      recoveryVerifierSalt?: string
      pqPublicKey?: string
      password?: string
    } | null
    if (!body || typeof body !== 'object') throw new HttpError(400, 'INVALID BODY')

    // AUDIT HIGH: this route used to accept a bare session. A hijacked
    // session could set its OWN recovery verifier and then rotate the
    // password through /api/auth/reset — a permanent account takeover.
    // Re-authenticate with the account password first (same bar as the
    // key-backup rotation route).
    const pw = typeof body.password === 'string' ? body.password : ''
    if (!pw) throw new HttpError(400, 'PASSWORD REQUIRED TO SAVE THE RECOVERY KIT')
    if (pw.length > 1024) throw new HttpError(400, 'INVALID BODY')
    if (!checkRate(`recovery-auth:${me.id}`, 10, 15 * 60_000)) {
      throw new HttpError(429, 'TOO MANY ATTEMPTS — TRY AGAIN LATER')
    }
    if (!verifyPassword(pw, me.passwordHash)) throw new HttpError(401, 'WRONG PASSWORD')

    const blob = typeof body.recoveryWrapBlob === 'string' ? body.recoveryWrapBlob : ''
    const wrapSalt = typeof body.recoveryWrapSalt === 'string' ? body.recoveryWrapSalt : ''
    const verifier = typeof body.recoveryVerifier === 'string' ? body.recoveryVerifier.toLowerCase() : ''
    const verifierSalt = typeof body.recoveryVerifierSalt === 'string' ? body.recoveryVerifierSalt : ''
    if (!blob || blob.length > 262_144) throw new HttpError(400, 'INVALID RECOVERY WRAP')
    if (!wrapSalt || wrapSalt.length > 256) throw new HttpError(400, 'INVALID RECOVERY SALT')
    if (!HEX64_RE.test(verifier)) throw new HttpError(400, 'INVALID VERIFIER FORMAT')
    if (!verifierSalt || verifierSalt.length > 256) throw new HttpError(400, 'INVALID VERIFIER SALT')

    const pqPub = body.pqPublicKey === undefined ? null : sanitizePQPublicKey(body.pqPublicKey)
    if (body.pqPublicKey !== undefined && !pqPub) throw new HttpError(400, 'INVALID PQ PUBLIC KEY')

    const updated = await db.user.update({
      where: { id: me.id },
      data: {
        recoveryWrapBlob: blob,
        recoveryWrapSalt: wrapSalt,
        recoveryVerifier: verifier,
        recoveryVerifierSalt: verifierSalt,
        recoveryWrapAt: new Date(),
        ...(pqPub !== null ? { pqPubKey: pqPub } : {}),
      },
    })

    logSecurityEvent(me.id, 'RECOVERY_KIT_SAVED', 'ZERO-KNOWLEDGE RECOVERY KIT STORED/ROTATED (VERIFIER FINGERPRINT + SEALED KEY WRAP)' + (pqPub ? ' + PQ PUBLIC KEY PUBLISHED' : ''))
    // Durability: the snapshot must carry the new wrap + PQ key so a
    // workspace rebuild keeps the account fully recoverable.
    await signalAccount(updated, 'SYNC', { force: true })

    return NextResponse.json({
      savedAt: new Date().toISOString(),
      pqPublished: pqPub !== null,
    })
  } catch (err) {
    return errorResponse(err)
  }
}
