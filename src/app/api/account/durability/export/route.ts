import { NextRequest, NextResponse } from 'next/server'
import { requireUser, errorResponse, verifyPassword, assertBoundedBody, HttpError } from '@/lib/auth'
import { durabilityStatus, buildSnapshot } from '@/lib/account-durability'

// ── POST /api/account/durability/export ──────────────────────
// Returns the caller's OWN recovery file (.ucxpaccount): the same
// hash-digested snapshot the server mirrors to db/accounts/. If the
// entire database AND its ledger are ever lost, dropping this file
// into db/accounts/ resurrects the account on the next boot reconcile.
//
// The file carries the account's scrypt hash — that is what makes a
// password-intact restore possible — so it must not be reachable from a
// session alone: a stolen session would otherwise hand out material for
// offline cracking and password reuse elsewhere. Re-authenticate with the
// password, exactly like account deletion. GET is refused so the
// credential cannot be pulled by a URL that ends up in a log or a browser
// history entry.
export async function GET() {
  return NextResponse.json(
    { error: 'USE POST WITH {"password"} — THIS FILE CONTAINS A PASSWORD HASH' },
    { status: 405, headers: { Allow: 'POST', 'Cache-Control': 'no-store' } },
  )
}

export async function POST(req: NextRequest) {
  try {
    const me = await requireUser(req)
    assertBoundedBody(req, 8_192)
    const body = (await req.json().catch(() => null)) as { password?: string } | null
    const password = typeof body?.password === 'string' ? body.password : ''
    if (!password || password.length > 1024) {
      throw new HttpError(400, 'PASSWORD REQUIRED TO EXPORT CREDENTIAL MATERIAL')
    }
    if (!verifyPassword(password, me.passwordHash)) throw new HttpError(401, 'WRONG PASSWORD')
    await durabilityStatus(me)
    const snap = buildSnapshot(me)
    const handle = me.username ?? me.id
    return new NextResponse(JSON.stringify(snap, null, 2), {
      headers: {
        'Content-Type': 'application/json',
        'Content-Disposition': `attachment; filename="ucxp-${handle}.account.json"`,
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    })
  } catch (err) {
    return errorResponse(err)
  }
}

