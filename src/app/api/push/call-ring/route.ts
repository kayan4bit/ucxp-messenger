// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — POST /api/push/call-ring
// The caller's client calls this right after the realtime socket
// invite, so members whose browser is LOCKED or CLOSED still get a
// REAL system popup for the whole ring window. SECURITY:
//   • session auth + same-origin
//   • caller must be a member of the conversation (membership check)
//   • payload fields validated + length-capped
//   • rate limited (calls are rare; abuse is noise)
// The push payload carries metadata only — never media, never SDP.
// ─────────────────────────────────────────────────────────────
import { NextRequest, NextResponse } from 'next/server'
import { requireUser, HttpError, errorResponse, assertSameOrigin, checkRate, assertBoundedBody } from '@/lib/auth'
import { db } from '@/lib/db'
import { pushIncomingCall } from '@/lib/push'
import { isBlockedPair, getOrCreatePrivacy, audienceAllows } from '@/lib/privacy-server'

const MAX_ID = 128

export async function POST(req: NextRequest) {
  try {
    assertSameOrigin(req)
    const me = await requireUser(req)
    if (!checkRate(`callring:${me.id}`, 12, 60_000)) throw new HttpError(429, 'RATE LIMITED')

    assertBoundedBody(req, 16_384)
    const body = (await req.json().catch(() => null)) as {
      conversationId?: unknown
      callId?: unknown
      callKind?: unknown
      ringSeconds?: unknown
    } | null
    if (!body || typeof body !== 'object') throw new HttpError(400, 'INVALID BODY')

    const conversationId = body.conversationId
    const callId = body.callId
    const callKind = body.callKind
    if (typeof conversationId !== 'string' || conversationId.length === 0 || conversationId.length > MAX_ID) {
      throw new HttpError(400, 'INVALID conversationId')
    }
    if (typeof callId !== 'string' || callId.length === 0 || callId.length > MAX_ID) {
      throw new HttpError(400, 'INVALID callId')
    }
    if (callKind !== 'audio' && callKind !== 'video') throw new HttpError(400, 'INVALID callKind')
    const ringSeconds =
      typeof body.ringSeconds === 'number' && Number.isFinite(body.ringSeconds) && body.ringSeconds > 0
        ? Math.floor(body.ringSeconds)
        : undefined

    // MEMBERSHIP — the caller must be in the conversation (server-side
    // truth, not the client's claim). Also gives us the member list.
    const membership = await db.conversationMember.findUnique({
      where: { conversationId_userId: { conversationId, userId: me.id } },
      select: { id: true },
    })
    if (!membership) throw new HttpError(404, 'CONVERSATION NOT FOUND')

    // ── PRIVACY: whoCanCall gate + hard blocks, per target ──
    const memberRows = await db.conversationMember.findMany({
      where: { conversationId, NOT: { userId: me.id } },
      select: { userId: true },
    })
    const allowedTargets: string[] = []
    for (const m of memberRows) {
      if (await isBlockedPair(me.id, m.userId)) continue
      const privacy = await getOrCreatePrivacy(m.userId)
      if (!(await audienceAllows(privacy.whoCanCall, me.id, m.userId))) continue
      allowedTargets.push(m.userId)
    }
    if (allowedTargets.length === 0) {
      throw new HttpError(403, 'NO ENTITLED CALL RECIPIENTS (BLOCKED OR CALLS RESTRICTED)')
    }

    await pushIncomingCall({
      conversationId,
      senderId: me.id,
      senderName: me.displayName,
      callId,
      callKind,
      ringSeconds,
      allowedTargets,
    })

    return NextResponse.json({ ok: true })
  } catch (err) {
    return errorResponse(err)
  }
}
