import { NextRequest, NextResponse } from 'next/server'
import { assertDatabaseConfigured } from '@/lib/db'
import { requireUser, readToken, toPublicUser, toSettings, errorResponse, ensureOwnerActive } from '@/lib/auth'
import { AuthPayload } from '@/lib/contracts'

export async function GET(req: NextRequest) {
  try {
    assertDatabaseConfigured()
    // OWNER IMMUNITY: a stale/poisoned BANNED status can never reach the
    // owner's client — the row is restored to ACTIVE before serialization.
    const user = await ensureOwnerActive(await requireUser(req))
    const payload: AuthPayload = {
      user: { ...toPublicUser(user), settings: toSettings(user) },
      vault: user.vaultBlob && user.vaultSalt ? { blob: user.vaultBlob, salt: user.vaultSalt } : null,
      sessionToken: readToken(req) ?? undefined,
    }
    // SECURITY (audit L-9): this response carries the session token — it must
    // never be cached by any intermediary or browser back/forward cache.
    return NextResponse.json(payload, {
      headers: { 'Cache-Control': 'no-store, must-revalidate' },
    })
  } catch (err) {
    return errorResponse(err)
  }
}
