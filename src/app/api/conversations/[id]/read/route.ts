// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — POST /api/conversations/[id]/read
// Marks the conversation as read for the authenticated member.
// ─────────────────────────────────────────────────────────────
import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { requireUser, HttpError, errorResponse } from '@/lib/auth'

async function assertMember(conversationId: string, userId: string): Promise<void> {
  const member = await db.conversationMember.findUnique({
    where: { conversationId_userId: { conversationId, userId } },
    select: { id: true },
  })
  if (!member) throw new HttpError(404, 'CONVERSATION NOT FOUND')
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const me = await requireUser(req)
    const { id } = await params

    await assertMember(id, me.id)

    const now = new Date()
    const member = await db.conversationMember.upsert({
      where: { conversationId_userId: { conversationId: id, userId: me.id } },
      create: { conversationId: id, userId: me.id, lastReadAt: now },
      update: { lastReadAt: now },
    })

    return NextResponse.json({ lastReadAt: member.lastReadAt.toISOString() })
  } catch (err) {
    return errorResponse(err)
  }
}
