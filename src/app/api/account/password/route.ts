// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — POST /api/account/password
// Personal-account password change (self-service credential rotation).
//
//   body { currentPassword, newPassword, vaultBlob?, vaultSalt? }
//     · currentPassword must verify against the stored scrypt2 hash
//       (401 'CURRENT PASSWORD INCORRECT' otherwise) — re-uses the
//       exact same scrypt2 verify/hash helpers as sign-in, so a
//       password set here always signs back in.
//     · VAULT RE-SEAL (audit ISA2-001): the server-side vault blob is
//       PBKDF2-sealed under the login password. Changing the password
//       without re-sealing the vault would brick every FUTURE sign-in
//       (auth accepts the new password, the vault only opens with the
//       old one). Exactly like the team flow, the route therefore
//       REQUIRES a fresh blob/salt pair sealed under the new password
//       whenever a server vault exists — and writes both atomically.
//     · newPassword policy: 10..128 chars (scrypt cost is per-attempt;
//       multi-MB "passwords" are pure DoS — same cap as register).
//     · Every OTHER live session for the account is revoked (the
//       current one survives, exactly like /api/sessions DELETE and
//       the team equivalent at /api/team/auth/password).
//     · Audited via SecurityEvent ('PASSWORD_CHANGED').
// Rate limit: 5 attempts / minute / user.
// ─────────────────────────────────────────────────────────────
import { NextRequest, NextResponse } from 'next/server'
import {
  HttpError,
  assertSameOrigin,
  assertBoundedBody,
  checkRate,
  errorResponse,
  hashPassword,
  logSecurityEvent,
  readToken,
  requireUser,
  tokenHash,
  verifyPassword,
} from '@/lib/auth'
import { db } from '@/lib/db'

export const dynamic = 'force-dynamic'

export async function POST(req: NextRequest) {
  try {
    assertSameOrigin(req)
    const me = await requireUser(req)

    // Rate limit: 5 password changes per minute per user.
    if (!checkRate(`pw-change:${me.id}`, 5, 60_000)) {
      throw new HttpError(429, 'RATE LIMITED')
    }

    // SECURITY (audit M-3): password strings + the re-sealed vault blob —
    // bound well above the payload but far below anything hostile.
    assertBoundedBody(req, 262_144)
    const body = (await req.json().catch(() => null)) as
      | { currentPassword?: string; newPassword?: string; vaultBlob?: string; vaultSalt?: string }
      | null
    const current = typeof body?.currentPassword === 'string' ? body.currentPassword : ''
    const next = typeof body?.newPassword === 'string' ? body.newPassword : ''
    if (!current || !next) throw new HttpError(400, 'CURRENT AND NEW PASSWORD REQUIRED')
    // scrypt cost is proportional to input size (audit 6-a #2).
    if (current.length > 1024) throw new HttpError(400, 'INVALID BODY')

    // Re-authentication gate — the same scrypt2 verify sign-in uses.
    if (!verifyPassword(current, me.passwordHash)) {
      logSecurityEvent(me.id, 'PASSWORD_CHANGE_FAIL', 'wrong current password')
      throw new HttpError(401, 'CURRENT PASSWORD INCORRECT')
    }

    // New-password policy.
    if (next.length < 10) throw new HttpError(400, 'NEW PASSWORD TOO SHORT (MIN 10)')
    if (next.length > 128) throw new HttpError(400, 'NEW PASSWORD TOO LONG (MAX 128)')

    // ── VAULT RE-SEAL (ISA2-001) ──
    const newBlob = typeof body?.vaultBlob === 'string' ? body.vaultBlob : ''
    const newSalt = typeof body?.vaultSalt === 'string' ? body.vaultSalt : ''
    const vaultOk =
      newBlob.length > 0 && newBlob.length <= 131_072 && /^[A-Za-z0-9+/=]+$/.test(newBlob) &&
      newSalt.length >= 16 && newSalt.length <= 64 && /^[A-Za-z0-9+/=]+$/.test(newSalt)
    if (me.vaultBlob && !vaultOk) {
      throw new HttpError(400, 'VAULT RE-SEAL REQUIRED — RE-PACK YOUR ENCRYPTED VAULT UNDER THE NEW PASSWORD FIRST')
    }

    await db.user.update({
      where: { id: me.id },
      data: {
        passwordHash: hashPassword(next),
        ...(vaultOk ? { vaultBlob: newBlob, vaultSalt: newSalt } : {}),
      },
    })

    // ── SESSION REVOCATION ────────────────────────────────────
    // Rotating the credential must not leave OTHER live sessions valid
    // (a hijacker with a stolen 30-day remember-me cookie would survive
    // the rotation). The session making this request is kept — the row
    // stores tokenHash(raw) (audit S-2), so compare hash-to-hash, exactly
    // like /api/sessions DELETE. Bearer-auth callers without a cookie
    // still resolve through readToken(); if no token is recoverable at
    // all, revoke everything and let the client re-authenticate.
    const token = readToken(req)
    const revoked = token
      ? await db.session.deleteMany({
          where: { userId: me.id, NOT: { token: tokenHash(token) } },
        })
      : await db.session.deleteMany({ where: { userId: me.id } })

    logSecurityEvent(
      me.id,
      'PASSWORD_CHANGED',
      `password rotated (${revoked.count} other session(s) revoked)`,
    )

    const res = NextResponse.json({ ok: true })
    res.headers.set('Cache-Control', 'no-store')
    return res
  } catch (err) {
    return errorResponse(err)
  }
}
