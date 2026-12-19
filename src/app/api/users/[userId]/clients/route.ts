// GET /api/users/:userId/clients — that user's registered devices.
import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { errorResponse, requireUser } from '@/lib/server/auth'
import { toClientDTO } from '@/lib/server/dto'

export async function GET(req: NextRequest, { params }: { params: Promise<{ userId: string }> }) {
  try {
    await requireUser(req)
    const { userId } = await params
    const clients = await db.clientDevice.findMany({
      where: { userId },
      orderBy: { createdAt: 'asc' },
    })
    return NextResponse.json(clients.map(toClientDTO))
  } catch (err) {
    return errorResponse(err)
  }
}
