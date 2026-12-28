import { NextRequest, NextResponse } from 'next/server'
import {
  HttpError,
  requireUser,
  verifyPassword,
  errorResponse,
  checkRate,
  assertBoundedBody,
  assertSameOrigin,
} from '@/lib/auth'
import { verifyTotp } from '@/lib/totp'
import { openAtRest } from '@/lib/at-rest'

// ── POST /api/account/durability/export ──────────────────────
// Downloads the user's OWN recovery file (.ucxpaccount). ISA-010:
//   · POST (not a cacheable/CSRF-able GET link) with a bounded body
//   · requires the account password (+ TOTP when enabled) with throttling
//   · NEVER includes passwordHash, TOTP secrets or server-only verifiers —
//     only the user's own E2EE identity envelope (sealed vault, public
//     keys, key-backup blob, recovery wrap) and profile. The DB-owned
//     restore snapshot stays server-side; this file is for the user.
export async function POST(req: NextRequest) {
  try {
    assertSameOrigin(req)
    const me = await requireUser(req)
    assertBoundedBody(req, 4096)
    const body = (await req.json().catch(() => null)) as
      | { password?: string; totp?: string }
      | null
    if (!me.isTest) {
      const pw = typeof body?.password === 'string' ? body.password : ''
      if (!pw) throw new HttpError(400, 'PASSWORD REQUIRED TO EXPORT RECOVERY FILE')
      if (!checkRate(`durability-export:${me.id}`, 10, 15 * 60_000)) {
        throw new HttpError(429, 'TOO MANY ATTEMPTS — TRY AGAIN LATER')
      }
      if (!verifyPassword(pw, me.passwordHash)) throw new HttpError(401, 'WRONG PASSWORD')
      if (me.totpEnabled) {
        const secret = me.totpSecret ? openAtRest(me.totpSecret) : null
        const code = typeof body?.totp === 'string' ? body.totp.trim() : ''
        if (!secret || !code || !verifyTotp(secret, code)) {
          throw new HttpError(401, 'TOTP CODE REQUIRED OR INVALID')
        }
      }
    }

    const exported = {
      version: 1,
      kind: 'ucxp-account-export',
      exportedAt: new Date().toISOString(),
      note: 'Client-side E2EE recovery envelope. Contains NO password hash. Secrets are sealed with your password / recovery phrase — UCXP cannot open them.',
      user: {
        id: me.id,
        username: me.username,
        displayName: me.displayName,
        publicIdentityKey: me.publicIdentityKey,
        signingPublicKey: me.signingPublicKey,
        pqPubKey: me.pqPubKey ?? null,
        vaultBlob: me.vaultBlob,
        vaultSalt: me.vaultSalt,
        keyBackupBlob: me.keyBackupBlob ?? null,
        keyBackupSalt: me.keyBackupSalt ?? null,
        keyBackupHint: me.keyBackupHint ?? null,
        recoveryWrapBlob: me.recoveryWrapBlob ?? null,
        recoveryWrapSalt: me.recoveryWrapSalt ?? null,
        settings: me.settings,
        createdAt: me.createdAt.toISOString(),
      },
    }
    const handle = (me.username ?? me.id).replace(/[^a-zA-Z0-9_-]/g, '_')
    const filename = `ucxp-${handle}.account.json`
    return new NextResponse(JSON.stringify(exported, null, 2), {
      headers: {
        'Content-Type': 'application/json',
        'Content-Disposition': `attachment; filename="${filename}"`,
        'Cache-Control': 'no-store',
      },
    })
  } catch (err) {
    return errorResponse(err)
  }
}
