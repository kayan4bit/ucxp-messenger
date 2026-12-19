import 'server-only'
import { NextRequest, NextResponse } from 'next/server'
import { randomBytes, scryptSync, timingSafeEqual, createHash } from 'crypto'
import { db } from '@/lib/db'
import type { User, Session } from '@prisma/client'

// ── Password hashing (scrypt2 — hardened, format-adaptive) ──
const SCRYPT_N = 2 ** 15
const SCRYPT_R = 8
const SCRYPT_P = 1
/** Bun's OpenSSL caps scrypt memory (~32MB) — an explicit maxmem is
 *  REQUIRED or scryptSync throws MEMORY_LIMIT. */
const SCRYPT_MAXMEM = 64 * 1024 * 1024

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
      const N = Number(parts[1])
      const r = Number(parts[2])
      const p = Number(parts[3])
      const salt = parts[4]
      const hash = parts[5]
      if (!Number.isInteger(N) || N < 2 ** 14 || N > 2 ** 15) return false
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

// ── Session tokens — stored HASHED AT REST (SHA-256) ─────────
export function generateToken(): string {
  return randomBytes(32).toString('hex')
}

export function tokenHash(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex')
}

export const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 30 // 30d persistent webapp

/** Resolves the caller from `Authorization: Bearer <token>`. */
export async function requireUser(req: NextRequest): Promise<User> {
  const header = req.headers.get('authorization') ?? ''
  const m = header.match(/^Bearer\s+([0-9a-f]{64})$/i)
  if (!m) throw new HttpError(401, 'ACCESS TOKEN MISSING')
  const session = await db.session.findFirst({
    where: { tokenHash: tokenHash(m[1].toLowerCase()) },
    include: { user: true },
  })
  if (!session) throw new HttpError(403, 'ACCESS TOKEN INVALID')
  if (session.expiresAt.getTime() < Date.now()) {
    await db.session.delete({ where: { id: session.id } }).catch(() => {})
    throw new HttpError(403, 'ACCESS TOKEN EXPIRED')
  }
  return session.user
}

export async function createSession(userId: string, label: string): Promise<{ token: string; session: Session }> {
  const token = generateToken()
  const session = await db.session.create({
    data: {
      userId,
      tokenHash: tokenHash(token),
      expiresAt: new Date(Date.now() + SESSION_TTL_MS),
      label,
    },
  })
  return { token, session }
}

// ── HTTP error helper ────────────────────────────────────────
export class HttpError extends Error {
  constructor(public status: number, public code: string) {
    super(code)
  }
}

export function errorResponse(err: unknown): NextResponse {
  if (err instanceof HttpError) {
    return NextResponse.json({ error: err.code }, { status: err.status })
  }
  const message = err instanceof Error ? err.message : 'UNKNOWN SERVER ERROR'
  return NextResponse.json({ error: message }, { status: 500 })
}

// ── Username policy (Wire-style handle rules, username-only) ──
export const USERNAME_RE = /^[a-z0-9_]{3,24}$/

/** Handles that can NEVER be registered by normal users.
 *  `owner` is claimable ONLY while the database is pristine (zero users) —
 *  the provisioning window seals forever once any account exists. */
const RESERVED_HANDLES = new Set(['ucxp', 'wire', 'admin', 'root', 'system', 'staff', 'moderator', 'support', 'official', 'security'])

export async function checkHandle(username: string): Promise<void> {
  if (RESERVED_HANDLES.has(username)) {
    throw new HttpError(409, 'USERNAME RESERVED')
  }
  if (username === 'owner') {
    const total = await db.user.count()
    if (total > 0) throw new HttpError(409, 'USERNAME RESERVED')
  }
}
