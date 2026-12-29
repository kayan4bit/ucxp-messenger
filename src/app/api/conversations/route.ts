// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — GET/POST /api/conversations
// The server stores ONLY opaque ciphertext; it can never read
// message content. Small builders are duplicated per route file
// on purpose (task constraint: exactly these files).
// ─────────────────────────────────────────────────────────────
import { NextRequest, NextResponse } from 'next/server'
import { rmSync } from 'fs'
import { Prisma } from '@prisma/client'
import { db } from '@/lib/db'
import { requireUser, HttpError, errorResponse, toPublicUser, validateAvatarDataUrl, assertBoundedBody, checkRate, randomToken, USER_PUBLIC_SELECT } from '@/lib/auth'
import {
  ConversationDTO,
  ConversationType,
  CreateConversationBody,
  ErJWK,
  MessageDTO,
  MessageKind,
} from '@/lib/contracts'
import { writeGroupFile, writeMailboxFile } from '@/lib/entity-store'
import { isBlockedPair, getOrCreatePrivacy, audienceAllows } from '@/lib/privacy-server'
import { MESSAGE_WITH_RELS_INCLUDE, MEDIA_META_SELECT, SENDER_SELECT } from '@/lib/serial-selects'

type MessageWithRels = Prisma.MessageGetPayload<{ include: typeof MESSAGE_WITH_RELS_INCLUDE }>
type ConversationWithRels = Prisma.ConversationGetPayload<{ include: typeof CONV_LIST_INCLUDE }>

const MEMBER_WITH_USER_SELECT = {
  id: true,
  userId: true,
  role: true,
  lastReadAt: true,
  user: { select: USER_PUBLIC_SELECT },
} satisfies Prisma.ConversationMemberSelect

const CONV_LIST_INCLUDE = {
  members: { select: MEMBER_WITH_USER_SELECT },
  messages: {
    where: { OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] },
    orderBy: { createdAt: 'desc' },
    take: 1,
    include: MESSAGE_WITH_RELS_INCLUDE,
  },
} satisfies Prisma.ConversationInclude

function parseJwk(raw: string): ErJWK {
  try {
    return JSON.parse(raw) as ErJWK
  } catch {
    return { kty: 'EC', crv: 'P-256' }
  }
}

function toMessageDTO(m: MessageWithRels): MessageDTO {
  return {
    id: m.id,
    conversationId: m.conversationId,
    senderId: m.senderId,
    kind: m.kind as MessageKind,
    ciphertext: m.ciphertext,
    iv: m.iv,
    signature: m.signature,
    mediaId: m.mediaId,
    replyToId: m.replyToId,
    media: m.media ? { id: m.media.id, mimeType: m.media.mimeType, size: m.media.size } : null,
    ttlSeconds: m.ttlSeconds,
    expiresAt: m.expiresAt ? m.expiresAt.toISOString() : null,
    createdAt: m.createdAt.toISOString(),
    sender: {
      id: m.sender.id,
      displayName: m.sender.displayName,
      accent: m.sender.accent,
      avatar: m.sender.avatar,
      publicIdentityKey: parseJwk(m.sender.publicIdentityKey),
      signingPublicKey: parseJwk(m.sender.signingPublicKey),
    },
  }
}

/** Per-conversation unread counts + key rosters, batched for a whole list. */
type ConversationAggregates = {
  unread: Map<string, number>
  keys: Map<string, Array<{ forUserId: string; keyVersion: number }>>
}

/**
 * SQLite FILE-FIRST: unread counts are computed with typed Prisma queries
 * instead of PostgreSQL-flavoured raw SQL (`count(*)::int` and `now()` do
 * not exist in SQLite). Against a local file database the per-conversation
 * count is sub-millisecond, so the loop keeps the same batching shape
 * (one member fetch + one key fetch + N bounded counts) without any
 * dialect-specific SQL.
 */
