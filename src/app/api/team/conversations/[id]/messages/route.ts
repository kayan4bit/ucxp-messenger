// ─────────────────────────────────────────────────────────────
// GET  /api/team/conversations/[id]/messages
// POST /api/team/conversations/[id]/messages
//
// Member-only. The conversation is resolved inside the caller's own
// team, and membership is checked before any row is read or written,
// so a member of another channel — or another team — gets 403/404
// and never a single message. Authors always post as themselves:
// senderId comes from the session, never from the request body.
//
// TWO BODY FORMATS, told apart by `bodyFormat`:
//   'e2ee-v1'   END-TO-END ENCRYPTED — the client sealed the body under
//               the workspace channel key (epoch `keyEpoch`, see
//               /api/team/keys). The server stores the ciphertext
//               verbatim and CANNOT read it; retention/TTL apply to the
//               ciphertext lifetime only. Once the manager bootstraps a
//               key epoch, plaintext sends are rejected.
//   'sealed-v1' LEGACY (pre-E2EE workspaces) — at-rest sealed with the
//               deployment key so manager retention/audit could read it.
//               Still readable so history is never lost.
// ─────────────────────────────────────────────────────────────
import { NextRequest, NextResponse } from 'next/server'
import {
  HttpError,
  assertBoundedBody,
  assertSameOrigin,
  checkRate,
  errorResponse,
} from '@/lib/auth'
import { db } from '@/lib/db'
import { syncTeamConversationFiles } from '@/lib/entity-store'
import { openAtRest, sealAtRest } from '@/lib/at-rest'
import {
  assertConversationMembership,
  requireTeamMember,
} from '@/lib/teams'
import { pushTeamNewMessage } from '@/lib/push'
import type { TeamMessageDTO, TeamTypingDTO } from '@/lib/team-contracts'

const MAX_BODY_CHARS = 8_000
const PURGE_THROTTLE_MS = 60_000
let lastPurgeAt = 0

// ── Typing beacons ──
// A beacon is only interesting for 5s; older entries are pruned here
// opportunistically so the map never grows without bound.
const TYPING_WINDOW_MS = 5_000
// conversationId → (memberId → last beacon ts). The typing POST route
// writes it; this GET reads it. Cached on globalThis so a dev-server
// reload (and the two route modules sharing it) see one live map.
const typingStore = ((globalThis as { __teamTyping?: Map<string, Map<string, number>> }).__teamTyping ??=
  new Map<string, Map<string, number>>())

async function purgeExpired(teamId: string): Promise<void> {
  const now = Date.now()
  if (now - lastPurgeAt < PURGE_THROTTLE_MS) return
  lastPurgeAt = now
  await db.teamMessage
    .deleteMany({ where: { teamId, expiresAt: { lt: new Date() } } })
    .catch(() => undefined)
}

type Row = {
  id: string
  conversationId: string
  senderId: string
  kind: string
  body: string
  bodyFormat: string
  keyEpoch: number | null
  replyToId: string | null
  ttlSeconds: number | null
  expiresAt: Date | null
  createdAt: Date
  sender: { displayName: string; username: string }
}

