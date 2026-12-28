// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — POST /api/media/finalize
// Closes a chunked upload: verifies the byte count on disk,
// registers the MediaAsset row (storagePath set → served as a raw
// binary stream), removes the in-flight session row.
// ─────────────────────────────────────────────────────────────
import { NextRequest, NextResponse } from 'next/server'
import { requireUser, HttpError, errorResponse, assertBoundedBody } from '@/lib/auth'
import { CHUNK_BYTES } from '@/lib/contracts'
import { statSync } from 'fs'
import { join } from 'path'
import { db } from '@/lib/db'
import { uploadStorageMode, DISK_UPLOAD_DISABLED_MESSAGE } from '@/lib/storage-mode'
import { dbDir } from '@/lib/paths'

// BUGFIX (standalone cwd): the standalone server chdir's into
// .next/standalone — process.cwd()-relative uploads were wiped by
// every rebuild. Resolve through the project root instead.
const UPLOAD_DIR = join(dbDir(), 'uploads')

export async function POST(req: NextRequest) {
  try {
    const me = await requireUser(req)
    if (uploadStorageMode() !== 'disk') {
      throw new HttpError(503, DISK_UPLOAD_DISABLED_MESSAGE)
    }
    assertBoundedBody(req, 4096)
    const body = (await req.json().catch(() => null)) as
      | { uploadId?: string; iv?: string; size?: number; chunkCount?: number }
      | null
    const uploadId = body?.uploadId ?? ''
    if (!/^[a-f0-9]{32}$/.test(uploadId)) throw new HttpError(400, 'INVALID UPLOAD ID')
    if (typeof body?.iv !== 'string' || !body.iv) throw new HttpError(400, 'INVALID IV')

    const session = await db.uploadSession.findUnique({ where: { id: uploadId } })
    if (!session || session.ownerId !== me.id) throw new HttpError(404, 'UPLOAD SESSION NOT FOUND')

    const path = `${UPLOAD_DIR}/${uploadId}.bin`
    let onDisk = 0
    try {
      onDisk = statSync(path).size
    } catch {
      throw new HttpError(400, 'UPLOAD FILE MISSING')
    }
    // `session.size` is the PLAINTEXT byte count the client declared at init
    // (kept as MediaAsset.size — the download pipeline decrypts against it).
    // What lands on disk is the AES-256-GCM ciphertext: EVERY chunk carries a
    // 16-byte GCM tag, so the expected disk footprint is size + 16 × chunkCount.
    // The authoritative chunk count is the one the client DECLARES here (it
    // may use any ≤ 8 MiB chunking); CHUNK_BYTES (4 MiB) is only the fallback
    // when the client omits it. Comparing against session.size alone would
    // reject every upload by exactly the tag bytes.
    const declaredChunks = typeof body.chunkCount === 'number' && Number.isFinite(body.chunkCount)
      ? Math.floor(body.chunkCount)
      : null
    const minChunks = Math.ceil(session.size / (8 * 1024 * 1024)) // MAX_CHUNK per chunk request
    const maxChunks = Math.max(1, session.size) // ≥1-byte chunks
    const chunkCount = declaredChunks
      ? Math.min(Math.max(declaredChunks, minChunks), maxChunks)
      : Math.ceil(session.size / CHUNK_BYTES)
    const expectedCipherBytes = session.size + 16 * chunkCount
    if (onDisk !== expectedCipherBytes) {
      throw new HttpError(400, `INCOMPLETE UPLOAD (${onDisk}/${expectedCipherBytes} BYTES)`)
    }

    // SINGLE-WINNER GUARD (audit 6-a #13): the delete IS the CAS. Two
    // concurrent finalizes used to BOTH create MediaAssets (duplicate rows
    // for one file) and then the loser crashed with P2025 on the session
    // delete → 500. Exactly one caller removes the session row; everyone
    // else gets a clean 409.
    const gone = await db.uploadSession.deleteMany({ where: { id: uploadId, ownerId: me.id } })
    if (gone.count !== 1) throw new HttpError(409, 'UPLOAD ALREADY FINALIZED')

    const asset = await db.mediaAsset.create({
      data: {
        ownerId: me.id,
        ciphertext: '', // big files are disk-backed, not inline
        iv: body.iv,
        mimeType: 'application/octet-stream', // real mime lives inside the ciphertext
        size: session.size,
        storagePath: path,
        // Persist the chunk count that was actually used for the byte math
        // above (audit W-9) — the old Math.ceil(size/4MB) guess disagreed
        // whenever the client chunked at 8 MiB, corrupting re-carving.
        chunkCount,
      },
    })

    return NextResponse.json({ id: asset.id, mimeType: asset.mimeType, size: asset.size })
  } catch (err) {
    return errorResponse(err)
  }
}
