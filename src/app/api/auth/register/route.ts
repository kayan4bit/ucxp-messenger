import { NextRequest, NextResponse } from 'next/server'
import {
  HttpError,
  hashPassword,
  createSession,
  attachSessionCookie,
  toPublicUser,
  errorResponse,
  logSecurityEvent,
  assertSameOrigin,
  checkRate,
  rateKeyFromRequest,
  assertBoundedBody,
  isOwnerUsername,
  coarseDeviceClass,
  sanitizePQPublicKey,
  sanitizeDSAPublicKey,
} from '@/lib/auth'
import { parseSettings, RegisterBody, AuthPayload } from '@/lib/contracts'
import { appendKeyTransparency, randomToken } from '@/lib/auth'
import { signalAccount } from '@/lib/account-durability'
import { writeUserFileStrict, writeMailboxFile } from '@/lib/entity-store'
import { ensureProfile } from '@/lib/profile'
import { db, assertDatabaseConfigured } from '@/lib/db'

const USERNAME_RE = /^[a-z0-9_]{3,24}$/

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

/** Wire-format whitelist (audit 6-a #9): store ONLY the four real JWK
 *  fields. Persisting the raw client object shipped arbitrary extra fields
 *  into every directory/message consumer via toPublicUser → parseJWK. */
function canonPublicJWK(v: { kty: string; crv: string; x: string; y: string }): string {
  return JSON.stringify({ kty: v.kty, crv: v.crv, x: v.x, y: v.y })
}

