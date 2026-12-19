// POST /api/assets — raw binary upload (≤5MB) to db/assets/<id>;
// metadata (mime, size, sha256) recorded in Prisma.
import { createHash, randomUUID } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { errorResponse, HttpError, requireUser } from '@/lib/server/auth'
import { ALLOWED_ASSET_MIME, ASSET_DIR, assetPath, MAX_ASSET_BYTES } from '@/lib/server/assets'

export async function POST(req: NextRequest) {
  try {
    const me = await requireUser(req)

    const requested = req.nextUrl.searchParams.get('mime')
    let mime = 'application/octet-stream'
    if (requested) {
      if (!ALLOWED_ASSET_MIME.has(requested)) throw new HttpError(400, 'BAD MIME')
      mime = requested
    }

    const bytes = new Uint8Array(await req.arrayBuffer())
    if (bytes.byteLength > MAX_ASSET_BYTES) throw new HttpError(413, 'TOO LARGE')

    const id = randomUUID()
    const sha256 = createHash('sha256').update(bytes).digest('hex')

    await mkdir(ASSET_DIR, { recursive: true })
    await writeFile(assetPath(id), bytes)

    await db.asset.create({ data: { id, ownerId: me.id, mime, size: bytes.byteLength, sha256 } })
    return NextResponse.json({ id, mime, size: bytes.byteLength }, { status: 201 })
  } catch (err) {
    return errorResponse(err)
  }
}