function toDTO(row: Row, slug: string): TeamMessageDTO {
  return {
    id: row.id,
    conversationId: row.conversationId,
    senderId: row.senderId,
    senderName: row.sender.displayName,
    senderHandle: `${row.sender.username}@${slug}`,
    kind: row.kind,
    // E2EE rows leave the server exactly as they arrived — the client
    // opens them with the channel key. Legacy rows are opened at rest.
    body: row.bodyFormat === 'e2ee-v1' ? row.body : (openAtRest(row.body) ?? '[unreadable]'),
    bodyFormat: row.bodyFormat === 'e2ee-v1' ? 'e2ee-v1' : 'sealed-v1',
    keyEpoch: row.keyEpoch,
    replyToId: row.replyToId,
    ttlSeconds: row.ttlSeconds,
    expiresAt: row.expiresAt ? row.expiresAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
  }
}

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { member, team } = await requireTeamMember(req)
    const { id } = await params
    await assertConversationMembership(id, member.id, team.id)
    await purgeExpired(team.id)

    const url = new URL(req.url)
    const rawLimit = url.searchParams.get('limit')
    let limit = 100
    if (rawLimit !== null) {
      const n = Number(rawLimit)
      if (!Number.isInteger(n) || n < 1) throw new HttpError(400, 'INVALID LIMIT')
      limit = Math.min(n, 300)
    }
    const rows = await db.teamMessage.findMany({
      where: { conversationId: id, teamId: team.id },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit,
      include: { sender: { select: { displayName: true, username: true } } },
    })
    rows.reverse()

    // Typing beacons: everyone in this conversation whose beacon is younger
    // than 5s, excluding the caller (they know they are typing). Stale
    // entries are pruned opportunistically, and the inner map is dropped
    // once empty so the outer map cannot grow without bound.
    const typing: TeamTypingDTO[] = []
    const typers = typingStore.get(id)
    if (typers && typers.size > 0) {
      const now = Date.now()
      const fresh: Array<[string, number]> = []
      for (const [typerId, ts] of typers) {
        if (now - ts > TYPING_WINDOW_MS) typers.delete(typerId)
        else if (typerId !== member.id) fresh.push([typerId, ts])
      }
      if (typers.size === 0) typingStore.delete(id)
      // Freshest beacon first, so the label leads with who typed last.
      fresh.sort((a, b) => b[1] - a[1])
      if (fresh.length > 0) {
        const typerRows = await db.teamMember.findMany({
          where: { id: { in: fresh.map(([typerId]) => typerId) }, teamId: team.id },
          select: { id: true, displayName: true },
        })
        const namesById = new Map(typerRows.map((row) => [row.id, row.displayName]))
        for (const [typerId] of fresh) {
          const displayName = namesById.get(typerId)
          if (displayName !== undefined) typing.push({ memberId: typerId, displayName })
        }
      }
    }

    const res = NextResponse.json({
      messages: rows.map((r) => toDTO(r, team.slug)),
      // Clients must notice a rotation immediately: an open tab that keeps
      // sealing under a stale epoch sends messages the post-rotation members
      // can never open.
      currentEpoch: team.currentKeyEpoch,
      typing,
    })
    // Private authenticated payloads (audit ISA2-005).
    res.headers.set('Cache-Control', 'no-store')
    return res
  } catch (err) {
    return errorResponse(err)
  }
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    assertSameOrigin(req)
    const { member, team } = await requireTeamMember(req)
    const { id } = await params
    await assertConversationMembership(id, member.id, team.id)
    // ARCHIVED channels are read-only: history stays visible (GET), but
    // nothing new lands until the manager unarchives the channel.
    const conv = await db.teamConversation.findUnique({
      where: { id },
      select: { archived: true },
    })
    if (conv?.archived) throw new HttpError(409, 'THIS CHANNEL IS ARCHIVED')
    if (!checkRate(`team-msg:${member.id}`, 60, 60_000)) throw new HttpError(429, 'RATE LIMITED')
    assertBoundedBody(req, 32_768)

    const payload = (await req.json().catch(() => null)) as
      | { body?: string; bodyFormat?: string; keyEpoch?: number; ttlSeconds?: number | null; replyToId?: string | null }
      | null
    const e2ee = payload?.bodyFormat === 'e2ee-v1'
    // After the workspace is encrypted there is no way back to plaintext:
    // the server would otherwise become a silent downgrade oracle.
    if (team.currentKeyEpoch > 0 && !e2ee) {
      throw new HttpError(403, 'END-TO-END ENCRYPTION REQUIRED — RELOAD TO PICK UP THE WORKSPACE KEY')
    }
    let keyEpoch: number | null = null
    if (e2ee) {
      const n = payload?.keyEpoch
      if (!Number.isInteger(n) || (n as number) < 1 || (n as number) > team.currentKeyEpoch) {
        throw new HttpError(400, 'KEY EPOCH INVALID')
      }
      keyEpoch = n as number
    }
    // E2EE bodies are base64 "iv|ct" (~1.4x + 28 bytes overhead) — never
    // trimmed, because every byte of the ciphertext matters.
    const text = typeof payload?.body === 'string' ? (e2ee ? payload.body : payload.body.trim()) : ''
    if (!text) throw new HttpError(400, 'MESSAGE BODY REQUIRED')
    if (e2ee && !/^[A-Za-z0-9+/=]+\|[A-Za-z0-9+/=]+$/.test(text)) {
      throw new HttpError(400, 'CIPHERTEXT MALFORMED')
    }
    const maxLen = e2ee ? Math.ceil(MAX_BODY_CHARS * 1.4) + 64 : MAX_BODY_CHARS
    if (text.length > maxLen) {
      throw new HttpError(413, `MESSAGE TOO LONG (MAX ${MAX_BODY_CHARS} CHARACTERS)`)
    }

    let ttl = team.defaultMessageTtlSeconds > 0 ? team.defaultMessageTtlSeconds : null
    if (payload?.ttlSeconds !== undefined && payload?.ttlSeconds !== null) {
      const n = Number(payload.ttlSeconds)
      if (!Number.isInteger(n) || n < 5 || n > 86_400) {
        throw new HttpError(400, 'ttlSeconds MUST BE AN INTEGER 5..86400')
      }
      ttl = n
    }

    // Retention policy caps the lifetime even when a client asks for longer.
    const candidates: number[] = []
    if (ttl) candidates.push(ttl)
    if (team.messageRetentionDays > 0) candidates.push(team.messageRetentionDays * 86_400)
    const lifetime = candidates.length > 0 ? Math.min(...candidates) : null
    const expiresAt = lifetime ? new Date(Date.now() + lifetime * 1000) : null

    let replyToId: string | null = null
    if (typeof payload?.replyToId === 'string' && payload.replyToId.length > 0) {
      const target = await db.teamMessage.findFirst({
        where: { id: payload.replyToId, conversationId: id, teamId: team.id },
        select: { id: true },
      })
      if (!target) throw new HttpError(400, 'REPLY TARGET NOT IN THIS CONVERSATION')
      replyToId = target.id
    }

    const created = await db.teamMessage.create({
      data: {
        teamId: team.id,
        conversationId: id,
        senderId: member.id,
        kind: 'TEXT',
        body: e2ee ? text : sealAtRest(text),
        bodyFormat: e2ee ? 'e2ee-v1' : 'sealed-v1',
        keyEpoch,
        replyToId,
        ttlSeconds: ttl,
        expiresAt,
      },
      include: { sender: { select: { displayName: true, username: true } } },
    })
    await db.teamConversation
      .update({ where: { id }, data: { updatedAt: new Date() } })
      .catch(() => undefined)
    await syncTeamConversationFiles(id)

    // WEB PUSH FANOUT (fire-and-forget) — lock-screen popups for every
    // OTHER member of this channel. Metadata only (sender + channel name
    // + ids — never plaintext, never ciphertext); never awaited by this
    // request (latency stays flat) and never throws.
    void pushTeamNewMessage({
      conversationId: id,
      teamId: team.id,
      senderMemberId: member.id,
      senderName: created.sender.displayName,
      messageKind: 'TEXT',
    })

    return NextResponse.json({ message: toDTO(created, team.slug) })
  } catch (err) {
    return errorResponse(err)
  }
}
