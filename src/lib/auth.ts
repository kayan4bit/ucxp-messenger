import 'server-only'
import { NextRequest, NextResponse } from 'next/server'
import { randomBytes, scryptSync, timingSafeEqual, createHash } from 'crypto'
import { db, DatabaseUnavailable } from '@/lib/db'
import {
  SESSION_COOKIE,
  parseSettings,
  PublicUser,
  ErJWK,
  UserSettings,
  UserStatus,
} from '@/lib/contracts'
import type { User, Session } from '@prisma/client'

// ── Password hashing (scrypt, no external deps) ─────────────
// scrypt2 (audit S-1): parameter-encoded format `scrypt2$N$r$p$salt$hash`.
// AUD-SEC LOW: N raised 2^15 → 2^17 (OWASP 2024 interactive floor; 2^15 was
// the 2017-era value). Verification is format-adaptive, so legacy scrypt /
// scrypt2 rows keep verifying and get lazily upgraded on password change.
const SCRYPT_N = 2 ** 17
const SCRYPT_R = 8
const SCRYPT_P = 1
/** Bun's OpenSSL caps scrypt memory (~32MB) — N=2^17/r=8 needs 128MB, so an
 *  explicit maxmem is REQUIRED or scryptSync throws MEMORY_LIMIT.
 *  (Caught the hard way by scripts/verify-scrypt2.mjs.) */
const SCRYPT_MAXMEM = 192 * 1024 * 1024

export function hashPassword(password: string): string {
  const salt = randomBytes(16).toString('hex')
  const hash = scryptSync(password, salt, 64, {
    N: SCRYPT_N,
    r: SCRYPT_R,
    p: SCRYPT_P,
    maxmem: SCRYPT_MAXMEM,
  }).toString('hex')
  return `scrypt2$${SCRYPT_N}$${SCRYPT_R}$${SCRYPT_P}$${salt}$${hash}`
}

export function verifyPassword(password: string, stored: string): boolean {
  try {
    const parts = stored.split('$')
    if (parts[0] === 'scrypt2') {
      // scrypt2$N$r$p$salt$hash
      const N = Number(parts[1])
      const r = Number(parts[2])
      const p = Number(parts[3])
      const salt = parts[4]
      const hash = parts[5]
      if (!Number.isInteger(N) || N < 2 ** 14 || N > 2 ** 17) return false
      if (!Number.isInteger(r) || r < 1 || r > 8) return false
      if (!Number.isInteger(p) || p < 1 || p > 8) return false
      if (!salt || !hash) return false
      const candidate = scryptSync(password, salt, 64, {
        N,
        r,
        p,
        maxmem: Math.max(SCRYPT_MAXMEM, (128 * N * r) | 0),
      })
      const expected = Buffer.from(hash, 'hex')
      return candidate.length === expected.length && timingSafeEqual(candidate, expected)
    }
    // LEGACY scrypt$salt$hash — default scrypt params.
    if (parts[0] === 'scrypt') {
      const salt = parts[1]
      const hash = parts[2]
      if (!salt || !hash) return false
      const candidate = scryptSync(password, salt, 64)
      const expected = Buffer.from(hash, 'hex')
      return candidate.length === expected.length && timingSafeEqual(candidate, expected)
    }
    return false
  } catch {
    return false
  }
}

// ── Session tokens ──────────────────────────────────────────

export function generateToken(): string {
  return randomBytes(32).toString('hex')
}

/**
 * SECURITY (audit S-2): sessions are stored HASHED AT REST (SHA-256).
 * A DB/dump leak no longer yields live credentials. Lookup uses the hash;
 * legacy plaintext rows are transparently upgraded on first use (no logout).
 * The export/sync path therefore ships hashes, not usable tokens.
 */
export function tokenHash(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex')
}

export const SESSION_TTL_SHORT_MS = 1000 * 60 * 60 * 12 // 12h (no remember me)
export const SESSION_TTL_REMEMBER_MS = 1000 * 60 * 60 * 24 * 30 // 30d (remember me)

/**
 * Creates a DB-backed session and attaches the httpOnly cookie.
 * `rememberMe` extends the session to 30 days. `deviceToken` (optional)
 * is stored on the Session row for ban enforcement.
 */
/** AUDIT C5-M2 — data minimisation: session/push rows store a COARSE device
 *  class ("FIREFOX/ANDROID") instead of the raw User-Agent string. A full UA
 *  is a fingerprintable identifier; the app's own baseline forbids raw UA in
 *  SecurityEvent and should not keep it at rest in Session either. */
