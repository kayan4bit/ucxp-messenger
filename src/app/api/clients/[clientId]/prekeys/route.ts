// POST /api/clients/:clientId/prekeys — replenish one-shot bundles.
// Key ids already present for the device are skipped.
import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { errorResponse, HttpError, requireUser } from '@/lib/server/auth'
import { parseBody } from '@/lib/server/http'
import { PreKeysBodySchema } from '@/lib/server/schemas'

export async function POST(req: NextRequest, { params }: { params: Promise<{ clientId: string }> }) {
  try {
    const me = await requireUser(req)
    const { clientId } = await params
    const body = await parseBody(req, PreKeysBodySchema)

    const device = await db.clientDevice.findUnique({ where: { clientId }, select: { userId: true } })
    if (!device) throw new HttpError(404, 'CLIENT NOT FOUND')
    if (device.userId !== me.id) throw new HttpError(403, 'FOREIGN CLIENT')

    const existing = await db.preKey.findMany({ where: { clientId }, select: { keyId: true } })
    const known = new Set(existing.map(row => row.keyId))

    const bundles = new Map<number, string>()
    for (const pk of body.prekeys) {
      if (!known.has(pk.id)) bundles.set(pk.id, pk.key)
    }
    const rows = Array.from(bundles, ([keyId, publicKey]) => ({
      userId: me.id,
      clientId,
      keyId,
      publicKey,
    }))
    if (rows.length > 0) await db.preKey.createMany({ data: rows })

    return NextResponse.json({ ok: true, added: rows.length }, { status: 201 })
  } catch (err) {
    return errorResponse(err)
  }
}
