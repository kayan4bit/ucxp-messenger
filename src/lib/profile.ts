import { db } from '@/lib/db'
import { logSecurityEvent } from '@/lib/auth'

/**
 * Ensure the 1:1 profile row that mirrors a consumer account exists.
 *
 * `Profile.authUid` stays NULL: this deployment authenticates with its own
 * scrypt vault + Prisma sessions, so there is no Supabase Auth user to link.
 * The row is created at registration and re-created on login for accounts
 * that predate it, so it can never drift out of sync with `User`.
 *
 * Never throws — a missing profile degrades features, it must not fail an
 * otherwise valid sign-in.
 */
export async function ensureProfile(userId: string): Promise<boolean> {
  try {
    await db.profile.upsert({
      where: { id: userId },
      create: { id: userId },
      update: {},
    })
    return true
  } catch (err) {
    logSecurityEvent(
      userId,
      'PROFILE_BOOTSTRAP_FAILED',
      err instanceof Error ? err.message.slice(0, 160) : 'unknown error',
    )
    return false
  }
}
