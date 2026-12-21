// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — REMOTE VAULT RELAY (app → operator machine)
//
// The live host is diskless: disk snapshots under db/ (and the
// external vault dir) die with the container. This module adds the
// remote hop: every account signal (REGISTER / SYNC / DELETED) is
// relayed to an operator-run receiver — UCXP_REMOTE_VAULT_URL — so
// registrations survive a rebuild even before/without Supabase,
// and can be replayed into Supabase from that machine later.
//
// Security posture:
//   • The snapshot is SEALED with the at-rest key (sealAtRest) before
//     it leaves the app — the relay machine stores ciphertext only and
//     can never read password hashes or vault blobs.
//   • Transport is authenticated with the same sync token the other
//     internal surfaces use (x-ucxp-sync-token, timing-safe compare).
//   • Fire-and-forget: a relay outage must never break or slow down
//     registration — failures are logged, never thrown.
//   • DELETED tombstones relay WITHOUT any payload, so a deleted
//     account is erased on the operator machine too (GDPR Art. 17,
//     same policy as removeDiskSnapshot).
// ─────────────────────────────────────────────────────────────
import { sealAtRest } from '@/lib/at-rest'
import type { AccountSnapshot, LedgerKind } from '@/lib/account-durability'

export interface RemoteVaultPayload {
  kind: LedgerKind
  /** sealAtRest(JSON.stringify(snapshot)) — ciphertext only. */
  sealedSnapshot?: string
  userId?: string
  username?: string | null
  deletedAt?: string
}

function relayConfig(): { url: string; token: string } | null {
  const url = process.env.UCXP_REMOTE_VAULT_URL
  if (!url) return null
  const token = process.env.UCXP_REMOTE_VAULT_TOKEN || process.env.UCXP_SYNC_TOKEN || ''
  if (!token) {
    console.warn('[REMOTE-VAULT] UCXP_REMOTE_VAULT_URL set without a token — relay disabled')
    return null
  }
  return { url, token }
}

/** Push one account signal to the operator relay. Never throws. */
export function relaySnapshotToRemoteVault(payload: RemoteVaultPayload): void {
  const cfg = relayConfig()
  if (!cfg) return
  try {
    const body = JSON.stringify({ ...payload, sentAt: new Date().toISOString() })
    void fetch(cfg.url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-ucxp-sync-token': cfg.token,
      },
      body,
      signal: AbortSignal.timeout(8000),
    })
      .then((res) => {
        if (!res.ok) {
          console.warn(`[REMOTE-VAULT] relay responded ${res.status} for ${payload.kind}`)
        }
      })
      .catch((err: unknown) => {
        console.warn(
          `[REMOTE-VAULT] relay failed for ${payload.kind}: ${err instanceof Error ? err.message : String(err)}`,
        )
      })
  } catch (err) {
    console.warn(
      `[REMOTE-VAULT] relay enqueue failed: ${err instanceof Error ? err.message : String(err)}`,
    )
  }
}

/** Convenience wrapper: build + seal + relay in one call. */
export function relayAccountSignal(
  kind: LedgerKind,
  snapshot: AccountSnapshot | null,
  userId: string,
  username: string | null,
): void {
  relaySnapshotToRemoteVault({
    kind,
    sealedSnapshot: snapshot ? sealAtRest(JSON.stringify(snapshot)) : undefined,
    userId,
    username,
    deletedAt: kind === 'DELETED' ? new Date().toISOString() : undefined,
  })
}
