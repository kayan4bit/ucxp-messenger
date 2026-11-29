// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — POST /api/owner/unban
// OWNER-ONLY moderation override (username ∈ OWNER_USERNAMES).
//
// Restores an account to ACTIVE:
//   · status ACTIVE, bannedReason/bannedAt cleared, lockdown cleared
//   · every BanRecord for the account (userId | username | email) deactivated
//   · sessions are NOT recreated — the user simply signs in again
//   · durability: forced SYNC ledger signal + disk snapshot + entity-store
//     mirror so the unban survives restarts, deploys and reconcile passes
//   · audited: SecurityEvent UNBAN_BY_OWNER
//
// The owner themselves never needs this (they are structurally unbannable —
// see ensureOwnerActive in lib/auth), but the owner CAN unban anyone else,
// e.g. @kay after a false-positive moderation report.
// ─────────────────────────────────────────────────────────────
import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import {
  requireUser,
  isOwnerUser,
  HttpError,
  errorResponse,
  logSecurityEvent,
  assertSameOrigin,
  checkRate,
  rateKeyFromRequest,
  assertBoundedBody,
} from '@/lib/auth'
import { signalAccount } from '@/lib/account-durability'
import { writeUserFile } from '@/lib/entity-store'

export const dynamic = 'force-dynamic'

export async function POST(req: NextRequest) {
  try {
    assertSameOrigin(req)
    const me = await requireUser(req)
    if (!isOwnerUser(me)) throw new HttpError(403, 'OWNER CONSOLE — ACCESS RESTRICTED')
    if (!checkRate(`owner-unban:${rateKeyFromRequest(req)}`, 10, 60 * 1000)) {
      throw new HttpError(429, 'TOO MANY REQUESTS')
    }

    assertBoundedBody(req, 4096)
    const body = (await req.json().catch(() => null)) as { username?: unknown } | null
    const username =
      typeof body?.username === 'string' ? body.username.trim().replace(/^@/, '').toLowerCase() : ''
    if (!/^[a-z0-9_]{3,24}$/.test(username)) throw new HttpError(400, 'INVALID username')

    const user = await db.user.findUnique({ where: { username } })
    if (!user) throw new HttpError(404, 'ACCOUNT NOT FOUND')

    const restored = await db.user.update({
      where: { id: user.id },
      data: {
        status: 'ACTIVE',
        bannedReason: null,
        bannedAt: null,
        lockedUntil: null,
        failedLoginCount: 0,
      },
    })

    const bans = await db.banRecord.updateMany({
      where: {
        active: true,
        OR: [{ userId: user.id }, { username: user.username }, { email: user.email }],
      },
      data: { active: false },
    })

    logSecurityEvent(
      user.id,
      'UNBAN_BY_OWNER',
      `restored to ACTIVE by owner console (${bans.count} ban record(s) deactivated)`,
    )

    // Durability mirrors — the unban must survive restarts/redeploys.
    await signalAccount(restored, 'SYNC', { force: true })
    await writeUserFile(restored.id).catch(() => undefined)

    return NextResponse.json({
      ok: true,
      user: { username: restored.username, displayName: restored.displayName, status: restored.status },
      banRecordsDeactivated: bans.count,
    })
  } catch (err) {
    return errorResponse(err)
  }
}
