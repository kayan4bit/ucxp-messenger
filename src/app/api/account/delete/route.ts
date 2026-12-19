// POST /api/account/delete — wipes the account; FK cascades remove
// sessions, devices, prekeys, envelopes, sent messages, memberships,
// notification events and asset rows.
import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { errorResponse, requireUser } from '@/lib/server/auth'

export async function POST(req: NextRequest) {
  try {
    const me = await requireUser(req)
    await db.user.delete({ where: { id: me.id } })
    return NextResponse.json({ ok: true })
  } catch (err) {
    return errorResponse(err)
  }
}
