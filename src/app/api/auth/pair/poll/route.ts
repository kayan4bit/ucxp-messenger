// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — GET /api/auth/pair/poll?code=… (UCXP-LINK-v1)
// The JOINING device polls while its QR waits for approval. On
// APPROVED the response carries the session token + the ECIES-wrapped
// vault payload (opaque to this server) and attaches the httpOnly
// session cookie — one round trip completes the sign-in.
//
// AUDIT C6-F5: the consume is now ATOMIC — a compare-and-set
// updateMany({status: 'APPROVED'} → 'CONSUMED') means exactly ONE
// concurrent poll can ever win; the loser sees PENDING/EXPIRED.
// AUDIT C6-F1: the joining device's session is created HERE, inside
// the winning consume — the raw session token never rests in the
// database (the old deliver-time createSession stored it at rest).
// Rate-limited per IP (unauthenticated endpoint, code is the only
// credential — 2-minute window bounds brute force).
// ─────────────────────────────────────────────────────────────
import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import {
  attachSessionCookie,
  createSession,
  checkRate,
  rateKeyFromRequest,
  toPublicUser,
  toSettings,
  logSecurityEvent,
} from '@/lib/auth'
import { pushSecurityAlert } from '@/lib/push'

interface WrappedVault {
  ephPub: { kty: string; crv: string; x?: string; y?: string }
  iv: string
  ct: string
}

export async function GET(req: NextRequest) {
  try {
    // AUDIT C6-F5: the old endpoint had NO rate limit — 8-char codes are
    // the sole credential, so wall the guessing surface off per IP.
    if (!checkRate(`pair-poll:${rateKeyFromRequest(req)}`, 120, 60_000)) {
      return NextResponse.json({ status: 'EXPIRED' }, { status: 429 })
    }

    const raw = (req.nextUrl.searchParams.get('code') ?? '').trim().toUpperCase()
    if (!/^[A-Z2-9]{8}$/.test(raw)) {
      return NextResponse.json({ status: 'EXPIRED' })
    }
    const row = await db.pairingCode.findUnique({ where: { code: raw } })
    if (!row) return NextResponse.json({ status: 'EXPIRED' })

    if (row.expiresAt.getTime() <= Date.now() || row.status === 'EXPIRED' || row.status === 'CONSUMED') {
      return NextResponse.json({ status: 'EXPIRED' })
    }
    if (row.status === 'PENDING' || !row.wrappedVault) {
      return NextResponse.json({ status: 'PENDING', expiresAt: row.expiresAt.toISOString() })
    }

    // APPROVED → hand over session + wrapped vault ONCE, then consume.
    const user = await db.user.findUnique({ where: { id: row.userId ?? '' } })
    if (!user || user.status === 'BANNED') return NextResponse.json({ status: 'EXPIRED' })
    const wrapped = JSON.parse(row.wrappedVault) as WrappedVault

    // ATOMIC single-use consume (C6-F5): only the poll whose update
    // matches status 'APPROVED' proceeds — concurrent polls cannot both
    // receive the token.
    const claimed = await db.pairingCode.updateMany({
      where: { id: row.id, status: 'APPROVED' },
      data: { status: 'CONSUMED', consumedAt: new Date(), sessionToken: null },
    })
    if (claimed.count !== 1) {
      return NextResponse.json({ status: 'EXPIRED' })
    }

    // Session minted at consume time (C6-F1) — 30-day (remember-me).
    // BUGFIX (audit): new-device detection was entirely absent on device
    // linking — a QR link is a brand-new device by definition, so it must
    // fire the same LOGIN_NEW_DEVICE alert + push the user gets on every
    // other first-time sign-in path. Lookup runs BEFORE createSession so
    // the just-inserted row cannot mask it.
    if (row.deviceToken) {
      const prior = await db.session.findFirst({
        where: { userId: user.id, deviceToken: row.deviceToken },
        select: { id: true },
      })
      if (!prior) {
        logSecurityEvent(user.id, 'LOGIN_NEW_DEVICE', 'device-link (QR pairing)')
        void pushSecurityAlert({
          userId: user.id,
          reason: 'new-device',
          title: 'UCXP · new device linked',
          body: 'A new device was linked to your account via QR pairing. If this was not you, revoke sessions now.',
        })
      }
    }
    const session = await createSession(user.id, true, null, row.deviceToken)

    const res = NextResponse.json({
      status: 'APPROVED',
      sessionToken: session.token,
      user: { ...toPublicUser(user), settings: toSettings(user) },
      wrapped,
    })
    // AUDIT C6-L1: this GET response carries a live 30-day credential — it
    // must never be cacheable by any intermediary.
    res.headers.set('Cache-Control', 'no-store')
    return attachSessionCookie(res, session.token, true, req)
  } catch {
    return NextResponse.json({ status: 'EXPIRED' })
  }
}
