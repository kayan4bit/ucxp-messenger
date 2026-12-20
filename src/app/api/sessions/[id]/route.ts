import { NextRequest, NextResponse } from 'next/server'
import { HttpError, requireUser, errorResponse } from '@/lib/auth'
import { db } from '@/lib/db'

// ── DELETE /api/sessions/[id] — revoke one of my sessions ─────
export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const me = await requireUser(req)
    const { id } = await params

    const session = await db.session.findUnique({ where: { id } })
    if (!session || session.userId !== me.id) throw new HttpError(404, 'SESSION NOT FOUND')

    await db.session.delete({ where: { id } })
    return NextResponse.json({ ok: true })
  } catch (err) {
    return errorResponse(err)
  }
}
