// GET /api/assets/:id — owner-only asset download from db/assets/<id>.
import { readFile } from 'node:fs/promises'
import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { errorResponse, HttpError, requireUser } from '@/lib/server/auth'
import { assetPath } from '@/lib/server/assets'

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const me = await requireUser(req)
    const { id } = await params

    const asset = await db.asset.findUnique({ where: { id } })
    if (!asset) throw new HttpError(404, 'ASSET NOT FOUND')
    if (asset.ownerId !== me.id) throw new HttpError(403, 'NOT YOUR ASSET')

    let file: Buffer
    try {
      file = await readFile(assetPath(id))
    } catch {
      throw new HttpError(404, 'ASSET NOT FOUND')
    }

    // Copy onto a fresh ArrayBuffer so the body is a plain Uint8Array<ArrayBuffer>.
    const bytes = new Uint8Array(file.byteLength)
    bytes.set(file)
    return new NextResponse(bytes, {
      headers: {
        'Content-Type': asset.mime,
        'Cache-Control': 'private',
      },
    })
  } catch (err) {
    return errorResponse(err)
  }
}