async function loadConversationAggregates(
  ids: string[],
  meId: string,
): Promise<ConversationAggregates> {
  const unread = new Map<string, number>()
  const keys = new Map<string, Array<{ forUserId: string; keyVersion: number }>>()
  if (ids.length === 0) return { unread, keys }

  const [members, keyRows] = await Promise.all([
    db.conversationMember.findMany({
      where: { conversationId: { in: ids }, userId: meId },
      select: { conversationId: true, lastReadAt: true },
    }),
    db.conversationKey.findMany({
      where: { conversationId: { in: ids } },
      select: { conversationId: true, forUserId: true, keyVersion: true },
    }),
  ])
  const lastRead = new Map(members.map((m) => [m.conversationId, m.lastReadAt]))
  const now = new Date()
  // AUD-PERF HIGH — the unread counts used to run ONE message.count PER
  // conversation (≤500 round trips per list poll, saturating the pool).
  // One groupBy computes them all in a single indexed query; the
  // per-conversation `since` is folded in as a per-row maximum filter
  // (unread = messages newer than the member's lastReadAt).
  const sinceRows = lastRead
  if (sinceRows.size > 0) {
    const orClauses = [...sinceRows.entries()].map(([conversationId, since]) => ({
      conversationId,
      senderId: { not: meId },
      createdAt: { gt: since },
      OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
    }))
    const grouped = await db.message.groupBy({
      by: ['conversationId'],
      _count: { conversationId: true },
      where: { OR: orClauses },
    })
    for (const g of grouped) {
      if (g._count.conversationId > 0) unread.set(g.conversationId, g._count.conversationId)
    }
  }
  for (const k of keyRows) {
    const list = keys.get(k.conversationId) ?? []
    list.push({ forUserId: k.forUserId, keyVersion: k.keyVersion })
    keys.set(k.conversationId, list)
  }
  return { unread, keys }
}

async function buildConversationDTO(
  conv: ConversationWithRels,
  meId: string,
  aggregates?: ConversationAggregates,
): Promise<ConversationDTO> {
  const now = new Date()
  const myMember = conv.members.find((m) => m.userId === meId)
  const lastReadAt = myMember ? myMember.lastReadAt : new Date(0)
  const unread = aggregates
    ? (aggregates.unread.get(conv.id) ?? 0)
    : await db.message.count({
        where: {
          conversationId: conv.id,
          createdAt: { gt: lastReadAt },
          senderId: { not: meId },
          OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
        },
      })
  const last = conv.messages.length > 0 ? conv.messages[0] : null
  // Key healing roster: users holding a wrapped room key at the current version.
  const keys = aggregates
    ? (aggregates.keys.get(conv.id) ?? [])
    : await db.conversationKey.findMany({
        where: { conversationId: conv.id },
        select: { forUserId: true, keyVersion: true },
      })
  const keyVersion = keys.reduce((max, k) => Math.max(max, k.keyVersion), 0)
  const keyHolders = keys.filter((k) => k.keyVersion === keyVersion).map((k) => k.forUserId)
  return {
    id: conv.id,
    type: conv.type as ConversationType,
    name: conv.name,
    isPublic: conv.isPublic,
    topic: conv.topic,
    joinCode: conv.isPublic ? conv.joinCode : null,
    createdAt: conv.createdAt.toISOString(),
    updatedAt: conv.updatedAt.toISOString(),
    members: conv.members.map((m) => toPublicUser(m.user)),
    // GROUP GOVERNANCE — expose each member's role (OWNER/ADMIN/MEMBER) so
    // the client renders real permissions instead of guessing the creator
    // from array order (which reordering broke).
    memberRoles: Object.fromEntries(conv.members.map((m) => [m.userId, m.role])),
    keyHolders,
    keyVersion,
    keyEpoch: conv.keyEpoch,
    lastMessage: last ? toMessageDTO(last) : null,
    unread,
    lastReadAt: lastReadAt.toISOString(),
  }
}

// ── Throttled server-side purge of expired material ──────────
// Self-destruct TTLs must actually DELETE ciphertext from the server
// (not just hide it) — a real privacy guarantee. Runs at most once
// per minute per process, piggybacked on the conversations poll.
let lastPurgeAt = 0
async function purgeExpired(): Promise<void> {
  const now = Date.now()
  if (now - lastPurgeAt < 60_000) return
  lastPurgeAt = now
  try {
    // AUDIT C5-M4: collect the media assets of expiring messages BEFORE the
    // deleteMany so their encrypted ciphertext + disk blobs are destroyed
    // WITH the message — the old code admitted it left orphans ("leave
    // orphans" comment), meaning expired-message media lingered forever.
    const expiring = await db.message.findMany({
      where: { expiresAt: { lt: new Date() } },
      select: { mediaId: true },
    })
    const mediaIds = expiring.map((m) => m.mediaId).filter((v): v is string => typeof v === 'string')
    const expired = await db.message.deleteMany({ where: { expiresAt: { lt: new Date() } } })
    if (mediaIds.length > 0) {
      const assets = await db.mediaAsset.findMany({ where: { id: { in: mediaIds } }, select: { id: true, storagePath: true } })
      // ISA-019: never delete an asset that another (live) message still
      // references — only unreferenced assets are purged.
      const stillReferenced = await db.message.findMany({
        where: { mediaId: { in: assets.map((a) => a.id) } },
        select: { mediaId: true },
      })
      const keep = new Set(stillReferenced.map((m) => m.mediaId))
      const purge = assets.filter((a) => !keep.has(a.id))
      for (const a of purge) {
        if (a.storagePath) {
          try {
            rmSync(a.storagePath, { force: true })
          } catch {
            /* file already gone */
          }
        }
      }
      if (purge.length > 0) {
        await db.mediaAsset.deleteMany({ where: { id: { in: purge.map((a) => a.id) } } })
      }
    }
    if (expired.count > 0) {
      console.log(`[PURGE] removed ${expired.count} expired message(s) + ${mediaIds.length} linked media asset(s)`)
    }
    await db.session.deleteMany({ where: { expiresAt: { lt: new Date() } } })
    await db.uploadSession.deleteMany({ where: { createdAt: { lt: new Date(Date.now() - 6 * 60 * 60 * 1000) } } })
  } catch {
    /* purge is best-effort */
  }
}