export function coarseDeviceClass(ua: string | null | undefined): string | null {
  if (!ua) return null
  const s = ua.slice(0, 300)
  const browser = /Edg\//.test(s)
    ? 'EDGE'
    : /OPR\//.test(s)
      ? 'OPERA'
      : /Firefox\//.test(s)
        ? 'FIREFOX'
        : /Chrome\//.test(s)
          ? 'CHROMIUM'
          : /Safari\//.test(s)
            ? 'SAFARI'
            : 'OTHER'
  const os = /Android/.test(s)
    ? 'ANDROID'
    : /iPhone|iPad|iPod/.test(s)
      ? 'IOS'
      : /Windows/.test(s)
        ? 'WINDOWS'
        : /Mac OS X/.test(s)
          ? 'MACOS'
          : /Linux/.test(s)
            ? 'LINUX'
            : 'UNKNOWN'
  return `${browser}/${os}`
}

export async function createSession(
  userId: string,
  rememberMe: boolean,
  userAgent?: string | null,
  deviceToken?: string | null,
): Promise<Session> {
  const expiresAt = new Date(
    Date.now() + (rememberMe ? SESSION_TTL_REMEMBER_MS : SESSION_TTL_SHORT_MS),
  )
  const rawToken = generateToken()
  const created = await db.session.create({
    data: {
      token: tokenHash(rawToken), // hashed at rest (audit S-2)
      userId,
      userAgent: userAgent ?? null,
      deviceToken: deviceToken ?? null,
      expiresAt,
    },
  })
  // The COOKIE (and every caller) must receive the RAW token — only the
  // DB column holds the hash.
  return { ...created, token: rawToken }
}

/**
 * Is this origin trustworthy for cookies? The gateway sets
 * x-forwarded-proto; we honour MULTI-HOP chains ("https,http" — the FIRST
 * hop is the browser-facing scheme, which is the one the cookie's Secure
 * flag must match). When the header is absent we look at the request URL's
 * own scheme; only a genuinely-unknown request defaults to plain.
 *
 * BUGFIX (reload-logout): the old default (Secure whenever NODE_ENV=production
 * and no header) set `Secure` on cookies served over plain HTTP — browsers
 * silently DISCARD Secure cookies received over http://, so every login
 * "succeeded" in memory and every reload came back 401 (logged out).
 */
export function isHttpsRequest(req: NextRequest | undefined): boolean {
  if (!req) return false
  const proto = req.headers.get('x-forwarded-proto')?.split(',')[0]?.trim().toLowerCase()
  if (proto === 'https') return true
  if (proto === 'http') return false
  try {
    return req.nextUrl.protocol === 'https:'
  } catch {
    return false
  }
}

export function attachSessionCookie(
  res: NextResponse,
  token: string,
  rememberMe: boolean,
  req?: NextRequest,
): NextResponse {
  res.cookies.set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: isHttpsRequest(req),
    path: '/',
    maxAge: rememberMe ? SESSION_TTL_REMEMBER_MS / 1000 : undefined,
  })
  return res
}

export function clearSessionCookie(res: NextResponse, req?: NextRequest): NextResponse {
  res.cookies.set(SESSION_COOKIE, '', {
    httpOnly: true,
    sameSite: 'lax',
    secure: isHttpsRequest(req),
    path: '/',
    maxAge: 0,
  })
  return res
}

/** Reads the session token from the Authorization header (Bearer) or cookie. */
export function readToken(req: NextRequest): string | null {
  const auth = req.headers.get('authorization')
  if (auth?.toLowerCase().startsWith('bearer ')) return auth.slice(7).trim()
  return req.cookies.get(SESSION_COOKIE)?.value ?? null
}

/**
 * Resolves the authenticated user (or null). Also refreshes lastUsedAt on the
 * session and lastSeenAt on the user (throttled to once per minute).
 */
