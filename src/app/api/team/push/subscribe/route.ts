// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — POST /api/team/push/subscribe
// Registers (or removes) this browser's Web Push subscription for the
// authenticated TEAM member (cookie/bearer team session — no consumer
// User row). Mirrors the personal /api/push/subscribe route exactly:
//   • team session auth required (requireTeamMember)
//   • same-origin enforced (mutating POST)
//   • strict input validation — endpoint must be https, keys b64url
//   • ≤ 8 devices per team member (oldest evicted)
//   • rate limited per member
//   • W-5 endpoint-stealing guard scoped to team members: an endpoint
//     owned by a DIFFERENT member must never be silently re-registered
//   • coarse device class at rest (never the raw UA string)
//
// Body shapes:
//   {endpoint, keys:{p256dh,auth}} → subscribe (upsert)
//   {endpoint} (no keys)          → remove (SW pushsubscriptionchange /
//                                     signout housekeeping)
// ─────────────────────────────────────────────────────────────
import { NextRequest, NextResponse } from 'next/server'
import {
  HttpError,
  errorResponse,
  assertSameOrigin,
  checkRate,
  assertBoundedBody,
  coarseDeviceClass,
} from '@/lib/auth'
import { db } from '@/lib/db'
import { requireTeamMember } from '@/lib/teams'

const MAX_P256DH = 256
const MAX_AUTH = 128
const MAX_ENDPOINT = 1024
const MAX_DEVICES = 8

const B64URL_RE = /^[A-Za-z0-9\-_]+={0,2}$/

interface SubscribeBody {
  endpoint?: unknown
  keys?: { p256dh?: unknown; auth?: unknown }
}

export async function POST(req: NextRequest) {
  try {
    assertSameOrigin(req)
    const { member } = await requireTeamMember(req)
    if (!checkRate(`teampushsub:${member.id}`, 20, 60_000)) throw new HttpError(429, 'RATE LIMITED')

    assertBoundedBody(req, 16_384)
    const body = (await req.json().catch(() => null)) as SubscribeBody | null
    if (!body || typeof body !== 'object') throw new HttpError(400, 'INVALID BODY')

    // ACTION: remove (SW pushsubscriptionchange / signout housekeeping)
    if (body.endpoint && body.keys === undefined) {
      if (typeof body.endpoint !== 'string' || body.endpoint.length > MAX_ENDPOINT) {
        throw new HttpError(400, 'INVALID ENDPOINT')
      }
      await db.teamPushSubscription.deleteMany({
        where: { teamMemberId: member.id, endpoint: body.endpoint },
      })
      return NextResponse.json({ ok: true })
    }

    // ACTION: subscribe
    const endpoint = body.endpoint
    const p256dh = body.keys?.p256dh
    const auth = body.keys?.auth
    if (typeof endpoint !== 'string' || endpoint.length === 0 || endpoint.length > MAX_ENDPOINT) {
      throw new HttpError(400, 'INVALID ENDPOINT')
    }
    let parsed: URL
    try {
      parsed = new URL(endpoint)
    } catch {
      throw new HttpError(400, 'INVALID ENDPOINT')
    }
    if (parsed.protocol !== 'https:') throw new HttpError(400, 'ENDPOINT MUST BE HTTPS')
    if (typeof p256dh !== 'string' || p256dh.length === 0 || p256dh.length > MAX_P256DH || !B64URL_RE.test(p256dh)) {
      throw new HttpError(400, 'INVALID P256DH KEY')
    }
    if (typeof auth !== 'string' || auth.length === 0 || auth.length > MAX_AUTH || !B64URL_RE.test(auth)) {
      throw new HttpError(400, 'INVALID AUTH SECRET')
    }

    // Coarse device class at rest — not the raw UA string.
    const userAgent = coarseDeviceClass(req.headers.get('user-agent'))

    // SECURITY (audit W-5, team-scoped): an endpoint is a globally-unique
    // device handle. Re-subscribing an endpoint owned by ANOTHER member
    // must not silently steal the row (silence attack on the victim's
    // device). Only the legitimate owner may refresh it.
    const existing = await db.teamPushSubscription.findUnique({ where: { endpoint } })
    if (existing && existing.teamMemberId !== member.id) {
      throw new HttpError(409, 'ENDPOINT REGISTERED TO ANOTHER MEMBER')
    }

    await db.teamPushSubscription.upsert({
      where: { endpoint },
      update: { teamMemberId: member.id, p256dh, auth, userAgent },
      create: { teamMemberId: member.id, endpoint, p256dh, auth, userAgent },
    })

    // Device cap: keep the NEWEST MAX_DEVICES subscriptions for this member.
    const all = await db.teamPushSubscription.findMany({
      where: { teamMemberId: member.id },
      orderBy: { createdAt: 'desc' },
      select: { id: true },
    })
    if (all.length > MAX_DEVICES) {
      const stale = all.slice(MAX_DEVICES).map((r) => r.id)
      await db.teamPushSubscription.deleteMany({ where: { id: { in: stale } } })
    }

    return NextResponse.json({ ok: true })
  } catch (err) {
    return errorResponse(err)
  }
}
