// GET /api/team/socket-auth — resolve a TEAM relay token for the realtime
// relay's socket handshake (Bearer-only; the relay has no cookies).
//
// Verifies the HMAC relay token minted by /api/team/relay-token, then
// re-checks member + team status against the database on EVERY call (the
// relay re-authenticates each socket every ~22s, so a suspended or removed
// member is evicted within one sweep). Returns the same shape the personal
// /api/socket-auth returns — the relay is identity-agnostic and needs no
// changes to carry team-call signaling.
import { NextRequest, NextResponse } from 'next/server'
import { errorResponse } from '@/lib/auth'
import { db } from '@/lib/db'
import { hmacVerifyAtRest } from '@/lib/at-rest'

interface RelayTokenPayload {
  v: number
  memberId: string
  teamId: string
  exp: number
}

function readRelayToken(req: NextRequest): RelayTokenPayload | null {
  const auth = req.headers.get('authorization')
  if (!auth?.toLowerCase().startsWith('bearer ')) return null
  const token = auth.slice(7).trim()
  const dot = token.lastIndexOf('.')
  if (dot <= 0 || dot === token.length - 1) return null
  const [payloadB64, mac] = [token.slice(0, dot), token.slice(dot + 1)]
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

export async function GET(req: NextRequest) {
  try {
    const payload = readRelayToken(req)
    if (!payload) {
      return NextResponse.json({ error: 'INVALID RELAY TOKEN' }, { status: 401 })
    }

    const member = await db.teamMember.findUnique({ where: { id: payload.memberId } })
    if (!member || member.status !== 'ACTIVE' || member.teamId !== payload.teamId) {
      return NextResponse.json({ error: 'MEMBER NOT ACTIVE' }, { status: 401 })
    }
    const team = await db.team.findUnique({ where: { id: member.teamId } })
    if (!team || team.status !== 'ACTIVE') {
      return NextResponse.json({ error: 'TEAM NOT ACTIVE' }, { status: 401 })
    }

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

    return NextResponse.json({
      userId: member.id,
      conversationIds,
      members,
      ghostMode: false,
    })
  } catch (err) {
    return errorResponse(err)
  }
}
