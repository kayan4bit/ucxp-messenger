// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — POST /api/team/push/call-ring
// The team caller's client calls this right after the realtime invite,
// so team members whose browser is LOCKED or CLOSED still get a REAL
// system popup for the whole ring window. Mirrors the personal
// /api/push/call-ring route's security posture exactly:
//   • team session auth + same-origin (mutating POST)
//   • caller must be a member of the conversation (server-side truth
//     via assertConversationMembership, scoped to the caller's team)
//   • payload fields validated + length-capped
//   • rate limited (calls are rare; abuse is noise)
// The push payload carries METADATA ONLY — never media, never SDP,
// never message bodies.
// ─────────────────────────────────────────────────────────────
import { NextRequest, NextResponse } from 'next/server'
import {
  HttpError,
  errorResponse,
  assertSameOrigin,
  checkRate,
  assertBoundedBody,
} from '@/lib/auth'
import { assertConversationMembership, requireTeamMember } from '@/lib/teams'
import { pushTeamIncomingCall } from '@/lib/push'

const MAX_ID = 128

export async function POST(req: NextRequest) {
  try {
    assertSameOrigin(req)
    const { member, team } = await requireTeamMember(req)
    if (!checkRate(`teamcallring:${member.id}`, 12, 60_000)) throw new HttpError(429, 'RATE LIMITED')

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
    // truth, not the client's claim), scoped to the caller's own team.
    await assertConversationMembership(conversationId, member.id, team.id)

    // Fire the lock-screen ring to every OTHER member of the channel
    // (metadata only). Returned count = devices actually rung.
    const sent = await pushTeamIncomingCall({
      conversationId,
      senderMemberId: member.id,
      senderName: member.displayName,
      callId,
      callKind,
      ringSeconds,
    })

    return NextResponse.json({ ok: true, sent })
  } catch (err) {
    return errorResponse(err)
  }
}
