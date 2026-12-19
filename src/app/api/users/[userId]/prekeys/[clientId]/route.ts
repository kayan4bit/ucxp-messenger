// GET /api/users/:userId/prekeys/:clientId — one-shot prekey bundle claim.
// Wire prekey bundle JSON: {id, key}. Lowest keyId wins; claiming is
// atomic (updateMany guard) so two callers can never share a bundle.
import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { errorResponse, HttpError, requireUser } from '@/lib/server/auth'

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ userId: string; clientId: string }> },
) {
  try {
    await requireUser(req)
    const { userId, clientId } = await params

    const device = await db.clientDevice.findUnique({ where: { clientId }, select: { userId: true } })
    if (!device || device.userId !== userId) throw new HttpError(404, 'CLIENT NOT FOUND')

    for (let attempt = 0; attempt < 3; attempt++) {
      const prekey = await db.preKey.findFirst({
        where: { clientId, claimedAt: null },
        orderBy: { keyId: 'asc' },
      })
      if (!prekey) break
      const claimed = await db.preKey.updateMany({
        where: { id: prekey.id, claimedAt: null },
        data: { claimedAt: new Date() },
      })
      if (claimed.count > 0) {
        return NextResponse.json({ id: prekey.keyId, key: prekey.publicKey })
      }
    }
    throw new HttpError(404, 'PREKEY EXHAUSTED')
  } catch (err) {
    return errorResponse(err)
  }
}
