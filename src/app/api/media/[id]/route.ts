// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — GET /api/media/[id]
// Returns the opaque encrypted blob. Access: owner, or anyone
// who received it via a message in a conversation they are in.
// Small inline assets → JSON MediaDTO. Disk-backed assets (5 GB
// pipeline) → raw binary stream of the encrypted file.
// ─────────────────────────────────────────────────────────────
import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { requireUser, HttpError, errorResponse } from '@/lib/auth'
import { MediaDTO } from '@/lib/contracts'
import { createReadStream, statSync } from 'fs'
import { Readable } from 'stream'

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const me = await requireUser(req)
    const { id } = await params

    const media = await db.mediaAsset.findUnique({ where: { id } })
    if (!media) throw new HttpError(404, 'MEDIA NOT FOUND')

    if (media.ownerId !== me.id) {
      // Allowed only if it was sent into a conversation I am a member of.
      const linked = await db.message.findFirst({
        where: {
          mediaId: id,
          conversation: { members: { some: { userId: me.id } } },
        },
        select: { id: true },
      })
      if (!linked) throw new HttpError(403, 'FORBIDDEN')
    }

    // ── Disk-backed big file: stream raw encrypted bytes ──
    if (media.storagePath) {
      let size = media.size
      try {
        size = statSync(media.storagePath).size
      } catch {
        throw new HttpError(410, 'FILE EVICTED FROM DISK')
      }
      const nodeStream = createReadStream(media.storagePath)
      const webStream = Readable.toWeb(nodeStream) as unknown as ReadableStream<Uint8Array>
      return new NextResponse(webStream, {
        headers: {
          'Content-Type': 'application/octet-stream',
          'Content-Length': String(size),
          'X-Erk-Encrypted': 'aes-256-gcm',
          'X-Erk-Iv': media.iv,
          'X-Erk-Storage': 'disk',
          // AUDIT C5-F12: encrypted media must never be cached by shared or
          // transparent proxies — the response is per-user authorized.
          'Cache-Control': 'no-store, private',
        },
      })
    }

    const dto: MediaDTO = {
      id: media.id,
      mimeType: media.mimeType,
      size: media.size,
      ciphertext: media.ciphertext,
      iv: media.iv,
    }
    return NextResponse.json(dto, {
      // AUDIT C5-F12: same no-store rule for inline MediaDTO responses.
      headers: { 'Cache-Control': 'no-store, private' },
    })
  } catch (err) {
    return errorResponse(err)
  }
}
