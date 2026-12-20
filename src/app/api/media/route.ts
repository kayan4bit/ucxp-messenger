// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — POST /api/media
// Uploads an AES-256-GCM encrypted blob (base64). The server
// never learns the real mime type or content — it is opaque.
// ─────────────────────────────────────────────────────────────
import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { requireUser, HttpError, errorResponse, assertBoundedBody, checkRate } from '@/lib/auth'
import { UploadMediaBody } from '@/lib/contracts'

const MAX_MEDIA_CIPHERTEXT = 7_340_032 // ≈5MB binary, base64
const MAX_MEDIA_BYTES = 5_242_880 // 5MB
/** Per-owner cumulative quota (audit 6-a #6): inline uploads had NO rate
 *  limit and NO quota — an authed user could grow the SQLite DB unboundedly
 *  with 5MB blobs. 200 MB per account is generous for a messenger. */
const PER_OWNER_MEDIA_QUOTA = 200 * 1024 * 1024

// Base64 (standard or url-safe), non-empty.
const B64_RE = /^[A-Za-z0-9+/\-_]+={0,2}$/
function isB64ish(v: unknown): v is string {
  return typeof v === 'string' && v.length > 0 && B64_RE.test(v)
}

export async function POST(req: NextRequest) {
  try {
    const me = await requireUser(req)
    // SECURITY (audit 6-a #6): throttle inline uploads (30/min).
    if (!checkRate(`media-post:${me.id}`, 30, 60_000)) throw new HttpError(429, 'RATE LIMITED')
    // SECURITY (audits S-5 + M-3): inline media bodies are ≤ ≈7MB of base64.
    // Content-Length must be present and honest — requests without it are
    // rejected BEFORE req.json() buffers them into memory.
    assertBoundedBody(req, MAX_MEDIA_CIPHERTEXT + 4096)
    const body = (await req.json().catch(() => null)) as Partial<UploadMediaBody> | null
    if (!body || typeof body !== 'object') throw new HttpError(400, 'INVALID BODY')

    if (!isB64ish(body.ciphertext)) throw new HttpError(400, 'INVALID CIPHERTEXT')
    if (body.ciphertext.length > MAX_MEDIA_CIPHERTEXT) {
      throw new HttpError(400, 'CIPHERTEXT TOO LARGE (MAX ≈5MB)')
    }
    if (!isB64ish(body.iv)) throw new HttpError(400, 'INVALID IV')
    const size = body.size
    if (typeof size !== 'number' || !Number.isInteger(size) || size < 1 || size > MAX_MEDIA_BYTES) {
      throw new HttpError(400, 'INVALID SIZE (INTEGER 1..5242880)')
    }

    // SECURITY (audit 6-a #6): enforce the per-owner quota before the write.
    // AUDIT C6-M1: the quota now consumes the ACTUAL stored bytes (the base64
    // ciphertext the row will hold), not the client-declared `size` — a
    // hostile client used to declare size:1 per upload and bypass the quota
    // entirely while storing unlimited 5MB blobs.
    const storedBytes = Math.floor((body.ciphertext.length * 3) / 4)
    const usage = await db.mediaAsset.aggregate({
      where: { ownerId: me.id },
      _sum: { size: true },
    })
    if ((usage._sum.size ?? 0) + storedBytes > PER_OWNER_MEDIA_QUOTA) {
      throw new HttpError(413, 'MEDIA QUOTA EXCEEDED (200 MB PER ACCOUNT)')
    }

    const asset = await db.mediaAsset.create({
      data: {
        ownerId: me.id,
        ciphertext: body.ciphertext,
        iv: body.iv,
        mimeType: 'application/octet-stream',
        size,
      },
    })

    return NextResponse.json({ id: asset.id, mimeType: asset.mimeType, size: asset.size })
  } catch (err) {
    return errorResponse(err)
  }
}