export async function getSessionUser(req: NextRequest): Promise<User | null> {
  const token = readToken(req)
  if (!token) return null
  // Primary lookup: SHA-256 at rest (audit S-2).
  let session = await db.session.findUnique({ where: { token: tokenHash(token) } })
  if (!session) {
    // LEGACY MIGRATION — one transparent upgrade per old plaintext row,
    // then every future lookup hits the hashed primary path. No logout.
    const legacy = await db.session.findUnique({ where: { token } })
    if (legacy && legacy.token === token) {
      session =
        (await db.session
          .update({ where: { id: legacy.id }, data: { token: tokenHash(token) } })
          .catch(() => legacy)) ?? legacy
    }
  }
  if (!session || session.expiresAt.getTime() < Date.now()) return null
  const user = await db.user.findUnique({ where: { id: session.userId } })
  if (!user) return null

  void db.session
    .update({ where: { id: session.id }, data: { lastUsedAt: new Date() } })
    .catch(() => undefined)
  if (!user.lastSeenAt || Date.now() - user.lastSeenAt.getTime() > 60_000) {
    void db.user
      .update({ where: { id: user.id }, data: { lastSeenAt: new Date() } })
      .catch(() => undefined)
  }
  return user
}

// ── Brute-force auto-lockdown (the security monitor's automatic shutdown) ──

export const LOCKOUT_THRESHOLD = 5
export const LOCKOUT_MS = 15 * 60 * 1000 // 15 minutes

/** Is the account currently locked? (Does not touch the DB.) */
export function isLocked(user: User): boolean {
  return !!user.lockedUntil && user.lockedUntil.getTime() > Date.now()
}

/** Record a failed login; triggers lockdown + session purge at the threshold. */
export async function registerFailedLogin(user: User): Promise<'fail' | 'lockdown'> {
  // AUDIT C6-L2: atomic increment — the old read-modify-write undercounted
  // concurrent failed logins, delaying lockdown.
  const updated = await db.user.update({
    where: { id: user.id },
    data: { failedLoginCount: { increment: 1 } },
    select: { failedLoginCount: true },
  })
  const count = updated.failedLoginCount
  if (count >= LOCKOUT_THRESHOLD) {
    // AVAILABILITY FIX (2026-12-30 audit M-5): the lockdown used to also
    // revoke EVERY live session — which turned the brute-force guard
    // into a remote DoS: anyone who knows a username could evict the
    // victim from all devices by submitting 5 wrong passwords, forever.
    // Lockdown now only denies NEW sign-ins for the window; sessions
    // issued after a successful login stay valid (the standard model).
    // ISA-014: keep failedLoginCount at/above the threshold across lockdown.
    // Resetting it to 0 granted five fresh guesses every lock expiry; the
    // counter now only clears after a SUCCESSFUL login (login route) or a
    // verified password reset.
    await db.user.update({
      where: { id: user.id },
      data: {
        // AUD-SEC MEDIUM — exponential re-lock backoff: a fixed 15-min window
        // re-armed FOREVER (ISA-014 keeps the counter at/above threshold), so
        // an attacker could keep a victim permanently unable to sign in at
        // ~1 request per window. Each further strike past the threshold
        // doubles the window: 15min → 30min → 1h → 2h → 4h, capped at 24h.
        lockedUntil: new Date(
          Date.now() +
            Math.min(LOCKOUT_MS * 2 ** (count - LOCKOUT_THRESHOLD), 24 * 60 * 60 * 1000),
        ),
      },
    })
    logSecurityEvent(user.id, 'LOCKDOWN', `AUTO-LOCKDOWN: ${LOCKOUT_THRESHOLD} FAILED LOGINS — NEW SIGN-INS DENIED (BACKOFF x${2 ** (count - LOCKOUT_THRESHOLD)})`)
    return 'lockdown'
  }
  // BUG SWEEP R2-F2: no write-back here — the atomic increment above already
  // persisted the new count; writing the just-read value back reintroduced
  // the exact concurrent-undercount race C6-L2 fixed (A:inc→3, B:inc→4,
  // A writes 3 last → 5-strike lockdown delayed).
  logSecurityEvent(user.id, 'LOGIN_FAIL', `FAILED ATTEMPT ${count}/${LOCKOUT_THRESHOLD}`)
  return 'fail'
}

export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message)
  }
}

