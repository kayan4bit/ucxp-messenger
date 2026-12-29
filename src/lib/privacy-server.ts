// ─────────────────────────────────────────────────────────────
// SERVER PRIVACY ENFORCEMENT — the guarantee layer.
//
// Every setting exposed in the Privacy Dashboard is enforced
// HERE, on the server, at the moment data would leave. A client
// toggle without this file would be decoration; this file makes
// it law:
//   • blocks        — messages / calls / contacts / statuses
//   • whoCanMessage — DM creation + send
//   • whoCanCall    — ring delivery
//   • whoCanInvite  — group member add
//   • searchVisible — directory search
//   • showAvatar / showOnline / showLastSeen — serialization
// ─────────────────────────────────────────────────────────────

import { db } from '@/lib/db'
import type { User } from '@prisma/client'
import { DEFAULT_SERVER_PRIVACY, type Audience, type ServerPrivacy } from '@/lib/privacy/contracts'

export async function getOrCreatePrivacy(userId: string): Promise<ServerPrivacy> {
  const row = await db.privacySetting.findUnique({ where: { userId } })
  if (!row) {
    // create with secure defaults (permissive visibility, but every
    // gate exists; users tighten from the dashboard)
    try {
      const created = await db.privacySetting.create({ data: { userId } })
      return rowToPrivacy(created)
    } catch {
      return { ...DEFAULT_SERVER_PRIVACY }
    }
  }
  return rowToPrivacy(row)
}

type PrivacyRow = {
  searchVisible: boolean
  showOnline: boolean
  showLastSeen: boolean
  showAvatar: boolean
  whoCanMessage: string
  whoCanCall: string
  whoCanInvite: string
}

function rowToPrivacy(row: PrivacyRow): ServerPrivacy {
  const aud = (v: string): Audience =>
    v === 'CONTACTS' || v === 'NOBODY' ? v : 'EVERYONE'
  return {
    searchVisible: row.searchVisible,
    showOnline: row.showOnline,
    showLastSeen: row.showLastSeen,
    showAvatar: row.showAvatar,
    whoCanMessage: aud(row.whoCanMessage),
    whoCanCall: aud(row.whoCanCall),
    whoCanInvite: aud(row.whoCanInvite),
  }
}

/** Is `viewerId` in the entitlement set of `ownerId` (self or saved contact)? */
export async function isEntitledViewer(ownerId: string, viewerId: string | null | undefined): Promise<boolean> {
  if (!viewerId) return false
  if (viewerId === ownerId) return true
  const contact = await db.contact.findUnique({
    where: { ownerId_targetUserId: { ownerId, targetUserId: viewerId } },
    select: { id: true },
  })
  return contact !== null
}

export async function audienceAllows(
  audience: Audience,
  actorId: string,
  ownerId: string,
): Promise<boolean> {
  if (audience === 'EVERYONE') return true
  if (actorId === ownerId) return true
  if (audience === 'NOBODY') return false
  return isEntitledViewer(ownerId, actorId)
}

/** True when a HARD block exists in EITHER direction. */
export async function isBlockedPair(a: string, b: string): Promise<boolean> {
  if (a === b) return false
  const row = await db.blockRecord.findFirst({
    where: {
      OR: [
        { blockerId: a, blockedId: b },
        { blockerId: b, blockedId: a },
      ],
    },
    select: { id: true },
  })
  return row !== null
}

/**
 * Strip profile fields the owner has hidden from THIS viewer.
 * Returns the same user object with avatar/lastSeenAt adjusted.
 */
export async function applyViewerPrivacy(
  viewerId: string | null | undefined,
  user: User,
): Promise<User> {
  if (viewerId && viewerId === user.id) return user
  const privacy = await getOrCreatePrivacy(user.id)
  const entitled = await isEntitledViewer(user.id, viewerId)
  if (entitled) return user
  let out = user
  if (!privacy.showAvatar && user.avatar) {
    out = { ...out, avatar: null }
  }
  if ((!privacy.showOnline || !privacy.showLastSeen) && user.lastSeenAt) {
    out = { ...out, lastSeenAt: null }
  }
  return out
}

