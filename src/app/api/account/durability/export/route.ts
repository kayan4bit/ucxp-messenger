import { NextRequest, NextResponse } from 'next/server'
import { requireUser, errorResponse } from '@/lib/auth'
import { durabilityStatus, buildSnapshot } from '@/lib/account-durability'

// ── GET /api/account/durability/export ───────────────────────
// Downloads the user's OWN recovery file (.ucxpaccount): the same
// hash-digested snapshot the server mirrors to db/accounts/. If the
// entire database AND its ledger are ever lost, dropping this file
// into db/accounts/ resurrects the account on the next boot reconcile
// — username, password, keys and settings all intact.
export async function GET(req: NextRequest) {
  try {
    const me = await requireUser(req)
    await durabilityStatus(me) // warms nothing, but keeps parity with status
    const snap = buildSnapshot(me)
    const handle = me.username ?? me.email.split('@')[0]
    const filename = `ucxp-${handle}.account.json`
    return new NextResponse(JSON.stringify(snap, null, 2), {
      headers: {
        'Content-Type': 'application/json',
        'Content-Disposition': `attachment; filename="${filename}"`,
        'Cache-Control': 'no-store',
      },
    })
  } catch (err) {
    return errorResponse(err)
  }
}
