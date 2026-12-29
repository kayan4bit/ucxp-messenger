// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — POST /api/auth/reset  (zero-knowledge reset)
//
//   {action:'request', username, proof}
//     proof = SHA-256(PBKDF2-SHA256(phrase, verifierSalt, 600k)) hex,
//     computed entirely client-side. On match (timing-safe compare
//     against the stored recoveryVerifier) a SINGLE-USE reset token is
//     minted: raw handed to the client once, SHA-256 hash persisted
//     (PasswordResetToken) with a 15-minute expiry. Brute-force shield:
//     per-user resetFailedCount / resetLockedUntil (5 → 15min lock) plus
//     per-IP and global budgets.
//
//   {action:'confirm', username, token, password, vaultBlob, vaultSalt,
//            pqPublicKey?}
//     Consumes the token (usedAt set — replay is dead), rotates the
//     scrypt2 password hash, installs the re-sealed vault (packed under
//     the NEW password client-side), optionally (re)publishes the PQ
//     public key, REVOKES every live session, signs the caller in with a
//     fresh session, and force-syncs the durability snapshot so the boot
//     reconcile can never resurrect the old credential.
//
// SECURITY NOTES
//  · The server NEVER learns the phrase, the wrap key, or any key
//    material — it stores a domain-separated KDF fingerprint only.
//  · Constant-work dummy verify on unknown users (anti-enumeration,
//    same construction as login).
//  · assertSameOrigin fires via requireUser? This route is deliberately
//    UNAUTHENTICATED (pre-login surface) — same-origin is enforced by
//    assertSameOrigin(req) directly for the mutating method.
// ─────────────────────────────────────────────────────────────
import { NextRequest, NextResponse } from 'next/server'
import { createHash, randomBytes, timingSafeEqual } from 'crypto'
import {
  HttpError,
  assertSameOrigin,
  assertBoundedBody,
  checkRate,
  rateKeyFromRequest,
  errorResponse,
  hashPassword,
  verifyPassword,
  createSession,
  attachSessionCookie,
  toPublicUser,
  toSettings,
  logSecurityEvent,
  sanitizePQPublicKey,
  coarseDeviceClass,
} from '@/lib/auth'
import { AuthPayload } from '@/lib/contracts'
import { signalAccount } from '@/lib/account-durability'
import { ensureUserSpace, writeUserFile } from '@/lib/entity-store'
import { ensureProfile } from '@/lib/profile'
import { db, assertDatabaseConfigured } from '@/lib/db'
import type { User } from '@prisma/client'

const USERNAME_RE = /^[a-z0-9_]{3,24}$/
const TOKEN_TTL_MS = 15 * 60 * 1000
const RESET_LOCKOUT_THRESHOLD = 5
const RESET_LOCKOUT_MS = 15 * 60 * 1000
const HEX64_RE = /^[0-9a-f]{64}$/
/** Constant-work dummy — the reset proof verify must cost the same for
 *  unknown usernames as for live rows (anti-enumeration, login parity). */
const DUMMY_VERIFIER = createHash('sha256').update(randomBytes(32).toString('hex')).digest('hex')

function hexEq(a: string, b: string): boolean {
  const ha = Buffer.from(a, 'hex')
  const hb = Buffer.from(b, 'hex')
  return ha.length === hb.length && timingSafeEqual(ha, hb)
}

function findUser(identifier: string): Promise<User | null> {
  const handle = identifier.startsWith('@') ? identifier.slice(1) : identifier
  if (!USERNAME_RE.test(handle)) return Promise.resolve(null)
  return db.user.findUnique({ where: { username: handle } })
}

/** Burn a reset attempt: atomic increment, lockdown at the threshold. */
async function registerResetFailure(user: User): Promise<'fail' | 'lockdown'> {
  const updated = await db.user.update({
    where: { id: user.id },
    data: { resetFailedCount: { increment: 1 } },
    select: { resetFailedCount: true },
  })
  if (updated.resetFailedCount >= RESET_LOCKOUT_THRESHOLD) {
    await db.user.update({
      where: { id: user.id },
      data: { resetFailedCount: 0, resetLockedUntil: new Date(Date.now() + RESET_LOCKOUT_MS) },
    })
    // AUDIT HIGH: this UNAUTHENTICATED path used to purge every victim
    // session on 5 bad proofs — a repeatable remote eviction DoS (the login
    // route already dropped the same behaviour). The lockout alone denies
    // further guesses; existing sessions stay alive.
    logSecurityEvent(user.id, 'RESET_LOCKDOWN', `AUTO-SHUTDOWN: ${RESET_LOCKOUT_THRESHOLD} FAILED RESET PROOFS — LOCKED 15 MIN`)
    return 'lockdown'
  }
  logSecurityEvent(user.id, 'RESET_FAIL', `FAILED PROOF ${updated.resetFailedCount}/${RESET_LOCKOUT_THRESHOLD}`)
  return 'fail'
}