/**
 * Batch variant for directory listings: loads privacy rows and
 * contacts in bulk, then strips per-user. Avoids N+1 queries.
 */
export async function applyViewerPrivacyBatch<
  T extends { id: string; avatar: string | null; lastSeenAt: Date | null },
>(
  viewerId: string | null | undefined,
  users: T[],
): Promise<T[]> {
  if (users.length === 0) return users
  const ids = users.map((u) => u.id)
  if (viewerId && ids.includes(viewerId)) {
    // self present: still process the others
  }
  const [privacyRows, contacts] = await Promise.all([
    db.privacySetting.findMany({ where: { userId: { in: ids } } }),
    viewerId
      ? db.contact.findMany({
          where: { ownerId: { in: ids }, targetUserId: viewerId },
          select: { ownerId: true },
        })
      : Promise.resolve([] as { ownerId: string }[]),
  ])
  const privacyMap = new Map(privacyRows.map((r) => [r.userId, r]))
  const entitledSet = new Set(contacts.map((c) => c.ownerId))
  return users.map((u) => {
    if (viewerId && viewerId === u.id) return u
    if (entitledSet.has(u.id)) return u
    const p = privacyMap.get(u.id)
    let out = u
    if (p && !p.showAvatar && u.avatar) out = { ...out, avatar: null }
    if (p && (!p.showOnline || !p.showLastSeen) && u.lastSeenAt) out = { ...out, lastSeenAt: null }
    return out
  })
}

/**
 * Directory-search filter: hide accounts that opted out of search
 * or that have a block relationship with the searcher.
 */
export async function filterSearchable<T extends { id: string }>(viewerId: string, users: T[]): Promise<T[]> {
  if (users.length === 0) return users
  const ids = users.map((u) => u.id).filter((id) => id !== viewerId)
  const [hidden, blocks] = await Promise.all([
    db.privacySetting.findMany({
      where: { userId: { in: ids }, searchVisible: false },
      select: { userId: true },
    }),
    db.blockRecord.findMany({
      where: {
        OR: [
          { blockerId: viewerId, blockedId: { in: ids } },
          { blockerId: { in: ids }, blockedId: viewerId },
        ],
      },
      select: { blockerId: true, blockedId: true },
    }),
  ])
  const hiddenSet = new Set(hidden.map((h) => h.userId))
  const blockedSet = new Set<string>()
  for (const b of blocks) {
    blockedSet.add(b.blockerId)
    blockedSet.add(b.blockedId)
  }
  return users.filter((u) => u.id === viewerId || (!hiddenSet.has(u.id) && !blockedSet.has(u.id)))
}

/**
 * Message-send gate: blocks (both directions) + whoCanMessage for
 * DIRECT conversations. Throws nothing — returns a reason or null.
 */
export async function messageSendDenied(
  senderId: string,
  conversation: { id: string; type: string },
  memberIds: string[],
): Promise<string | null> {
  // 1. hard blocks against ANY member
  const others = memberIds.filter((m) => m !== senderId)
  if (others.length > 0) {
    const blocks = await db.blockRecord.findMany({
      where: {
        OR: [
          { blockerId: senderId, blockedId: { in: others } },
          { blockerId: { in: others }, blockedId: senderId },
        ],
      },
      select: { blockerId: true, blockedId: true },
    })
    if (blocks.length > 0) return 'BLOCKED'
  }
  // 2. whoCanMessage for DIRECT conversations
  if (conversation.type === 'DIRECT') {
    for (const other of others) {
      const privacy = await getOrCreatePrivacy(other)
      const ok = await audienceAllows(privacy.whoCanMessage, senderId, other)
      if (!ok) return 'MESSAGES_RESTRICTED'
    }
  }
  return null
}
