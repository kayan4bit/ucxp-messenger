// ─────────────────────────────────────────────────────────────
// TOTP (RFC 6238) — server-side two-factor authentication.
// HMAC-SHA1 over a moving 30-second counter, base32 secrets,
// ±1 step drift window. No third-party dependency: node crypto.
// ─────────────────────────────────────────────────────────────

import { createHmac, randomBytes } from 'crypto'

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'

export function generateTotpSecret(bytes = 20): string {
  const buf = randomBytes(bytes)
  let bits = 0
  let value = 0
  let out = ''
  for (const byte of buf) {
    value = (value << 8) | byte
    bits += 8
    while (bits >= 5) {
      out += B32[(value >>> (bits - 5)) & 31]
      bits -= 5
    }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31]
  return out
}

function b32Decode(secret: string): Buffer {
  const clean = secret.toUpperCase().replace(/[^A-Z2-7]/g, '')
  let bits = 0
  let value = 0
  const out: number[] = []
  for (const ch of clean) {
    const idx = B32.indexOf(ch)
    if (idx < 0) continue
    value = (value << 5) | idx
    bits += 5
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff)
      bits -= 8
    }
  }
  return Buffer.from(out)
}

function hotp(secret: Buffer, counter: number): string {
  const buf = Buffer.alloc(8)
  buf.writeUInt32BE(Math.floor(counter / 2 ** 32), 0)
  buf.writeUInt32BE(counter % 2 ** 32, 4)
  const mac = createHmac('sha1', secret).update(buf).digest()
  const offset = mac[mac.length - 1] & 0x0f
  const code =
    ((mac[offset] & 0x7f) << 24) |
    ((mac[offset + 1] & 0xff) << 16) |
    ((mac[offset + 2] & 0xff) << 8) |
    (mac[offset + 3] & 0xff)
  return (code % 1_000_000).toString().padStart(6, '0')
}

/** The counter step a code matches, or null. Constant-time per candidate. */
export function matchedTotpStep(secretB32: string, code: string, window = 1): number | null {
  if (!/^\d{6}$/.test(code)) return null
  const secret = b32Decode(secretB32)
  if (secret.length === 0) return null
  const step = Math.floor(Date.now() / 30_000)
  for (let i = -window; i <= window; i++) {
    const expected = hotp(secret, step + i)
    if (expected.length === code.length) {
      let diff = 0
      for (let k = 0; k < expected.length; k++) diff |= expected.charCodeAt(k) ^ code.charCodeAt(k)
      if (diff === 0) return step + i
    }
  }
  return null
}

/** Verify a 6-digit code with a ±1 step (±30 s) drift window. */
export function verifyTotp(secretB32: string, code: string, window = 1): boolean {
  return matchedTotpStep(secretB32, code, window) !== null
}

// ── replay guard ────────────────────────────────────────────
// RFC 6238 §5.2: a verifier must not accept the same code twice. Without
// this a code observed once (shoulder-surf, proxy log, screen share) stayed
// valid for the whole ±1 window, i.e. up to 90 seconds of reuse.
// In-memory per process: survives as long as the server does. A restart
// re-opens at most one 90 s window, which is the same exposure as the
// pre-existing behaviour, so this is strictly an improvement, not a
// guarantee across instances.
const lastAcceptedStep = new Map<string, number>()
const REPLAY_MAP_CAP = 10_000

export function verifyTotpOnce(userId: string, secretB32: string, code: string): boolean {
  const step = matchedTotpStep(secretB32, code)
  if (step === null) return false
  const last = lastAcceptedStep.get(userId)
  if (last !== undefined && step <= last) return false
  lastAcceptedStep.set(userId, step)
  if (lastAcceptedStep.size > REPLAY_MAP_CAP) {
    const oldest = lastAcceptedStep.keys().next().value
    if (oldest !== undefined) lastAcceptedStep.delete(oldest)
  }
  return true
}

export function otpauthUrl(secret: string, account: string, issuer = 'UCXP'): string {
  const label = encodeURIComponent(`${issuer}:${account}`)
  const params = new URLSearchParams({
    secret,
    issuer,
    algorithm: 'SHA1',
    digits: '6',
    period: '30',
  })
  return `otpauth://totp/${label}?${params.toString()}`
}

// ── short-lived TOTP login handoff (in-memory, 120 s) ────────
// After the password verifies, the login route issues one of
// these instead of a session; the second step exchanges it +
// a valid code for the real session.

interface PendingLogin {
  userId: string
  expiresAt: number
  deviceClass: string | null
  deviceToken: string | null
  rememberMe: boolean
}

const pendingLogins = new Map<string, PendingLogin>()

export function issueTotpLoginToken(
  userId: string,
  deviceClass: string | null,
  deviceToken: string | null,
  rememberMe: boolean,
): string {
  const token = randomBytes(24).toString('base64url')
  pendingLogins.set(token, {
    userId,
    expiresAt: Date.now() + 120_000,
    deviceClass,
    deviceToken,
    rememberMe,
  })
  // opportunistic sweep
  if (pendingLogins.size > 500) {
    const now = Date.now()
    for (const [k, v] of pendingLogins) if (v.expiresAt < now) pendingLogins.delete(k)
  }
  return token
}

export function consumeTotpLoginToken(token: string): PendingLogin | null {
  const entry = pendingLogins.get(token)
  if (!entry) return null
  pendingLogins.delete(token)
  if (entry.expiresAt < Date.now()) return null
  return entry
}
