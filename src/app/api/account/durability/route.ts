import { NextRequest, NextResponse } from 'next/server'
import { requireUser, errorResponse, HttpError, checkRate, assertBoundedBody } from '@/lib/auth'
import { timingSafeEqual } from 'crypto'
import { resolveSyncToken } from '@/lib/sync-token'
import {
  durabilityStatus,
  signalAccount,
  verifyChain,
  durabilitySelfTest,
  reconcileAccounts,
} from '@/lib/account-durability'

// Operator token (audit M-6): selftest + reconcile mutate the WHOLE cluster
// (create/purge test accounts, rewrite snapshots, tombstone enforcement) —
// they must never be callable by ordinary users. Same secret as the sync
// pipeline; resolved from env, timing-safe, no committed default.
const OPS_TOKEN = resolveSyncToken()
function opsOk(req: NextRequest): boolean {
  const supplied = req.headers.get('x-ucxp-sync-token') ?? ''
  if (!OPS_TOKEN || !supplied) return false
  const a = Buffer.from(supplied)
  const b = Buffer.from(OPS_TOKEN)
  return a.length === b.length && timingSafeEqual(a, b)
}

// ── GET /api/account/durability — live durability status ─────
export async function GET(req: NextRequest) {
  try {
    const me = await requireUser(req)
    // Per-user bucket (audit M-9): a shared global bucket let one user's
    // polling 429 the durability panel for everyone.
    if (!checkRate(`durability-status:${me.id}`, 60, 60 * 1000)) {
      throw new HttpError(429, 'RATE LIMITED')
    }
    const status = await durabilityStatus(me)
    return NextResponse.json(status)
  } catch (err) {
    return errorResponse(err)
  }
}

// ── POST /api/account/durability — sync | verify | selftest | reconcile ──
export async function POST(req: NextRequest) {
  try {
    const me = await requireUser(req)
    assertBoundedBody(req, 4096)
    const body = (await req.json().catch(() => ({}))) as { action?: string }
    const action = typeof body.action === 'string' ? body.action : ''

    if (action === 'sync') {
      // Force-fires the durability signal now (ledger + disk mirror).
      // Rate-limited (audit M-2): force SYNC appends a full snapshot to the
      // append-only ledger — 6/hour is far above the legit panel cadence.
      if (!checkRate(`durability-sync:${me.id}`, 6, 60 * 60_000)) {
        throw new HttpError(429, 'RATE LIMITED')
      }
      await signalAccount(me, 'SYNC', { force: true })
      return NextResponse.json(await durabilityStatus(me))
    }
    if (action === 'verify') {
      // SECURITY (audit 6-a #21): verify runs a full per-user O(n) crypto
      // chain walk — unthrottled it was a CPU amplification loop. Shares the
      // sync budget (verify + sync both walk the same per-user ledger).
      if (!checkRate(`durability-sync:${me.id}`, 6, 60 * 60_000)) {
        throw new HttpError(429, 'RATE LIMITED')
      }
      const chain = await verifyChain(me.id)
      return NextResponse.json({ ...(await durabilityStatus(me)), chain: chain })
    }
    if (action === 'selftest') {
      // OPERATOR ONLY (audit M-6).
      if (!opsOk(req)) throw new HttpError(403, 'OPERATOR TOKEN REQUIRED')
      // Proves the full pipeline live (snapshot→signal→wipe→restore→equality→purge).
      // Creates exactly ONE isTest artifact and deletes it within the call.
      const result = await durabilitySelfTest()
      return NextResponse.json({ ...(await durabilityStatus(me)), selfTest: result })
    }
    if (action === 'reconcile') {
      // OPERATOR ONLY (audit M-6) — any user could otherwise spam a
      // cluster-wide self-heal pass (global DB churn / DoS).
      if (!opsOk(req)) throw new HttpError(403, 'OPERATOR TOKEN REQUIRED')
      // Runs the full self-healing boot pass on demand: ledger replay,
      // disk-tier restore, AND tombstone enforcement (deleted accounts
      // found as live rows / stale tier files are purged again).
      const report = await reconcileAccounts()
      return NextResponse.json({ ...(await durabilityStatus(me)), reconcile: report })
    }
    throw new HttpError(400, 'UNKNOWN ACTION (sync | verify | selftest | reconcile)')
  } catch (err) {
    return errorResponse(err)
  }
}
