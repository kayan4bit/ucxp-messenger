// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — POST /api/push/subscribe | /api/push/unsubscribe
// Registers (or removes) this browser's Web Push subscription for
// the authenticated user. SECURITY:
//   • session auth required (bearer token)
//   • same-origin enforced (mutating POST)
//   • strict input validation — endpoint must be https, keys b64url
//   • ≤ 8 devices per user (oldest evicted) so the table can't balloon
//   • rate limited per user
// ─────────────────────────────────────────────────────────────
import { NextRequest, NextResponse } from 'next/server'
import { requireUser, HttpError, errorResponse, assertSameOrigin, checkRate, assertBoundedBody, coarseDeviceClass } from '@/lib/auth'
import { db } from '@/lib/db'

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
    const me = await requireUser(req)
    if (!checkRate(`pushsub:${me.id}`, 20, 60_000)) throw new HttpError(429, 'RATE LIMITED')

    assertBoundedBody(req, 16_384)
    const body = (await req.json().catch(() => null)) as SubscribeBody | null
    if (!body || typeof body !== 'object') throw new HttpError(400, 'INVALID BODY')

    // ACTION: remove (SW pushsubscriptionchange / logout housekeeping)
    if (body.endpoint && body.keys === undefined) {
      if (typeof body.endpoint !== 'string' || body.endpoint.length > MAX_ENDPOINT) {
        throw new HttpError(400, 'INVALID ENDPOINT')
      }
      await db.pushSubscription.deleteMany({ where: { userId: me.id, endpoint: body.endpoint } })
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

    // AUDIT C5-M3: coarse device class at rest — not the raw UA string.
    const userAgent = coarseDeviceClass(req.headers.get('user-agent'))

    // SECURITY (audit W-5): an endpoint is a globally-unique device handle.
    // Re-subscribing an endpoint owned by ANOTHER user must not silently
    // steal the row (silence attack on the victim's device). Only the
    // legitimate owner may refresh it.
    const existing = await db.pushSubscription.findUnique({ where: { endpoint } })
    if (existing && existing.userId !== me.id) {
      throw new HttpError(409, 'ENDPOINT REGISTERED TO ANOTHER ACCOUNT')
    }

    await db.pushSubscription.upsert({
      where: { endpoint },
      update: { userId: me.id, p256dh, auth, userAgent },
      create: { userId: me.id, endpoint, p256dh, auth, userAgent },
    })

    // Device cap: keep the NEWEST MAX_DEVICES subscriptions for this user.
    const all = await db.pushSubscription.findMany({
      where: { userId: me.id },
      orderBy: { createdAt: 'desc' },
      select: { id: true },
    })
    if (all.length > MAX_DEVICES) {
      const stale = all.slice(MAX_DEVICES).map((r) => r.id)
      await db.pushSubscription.deleteMany({ where: { id: { in: stale } } })
    }

    return NextResponse.json({ ok: true })
  } catch (err) {
    return errorResponse(err)
  }
}
