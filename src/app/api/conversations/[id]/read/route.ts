// POST /api/conversations/:id/read — mark my unread envelopes read.
import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { errorResponse, requireUser } from '@/lib/server/auth'
import { requireMember } from '@/lib/server/http'

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const me = await requireUser(req)
    const { id } = await params
    await requireMember(me.id, id)

    await db.messageEnvelope.updateMany({
      where: { conversationId: id, recipientUserId: me.id, state: 0 },
      data: { state: 1, readAt: new Date() },
    })
    return NextResponse.json({ ok: true })
  } catch (err) {
    return errorResponse(err)
  }
}
