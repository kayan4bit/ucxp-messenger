import { NextRequest, NextResponse } from 'next/server'
import {
  HttpError,
  verifyPassword,
  createSession,
  attachSessionCookie,
  toPublicUser,
  toSettings,
  errorResponse,
  isLocked,
  registerFailedLogin,
  logSecurityEvent,
  LOCKOUT_MS,
  assertSameOrigin,
  checkRate,
  rateKeyFromRequest,
  ensureOwnerActive,
  assertBoundedBody,
  coarseDeviceClass,
} from '@/lib/auth'
import { LoginBody, AuthPayload } from '@/lib/contracts'
import { signalAccount } from '@/lib/account-durability'
import { db, assertDatabaseConfigured } from '@/lib/db'
import { ensureUserSpace } from '@/lib/entity-store'
import { scryptSync, pbkdf2Sync, createHash, timingSafeEqual } from 'crypto'
import { issueTotpLoginToken } from '@/lib/totp'
import { pushSecurityAlert } from '@/lib/push'
import { ensureProfile } from '@/lib/profile'
import type { User } from '@prisma/client'

const USERNAME_RE = /^[a-z0-9_]{3,24}$/

/** Fixed hash for the constant-work dummy verify (anti-enumeration, audit M-7).
 *  AUDIT C6-F6: the dummy must cost the SAME as a live account — live rows
 *  are scrypt2 (N=2^15, r=8, p=1). The legacy scrypt N=2^14 dummy made the
 *  verify ~2× faster than a real account, a timing oracle distinguishing
 *  existing identifiers. Format: scrypt2$N$r$p$salt$hash. */
const DUMMY_HASH = `scrypt2$32768$8$1$ucxpdummy$${scryptSync('ucxp-anti-enum', 'ucxpdummy', 64, {
  N: 32768,
  r: 8,
  p: 1,
  maxmem: 64 * 1024 * 1024,
}).toString('hex')}`

/** Zero-knowledge duress fingerprint — identical construction to the
 *  client's arming path: PBKDF2-SHA256(pin, salt, 600k) → SHA-256 → hex.
 *  Server-side verification recomputes it WITHOUT ever storing the PIN. */
function duressFingerprint(pin: string, saltB64: string): string {
  const bits = pbkdf2Sync(pin, Buffer.from(saltB64, 'base64'), 600_000, 32, 'sha256')
  return createHash('sha256').update(bits).digest('hex')
}

/** Fixed salt for the constant-work dummy duress probe (AUDIT FIX AUD-006). */
const DUMMY_DURESS_SALT = Buffer.from('ucxp-duress-dummy-salt-v1').toString('base64')

/** AUDIT FIX (AUD-013): timing-safe hex compare (login-parity with the
 *  reset route's hexEq). */
function timingSafeHexEq(a: string, b: string): boolean {
  const ha = Buffer.from(a, 'hex')
  const hb = Buffer.from(b, 'hex')
  return ha.length === hb.length && timingSafeEqual(ha, hb)
}

