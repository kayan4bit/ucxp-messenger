// ─────────────────────────────────────────────────────────────
// Instant revocation of a member's realtime access.
//
// The relay keeps per-socket conversation rooms. Leaving a room is the only
// thing that stops delivery, and the relay can only learn about a removal
// either by re-verifying membership (bounded by its TTL) or by being told.
// This tells it, immediately, over the relay's private control port.
//
// Fail-soft by design: if the relay is down or the control plane is disabled
// the membership write already succeeded, and the relay's TTL closes the gap.
// ─────────────────────────────────────────────────────────────
import { resolveSyncToken } from '@/lib/sync-token'

const CONTROL_URL =
  process.env.UCXP_REALTIME_CONTROL_URL ??
  `http://127.0.0.1:${process.env.UCXP_REALTIME_CONTROL_PORT ?? '3006'}`

// THE SAME resolver the relay uses (env → .env → db/sync/sync-token) — the
// app used to read only env, so hosts that carry the durable token file but
// no env var silently ran with the revoke control DISABLED (observed in the
// revocation battery: a removed member kept the room until the relay TTL).
const REVOKE_TOKEN = process.env.UCXP_REVOKE_TOKEN || resolveSyncToken()

// OPERATOR VISIBILITY (relay-revoke regression finding 2026-12-27): when the
// control plane is disabled the membership write still succeeds and the relay
// TTL eventually closes the gap — but the operator saw NOTHING about the gap.
// Warn once per process so a missing db/sync/sync-token is diagnosable from
// the logs instead of surfacing as "removed member kept receiving".
let warnedNoToken = false
export function revokeControlEnabled(): boolean {
  return !!REVOKE_TOKEN
}
if (!REVOKE_TOKEN && !warnedNoToken) {
  warnedNoToken = true
  console.warn(
    '[REALTIME-REVOKE] control plane DISABLED — no UCXP_SYNC_TOKEN (env/.env/db/sync/sync-token). Removed members keep relay rooms until the relay TTL. Create db/sync/sync-token and restart.',
  )
}

export async function revokeRealtimeMembership(
  userId: string,
  conversationId: string,
): Promise<boolean> {
  if (!REVOKE_TOKEN) return false
  try {
    const res = await fetch(`${CONTROL_URL}/revoke`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-erkama-revoke-token': REVOKE_TOKEN,
      },
      body: JSON.stringify({ userId, conversationId }),
      signal: AbortSignal.timeout(1500),
    })
    return res.ok
  } catch {
    return false
  }
}
