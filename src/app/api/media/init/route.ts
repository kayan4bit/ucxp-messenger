// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — POST /api/media/init
// Begins a disk-backed chunked upload session (up to 5 GB).
// Chunks arrive as RAW pre-encrypted bytes (the server can't read
// them) and are appended to db/uploads/<uploadId>.bin on disk —
// the folder persists across dev-server restarts and deploys, so
// uploads survive updates.
// ─────────────────────────────────────────────────────────────
import { NextRequest, NextResponse } from 'next/server'
import { requireUser, HttpError, errorResponse, checkRate, assertBoundedBody } from '@/lib/auth'
import { MAX_UPLOAD_BYTES } from '@/lib/contracts'
import { randomBytes } from 'crypto'
import { mkdirSync, writeFileSync, rmSync } from 'fs'
import { join } from 'path'
import { db } from '@/lib/db'
import { uploadStorageMode, DISK_UPLOAD_DISABLED_MESSAGE } from '@/lib/storage-mode'
import { dbDir } from '@/lib/paths'

// BUGFIX (standalone cwd): resolve through the project root — the
// standalone server chdir's into .next/standalone, where every
// rebuild would wipe process.cwd()-relative uploads.
// NOTE: Next.js route files may only export handlers/config — a route-level
// export here broke the production type-check. Local const, same value.
const UPLOAD_DIR = join(dbDir(), 'uploads')

/** SECURITY (audit M-2): a user may hold at most this many ACTIVE upload
 *  sessions — init used to be unlimited, so one account could reserve
 *  hundreds of 5 GB files and fill the disk with orphan .bin blobs. */
const MAX_ACTIVE_UPLOAD_SESSIONS = 5

export async function POST(req: NextRequest) {
  try {
    const me = await requireUser(req)
    // Stateless hosts (Vercel/Render/Railway/Fly without a volume) have no
    // disk that survives a redeploy — refuse instead of writing a blob that
    // is guaranteed to disappear.
    if (uploadStorageMode() !== 'disk') {
      throw new HttpError(503, DISK_UPLOAD_DISABLED_MESSAGE)
    }
    // SECURITY (audit M-2): rate-limit init — 10 new sessions / 10 min.
    if (!checkRate(`upload-init:${me.id}`, 10, 10 * 60 * 1000)) {
      throw new HttpError(429, 'RATE LIMITED')
    }
    assertBoundedBody(req, 4096)
    const body = (await req.json().catch(() => null)) as
      | { size?: number; chunkCount?: number }
      | null
    const size = body?.size
    const chunkCount = body?.chunkCount
    if (
      typeof size !== 'number' ||
      !Number.isInteger(size) ||
      size < 1 ||
      size > MAX_UPLOAD_BYTES
    ) {
      throw new HttpError(400, 'INVALID SIZE (1..5GB)')
    }
    if (
      typeof chunkCount !== 'number' ||
      !Number.isInteger(chunkCount) ||
      chunkCount < 1 ||
      chunkCount > 4096
    ) {
      throw new HttpError(400, 'INVALID CHUNK COUNT')
    }

    // SECURITY (audit M-2): cap ACTIVE sessions per user. Garbage-collect
    // stale ones (>6h) first — their disk blobs go with them.
    const stale = await db.uploadSession.findMany({
      where: { ownerId: me.id, createdAt: { lt: new Date(Date.now() - 6 * 3600_000) } },
      select: { id: true },
    })
    for (const s of stale) {
      rmSync(`${UPLOAD_DIR}/${s.id}.bin`, { force: true })
      await db.uploadSession.delete({ where: { id: s.id } }).catch(() => {})
    }
    const active = await db.uploadSession.count({ where: { ownerId: me.id } })
    if (active >= MAX_ACTIVE_UPLOAD_SESSIONS) {
      throw new HttpError(429, 'TOO MANY ACTIVE UPLOADS — FINISH OR CANCEL ONE FIRST')
    }

    mkdirSync(UPLOAD_DIR, { recursive: true })
    // AUDIT HIGH: disk-backed uploads had no cumulative per-owner quota — an
    // authenticated user could fill the volume (only live-session and chunk
    // caps existed). Same 200 MB/account budget as the inline media route.
    const usage = await db.mediaAsset.aggregate({ where: { ownerId: me.id }, _sum: { size: true } })
    const PER_OWNER_MEDIA_QUOTA = 200 * 1024 * 1024
    if ((usage._sum.size ?? 0) + size > PER_OWNER_MEDIA_QUOTA) {
      throw new HttpError(413, 'MEDIA QUOTA EXCEEDED (200 MB PER ACCOUNT)')
    }
    const uploadId = randomBytes(16).toString('hex')
    // Reserve the file with zero length; chunks append below.
    writeFileSync(`${UPLOAD_DIR}/${uploadId}.bin`, Buffer.alloc(0))

    await db.uploadSession.create({
      data: { id: uploadId, ownerId: me.id, expectedChunks: chunkCount, receivedBytes: 0, size },
    })

    return NextResponse.json({ uploadId })
  } catch (err) {
    return errorResponse(err)
  }
}