export async function POST(req: NextRequest) {
  try {
    assertDatabaseConfigured()
    assertSameOrigin(req)
    // SECURITY (audit M-1): per-IP budget FIRST, before ANY body parsing —
    // an unauthenticated flood of oversized JSON used to reach req.json()
    // before any limiter (memory DoS). Also blocks password spraying that
    // rotates identifiers to dodge the per-identifier limiter.
    if (!checkRate(rateKeyFromRequest(req) + ':login-ip', 30, 15 * 60 * 1000)) {
      throw new HttpError(429, 'RATE LIMITED')
    }
    // Content-Length guard (audit M-3): login bodies are tiny; anything
    // bigger — or missing/transfer-encoded — is rejected BEFORE req.json()
    // buffers it (unbounded-body memory DoS).
    assertBoundedBody(req, 8_192)
    const body = (await req.json().catch(() => null)) as LoginBody | null
    if (!body || typeof body !== 'object') throw new HttpError(400, 'INVALID BODY')

    // USERNAME ONLY — accounts have no email addresses. Sign-in is by
    // the public @handle exclusively.
    const identifier = typeof body.username === 'string' ? body.username.trim().toLowerCase() : ''
    const password = typeof body.password === 'string' ? body.password : ''
    if (!identifier || !password) throw new HttpError(400, 'INVALID BODY')
    // scrypt cost is proportional to input size — an unbounded password
    // string is a CPU DoS against the login path (audit 6-a #2).
    if (password.length > 1024) throw new HttpError(400, 'INVALID BODY')

    // Rate limit: 10 attempts per 15 minutes per identifier+IP pair
    // (brute-force shield on top of the per-account 5-fail lockdown).
    // AUD-SEC MEDIUM: this bucket used to be keyed by identifier alone, so
    // ANYONE who knew a username could submit 10 wrong passwords from
    // anywhere and deny the LEGITIMATE owner sign-in for the window — an
    // indefinitely renewable sign-in denial. Keying by ip:identifier means
    // the attacker only poisons their own pair; distributed guessing is
    // still stopped by the persistent per-account 5-strike lockdown.
    if (!checkRate(`login:${rateKeyFromRequest(req)}:${identifier}`, 10, 15 * 60 * 1000)) {
      throw new HttpError(429, 'RATE LIMITED')
    }

    let user: User | null = null
    {
      const handle = identifier.startsWith('@') ? identifier.slice(1) : identifier
      if (USERNAME_RE.test(handle)) {
        user = await db.user.findUnique({ where: { username: handle } })
      }
    }

    // ── OWNER IMMUNITY (self-heal): the owner can never be banned —
    // a stale/poisoned BANNED status is silently restored to ACTIVE here,
    // before ban enforcement would ever fire for them. ──
    if (user) user = await ensureOwnerActive(user)

    // AUDIT HIGH: the lockdown check ran AFTER password verification, so the
    // 5-strike shield never throttled guessing — it only locked the real
    // owner out (the counter is cleared solely by a successful login, which
    // the lock itself forbids). Deny BEFORE the expensive verify.
    if (user && isLocked(user)) {
      throw new HttpError(423, 'ACCOUNT LOCKED BY SECURITY MONITOR — TRY AGAIN LATER')
    }

    // Anti-enumeration: identical error whether the account exists or not.
    // SECURITY (audit M-7): unknown identifiers still run a FULL scrypt
    // verify against a fixed dummy hash, so wall-clock timing no longer
    // reveals whether a username exists.
    // SECURITY (audit 6-a #11): the BANNED verdict is delivered ONLY after
    // the password verifies — answering it pre-auth was an oracle that
    // let anyone confirm which identifiers are banned (active/unknown
    // accounts all get a uniform 401). The hard block itself is unchanged:
    // a banned account can still never sign in.
    if (!user || !verifyPassword(password, user.passwordHash)) {
      // ── DURESS PIN (panic wipe) ────────────────────────────────
      // A duress PIN is never a valid password — its ONLY effect when
      // entered on the sign-in screen is the panic path: every session
      // revoked + audit event, answered with a machine-readable
      // {duress:true} payload the client pairs with a local wipe. The
      // check runs ONLY for digit-only inputs (PIN shape) on accounts
      // with an armed verifier; verification uses the SAME zero-knowledge
      // construction as arming (PBKDF2-SHA256 600k → SHA-256 fingerprint)
      // so the server never stores or learns the PIN itself.
      // AUDIT FIX (AUD-006): constant-work duress probing — unarmed and
      // unknown accounts now run the SAME PBKDF2(600k) fingerprint on every
      // digit-only input, so wall-clock can no longer reveal which accounts
      // have a panic PIN armed (knowledge that defeats the coercer model).
      if (/^\d{4,12}$/.test(password)) {
        const salt = user?.duressSalt ?? DUMMY_DURESS_SALT
        const pinProof = duressFingerprint(password, salt)
        if (user?.duressVerifier && timingSafeHexEq(pinProof, user.duressVerifier)) {
          await db.session.deleteMany({ where: { userId: user.id } }).catch(() => undefined)
          logSecurityEvent(user.id, 'DURESS_WIPE', 'PANIC WIPE TRIGGERED — EVERY SESSION REVOKED (DURESS PIN ENTERED AT SIGN-IN)')
          return NextResponse.json({ duress: true, wiped: true }, { status: 401 })
        }
      }
      if (!user) {
        // Dummy verify — constant-work path for non-existent accounts.
        verifyPassword(password, DUMMY_HASH)
      }
      if (user) {
        const outcome = await registerFailedLogin(user)
        if (outcome === 'lockdown') {
          throw new HttpError(423, `AUTO-LOCKDOWN ENGAGED — NEW SIGN-INS DENIED FOR ${Math.round(LOCKOUT_MS / 60000)} MIN`)
        }
      }
      throw new HttpError(401, 'INVALID CREDENTIALS')
    }

    // ── BAN ENFORCEMENT — banned accounts can never sign in ──
    if (user.status === 'BANNED') {
      return NextResponse.json(
        { error: 'ACCOUNT BANNED', banned: true, reason: user.bannedReason ?? 'ACCOUNT BANNED' },
        { status: 403 },
      )
    }

    if (isLocked(user)) {
      throw new HttpError(423, 'ACCOUNT LOCKED BY SECURITY MONITOR — TRY AGAIN LATER')
    }

    // Successful login clears the failure counter.
    if (user.failedLoginCount > 0) {
      await db.user.update({ where: { id: user.id }, data: { failedLoginCount: 0, lockedUntil: null } })
    }
    logSecurityEvent(user.id, 'LOGIN_OK', 'VAULT UNLOCKED WITH CORRECT PASSWORD')
    // Self-heal: accounts that predate the profile mirror get their row here.
    await ensureProfile(user.id)
    // Durability heartbeat — refreshes the ledger/disk snapshot if stale
    // (throttled internally to one SYNC per 6h; costless on warm accounts).
    void signalAccount(user, 'SYNC')

    const deviceToken =
      typeof body.deviceToken === 'string' && body.deviceToken.length > 0
        ? body.deviceToken.slice(0, 128)
        : null
    const rememberMe = body.rememberMe === true
    const deviceClass = coarseDeviceClass(req.headers.get('user-agent'))

    // ── TOTP SECOND FACTOR — password alone is not enough when enabled.
    // No session is created here; the client must exchange the short-lived
    // token + a valid authenticator code at /api/auth/totp (verify-login).
    if (user.totpEnabled) {
      const loginToken = issueTotpLoginToken(user.id, deviceClass, deviceToken, rememberMe)
      const res = NextResponse.json({ totpRequired: true, loginToken })
      res.headers.set('Cache-Control', 'no-store')
      return res
    }

    // ── NEW-DEVICE SIGN-IN ALERT — first login from an unseen device
    // class token fires a Web Push alert + audit event (account-security
    // feature H: new-device notifications).
    // BUGFIX (audit): the prior-device lookup used to run AFTER createSession
    // had already inserted a Session row carrying the same deviceToken — so
    // `prior` always existed and the alert was dead code in every case. The
    // lookup now runs BEFORE the session row is created.
    if (deviceToken) {
      const prior = await db.session.findFirst({
        where: { userId: user.id, deviceToken },
        select: { id: true },
      })
      if (!prior) {
        logSecurityEvent(user.id, 'LOGIN_NEW_DEVICE', deviceClass ?? 'unknown class')
        void pushSecurityAlert({
          userId: user.id,
          reason: 'new-device',
          title: 'UCXP · new sign-in',
          body: 'A new device signed in to your account. If this was not you, revoke sessions now.',
        })
      }
    }

    const session = await createSession(
      user.id,
      rememberMe,
      // AUDIT C5-M2: coarse device class, not the raw UA string.
      deviceClass,
      deviceToken,
    )

    // FILE-FIRST VAULT: every sign-in guarantees the user's own folder
    // exists on this machine (data/users/<handle>/, identity mirror
    // refreshed, git-mirrored, redeploy-proof).
    await ensureUserSpace(user.id)

    const payload: AuthPayload = {
      user: { ...toPublicUser(user), settings: toSettings(user) },
      vault: user.vaultBlob && user.vaultSalt ? { blob: user.vaultBlob, salt: user.vaultSalt } : null,
      sessionToken: session.token,
    }
    // no-store (audit L-2): the body carries the raw session token — it must
    // never land in any shared/intermediary cache.
    const res = NextResponse.json(payload)
    res.headers.set('Cache-Control', 'no-store')
    return attachSessionCookie(res, session.token, rememberMe, req)
  } catch (err) {
    return errorResponse(err)
  }
}
