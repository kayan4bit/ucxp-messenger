// GET /api/me — the caller's public profile + registered clients.
// PATCH /api/me — self profile update (display name / picture).
import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { errorResponse, requireUser } from '@/lib/server/auth'
import { toClientDTO, toPublicUser } from '@/lib/server/dto'
import { ProfileUpdateSchema } from '@/lib/server/schemas'
import { pushNotify } from '@/lib/server/notify'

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

export async function PATCH(req: NextRequest) {
  try {
    const me = await requireUser(req)
    const parsed = ProfileUpdateSchema.safeParse(await req.json().catch(() => null))
    if (!parsed.success) {
      return NextResponse.json({ error: 'INVALID PROFILE' }, { status: 400 })
    }
    const { displayName, accent, picture } = parsed.data
    const updated = await db.user.update({
      where: { id: me.id },
      data: {
        ...(displayName !== undefined ? { displayName } : {}),
        ...(accent !== undefined ? { accent } : {}),
        ...(picture !== undefined ? { picture } : {}),
      },
    })
    // Fan out a profile-change ping to everyone who shares a
    // conversation with me, so their rosters re-fetch fresh
    // names + pictures live (Wire profile-update notifications).
    const shared = await db.conversationMember.findMany({
      where: { conversation: { members: { some: { userId: me.id } } }, userId: { not: me.id } },
      select: { userId: true },
      distinct: ['userId'],
    })
    pushNotify({ userIds: shared.map(r => r.userId), type: 'user.update' })
    return NextResponse.json({ user: toPublicUser(updated) })
  } catch (err) {
    return errorResponse(err)
  }
}