// ── OWNER IMMUNITY ──────────────────────────────────────────
// The account owner (@ucxp) is STRUCTURALLY unbannable:
//   · /api/moderation/report refuses to ban the owner
//   · any stale/poisoned BANNED status is self-healed to ACTIVE the
//     moment the owner touches an authenticated surface (login, /me)
//   · the Owner Console exposes an explicit unban control for anyone else
// Lockdown from failed login attempts (lockedUntil) is a lock, not a ban —
// it stays available and clears on the next successful login as usual.
// OWNER ROSTER: 'ucxpproject' is the active deployment owner (the official
// account); 'ucxpofficial' + 'ucxp' are kept as aliases for pre-reprovision
// compatibility with earlier deployments.
// UCXP_OWNER_OVERRIDES (comma-separated, operator env var) grants owner
// powers to extra handles WITHOUT shipping them in source — e.g. promoting
// a demo/staging account so the vault explorer / owner console can be
// shown on a non-production deployment. Off by default; never set it on
// a public host unless that account is yours.
const OWNER_OVERRIDES = (process.env.UCXP_OWNER_OVERRIDES ?? '')
  .split(',')
  .map((s) => s.trim().toLowerCase())
  .filter(Boolean)
export const OWNER_USERNAMES = new Set(['ucxpproject', 'ucxpofficial', 'ucxp', ...OWNER_OVERRIDES])

export function isOwnerUsername(username: string | null | undefined): boolean {
  return !!username && OWNER_USERNAMES.has(username)
}

export function isOwnerUser(
  user: { username: string | null } | null | undefined,
): boolean {
  return isOwnerUsername(user?.username)
}

/** Self-heal the owner: BANNED → ACTIVE, all ban + lockdown state cleared,
 *  audited via SecurityEvent. Non-owners and ACTIVE owners pass through
 *  untouched. Must be awaited before any ban-state serialization. */
export async function ensureOwnerActive(user: User): Promise<User> {
  if (!user || user.status !== 'BANNED' || !isOwnerUsername(user.username)) {
    return user
  }
  const healed = await db.user.update({
    where: { id: user.id },
    data: {
      status: 'ACTIVE',
      bannedReason: null,
      bannedAt: null,
      lockedUntil: null,
      failedLoginCount: 0,
    },
  })
  logSecurityEvent(
    user.id,
    'OWNER_IMMUNITY_SELFHEAL',
    'owner status restored to ACTIVE (bans are structurally impossible for the owner)',
  )
  return healed
}

export async function requireUser(req: NextRequest): Promise<User> {
  // DEFENSE IN DEPTH (audit S-3): every authenticated route now enforces
  // same-origin on mutating methods — centralized here so no route can
  // forget it. (No-op for GET/HEAD.)
  assertSameOrigin(req)
  const user = await getSessionUser(req)
  if (!user) throw new HttpError(401, 'AUTHENTICATION REQUIRED')
  // AUDIT C6-L3: deep-defense against resurrected pre-ban sessions (a DB
  // snapshot import could theoretically revive session rows). Banned users
  // are hard-blocked on every MUTATING method. GET stays reachable so
  // /api/auth/me can surface { status: 'BANNED', bannedReason } to the
  // client — that is what drives the banned screen; read exposure is bounded
  // by the fact that live bans revoke all sessions at ban time.
  if (
    user.status === 'BANNED' &&
    !['GET', 'HEAD', 'OPTIONS'].includes(req.method.toUpperCase())
  ) {
    throw new HttpError(403, 'ACCOUNT BANNED')
  }
  return user
}

export function errorResponse(err: unknown): NextResponse {
  if (err instanceof HttpError) {
    return NextResponse.json({ error: err.message }, { status: err.status })
  }
  // Degraded deployments: no DATABASE_URL at all. Say so plainly instead of
  // letting a driver error surface as an opaque 500.
  if (err instanceof DatabaseUnavailable) {
    return NextResponse.json({ error: err.message }, { status: err.status })
  }
  // Unique-constraint races (audit L-4): a concurrent signup/username PATCH
  // used to surface as a 500 INTERNAL ERROR. Map Prisma P2002 to a 409.
  if (
    typeof err === 'object' &&
    err !== null &&
    (err as { code?: string }).code === 'P2002'
  ) {
    return NextResponse.json({ error: 'ALREADY EXISTS' }, { status: 409 })
  }
  // Prisma messages may include bound values or query arguments; keep PII and
  // credentials out of production logs. In dev the message is the only clue
  // for TypeError-class bugs, so it is printed there only.
  const label = err instanceof Error ? err.name : 'UnknownError'
  if (process.env.NODE_ENV !== 'production' && err instanceof Error && err.message) {
    console.error('[ERKAMA API]', label, '—', err.message.slice(0, 300))
    if (err.stack) console.error(err.stack.split('\n').slice(1, 5).join('\n'))
  } else {
    console.error('[ERKAMA API]', label)
  }
  return NextResponse.json({ error: 'INTERNAL ERROR' }, { status: 500 })
}

