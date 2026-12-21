import { NextRequest, NextResponse } from 'next/server'
import { assertBoundedBody, checkRate, errorResponse, HttpError } from '@/lib/auth'
// ─────────────────────────────────────────────────────────────
// INTERNAL presence receiver (relay → app push).
//
// The realtime relay (mini-services/erkama-realtime :3005) tracks
// authenticated sockets and cannot serve plain HTTP (engine.io owns
// the port with path '/'), so it PUSHES the online-user count here
// on every presence change + a 30s heartbeat.
//
// Server-to-server only: gated by the UCXP_SYNC_TOKEN env secret (strong
// random token — the old committed default is retired; see audit C-1).
// Compare is timing-safe. Never exposes user ids — just a count, so the
// public /api/stats can render the live user counter without leaking any
// identity.
// ─────────────────────────────────────────────────────────────

import { timingSafeEqual } from 'crypto'
import { resolveSyncToken } from '@/lib/sync-token'

const SYNC_TOKEN = resolveSyncToken()

function tokenOk(supplied: string): boolean {
  if (!SYNC_TOKEN || !supplied) return false
  const a = Buffer.from(supplied, 'utf8')
  const b = Buffer.from(SYNC_TOKEN, 'utf8')
  return a.length === b.length && timingSafeEqual(a, b)
}

// Module-global cache (survives route module reloads within the server).
const g = globalThis as unknown as { ucxOnlineCount?: number; ucxOnlineAt?: number }

export async function POST(req: NextRequest) {
  try {
    const supplied = req.headers.get('x-ucxp-sync-token') ?? ''
    if (!tokenOk(supplied)) throw new HttpError(401, 'SYNC TOKEN REQUIRED')
    if (!checkRate('internal-presence', 240, 60 * 1000)) {
      throw new HttpError(429, 'RATE LIMITED')
    }
    // the relay pushes { online: number } — bound the parse even though the
    // route is token-gated (uniform with every body-reading route).
    assertBoundedBody(req, 4_096)
    const body = (await req.json().catch(() => null)) as { online?: number } | null
    const online = typeof body?.online === 'number' && Number.isFinite(body.online)
      ? Math.max(0, Math.min(1_000_000, Math.floor(body.online)))
      : 0
    g.ucxOnlineCount = online
    g.ucxOnlineAt = Date.now()
    return NextResponse.json({ ok: true, online })
  } catch (err) {
    return errorResponse(err)
  }
}
