// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — POST /api/auth/pair/request (UCXP-LINK-v1)
// The JOINING (logged-out) device posts an ephemeral ECDH P-256
// public key (+ its opaque device token for the ban gate) and gets
// a short 8-char code to render as a QR. The server never sees any
// secret: the private half never leaves the joining device, and the
// vault payload arrives later as ECIES ciphertext it cannot open.
// ─────────────────────────────────────────────────────────────
import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import {
  HttpError,
  errorResponse,
  assertSameOrigin,
  assertBoundedBody,
  checkRate,
  rateKeyFromRequest,
} from '@/lib/auth'

/** Mirrors the client alphabet — unambiguous (no 0/O/1/I/L). */
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'
const PAIR_TTL_MS = 120_000
/** Global cap on live pairing rows — anti-abuse WITHOUT storing any IP. */
const MAX_ACTIVE_PAIRINGS = 64

interface PairRequestBody {
  linkPub?: { kty?: string; crv?: string; x?: string; y?: string }
  deviceToken?: string
}

async function sha256Hex(input: string): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(input) as unknown as ArrayBuffer,
  )
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
}

function randomCode(): string {
  const bytes = new Uint8Array(8)
  globalThis.crypto.getRandomValues(bytes)
  let out = ''
  for (let i = 0; i < 8; i++) out += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length]
  return out
}

export async function POST(req: NextRequest) {
  try {
    assertSameOrigin(req)
    // ISA-007: per-IP throttle so one client cannot fill the pairing queue
    // (IP is kept only in the in-process rate bucket, never in the DB).
    if (!checkRate(`pair-req:${rateKeyFromRequest(req)}`, 5, 10 * 60_000)) {
      throw new HttpError(429, 'RATE LIMITED')
    }
    assertBoundedBody(req, 4_096)
    const body = (await req.json().catch(() => null)) as PairRequestBody | null
    if (!body) throw new HttpError(400, 'INVALID BODY')
    const jwk = body.linkPub
    if (
      !jwk ||
      jwk.kty !== 'EC' ||
      jwk.crv !== 'P-256' ||
      typeof jwk.x !== 'string' ||
      typeof jwk.y !== 'string' ||
      jwk.x.length > 256 ||
      jwk.y.length > 256
    ) {
      throw new HttpError(400, 'INVALID LINK PUBLIC KEY')
    }
    // BAN GATE — a device with an active BanRecord can never pair.
    let deviceToken: string | null = null
    if (typeof body.deviceToken === 'string' && body.deviceToken.trim().length > 0) {
      deviceToken = body.deviceToken.trim().slice(0, 128)
      const ban = await db.banRecord.findFirst({ where: { deviceToken, active: true } })
      if (ban) throw new HttpError(403, 'DEVICE BLOCKED')
    }

    // Opportunistic hygiene: drop expired rows, then cap live pairings.
    const now = new Date()
    await db.pairingCode.deleteMany({ where: { expiresAt: { lt: now } } })
    const active = await db.pairingCode.count({ where: { status: 'PENDING' } })
    if (active >= MAX_ACTIVE_PAIRINGS) throw new HttpError(429, 'PAIRING QUEUE FULL — TRY AGAIN SHORTLY')

    const canonical = JSON.stringify({ kty: 'EC', crv: 'P-256', x: jwk.x, y: jwk.y })
    const frag = (await sha256Hex(canonical)).slice(0, 16)
    const expiresAt = new Date(Date.now() + PAIR_TTL_MS)

    const row = await db.pairingCode.create({
      data: {
        code: randomCode(),
        linkPub: canonical,
        linkFrag: frag,
        deviceToken,
        status: 'PENDING',
        expiresAt,
      },
    })
    return NextResponse.json({ code: row.code, expiresAt: row.expiresAt.toISOString() })
  } catch (err) {
    return errorResponse(err)
  }
}
