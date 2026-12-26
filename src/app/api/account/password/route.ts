// POST /api/account/password — rotate the account password.
//
// WHY THIS EXISTS: the only way to change a password used to be "delete the
// account". The vault is sealed with that password, so a rotation has to move
// BOTH halves: the scrypt login hash (server) and the sealed vault blob
// (client re-seals with the new password and ships the result here). Doing
// one without the other bricks the account — a re-hashed login with a vault
// still sealed under the old password cannot be unlocked, ever.
//
// CONTRACT
//   body: { currentPassword, newPassword, vaultBlob, vaultSalt, totp? }
//   - current password re-authenticates (rate limited like login)
//   - TOTP is required when the account has 2FA enabled
//   - every OTHER session is revoked; this one survives (the client has
//     already re-sealed its local copy)
//   - the audit trail records the change without the secrets
import { NextRequest, NextResponse } from 'next/server'
import {
  HttpError,
  assertBoundedBody,
  checkRate,
  errorResponse,
  getSessionUser,
  hashPassword,
  requireUser,
  tokenHash,
  verifyPassword,
} from '@/lib/auth'
import { verifyTotpOnce } from '@/lib/totp'
import { db } from '@/lib/db'
import { writeUserFile } from '@/lib/entity-store'

const MIN_PASSWORD = 8
const MAX_PASSWORD = 128
const MAX_VAULT_B64 = 262_144

function readBearer(req: NextRequest): string | null {
  const auth = req.headers.get('authorization')
  if (auth?.startsWith('Bearer ')) {
    const t = auth.slice(7).trim()
    return t || null
  }
  return null
}

export async function POST(req: NextRequest) {
  try {
    const me = await requireUser(req)
    assertBoundedBody(req, 400_000)
    if (!checkRate(`pw-change:${me.id}`, 5, 15 * 60_000)) {
      throw new HttpError(429, 'TOO MANY ATTEMPTS — TRY AGAIN LATER')
    }

    const body = (await req.json().catch(() => null)) as
      | {
          currentPassword?: string
          newPassword?: string
          vaultBlob?: string
          vaultSalt?: string
          totp?: string
        }
      | null
    if (!body || typeof body !== 'object') throw new HttpError(400, 'INVALID BODY')

    const currentPassword = typeof body.currentPassword === 'string' ? body.currentPassword : ''
    const newPassword = typeof body.newPassword === 'string' ? body.newPassword : ''
    const vaultBlob = typeof body.vaultBlob === 'string' ? body.vaultBlob : ''
    const vaultSalt = typeof body.vaultSalt === 'string' ? body.vaultSalt : ''
    if (!currentPassword || !newPassword || !vaultBlob || !vaultSalt) {
      throw new HttpError(400, 'CURRENT PASSWORD, NEW PASSWORD AND A RE-SEALED VAULT ARE REQUIRED')
    }
    if (newPassword.length < MIN_PASSWORD) {
      throw new HttpError(400, `PASSWORD TOO SHORT (MIN ${MIN_PASSWORD})`)
    }
    if (newPassword.length > MAX_PASSWORD) {
      throw new HttpError(400, `PASSWORD TOO LONG (MAX ${MAX_PASSWORD})`)
    }
    if (vaultBlob.length > MAX_VAULT_B64 || vaultSalt.length > 512) {
      throw new HttpError(400, 'VAULT BLOB TOO LARGE')
    }
    if (newPassword === currentPassword) {
      throw new HttpError(400, 'NEW PASSWORD MUST DIFFER FROM THE CURRENT ONE')
    }

    if (!verifyPassword(currentPassword, me.passwordHash)) {
      throw new HttpError(401, 'CURRENT PASSWORD IS WRONG')
    }

    if (me.totpEnabled && me.totpSecret) {
      const code = typeof body.totp === 'string' ? body.totp.replace(/\s+/g, '') : ''
      if (!code) throw new HttpError(400, 'TWO-FACTOR CODE REQUIRED')
      // Replay-guarded: a code that signed in once cannot rotate a password.
      if (!verifyTotpOnce(me.id, me.totpSecret, code)) {
        throw new HttpError(401, 'INVALID TWO-FACTOR CODE')
      }
    }

    const keepToken = readBearer(req)
    await db.user.update({
      where: { id: me.id },
      data: {
        passwordHash: hashPassword(newPassword),
        vaultBlob,
        vaultSalt,
      },
    })

    // Other devices must not keep a session opened with the old password.
    const revoked = await db.session.deleteMany({
      where: {
        userId: me.id,
        ...(keepToken ? { NOT: { token: tokenHash(keepToken) } } : {}),
      },
    })

    try {
      await db.securityEvent.create({
        data: {
          userId: me.id,
          kind: 'PASSWORD_CHANGED',
          detail: `PASSWORD ROTATED — VAULT RE-SEALED, ${revoked.count} OTHER SESSION(S) REVOKED`,
        },
      })
    } catch {
      /* audit is best-effort */
    }

    try {
      await writeUserFile(me.id)
    } catch {
      /* mirror refresh is best-effort */
    }

    return NextResponse.json({ ok: true, revokedSessions: revoked.count })
  } catch (err) {
    return errorResponse(err)
  }
}

export async function GET(req: NextRequest) {
  // Capability probe for the settings panel: needs 2FA state, exposes nothing.
  try {
    const me = await getSessionUser(req)
    if (!me) throw new HttpError(401, 'AUTHENTICATION REQUIRED')
    return NextResponse.json({ available: true, totpRequired: Boolean(me.totpEnabled) })
  } catch (err) {
    return errorResponse(err)
  }
}
