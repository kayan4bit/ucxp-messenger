import { NextRequest, NextResponse } from 'next/server'
import { requireUser, logSecurityEvent, toPublicUser, assertBoundedBody, errorResponse, HttpError } from '@/lib/auth'
import { db } from '@/lib/db'
import type { BlockedUserDto } from '@/lib/privacy/contracts'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  try {
    const me = await requireUser(req)
    const rows = await db.blockRecord.findMany({
      where: { blockerId: me.id },
      include: { blocked: true },
      orderBy: { createdAt: 'desc' },
    })
    const out: BlockedUserDto[] = rows.map((r) => ({
      id: r.id,
      userId: r.blockedId,
      username: r.blocked.username,
      displayName: r.blocked.displayName,
      createdAt: r.createdAt.toISOString(),
    }))
    return NextResponse.json({ blocks: out })
  } catch (err) {
    // BUGFIX (audit): blanket 401 hid real DB errors; use the shared
    // errorResponse so the true status is reported.
    return errorResponse(err)
  }
}

export async function POST(req: NextRequest) {
  try {
    const me = await requireUser(req)
    // block payloads are an id + a 200-char note; bound the parse.
    assertBoundedBody(req, 8_192)
    const body = (await req.json().catch(() => null)) as { userId?: string; note?: string } | null
    if (!body) throw new HttpError(400, 'INVALID BODY')
    const target = body.userId
    if (!target || typeof target !== 'string') {
      return NextResponse.json({ error: 'USER_ID_REQUIRED' }, { status: 400 })
    }
    if (target === me.id) {
      return NextResponse.json({ error: 'CANNOT_BLOCK_SELF' }, { status: 400 })
    }
    const exists = await db.user.findUnique({ where: { id: target }, select: { id: true } })
    if (!exists) return NextResponse.json({ error: 'NOT_FOUND' }, { status: 404 })
    const note = typeof body.note === 'string' ? body.note.slice(0, 200) : null
    await db.blockRecord.upsert({
      where: { blockerId_blockedId: { blockerId: me.id, blockedId: target } },
      create: { blockerId: me.id, blockedId: target, note },
      update: { note },
    })
    logSecurityEvent(me.id, 'USER_BLOCKED', target)
    return NextResponse.json({ ok: true })
  } catch (err) {
    // BUGFIX (audit): blanket 401 hid real DB errors.
    return errorResponse(err)
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const me = await requireUser(req)
    const target = req.nextUrl.searchParams.get('userId')
    if (!target) return NextResponse.json({ error: 'USER_ID_REQUIRED' }, { status: 400 })
    await db.blockRecord.deleteMany({ where: { blockerId: me.id, blockedId: target } })
    logSecurityEvent(me.id, 'USER_UNBLOCKED', target)
    return NextResponse.json({ ok: true })
  } catch (err) {
    // BUGFIX (audit): blanket 401 hid real DB errors.
    return errorResponse(err)
  }
}