// ── CSRF hardening: same-origin enforcement ─────────────────

const MUTATING_METHODS = new Set(['POST', 'PATCH', 'PUT', 'DELETE'])

/** Strip a default port so "ucxpmessenger-67kj.zai-ai.site:443" === "ucxpmessenger-67kj.zai-ai.site". */
function normalizeHost(raw: string): string {
  const h = raw.trim().toLowerCase()
  if (h.endsWith(':443') || h.endsWith(':80')) return h.slice(0, h.lastIndexOf(':'))
  return h
}

/** Every host value the request chain gives us, comma-split and normalized.
 *  AUD-SEC LOW: x-original-host (a client-settable header) is no longer
 *  trusted as same-origin evidence, and x-forwarded-host is honored only
 *  when the operator explicitly trusts the proxy chain
 *  (UCXP_TRUST_PROXY=1). Behind the shipped Caddyfile nothing changes —
 *  the real Host header still matches. */
function hostCandidates(req: NextRequest): string[] {
  const out: string[] = []
  const headers = ['host']
  if (process.env.UCXP_TRUST_PROXY === '1') headers.unshift('x-forwarded-host')
  for (const header of headers) {
    const value = req.headers.get(header)
    if (!value) continue
    for (const part of value.split(',')) {
      const h = normalizeHost(part)
      if (h && !out.includes(h)) out.push(h)
    }
  }
  return out
}

/** Extra origins the deployment legitimately serves on (live gateway chain
 *  may rewrite Host to an internal value the browser Origin can never match).
 *  UCXP_ALLOWED_ORIGINS env wins; our own public live origins are always
 *  trusted — the platform recycles domains, so BOTH the current and the
 *  previous public host stay accepted (a stale Origin header must never
 *  lock a user out of a mutating request). */
