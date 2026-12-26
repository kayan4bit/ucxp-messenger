// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — POST /api/account/duress (authenticated arm)
//
//   {action:'arm', verifier, salt}
//     Stores the zero-knowledge duress verifier (SHA-256 over
//     PBKDF2(pin, salt) — computed client-side; the PIN never
//     crosses the wire). The FIRE path lives in /api/auth/login:
//     entering the duress PIN on ANY sign-in screen (where it
//     fails as a password) triggers the panic wipe server-side —
//     every session revoked + a DURESS_WIPE security event. The
//     client additionally wipes its local vault + device seal.
//
//   {action:'disarm'}
//     Removes the verifier (PIN forgotten / no longer wanted).
// ─────────────────────────────────────────────────────────────
import { NextRequest, NextResponse } from 'next/server'
import {
  HttpError,
  requireUser,
  errorResponse,
  logSecurityEvent,
  checkRate,
  assertBoundedBody,
} from '@/lib/auth'
import { db } from '@/lib/db'

const HEX64_RE = /^[0-9a-f]{64}$/

export async function POST(req: NextRequest) {
  try {
    const me = await requireUser(req)
    if (!checkRate(`duress:${me.id}`, 20, 60 * 60_000)) throw new HttpError(429, 'RATE LIMITED')
    assertBoundedBody(req, 8_192)
    const body = (await req.json().catch(() => null)) as {
      action?: string
      verifier?: string
      salt?: string
    } | null
    if (!body || typeof body !== 'object') throw new HttpError(400, 'INVALID BODY')

    if (body.action === 'arm') {
      const verifier = typeof body.verifier === 'string' ? body.verifier.toLowerCase() : ''
      const salt = typeof body.salt === 'string' ? body.salt : ''
      if (!HEX64_RE.test(verifier)) throw new HttpError(400, 'INVALID VERIFIER FORMAT')
      if (!salt || salt.length > 256) throw new HttpError(400, 'INVALID SALT')
      await db.user.update({
        where: { id: me.id },
        data: { duressVerifier: verifier, duressSalt: salt },
      })
      logSecurityEvent(me.id, 'DURESS_ARMED', 'PANIC WIPE PIN ARMED (ZERO-KNOWLEDGE VERIFIER STORED)')
      return NextResponse.json({ armed: true })
    }

    if (body.action === 'disarm') {
      await db.user.update({
        where: { id: me.id },
        data: { duressVerifier: null, duressSalt: null },
      })
      logSecurityEvent(me.id, 'DURESS_DISARMED', 'PANIC WIPE PIN REMOVED')
      return NextResponse.json({ armed: false })
    }

    throw new HttpError(400, 'UNKNOWN ACTION')
  } catch (err) {
    return errorResponse(err)
  }
}
