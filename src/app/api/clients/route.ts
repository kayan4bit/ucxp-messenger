// POST /api/clients — register (or re-register) this device + upload
// prekey bundles. Re-registration replaces the whole bundle set.
import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { errorResponse, HttpError, requireUser } from '@/lib/server/auth'
import { toClientDTO } from '@/lib/server/dto'
import { parseBody } from '@/lib/server/http'
import { ClientBodySchema } from '@/lib/server/schemas'

export async function POST(req: NextRequest) {
  try {
    const me = await requireUser(req)
    const body = await parseBody(req, ClientBodySchema)

    const existing = await db.clientDevice.findUnique({ where: { clientId: body.clientId } })
    if (existing && existing.userId !== me.id) throw new HttpError(409, 'CLIENT ID TAKEN')

    // Dedupe by key id — the (clientId, keyId) pair is unique in storage.
    const bundles = new Map<number, string>()
    for (const pk of body.prekeys) bundles.set(pk.id, pk.key)
    const preKeyRows = Array.from(bundles, ([keyId, publicKey]) => ({
      userId: me.id,
      clientId: body.clientId,
      keyId,
      publicKey,
    }))

    const device = await db.$transaction(async (tx) => {
      if (existing) {
        await tx.preKey.deleteMany({ where: { clientId: body.clientId } })
        if (preKeyRows.length > 0) await tx.preKey.createMany({ data: preKeyRows })
        return await tx.clientDevice.update({
          where: { clientId: body.clientId },
          data: {
            label: body.label,
            identityPublic: body.identityPublic,
            lastSeenAt: new Date(),
          },
        })
      }
      const created = await tx.clientDevice.create({
        data: {
          userId: me.id,
          clientId: body.clientId,
          label: body.label,
          identityPublic: body.identityPublic,
        },
      })
      if (preKeyRows.length > 0) await tx.preKey.createMany({ data: preKeyRows })
      return created
    })

    return NextResponse.json(toClientDTO(device), { status: 201 })
  } catch (err) {
    return errorResponse(err)
  }
}