function allowedOriginCandidates(): string[] {
  const configured = (process.env.UCXP_ALLOWED_ORIGINS ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
  return [
    ...configured,
    'https://ucxp-messenger.space-z.ai',
    'https://ucxpmessenger-67kj.zai-ai.site',
  ]
}

/**
 * SAME-ORIGIN GUARD for mutating requests on auth / account / moderation
 * routes. If an Origin (or Referer) header is present it MUST match one of
 * the request's host candidates (x-forwarded-host aware, comma-split,
 * default-port normalized) OR the deployment's own live-origin allow-list
 * (the public gateway can rewrite Host, which must never lock users out).
 * Absent headers pass (native clients / curl). Foreign origins → 403.
 * Socket-auth uses the Bearer token, so it is unaffected.
 */
export function assertSameOrigin(req: NextRequest): void {
  if (!MUTATING_METHODS.has(req.method.toUpperCase())) return

  const hosts = hostCandidates(req)
  if (hosts.length === 0) return // no host information — nothing to compare against

  const originHeader = req.headers.get('origin')
  const refererHeader = req.headers.get('referer')
  const candidates: string[] = []
  if (originHeader && originHeader !== 'null') candidates.push(originHeader)
  if (refererHeader) candidates.push(refererHeader)
  if (candidates.length === 0) return // no origin info — allow (non-browser clients)

  for (const candidate of candidates) {
    try {
      const url = new URL(candidate)
      const originHost = normalizeHost(url.host)
      if (hosts.includes(originHost)) return // matches → allowed
    } catch {
      /* unparsable header — treated as a mismatch */
    }
  }
  // Fallback: the deployment's own public origins (live gateway chain).
  for (const candidate of candidates) {
    try {
      const url = new URL(candidate)
      const origin = `${url.protocol}//${normalizeHost(url.host)}`
      if (allowedOriginCandidates().includes(origin)) return
    } catch {
      /* unparsable header — treated as a mismatch */
    }
  }
  throw new HttpError(403, 'CROSS-ORIGIN REQUEST BLOCKED')
}

// ── Tiny in-memory rate limiter ─────────────────────────────

const rateBuckets = new Map<string, number[]>()

/**
 * Sliding-window in-memory rate limiter. Returns TRUE when the request is
 * allowed (and records it); FALSE when the key is over its budget.
 * Usage: login 10/15min per identifier · register 5/hour · moderation
 * 1/min per user · message sends 60/min per user.
 */
export function checkRate(key: string, max: number, windowMs: number): boolean {
  const now = Date.now()
  const hits = (rateBuckets.get(key) ?? []).filter((t) => now - t < windowMs)
  if (hits.length >= max) {
    rateBuckets.set(key, hits)
    return false
  }
  hits.push(now)
  rateBuckets.set(key, hits)
  // BUG SWEEP R2-F3: the old prune only deleted keys whose array was EMPTY —
  // stale keys keep non-empty arrays (old timestamps) and are only reclaimed
  // if that exact key is hit again, so the map grew monotonically with every
  // distinct per-user/per-IP key. Evict by STALENESS instead: the widest
  // window in the codebase is 1 h (register/keybackup/status), so any key
  // whose newest hit is older than 2 h can never influence a future decision.
  if (rateBuckets.size > 5000) {
    const STALE_MS = 2 * 60 * 60 * 1000
    for (const [k, v] of rateBuckets) {
      const newest = v[v.length - 1]
      if (newest === undefined || now - newest > STALE_MS) rateBuckets.delete(k)
    }
  }
  return true
}

/** Request-scoped rate-limit key component (client IP behind the gateway).
 *  AUDIT C6-M4: use the LAST x-forwarded-for hop, not the first. The leftmost
 *  entry is client-controllable on an appending proxy chain — a hostile
 *  client could rotate a fresh spoofed IP per request and reset every per-IP
 *  bucket. The rightmost entry is the one added by OUR trusted gateway
 *  (Caddy appends), so it is the only hop a client cannot forge. */
export function rateKeyFromRequest(req: NextRequest): string {
  const hops = (req.headers.get('x-forwarded-for') ?? '').split(',').map((h) => h.trim()).filter(Boolean)
  return hops[hops.length - 1] || 'local'
}

/**
 * CSPRNG token from a custom alphabet (audit 6-a #25): invite codes and
 * short identifiers must never come from Math.random (predictable).
 * Unbiased rejection sampling over `crypto.randomBytes`.
 */
export function randomToken(length: number, alphabet: string): string {
  if (alphabet.length < 2 || alphabet.length > 256) {
    throw new Error('randomToken: alphabet size must be 2..256')
  }
  const max = 256 - (256 % alphabet.length) // unbiased window
  const out: string[] = []
  while (out.length < length) {
    const buf = randomBytes(length * 2)
    for (let i = 0; i < buf.length && out.length < length; i++) {
      const v = buf[i]
      if (v < max) out.push(alphabet[v % alphabet.length])
    }
  }
  return out.join('')
}

// ── AVATAR VALIDATION ────────────────────────────────────────

/**
 * Avatars are stored as data-URLs. Accepting the full `data:image/*`
 * space would also accept `image/svg+xml`, which can carry <script> when
 * ever rendered outside a hardened <img> context. Restrict to raster
 * formats the client actually produces (png/jpeg/webp/gif).
 * Returns null when valid, an error string otherwise.
 */
const SAFE_AVATAR_MIMES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif'])
export function validateAvatarDataUrl(av: string): string | null {
  const m = /^data:([a-z0-9.+-]+\/[a-z0-9.+-]+);base64,/i.exec(av)
  if (!m) return 'AVATAR MUST BE A BASE64 data:image/* URL'
  if (!SAFE_AVATAR_MIMES.has(m[1].toLowerCase())) {
    return 'AVATAR MIME NOT ALLOWED (PNG, JPEG, WEBP OR GIF ONLY)'
  }
  return null
}

// ── POST-QUANTUM PUBLIC KEY VALIDATION ─────────────────────────

/** Wire shape for the ML-KEM-1024 public half: {k:'ml-kem-1024', pk:base64}.
 *  pk decodes to exactly 1568 bytes (FIPS 203). Canonicalized through
 *  JSON round-trip so only the two real fields persist — parity with
 *  canonPublicJWK. Returns canonical JSON, or null when invalid. */
export function sanitizePQPublicKey(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.length === 0) return null
  if (raw.length > 4_096) return null
  try {
    const v = JSON.parse(raw) as { k?: unknown; pk?: unknown }
    if (v.k !== 'ml-kem-1024' || typeof v.pk !== 'string') return null
    if (!/^[A-Za-z0-9+/]+={0,2}$/.test(v.pk)) return null
    // ML-KEM-1024 pk = 1568 bytes → base64 ceil(1568/3)*4 = 2092 chars.
    // AUDIT FIX (AUD-001): the previous constant (2088) rejected EVERY
    // authentic key — ceil(1568/3)=523, 523*4=2092.
    if (v.pk.length !== 2092) return null
    return JSON.stringify({ k: 'ml-kem-1024', pk: v.pk })
  } catch {
    return null
  }
}