// ── GET: all conversations of the authenticated user ────────

export async function GET(req: NextRequest) {
  try {
    const me = await requireUser(req)

    void purgeExpired()

    // Throttled presence ping (mirrors lib/auth.ts — at most once/minute).
    if (!me.lastSeenAt || Date.now() - me.lastSeenAt.getTime() > 60_000) {
      void db.user
        .update({ where: { id: me.id }, data: { lastSeenAt: new Date() } })
        .catch(() => undefined)
    }

    const conversations = await db.conversation.findMany({
      where: { members: { some: { userId: me.id } } },
      orderBy: { updatedAt: 'desc' },
      // BOUND (audit wave 3): this query previously had NO take — a user in
      // many large communities serialized every member row (full User rows
      // incl. ≤400KB avatar data-URLs) on EVERY list poll. 500 conversations
      // covers every real account; the UI paginates naturally by recency.
      take: 500,
      // AUD-PERF: members select public columns only (no vault/backup blobs),
      // last-message sender is the 6-field shape, media carries metadata
      // without the ciphertext.
      include: CONV_LIST_INCLUDE,
    })

    const aggregates = await loadConversationAggregates(
      conversations.map((c) => c.id),
      me.id,
    )
    const dtos = await Promise.all(
      conversations.map((c) => buildConversationDTO(c, me.id, aggregates)),
    )
    return NextResponse.json(dtos)
  } catch (err) {
    return errorResponse(err)
  }
}

// ── POST: create DIRECT / GROUP conversation ────────────────

