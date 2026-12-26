// ─────────────────────────────────────────────────────────────
// POST /api/team/conversations/[id]/typing
//
// Fire-and-forget "I am typing" beacon. The team module deliberately has
// no websocket, so presence is a timestamp the pollers read: the member's
// client POSTs at most once per 2.5s while composing (client-side
// throttle), and the messages GET reports every beacon younger than 5s,
// excluding the caller. Nothing is persisted — the map lives in process
// memory only, capped per conversation so memory stays bounded.
// ─────────────────────────────────────────────────────────────
import { NextRequest, NextResponse } from 'next/server'
import { HttpError, assertBoundedBody, assertSameOrigin, checkRate, errorResponse } from '@/lib/auth'
import { assertConversationMembership, requireTeamMember } from '@/lib/teams'

// Hard cap on remembered typers per conversation — bounds memory even if a
// hostile member forges unique member ids. The oldest beacon is evicted.
const MAX_TYPERS = 200

// conversationId → (memberId → last beacon ts). Cached on globalThis so a
// dev-server module reload keeps live indicators instead of wiping the map.
const typingStore = ((globalThis as { __teamTyping?: Map<string, Map<string, number>> }).__teamTyping ??=
  new Map<string, Map<string, number>>())

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    assertSameOrigin(req)
    const { member, team } = await requireTeamMember(req)
    const { id } = await params
    await assertConversationMembership(id, member.id, team.id)
    if (!checkRate(`team-typing:${member.id}`, 60, 60_000)) throw new HttpError(429, 'RATE LIMITED')
    assertBoundedBody(req, 512)

    const now = Date.now()
    let typers = typingStore.get(id)
    if (!typers) {
      typers = new Map()
      typingStore.set(id, typers)
    }
    typers.set(member.id, now)
    while (typers.size > MAX_TYPERS) {
      // Evict the oldest beacon (smallest ts). A Map iterates in insertion
      // order, so the minimum has to be scanned for explicitly.
      let oldestMemberId: string | null = null
      let oldestTs = Number.POSITIVE_INFINITY
      for (const [memberId, ts] of typers) {
        if (ts < oldestTs) {
          oldestTs = ts
          oldestMemberId = memberId
        }
      }
      if (!oldestMemberId) break
      typers.delete(oldestMemberId)
    }

    return NextResponse.json({ ok: true })
  } catch (err) {
    return errorResponse(err)
  }
}
