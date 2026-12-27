import { NextRequest, NextResponse } from 'next/server'
import { requireUser, errorResponse, toSettings } from '@/lib/auth'
import { SocketAuthResponse } from '@/lib/contracts'
import { db } from '@/lib/db'
import { hmacVerifyAtRest } from '@/lib/at-rest'
/**
 * GET /api/socket-auth — realtime mini-service handshake.
 * requireUser() resolves the session from Bearer header OR cookie.
 * Returns the caller's id plus the conversations it may join and the
 * member roster per conversation (lets the relay fan messages out to
 * `user:<id>` rooms so members learn about brand-new conversations).
 *
 * TEAM RELAY TOKENS: a team session lives only in an httpOnly cookie the
 * browser JS cannot read, so team clients authenticate to the relay with
 * the HMAC token from /api/team/relay-token. When personal authentication
 * fails, the SAME route accepts that token and returns the team member's
 * channel memberships — identical response shape, so the relay needs no
 * changes to carry team-call signaling. The token grants membership
 * resolution only; team message bodies are E2EE and every send still
 * passes the live membership check on the relay side.
 */
export async function GET(req: NextRequest) {
  try {
    const me = await requireUser(req)
    return NextResponse.json(
      await personalAuthResponse(me.id, (toSettings(me).ghostMode ?? false) === true),
    )
  } catch (personalErr) {
    // Not a (valid) consumer session — try the team relay token before
    // giving up. Only Bearer tokens can be team relay tokens; a cookie-only
    // request never is, so the fallback stays cheap for the normal path.
    const auth = req.headers.get('authorization')
    if (auth?.toLowerCase().startsWith('bearer ')) {
      const teamResponse = await teamRelayAuthResponse(auth.slice(7).trim())
      if (teamResponse) return NextResponse.json(teamResponse)
    }
    return errorResponse(personalErr)
  }
}

async function personalAuthResponse(userId: string, ghostMode: boolean): Promise<SocketAuthResponse> {
  const memberships = await db.conversationMember.findMany({
    where: { userId },
    select: { conversationId: true },
  })
  const conversationIds = memberships.map((m) => m.conversationId)

  const allMembers = await db.conversationMember.findMany({
    where: { conversationId: { in: conversationIds } },
    select: { conversationId: true, userId: true },
  })
  const members: Record<string, string[]> = {}
  for (const row of allMembers) {
    ;(members[row.conversationId] ??= []).push(row.userId)
  }

  return {
    userId,
    conversationIds,
    members,
    // GHOST MODE — the relay uses this to exclude the identity from ALL
    // presence broadcasting (online counts, presence events, last-seen).
    ghostMode,
  }
}

/** Verify a team relay token and return the member's channel map (or null). */
async function teamRelayAuthResponse(token: string): Promise<SocketAuthResponse | null> {
  const payload = readRelayToken(token)
  if (!payload) return null
  const member = await db.teamMember.findUnique({ where: { id: payload.memberId } })
  if (!member || member.status !== 'ACTIVE' || member.teamId !== payload.teamId) return null
  const team = await db.team.findUnique({ where: { id: member.teamId } })
  if (!team || team.status !== 'ACTIVE') return null

  const myMemberships = await db.teamConversationMember.findMany({
    where: { memberId: member.id },
    select: { conversationId: true },
  })
  const conversationIds = myMemberships.map((row) => row.conversationId)
  const rows = conversationIds.length
    ? await db.teamConversationMember.findMany({
        where: { conversationId: { in: conversationIds } },
        select: { conversationId: true, memberId: true },
      })
    : []
  const members: Record<string, string[]> = {}
  for (const row of rows) {
    ;(members[row.conversationId] ??= []).push(row.memberId)
  }
  return { userId: member.id, conversationIds, members, ghostMode: false }
}

interface RelayTokenPayload {
  v: number
  memberId: string
  teamId: string
  exp: number
}

function readRelayToken(token: string): RelayTokenPayload | null {
  const dot = token.lastIndexOf('.')
  if (dot <= 0 || dot === token.length - 1) return null
  const payloadB64 = token.slice(0, dot)
  const mac = token.slice(dot + 1)
  let payloadStr: string
  try {
    payloadStr = Buffer.from(payloadB64.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8')
  } catch {
    return null
  }
  if (!hmacVerifyAtRest(payloadStr, mac)) return null
  try {
    const payload = JSON.parse(payloadStr) as RelayTokenPayload
    if (payload?.v !== 1 || typeof payload.memberId !== 'string' || typeof payload.teamId !== 'string') {
      return null
    }
    if (typeof payload.exp !== 'number' || payload.exp < Date.now()) return null
    return payload
  } catch {
    return null
  }
}
