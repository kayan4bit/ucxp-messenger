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
// Bodies are sealed at rest (AES-256-GCM, deployment key) and are
// NOT end-to-end encrypted: team workspaces are manager-governed so
// retention/audit policy can apply. Consumer DMs keep their E2EE.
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
import type { TeamMessageDTO } from '@/lib/team-contracts'

const MAX_BODY_CHARS = 8_000
const PURGE_THROTTLE_MS = 60_000
let lastPurgeAt = 0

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
    body: openAtRest(row.body) ?? '[unreadable]',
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
      // purgeExpired is throttled to once a minute, so retention (team policy or
      // per-message TTL) must also be enforced on read — otherwise a message
      // outlives the lifetime the manager configured for it.
      where: {
        conversationId: id,
        teamId: team.id,
        OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit,
      include: { sender: { select: { displayName: true, username: true } } },
    })
    rows.reverse()
    return NextResponse.json({ messages: rows.map((r) => toDTO(r, team.slug)) })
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
    if (!checkRate(`team-msg:${member.id}`, 60, 60_000)) throw new HttpError(429, 'RATE LIMITED')
    assertBoundedBody(req, 32_768)

    const payload = (await req.json().catch(() => null)) as
      | { body?: string; ttlSeconds?: number | null; replyToId?: string | null }
      | null
    const text = typeof payload?.body === 'string' ? payload.body.trim() : ''
    if (!text) throw new HttpError(400, 'MESSAGE BODY REQUIRED')
    if (text.length > MAX_BODY_CHARS) {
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
        body: sealAtRest(text),
        bodyFormat: 'sealed-v1',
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

    return NextResponse.json({ message: toDTO(created, team.slug) })
  } catch (err) {
    return errorResponse(err)
  }
}