export async function POST(req: NextRequest) {
  try {
    assertDatabaseConfigured()
    assertSameOrigin(req)
    // SECURITY (audit S-6): body-size guard BEFORE parsing (login parity) —
    // anything bigger — or missing/transfer-encoded — is abuse (unbounded-
    // body memory DoS). AUDIT WAVE 3 FIX: the old 32KB bound made the
    // vault-blob cap below UNREACHABLE (a legit sealed vault up to 256KB
    // died as a generic 413 before its own validation could answer) — the
    // bound now covers the largest legal body (vault 262,144 chars + keys
    // + profile fields) with headroom.
    assertBoundedBody(req, 327_680)
    // Rate limit: 30 signups/hour/IP — tight enough against scripted spam,
    // loose enough that a family / school / office on the SAME NAT (shared
    // egress IP) can onboard everyone in one session.
    if (!checkRate(`register:${rateKeyFromRequest(req)}`, 30, 60 * 60 * 1000)) {
      throw new HttpError(429, 'RATE LIMITED')
    }

    const body = (await req.json().catch(() => null)) as
      | (RegisterBody & { rememberMe?: boolean })
      | null
    if (!body || typeof body !== 'object') throw new HttpError(400, 'INVALID BODY')

    // ── Ban enforcement: a banned DEVICE may not open a new account ──
    // SECURITY (audit 6-a #1): the token is REQUIRED. Omitting it used to
    // skip the BanRecord lookup entirely — the moderation system's only
    // durable cross-account control was bypassable by simply not sending
    // the field. The current client always provisions one (safety-guard).
    if (typeof body.deviceToken !== 'string' || body.deviceToken.trim().length === 0) {
      throw new HttpError(400, 'MISSING deviceToken')
    }
    const deviceToken = body.deviceToken.trim().slice(0, 128)
    const ban = await db.banRecord.findFirst({
      where: { deviceToken, active: true },
      select: { reason: true },
    })
    if (ban) {
      return NextResponse.json(
        { error: 'REGISTRATION BLOCKED — BANNED DEVICE', banned: true, reason: ban.reason },
        { status: 403 },
      )
    }

    // ── Validation ────────────────────────────────────────────
    // USERNAME-ONLY ACCOUNTS: no email addresses exist anywhere in the
    // system. Sign-in and discovery are by @handle exclusively.

    const password = typeof body.password === 'string' ? body.password : ''
    if (password.length < 8) throw new HttpError(400, 'PASSWORD TOO SHORT (MIN 8)')
    // SECURITY (audit S-6): cap password length — scrypt cost is per-attempt;
    // multi-MB "passwords" are pure DoS. 128 chars is far beyond any human.
    if (password.length > 128) throw new HttpError(400, 'PASSWORD TOO LONG (MAX 128)')

    const displayName = typeof body.displayName === 'string' ? body.displayName.trim() : ''
    if (displayName.length < 1 || displayName.length > 32) {
      throw new HttpError(400, 'INVALID DISPLAY NAME (1..32)')
    }

    if (!isPublicJWK(body.publicIdentityKey)) throw new HttpError(400, 'INVALID PUBLIC IDENTITY KEY')
    if (!isPublicJWK(body.signingPublicKey)) throw new HttpError(400, 'INVALID SIGNING PUBLIC KEY')

    const vaultBlob = typeof body.vaultBlob === 'string' ? body.vaultBlob : ''
    const vaultSalt = typeof body.vaultSalt === 'string' ? body.vaultSalt : ''
    if (!vaultBlob || !vaultSalt) throw new HttpError(400, 'INVALID VAULT')
    // SECURITY (audit M-3): vaults are KB-scale sealed blobs — cap the row.
    // POST-QUANTUM: optional ML-KEM-1024 public half (canonical JSON,
    // strict shape). The private half travels only inside the sealed vault.
    const pqPublicKey =
      body.pqPublicKey === undefined || body.pqPublicKey === null
        ? null
        : sanitizePQPublicKey(body.pqPublicKey)
    if (body.pqPublicKey !== undefined && body.pqPublicKey !== null && !pqPublicKey) {
      throw new HttpError(400, 'INVALID PQ PUBLIC KEY')
    }
    // PURE POST-QUANTUM SIGNING: optional ML-DSA-65 public key (FIPS 204).
    // Every new envelope/prekey is signed with the sealed private half.
    const pqSigningPublicKey =
      body.pqSigningPublicKey === undefined || body.pqSigningPublicKey === null
        ? null
        : sanitizeDSAPublicKey(body.pqSigningPublicKey)
    if (body.pqSigningPublicKey !== undefined && body.pqSigningPublicKey !== null && !pqSigningPublicKey) {
      throw new HttpError(400, 'INVALID PQ SIGNING KEY')
    }
    if (vaultBlob.length > 262_144 || vaultSalt.length > 256) {
      throw new HttpError(413, 'VAULT TOO LARGE')
    }

    // ── Public @username handle (privacy: discovery is by handle only) ──
    let username = typeof body.username === 'string' ? body.username.trim().toLowerCase() : ''
    if (username.startsWith('@')) username = username.slice(1)
    if (!username) {
      // Auto-slug from the display name — up to the full 24-char handle
      // limit (NOT 12: truncation silently breaks handle-based login when
      // the user expects the full name to be the handle).
      const base = displayName.toLowerCase().replace(/[^a-z0-9_]/g, '').slice(0, 24)
      username = base.length >= 3 ? base : `ucxp${randomToken(4, "0123456789")}`
    }
    if (!USERNAME_RE.test(username)) throw new HttpError(400, 'INVALID USERNAME (3..24: A-Z 0-9 _)')

    // AUDIT C6-M2 + FIRST-RUN OWNER BOOTSTRAP: owner handles are STRUCTURAL
    // privileges (owner console, unban powers, ban immunity) — while ANY
    // account exists they must never be registrable, otherwise the first
    // person to type `ucxp` on a rebuilt deployment claims every owner
    // power with no audit trail. EXCEPTION: a pristine zero-user database
    // is the owner's provisioning window — the deployment is brand new,
    // nobody can be impersonated, and the claim is audit-logged below.
    // The window seals permanently the moment the first account exists.
    if (isOwnerUsername(username) && (await db.user.count()) > 0) {
      throw new HttpError(409, 'USERNAME RESERVED')
    }

    // Auto-generated handles resolve collisions (appended digits) instead
    // of hard-failing the signup — an explicit user-chosen handle still 409s.
    // (audit 6-a #8: non-string usernames used to crash .trim() → 500.)
    const explicitHandle =
      typeof body.username === 'string'
        ? body.username.trim().toLowerCase().replace(/^@/, '')
        : ''
    if (username === explicitHandle) {
      const taken = await db.user.findUnique({ where: { username } })
      if (taken) throw new HttpError(409, 'USERNAME TAKEN')
    } else {
      let attempt = 0
      let candidate = username
      while (await db.user.findUnique({ where: { username: candidate } })) {
        attempt++
        if (attempt > 8) {
          candidate = `${username.slice(0, 19)}${randomToken(4, "0123456789")}`
          break
        }
        candidate = `${username.slice(0, 22)}${attempt}`
      }
      username = candidate
    }

    // ── Uniqueness ────────────────────────────────────────────
    const existing = await db.user.findUnique({ where: { username } })
    if (existing) throw new HttpError(409, 'USERNAME TAKEN')

    // ── Create user (accent = NDot default; settings null = defaults) ──
    const user = await db.user.create({
      data: {
        username,
        passwordHash: hashPassword(password),
        displayName,
        accent: '#D71921',
        publicIdentityKey: canonPublicJWK(body.publicIdentityKey),
        signingPublicKey: canonPublicJWK(body.signingPublicKey),
        vaultBlob,
        vaultSalt,
        settings: null,
        pqPubKey: pqPublicKey,
        pqSigningPubKey: pqSigningPublicKey,
      },
    })

    // 1:1 profile mirror — without it the account has no profile row to
    // read/patch or to cascade-delete.
    await ensureProfile(user.id)
    logSecurityEvent(user.id, 'LOGIN_OK', 'ACCOUNT CREATED — FRESH E2EE IDENTITY GENERATED')
    if (isOwnerUsername(username)) {
      logSecurityEvent(user.id, 'OWNER_CLAIM', 'OWNER HANDLE CLAIMED IN FIRST-RUN BOOTSTRAP WINDOW (PRISTINE DATABASE)')
    }
    // SECURITY (durability audit): the GENESIS key-transparency entry is the
    // seq-1 anchor of the user's verification chain — it used to be fire-and-
    // forget, so a crash between the response and the async write lost it
    // while the ledger row survived. Awaited now: the account's ledger, its
    // KT chain root and its per-user disk files are ALL durable before the
    // session token leaves this handler.
    await appendKeyTransparency(
      user.id,
      JSON.stringify({ crv: body.publicIdentityKey.crv, kty: body.publicIdentityKey.kty, x: body.publicIdentityKey.x, y: body.publicIdentityKey.y }),
      JSON.stringify({ crv: body.signingPublicKey.crv, kty: body.signingPublicKey.kty, x: body.signingPublicKey.x, y: body.signingPublicKey.y }),
      // AUDIT FIX (AUD-008): the lattice key is chain-anchored at genesis.
      pqPublicKey ?? 'none',
    )
    // ── THE DATABASE SIGNAL — opened the account's PERMANENT ledger ──
    // Full restore snapshot (credentials included, never plaintext) is now
    // append-only sealed in AccountLedger AND mirrored to db/accounts/.
    // Updates, removals and wipes cannot erase the account anymore: the
    // boot reconcile replays the signal and the login keeps working.
    await signalAccount(user, 'REGISTER', { force: true })
    // ── ENTITY-STORE mirror — the full user row on disk (tier 1) ──
    // STRICT + rollback: an account whose identity.jsonc never landed
    // is DOOMED on the next restore (a live account was observed with
    // a mailbox but no identity — it could not survive a redeploy).
    // If the vault mirror cannot be verified, undo the half-created
    // account and fail the request loudly — the client retries and
    // no user is ever handed a login that evaporates.
    try {
      await writeUserFileStrict(user.id)
    } catch (mirrorErr) {
      console.error('[REGISTER] identity mirror failed — rolling back half-created account', mirrorErr)
      await db.user.delete({ where: { id: user.id } }).catch(() => {})
      await db.accountLedger.deleteMany({ where: { userId: user.id } }).catch(() => {})
      throw new HttpError(500, 'STORAGE FAILURE DURING SIGN-UP — PLEASE TRY AGAIN')
    }
    // ── MAILBOX mirror — encrypted mailbox file (tier 2) exists from birth ──
    // Best-effort: the mailbox regenerates from database rows on the next
    // login/mutation; the identity file above is the durable anchor.
    await writeMailboxFile(user.id)

    const rememberMe = body.rememberMe === true
    const session = await createSession(
      user.id,
      rememberMe,
      // AUDIT C5-M2: coarse device class, not the raw UA string.
      coarseDeviceClass(req.headers.get('user-agent')),
      deviceToken,
    )

    const payload: AuthPayload = {
      user: { ...toPublicUser(user), settings: parseSettings(user.settings) },
      vault: { blob: vaultBlob, salt: vaultSalt },
      sessionToken: session.token,
    }
    // no-store (audit L-2): the body carries the raw session token.
    const res = NextResponse.json(payload)
    res.headers.set('Cache-Control', 'no-store')
    return attachSessionCookie(res, session.token, rememberMe, req)
  } catch (err) {
    return errorResponse(err)
  }
}
