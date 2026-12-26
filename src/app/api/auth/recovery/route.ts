// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — GET /api/auth/recovery?username=…
// PUBLIC (rate-limited) recovery surface for the zero-knowledge
// password reset. Returns the SEALED key-bundle wrap + salts the
// client needs to (a) prove phrase possession and (b) rebuild the
// vault under a new password. The recovery phrase itself never
// touches the wire in any form — only PBKDF2-SHA256 fingerprints
// derived client-side with per-purpose salts.
//
// Anti-enumeration: unknown users and users without a kit BOTH
// answer {hasRecovery:false} with constant shape (the login screen
// already differentiates existence through its own dummy-verify
// constant-work path).
// ─────────────────────────────────────────────────────────────
import { NextRequest, NextResponse } from 'next/server'
import { checkRate, errorResponse, rateKeyFromRequest, HttpError } from '@/lib/auth'
import { db, assertDatabaseConfigured } from '@/lib/db'

const USERNAME_RE = /^[a-z0-9_]{3,24}$/

export async function GET(req: NextRequest) {
  try {
    assertDatabaseConfigured()
    // Public endpoint: 30 lookups / 15 min / IP — generous for the same
    // person retrying, tight enough against harvesting kits.
    if (!checkRate(`${rateKeyFromRequest(req)}:recovery-lookup`, 30, 15 * 60_000)) {
      throw new HttpError(429, 'RATE LIMITED')
    }
    const username = (req.nextUrl.searchParams.get('username') ?? '').trim().toLowerCase()
    if (!USERNAME_RE.test(username)) {
      return NextResponse.json({ hasRecovery: false })
    }
    const user = await db.user.findUnique({
      where: { username },
      select: { recoveryWrapBlob: true, recoveryWrapSalt: true, recoveryVerifierSalt: true },
    })
    // Constant shape regardless of user existence.
    if (!user || !user.recoveryWrapBlob || !user.recoveryWrapSalt || !user.recoveryVerifierSalt) {
      return NextResponse.json({ hasRecovery: false })
    }
    return NextResponse.json({
      hasRecovery: true,
      wrapBlob: user.recoveryWrapBlob,
      wrapSalt: user.recoveryWrapSalt,
      verifierSalt: user.recoveryVerifierSalt,
    })
  } catch (err) {
    return errorResponse(err)
  }
}