export async function POST(req: NextRequest) {
  try {
    assertDatabaseConfigured()
    assertSameOrigin(req)
    // Pre-auth surface: strict budgets (proofs are brute-force attempts).
    if (!checkRate(`${rateKeyFromRequest(req)}:reset-ip`, 20, 15 * 60_000)) {
      throw new HttpError(429, 'RATE LIMITED')
    }
    assertBoundedBody(req, 327_680)
    const body = (await req.json().catch(() => null)) as {
      action?: string
      username?: string
      proof?: string
      token?: string
      password?: string
      vaultBlob?: string
      vaultSalt?: string
      pqPublicKey?: string
      rememberMe?: boolean
    } | null
    if (!body || typeof body !== 'object') throw new HttpError(400, 'INVALID BODY')
    const identifier = typeof body.username === 'string' ? body.username.trim().toLowerCase() : ''
    if (!identifier) throw new HttpError(400, 'INVALID BODY')

    // ── STEP 1 — prove possession of the recovery phrase ──────
    if (body.action === 'request') {
      const proof = typeof body.proof === 'string' ? body.proof.toLowerCase() : ''
      if (!HEX64_RE.test(proof)) throw new HttpError(400, 'INVALID PROOF FORMAT')
      if (!checkRate(`reset-id:${identifier}`, 10, 15 * 60_000)) {
        throw new HttpError(429, 'RATE LIMITED')
      }
      const user = await findUser(identifier)

      // Locked out? Applies to the REQUEST path only — the confirm path
      // needs a valid single-use token which itself required a valid proof.
      if (user?.resetLockedUntil && user.resetLockedUntil.getTime() > Date.now()) {
        throw new HttpError(429, 'RESET LOCKED — TRY AGAIN LATER')
      }

      const stored = user?.recoveryVerifier ?? DUMMY_VERIFIER
      const match = hexEq(proof, stored) && !!user?.recoveryVerifier
      if (!match) {
        if (user) await registerResetFailure(user)
        // Unknown user (or kit-less) — constant-shape refusal.
        throw new HttpError(401, 'RECOVERY PROOF REJECTED')
      }

      // Proof valid: clear the failure budget, mint the single-use token.
      const raw = randomBytes(32).toString('hex')
      const wrapBlob = user.recoveryWrapBlob
      const wrapSalt = user.recoveryWrapSalt
      await db.user.update({ where: { id: user.id }, data: { resetFailedCount: 0 } })
      await db.passwordResetToken.create({
        data: {
          userId: user.id,
          tokenHash: createHash('sha256').update(raw).digest('hex'),
          expiresAt: new Date(Date.now() + TOKEN_TTL_MS),
        },
      })
      // Opportunistic GC: drop expired tokens for this user.
      await db.passwordResetToken.deleteMany({
        where: { userId: user.id, expiresAt: { lt: new Date() } },
      })
      logSecurityEvent(user.id, 'RESET_TOKEN_MINTED', 'RECOVERY PHRASE PROOF VERIFIED — SINGLE-USE RESET TOKEN ISSUED (15 MIN)')
      // AUDIT FIX (AUD-010): the sealed wrap is released ONLY with a valid
      // proof — the public lookup endpoint no longer ships it.
      return NextResponse.json({ token: raw, expiresInSec: TOKEN_TTL_MS / 1000, wrapBlob, wrapSalt })
    }

    // ── STEP 2 — consume the token, rotate the credential ─────
    if (body.action === 'confirm') {
      const token = typeof body.token === 'string' ? body.token : ''
      const password = typeof body.password === 'string' ? body.password : ''
      const vaultBlob = typeof body.vaultBlob === 'string' ? body.vaultBlob : ''
      const vaultSalt = typeof body.vaultSalt === 'string' ? body.vaultSalt : ''
      if (!/^[0-9a-f]{64}$/.test(token)) throw new HttpError(400, 'INVALID TOKEN FORMAT')
      if (password.length < 10 || password.length > 128) throw new HttpError(400, 'PASSWORD MUST BE 10-128 CHARACTERS')
      if (!vaultBlob || !vaultSalt || vaultBlob.length > 262_144 || vaultSalt.length > 256) {
        throw new HttpError(400, 'INVALID VAULT BLOB')
      }
      const pqPub = body.pqPublicKey === undefined ? null : sanitizePQPublicKey(body.pqPublicKey)
      if (body.pqPublicKey !== undefined && !pqPub) throw new HttpError(400, 'INVALID PQ PUBLIC KEY')

      const user = await findUser(identifier)
      // AUDIT FIX (AUD-005): uniform 401 — a distinct 404 for unknown
      // usernames was an account-existence oracle on this route (the
      // request path is deliberately constant-shape).
      const tokenHash = createHash('sha256').update(token).digest('hex')
      const row = user ? await db.passwordResetToken.findUnique({ where: { tokenHash } }) : null
      if (!user || !row || row.userId !== user.id) throw new HttpError(401, 'RESET TOKEN NOT RECOGNIZED')
      if (row.usedAt) throw new HttpError(409, 'RESET TOKEN ALREADY USED')
      if (row.expiresAt.getTime() < Date.now()) throw new HttpError(410, 'RESET TOKEN EXPIRED')

      // Guardrail: the new password may not equal the current one.
      if (verifyPassword(password, user.passwordHash)) {
        throw new HttpError(400, 'NEW PASSWORD MUST DIFFER FROM THE CURRENT ONE')
      }

      // Atomic consumption FIRST — a replayed confirm can never race a
      // second reset through the same token.
      const consumed = await db.passwordResetToken.updateMany({
        where: { id: row.id, usedAt: null },
        data: { usedAt: new Date() },
      })
      if (consumed.count !== 1) throw new HttpError(409, 'RESET TOKEN ALREADY USED')

      // Rotate the credential + install the re-sealed vault (+ PQ key).
      const updated = await db.user.update({
        where: { id: user.id },
        data: {
          passwordHash: hashPassword(password),
          vaultBlob,
          vaultSalt,
          failedLoginCount: 0,
          lockedUntil: null,
          resetFailedCount: 0,
          resetLockedUntil: null,
          ...(pqPub !== null ? { pqPubKey: pqPub } : {}),
        },
      })

      // Revoke EVERY live session (the panic path a reset represents).
      await db.session.deleteMany({ where: { userId: user.id } })
      logSecurityEvent(user.id, 'PASSWORD_RESET', 'ZERO-KNOWLEDGE RECOVERY RESET — PASSWORD ROTATED, VAULT RESEALED, ALL SESSIONS REVOKED')

      // Durability: force a fresh snapshot so the ledger/disk mirror
      // carry the NEW credential (an old snapshot must never resurrect
      // the pre-reset password) + entity-store vault refresh.
      await signalAccount(updated, 'SYNC', { force: true })
      await writeUserFile(user.id).catch(() => undefined)
      // BUGFIX: this passed the whole `updated` User OBJECT into a
      // (userId: string) parameter — findUnique({id: <object>}) silently
      // returned null and the post-reset durability mirror was skipped.
      await ensureUserSpace(user.id).catch(() => undefined)
      await ensureProfile(user.id).catch(() => undefined)

      // Sign the caller in with a fresh session (they just proved both
      // the phrase AND set the new password — full possession).
      const rememberMe = body.rememberMe !== false
      const session = await createSession(user.id, rememberMe, coarseDeviceClass(req.headers.get('user-agent')), null)
      const payload: AuthPayload = {
        user: { ...toPublicUser(updated), settings: toSettings(updated) },
        vault: updated.vaultBlob && updated.vaultSalt ? { blob: updated.vaultBlob, salt: updated.vaultSalt } : null,
        sessionToken: session.token,
      }
      logSecurityEvent(user.id, 'LOGIN', 'RESET-CONFIRM SIGN-IN (FRESH SESSION AFTER PASSWORD RESET)')
      const res = NextResponse.json(payload)
      res.headers.set('Cache-Control', 'no-store')
      return attachSessionCookie(res, session.token, rememberMe, req)
    }

    throw new HttpError(400, 'UNKNOWN ACTION')
  } catch (err) {
    return errorResponse(err)
  }
}
