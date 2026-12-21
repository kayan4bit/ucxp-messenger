// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — /api/internal/vault-sync (relay → app ingest)
//
// Server-to-server only, gated by UCXP_SYNC_TOKEN (timing-safe
// compare, same as /api/internal/presence). This is the REPLAY
// TARGET for the operator-run remote vault relay: an operator
// machine that collected sealed account snapshots from a live host
// can push them into ANY database this app is connected to —
// including a fresh Supabase project after a rebuild.
//
// Body:
//   { kind: 'REGISTER'|'SYNC'|'RESTORED',
//     sealedSnapshot: sealAtRest(JSON.stringify(AccountSnapshot)) }
//     → openAtRest → structural validation (validSnapshot) →
//       restoreFromSnapshot (the exact boot-reconcile code path).
//   { kind: 'DELETED', userId, username? }
//     → tombstone: the User row is removed (GDPR Art. 17 parity —
//       a deleted account must not be resurrectable from the relay).
//
// The relay only ever handles SEALED ciphertext, so this endpoint is
// the only place the at-rest key opens a payload — server-side only,
// never logged, never echoed back.
// ─────────────────────────────────────────────────────────────
import { NextRequest, NextResponse } from 'next/server'
import { timingSafeEqual } from 'crypto'
import { checkRate, errorResponse, HttpError, assertBoundedBody } from '@/lib/auth'
import { resolveSyncToken } from '@/lib/sync-token'
import { openAtRest } from '@/lib/at-rest'
import { restoreFromSnapshot, validSnapshot, type AccountSnapshot } from '@/lib/account-durability'
import { db } from '@/lib/db'

const SYNC_TOKEN = resolveSyncToken()

function tokenOk(supplied: string): boolean {
  if (!SYNC_TOKEN || !supplied) return false
  const a = Buffer.from(supplied, 'utf8')
  const b = Buffer.from(SYNC_TOKEN, 'utf8')
  return a.length === b.length && timingSafeEqual(a, b)
}

interface VaultSyncBody {
  kind?: string
  sealedSnapshot?: string
  userId?: string
  username?: string | null
}

const MAX_SYNC_BODY = 1_500_000 // sealed snapshot ≈ avatar(≤400KB b64) + keys + hash

export async function POST(req: NextRequest) {
  try {
    const supplied = req.headers.get('x-ucxp-sync-token') ?? ''
    if (!tokenOk(supplied)) throw new HttpError(401, 'SYNC TOKEN REQUIRED')
    if (!checkRate('internal-vault-sync', 600, 60 * 1000)) {
      throw new HttpError(429, 'RATE LIMITED')
    }
    assertBoundedBody(req, MAX_SYNC_BODY)
    const body = (await req.json().catch(() => null)) as VaultSyncBody | null
    if (!body || typeof body !== 'object') throw new HttpError(400, 'INVALID BODY')

    if (body.kind === 'DELETED') {
      if (typeof body.userId !== 'string' || !body.userId) {
        throw new HttpError(400, 'userId REQUIRED FOR TOMBSTONE')
      }
      const existing = await db.user.findUnique({
        where: { id: body.userId },
        select: { id: true, username: true },
      })
      if (existing && (!body.username || existing.username === body.username)) {
        await db.user.delete({ where: { id: existing.id } })
        return NextResponse.json({ ok: true, removed: existing.username })
      }
      return NextResponse.json({ ok: true, removed: null })
    }

    if (typeof body.sealedSnapshot !== 'string' || !body.sealedSnapshot) {
      throw new HttpError(400, 'sealedSnapshot REQUIRED')
    }
    const plain = openAtRest(body.sealedSnapshot)
    if (!plain) throw new HttpError(400, 'UNSEAL FAILED — AT-REST KEY MISMATCH?')
    let snap: AccountSnapshot
    try {
      snap = JSON.parse(plain) as AccountSnapshot
    } catch {
      throw new HttpError(400, 'SEALED PAYLOAD IS NOT VALID JSON')
    }
    if (!validSnapshot(snap)) throw new HttpError(400, 'SNAPSHOT FAILED STRUCTURAL VALIDATION')
    const user = await restoreFromSnapshot(snap)
    return NextResponse.json({ ok: true, restored: user.username, id: user.id })
  } catch (err) {
    return errorResponse(err)
  }
}