/**
 * PURE POST-QUANTUM SIGNING — validate and canonicalize an ML-DSA-65
 * public key (FIPS 204). pk = 1952 bytes → base64 2608 chars.
 */
export function sanitizeDSAPublicKey(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.length === 0) return null
  if (raw.length > 8_192) return null
  try {
    const v = JSON.parse(raw) as { k?: unknown; pk?: unknown }
    if (v.k !== 'ml-dsa-65' || typeof v.pk !== 'string') return null
    if (!/^[A-Za-z0-9+/]+={0,2}$/.test(v.pk)) return null
    if (v.pk.length < 2604 || v.pk.length > 2608) return null
    return JSON.stringify({ k: 'ml-dsa-65', pk: v.pk })
  } catch {
    return null
  }
}

/** Parsed form of a stored pqSigningPubKey row (or null when absent). */
export function parseDSAPublicKeyRow(raw: string | null | undefined): { k: string; pk: string } | null {
  if (!raw) return null
  const canonical = sanitizeDSAPublicKey(raw)
  return canonical ? (JSON.parse(canonical) as { k: string; pk: string }) : null
}

/** Parsed form of a stored pqPubKey row (or null when absent/invalid). */export function parsePQPublicKeyRow(raw: string | null | undefined): { k: string; pk: string } | null {
  if (!raw) return null
  const canonical = sanitizePQPublicKey(raw)
  if (!canonical) return null
  return JSON.parse(canonical) as { k: string; pk: string }
}

// ── BOUNDED BODY GUARD ───────────────────────────────────────

/**
 * Reject missing/oversized Content-Length BEFORE the JSON body is buffered
 * (audit M-3). Next.js route handlers have no default body-size limit, so
 * `req.json()` on a giant body is a memory-DoS unless gated up front.
 * Call this in every JSON-consuming route right after auth, before parse.
 */
export function assertBoundedBody(req: NextRequest, maxBytes: number): void {
  const raw = req.headers.get('content-length')
  const len = raw === null ? NaN : Number(raw)
  if (!Number.isFinite(len) || len <= 0) throw new HttpError(411, 'LENGTH REQUIRED')
  if (len > maxBytes) throw new HttpError(413, 'PAYLOAD TOO LARGE')
}

// ── Serializers ─────────────────────────────────────────────

function parseJWK(raw: string): ErJWK {
  try {
    return JSON.parse(raw) as ErJWK
  } catch {
    return { kty: 'EC', crv: 'P-256' }
  }
}

// ── AUD-PERF: public-row select ─────────────────────────────
// toPublicUser() needs ~14 small columns; a full Prisma User row also
// carries vaultBlob, keyBackupBlob, recoveryWrapBlob, duress blobs and the
// passwordHash. Every `include: { user: true }` / `sender: true` in a list
// endpoint therefore shipped MEGABYTES of sealed-blob bytes (up to
// vault+backup+recovery per MEMBER per conversation row) that the DTO
// immediately threw away. Routes that serialize public users now select
// exactly this shape — payload drops 10-50x and the DB moves correspondingly
// less data per query.
export const USER_PUBLIC_SELECT = {
  id: true,
  username: true,
  displayName: true,
  bio: true,
  accent: true,
  avatar: true,
  settings: true,
  status: true,
  bannedReason: true,
  lastSeenAt: true,
  createdAt: true,
  publicIdentityKey: true,
  signingPublicKey: true,
  pqPubKey: true,
  pqSigningPubKey: true,
} satisfies Record<string, boolean>

export type PublicUserRow = Pick<User, keyof typeof USER_PUBLIC_SELECT>

