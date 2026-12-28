import 'server-only'

// ─────────────────────────────────────────────────────────────
// TEAM PURGE — irreversibly delete a whole team workspace.
//
// A team is a full identity universe (members, sessions, channels,
// messages, E2EE wraps, audit). Purging it means:
//   1. the Team row (and every cascade-owned row) leaves the database,
//   2. the whole data/teams/<slug>/ vault folder leaves the disk, so
//      the pg-vault-bridge tombstones the remote Postgres rows on its
//      next pass (deletion sticks across redeploys — no resurrection),
//   3. an audit receipt is written where it survives the cascade.
//
// Used by two callers:
//   • BOOT PURGE — BOOT_PURGE_TEAM_SLUGS (below) is applied at every
//     boot (instrumentation.ts, right after vault hydration). This is
//     how a workspace the owner wants gone ("remove the ucxp team")
//     disappears on the live site with the next deploy, with no
//     manual steps: the bridge turns the local folder removal into
//     remote tombstones automatically.
//   • OWNER API  — POST /api/owner/teams { action: 'purge', slug }.
// ─────────────────────────────────────────────────────────────

import { db } from '@/lib/db'
import { purgeTeamFiles } from '@/lib/entity-store'

/**
 * Team slugs purged automatically at every boot (idempotent — a slug
 * that no longer exists is a no-op). Keep a slug listed forever after
 * purging it so a stale vault mirror can never resurrect the team:
 * hydration is create-only from the vault, and this list runs AFTER
 * hydration on every boot, deleting any restored rows again.
 */
export const BOOT_PURGE_TEAM_SLUGS: readonly string[] = ['ucxp']

export interface PurgeTeamResult {
  found: boolean
  slug: string
  teamId?: string
  name?: string
  removedCounts?: {
    members: number
    conversations: number
    messages: number
    sessions: number
    audit: number
  }
}

/** Safe slug guard — the same shape the sign-up route accepts. */
export function validTeamSlug(slug: unknown): slug is string {
  return typeof slug === 'string' && /^[a-z0-9][a-z0-9-]{1,30}[a-z0-9]$/.test(slug)
}

/**
 * Purge a team by slug: DB rows (cascade) + vault folder + index entry.
 * Never throws for "team missing" — returns found:false instead, so the
 * boot purge can run unconditionally on every deploy.
 */
export async function purgeTeamBySlug(slug: string): Promise<PurgeTeamResult> {
  if (!validTeamSlug(slug)) return { found: false, slug: String(slug).slice(0, 64) }

  const team = await db.team.findUnique({ where: { slug }, select: { id: true, name: true } })
  if (!team) return { found: false, slug }

  const counts = {
    members: 0,
    conversations: 0,
    messages: 0,
    sessions: 0,
    audit: 0,
  }
  try {
    const [members, conversations, messages, sessions, audit] = await Promise.all([
      db.teamMember.count({ where: { teamId: team.id } }),
      db.teamConversation.count({ where: { teamId: team.id } }),
      db.teamMessage.count({ where: { teamId: team.id } }),
      db.teamSession.count({ where: { teamId: team.id } }),
      db.teamAudit.count({ where: { teamId: team.id } }),
    ])
    counts.members = members
    counts.conversations = conversations
    counts.messages = messages
    counts.sessions = sessions
    counts.audit = audit
  } catch {
    /* counts are informational */
  }

  // The Team row cascade-deletes members, sessions, conversations,
  // conversation members, messages, key wraps, push subscriptions and
  // audit rows (all relations are onDelete: Cascade in the schema).
  await db.team.delete({ where: { id: team.id } })

  // Vault folder + index entry. The pg-vault-bridge tombstones the
  // matching remote rows on its next push pass, so the deletion
  // propagates to Postgres and survives redeploys.
  purgeTeamFiles(team.id)

  console.log(
    `[TEAM-PURGE] ${slug} (${team.id}) removed: members=${counts.members} convs=${counts.conversations} msgs=${counts.messages} sessions=${counts.sessions} auditRows=${counts.audit}`,
  )

  return {
    found: true,
    slug,
    teamId: team.id,
    name: team.name,
    removedCounts: counts,
  }
}

/** Boot hook: apply every configured slug. Failures never block boot. */
export async function purgeBootListedTeams(): Promise<string[]> {
  const purged: string[] = []
  for (const slug of BOOT_PURGE_TEAM_SLUGS) {
    try {
      const result = await purgeTeamBySlug(slug)
      if (result.found) purged.push(slug)
    } catch (err) {
      console.error(`[TEAM-PURGE] boot purge failed for ${slug}:`, err)
    }
  }
  return purged
}
