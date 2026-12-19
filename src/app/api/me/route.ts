// GET /api/me — the caller's public profile + registered clients.
import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { errorResponse, requireUser } from '@/lib/server/auth'
import { toClientDTO, toPublicUser } from '@/lib/server/dto'

export async function GET(req: NextRequest) {
  try {
    const me = await requireUser(req)
    const clients = await db.clientDevice.findMany({
      where: { userId: me.id },
      orderBy: { createdAt: 'asc' },
    })
    return NextResponse.json({ user: toPublicUser(me), clients: clients.map(toClientDTO) })
  } catch (err) {
    return errorResponse(err)
  }
}