export function toPublicUser(user: PublicUserRow): PublicUser {
  // GHOST MODE — when enabled, the account's presence footprint is stripped
  // from every public serialization: no online/last-seen metadata ever
  // leaves the server for this identity (server-enforced, not just UI).
  let ghost = false
  try {
    // AUDIT C5-L8: the `presence` setting ("hide when I was last online") is
    // now honored server-side too, not just ghostMode. The old code consulted
    // ghostMode only, so a user who turned off last-seen visibility in
    // settings still leaked `lastSeenAt` to every directory/profile reader.
    const s = user.settings
      ? (JSON.parse(user.settings) as { ghostMode?: boolean; presence?: boolean })
      : null
    ghost = s?.ghostMode === true || s?.presence === false
  } catch {
    ghost = false
  }
  const lastSeen = ghost
    ? null
    : user.lastSeenAt
      ? user.lastSeenAt.toISOString()
      : null
  return {
    id: user.id,
    // PRIVACY: accounts are USERNAME-ONLY — no email addresses exist.
    // Discovery happens through @usernames only.
    username: user.username,
    displayName: user.displayName,
    bio: user.bio,
    accent: user.accent,
    avatar: user.avatar,
    publicIdentityKey: parseJWK(user.publicIdentityKey),
    signingPublicKey: parseJWK(user.signingPublicKey),
    // Post-quantum public half (ML-KEM-1024) — null until the account
    // upgrades. Peers hybrid-wrap room keys to it.
    pqPublicKey: parsePQPublicKeyRow(user.pqPubKey),
    // PURE POST-QUANTUM SIGNING — ML-DSA-65 public half.
    pqSigningPublicKey: parseDSAPublicKeyRow(user.pqSigningPubKey),
    createdAt: user.createdAt.toISOString(),
    lastSeenAt: lastSeen,
    status: (user.status === 'BANNED' ? 'BANNED' : 'ACTIVE') as UserStatus,
    bannedReason: user.bannedReason,
    // Owner flag — single source of truth (OWNER_USERNAMES), so client
    // surfaces never hardcode handles.
    isOwner: isOwnerUser(user),
  }
}

/** Append to the user's local audit trail (fire-and-forget, never throws).
 *  Surveillance-proof by construction: no IPs, no geo, no raw UA — ever. */
export function logSecurityEvent(userId: string, kind: string, detail?: string): void {
  void db.securityEvent
    .create({ data: { userId, kind, detail: detail ?? null } })
    .catch(() => undefined)
}

/**
 * KEY TRANSPARENCY — append one entry to the user's hash chain.
 * hash = SHA-256(prevHash | identityCanonical | signingCanonical).
 * Clients can recompute the whole chain from GET /api/key-transparency
 * and PROVE keys were never silently swapped server-side.
 */
export async function appendKeyTransparency(
  userId: string,
  identityCanonical: string,
  signingCanonical: string,
  /** AUDIT FIX (AUD-008): the PQ public key joins the hash chain — a
   *  malicious server can no longer silently swap/null a user's ML-KEM
   *  key and downgrade peers to classical-only wraps. Absent key = 'none'. */
  pqCanonical: string = 'none',
): Promise<void> {
  try {
    await serializedAppend(`kt:${userId}`, async () => {
      const last = await db.keyTransparencyEntry.findFirst({
        where: { userId },
        orderBy: { seq: 'desc' },
      })
      const prevHash = last?.hash ?? 'GENESIS'
      const seq = (last?.seq ?? 0) + 1
      const hash = createHash('sha256')
        .update(`${prevHash}|${identityCanonical}|${signingCanonical}|${pqCanonical}`)
        .digest('hex')
      await db.keyTransparencyEntry.create({
        data: { userId, seq, identityKey: identityCanonical, signingKey: signingCanonical, pqKey: pqCanonical, prevHash, hash },
      })
    })
  } catch (err) {
    // Keep auth available when the audit chain is temporarily unavailable,
    // but do not silently claim that the key was recorded.
    console.error(
      '[KEY-TRANSPARENCY] append failed:',
      err instanceof Error ? err.name : 'unknown error',
    )
  }
}

// ── HASH-CHAIN APPEND SERIALIZATION (audit L-6) ──────────────
// appendKeyTransparency and the AccountLedger append are read-then-write:
// two concurrent appends for one user would both read the same prevHash
// and FORK the chain. Per-user in-process queuing makes each chain
// strictly sequential. Keyed per user — bounded by the user count.
const appendLocks = new Map<string, Promise<unknown>>()

export function serializedAppend<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const prev = appendLocks.get(key) ?? Promise.resolve()
  const task = prev.then(fn, fn)
  // Tail never rejects, so the queue keeps flowing after a failure.
  appendLocks.set(key, task.then(
    () => undefined,
    () => undefined,
  ))
  return task
}

export function toSettings(user: User): UserSettings {
  return parseSettings(user.settings)
}

export function parseIf<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback
  try {
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}
