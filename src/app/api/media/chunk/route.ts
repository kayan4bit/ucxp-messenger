// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — POST /api/media/chunk?uploadId=<id>&n=<index>
// Body: RAW encrypted bytes (≤ 8 MB). Appended sequentially to
// db/uploads/<uploadId>.bin. The server never sees plaintext —
// each chunk was AES-256-GCM sealed client-side before transit.
// SECURITY (audit S-5): the session's declared size is a HARD byte
// budget — chunks past it are rejected so an authed user cannot
// append unlimited data (disk-exhaustion DoS). Content-Length is
// rejected BEFORE buffering; chunk POSTs are rate limited.
// SECURITY (audit M-2): STRICT ORDERING — `n` is enforced against an
// atomic CAS counter (UploadSession.receivedChunks). Only the chunk
// whose index equals the counter may be appended; a duplicate/retry
// of an already-stored chunk is an idempotent no-op (its bytes are
// already on disk); a skipped/late chunk is a 409. Concurrent posts
// of the same index race on the CAS — exactly one appends, so the
// assembled ciphertext can never be interleaved or corrupted.
// ─────────────────────────────────────────────────────────────
import { NextRequest, NextResponse } from 'next/server'
import { requireUser, HttpError, errorResponse, checkRate } from '@/lib/auth'
import { appendFileSync } from 'fs'
import { join } from 'path'
import { db } from '@/lib/db'
import { uploadStorageMode, DISK_UPLOAD_DISABLED_MESSAGE } from '@/lib/storage-mode'
import { dbDir } from '@/lib/paths'

// BUGFIX (standalone cwd): resolve through the project root — the
// standalone server chdir's into .next/standalone, where every
// rebuild would wipe process.cwd()-relative uploads.
const UPLOAD_DIR = join(dbDir(), 'uploads')
const MAX_CHUNK = 8 * 1024 * 1024 // 8 MiB per request
/** Tolerance over the declared size (chunk retries/edge cases). */
const SIZE_BUDGET_SLACK = 1024 * 1024

export async function POST(req: NextRequest) {
  try {
    const me = await requireUser(req)
    if (uploadStorageMode() !== 'disk') {
      throw new HttpError(503, DISK_UPLOAD_DISABLED_MESSAGE)
    }
    if (!checkRate(`chunk:${me.id}`, 240, 60_000)) throw new HttpError(429, 'RATE LIMITED')
    const uploadId = req.nextUrl.searchParams.get('uploadId') ?? ''
    if (!/^[a-f0-9]{32}$/.test(uploadId)) throw new HttpError(400, 'INVALID UPLOAD ID')
    const rawN = req.nextUrl.searchParams.get('n')
    const n = rawN === null ? NaN : Number(rawN)
    if (!Number.isInteger(n) || n < 0 || n > 1_000_000) {
      throw new HttpError(400, 'INVALID CHUNK INDEX')
    }

    const session = await db.uploadSession.findUnique({ where: { id: uploadId } })
    if (!session || session.ownerId !== me.id) throw new HttpError(404, 'UPLOAD SESSION NOT FOUND')

    // Reject oversized bodies BEFORE buffering them (audit S-5).
    const declaredLen = Number(req.headers.get('content-length') ?? '0')
    if (!Number.isFinite(declaredLen) || declaredLen <= 0) throw new HttpError(411, 'LENGTH REQUIRED')
    if (declaredLen > MAX_CHUNK) throw new HttpError(413, 'CHUNK TOO LARGE (MAX 8MB)')

    // HARD byte budget: stored + incoming must stay within the declared
    // upload size (+ slack). The 5 GB cap is enforced at /api/media/init
    // via session.size, so budget enforcement here caps total disk use.
    // Checked BEFORE the CAS: receivedBytes only changes on successful
    // appends, and the ordering gate below makes concurrent appends of
    // different indices impossible, so this read cannot go stale.
    const received = session.receivedBytes
    if (received + declaredLen > session.size + SIZE_BUDGET_SLACK) {
      throw new HttpError(413, 'UPLOAD EXCEEDS DECLARED SIZE')
    }

    // Read + validate the body BEFORE the CAS (audit 6-a #5): the counter
    // used to advance first, so an empty/oversized/budget-overrun body left
    // `receivedChunks = n+1` with chunk n's bytes never written — and the
    // retry then reported `duplicate: true`, permanently wedging the upload.
    const buf = Buffer.from(await req.arrayBuffer())
    if (buf.length === 0) throw new HttpError(400, 'EMPTY CHUNK')
    if (buf.length > MAX_CHUNK) throw new HttpError(400, 'CHUNK TOO LARGE (MAX 8MB)')
    // Double-check post-read: header/body mismatch games stop here too.
    if (received + buf.length > session.size + SIZE_BUDGET_SLACK) {
      throw new HttpError(413, 'UPLOAD EXCEEDS DECLARED SIZE')
    }

    // ── ORDERING GATE (CAS) ──
    // Exactly one request wins the right to append chunk `n` by flipping
    // receivedChunks n → n+1 atomically in SQLite. All rejections below
    // the gate are idempotent reads only — the counter never advances
    // without its bytes being appended.
    const won = await db.uploadSession.updateMany({
      where: { id: uploadId, receivedChunks: n },
      data: { receivedChunks: n + 1 },
    })
    if (won.count === 0) {
      // Lost the race OR the chunk is already stored. Read the counter:
      //  · receivedChunks > n  → this chunk is already on disk (client
      //    retry after a lost response) — idempotent success, DO NOT
      //    re-append (that would corrupt the ciphertext).
      //  · receivedChunks < n  → a middle chunk was skipped — the stream
      //    would be silently reordered; reject so the client aborts.
      const cur = await db.uploadSession.findUnique({
        where: { id: uploadId },
        select: { receivedChunks: true },
      })
      if (cur && cur.receivedChunks > n) {
        return NextResponse.json({ ok: true, received: 0, duplicate: true })
      }
      throw new HttpError(409, 'CHUNK OUT OF ORDER — RESTART UPLOAD')
    }

    // Compensation (audit 6-a #5): if the append itself fails (disk full,
    // crash) roll the CAS counter back so the retry can actually win again
    // — a hole in the assembled ciphertext is worse than a failed request.
    try {
      appendFileSync(`${UPLOAD_DIR}/${uploadId}.bin`, buf)
    } catch (writeErr) {
      await db.uploadSession
        .updateMany({
          where: { id: uploadId, receivedChunks: n + 1 },
          data: { receivedChunks: n },
        })
        .catch(() => undefined)
      throw writeErr
    }
    await db.uploadSession.update({
      where: { id: uploadId },
      data: { receivedBytes: { increment: buf.length } },
    })

    return NextResponse.json({ ok: true, received: buf.length })
  } catch (err) {
    return errorResponse(err)
  }
}