export async function POST(req: NextRequest) {
  try {
    const me = await requireUser(req)
    // SECURITY (audit M-3): group creation can carry a ≤400KB avatar — 1MB bound.
    assertBoundedBody(req, 1_048_576)
    const body = (await req.json().catch(() => null)) as Partial<CreateConversationBody> | null
    if (!body || typeof body !== 'object') throw new HttpError(400, 'INVALID BODY')

    const type = body.type
    if (type !== 'DIRECT' && type !== 'GROUP') {
      throw new HttpError(400, 'INVALID CONVERSATION TYPE')
    }
    if (!Array.isArray(body.userIds) || body.userIds.some((u) => typeof u !== 'string')) {
      throw new HttpError(400, 'INVALID userIds')
    }
    // SECURITY (audit 6-a #7): bound the invite list — a 1MB body used to
    // be able to create a group with thousands of members in one request
    // (findMany + nested member create + group-file mirror).
    if (body.userIds.length > 256) throw new HttpError(400, 'TOO MANY INVITEES (MAX 256)')
    // SECURITY (audit 6-a #7): throttle creation — each call writes rows
    // AND mirrors the group tier file.
    if (!checkRate(`conv-create:${me.id}`, 10, 60_000)) throw new HttpError(429, 'RATE LIMITED')

    // userIds are the OTHER members — self is always added.
    const otherIds = [...new Set(body.userIds.filter((u) => u !== me.id))]
    if (type === 'DIRECT' && otherIds.length !== 1) {
      throw new HttpError(400, 'DIRECT CONVERSATION REQUIRES EXACTLY ONE OTHER USER')
    }
    if (otherIds.length === 0) throw new HttpError(400, 'userIds REQUIRED')

    const found = await db.user.findMany({ where: { id: { in: otherIds } }, select: { id: true } })
    if (found.length !== otherIds.length) throw new HttpError(400, 'UNKNOWN USER IN userIds')

    // ── PRIVACY: DIRECT conversations respect whoCanMessage + blocks.
    if (type === 'DIRECT') {
      const otherId = otherIds[0]
      if (await isBlockedPair(me.id, otherId)) {
        throw new HttpError(403, 'BLOCKED RELATIONSHIP — CONVERSATION REFUSED')
      }
      const privacy = await getOrCreatePrivacy(otherId)
      if (!(await audienceAllows(privacy.whoCanMessage, me.id, otherId))) {
        throw new HttpError(403, 'USER DOES NOT ACCEPT MESSAGES FROM YOU')
      }
    } else {
      // GROUP: every invitee must accept invites from the creator + not be blocked.
      for (const otherId of otherIds) {
        if (await isBlockedPair(me.id, otherId)) {
          throw new HttpError(403, 'BLOCKED RELATIONSHIP — INVITE REFUSED')
        }
        const privacy = await getOrCreatePrivacy(otherId)
        if (!(await audienceAllows(privacy.whoCanInvite, me.id, otherId))) {
          throw new HttpError(403, 'USER DOES NOT ACCEPT GROUP INVITES FROM YOU')
        }
      }
    }

    const fullInclude = CONV_LIST_INCLUDE

    if (type === 'DIRECT') {
      const otherId = otherIds[0]
      // Reuse an existing DIRECT conversation that has EXACTLY these two members.
      // The match + create runs inside a transaction with a re-check so two
      // concurrent "open chat" taps (audit L-5) can't produce twin DIRECT rooms.
      const conv = await db.$transaction(async (tx) => {
        const candidates = await tx.conversation.findMany({
          where: {
            type: 'DIRECT',
            members: { some: { userId: { in: [me.id, otherId] } } },
          },
          include: { members: { select: { userId: true } } },
        })
        const match = candidates.find(
          (c) =>
            c.members.length === 2 &&
            c.members.every((m) => m.userId === me.id || m.userId === otherId),
        )
        if (match) return { id: match.id, created: false }
        const created = await tx.conversation.create({
          data: {
            type: 'DIRECT',
            members: { create: [{ userId: me.id }, { userId: otherId }] },
          },
          select: { id: true },
        })
        return { id: created.id, created: true }
      })

      const existing = await db.conversation.findUnique({
        where: { id: conv.id },
        include: fullInclude,
      })
      if (!existing) throw new HttpError(500, 'CONVERSATION VANISHED')

      // ENTITY-STORE mirror — BOTH members' mailbox tiers carry the room.
      // (Idempotent; also refreshed when an existing match was reused.)
      await writeMailboxFile(me.id)
      await writeMailboxFile(otherId)
      return NextResponse.json({
        conversation: await buildConversationDTO(existing, me.id),
        created: conv.created,
      })
    }

    // GROUP
    const rawName = typeof body.name === 'string' ? body.name.trim() : ''
    if (rawName.length < 1 || rawName.length > 64) {
      throw new HttpError(400, 'NAME REQUIRED (1..64 CHARS)')
    }
    const isPublic = body.isPublic === true
    const rawTopic = typeof body.topic === 'string' ? body.topic.trim() : ''
    if (rawTopic.length > 160) throw new HttpError(400, 'TOPIC TOO LONG (MAX 160)')
    // GROUP avatar — public data-URL image, ≤ 400 KB.
    let avatar: string | null = null
    if (body.avatar !== undefined && body.avatar !== null && body.avatar !== '') {
      const av = String(body.avatar)
      const avErr = validateAvatarDataUrl(av)
      if (avErr) throw new HttpError(400, avErr)
      if (av.length > 400_000) throw new HttpError(400, 'GROUP AVATAR TOO LARGE (MAX 400 KB)')
      avatar = av
    }
    // 6-char invite code for public communities (CSPRNG — audit L-17).
    // BUGFIX (audit): the old `randomBytes(1)[0] % 31` had modulo bias
    // (256 % 31 = 8 → the first 8 alphabet chars ~12% over-represented);
    // randomToken() is the existing rejection-sampled unbiased helper.
    const joinCode = isPublic ? randomToken(6, 'ABCDEFGHJKMNPQRSTUVWXYZ23456789') : null
    const conv = await db.conversation.create({
      data: {
        type: 'GROUP',
        name: rawName,
        avatar,
        isPublic,
        topic: rawTopic || null,
        joinCode,
        // Governance: the CREATOR is the OWNER; invitees are MEMBERs.
        members: {
          create: [
            { userId: me.id, role: 'OWNER' },
            ...otherIds.map((userId) => ({ userId, role: 'MEMBER' })),
          ],
        },
      },
      include: fullInclude,
    })
    // ENTITY-STORE mirror — the group tier now carries the new conversation.
    await writeGroupFile(conv.id)
    return NextResponse.json({
      conversation: await buildConversationDTO(conv, me.id),
      created: true,
    })
  } catch (err) {
    return errorResponse(err)
  }
}
