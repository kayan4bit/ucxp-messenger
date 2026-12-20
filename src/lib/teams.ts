import 'server-only'
import { NextRequest, NextResponse } from 'next/server'
import { createHash, randomBytes } from 'crypto'
import type { Team, TeamMember, TeamSession } from '@prisma/client'
import { db } from '@/lib/db'
import { HttpError } from '@/lib/auth'

// ─────────────────────────────────────────────────────────────
// TEAMS — the isolated `username@team` identity universe.
//
// Hard isolation rules enforced here:
//   • Team credentials live in TeamMember, never in User. A team
//     session can never resolve a consumer account and vice versa
//     (different cookie, different table, different helpers).
//   • Every team query is scoped by teamId from the SESSION, never
//     from a request parameter, so one team cannot read another.
//   • Governance (provision / approve / suspend / remove / reset /
//     settings / transfer) requires the ACTIVE MANAGER role — the
//     single-manager rule. There is exactly one MANAGER row per team
//     (partial unique index) and the last manager cannot be removed
//     (guard trigger).
// ─────────────────────────────────────────────────────────────

export const TEAM_SESSION_COOKIE = 'ucxp_team_session'
export const TEAM_SESSION_TTL_MS = 1000 * 60 * 60 * 12
export const TEAM_SESSION_TTL_REMEMBER_MS = 1000 * 60 * 60 * 24 * 14
export const TEAM_LOCKOUT_THRESHOLD = 6
export const TEAM_LOCKOUT_MS = 15 * 60 * 1000

export const TEAM_SLUG_RE = /^[a-z0-9][a-z0-9-]{1,30}[a-z0-9]$/
export const TEAM_USERNAME_RE = /^[a-z0-9_]{3,24}$/

/** `alex@acme` → { username: 'alex', slug: 'acme' }. Null when malformed. */
export function parseTeamHandle(raw: unknown): { username: string; slug: string } | null {
  if (typeof raw !== 'string') return null
  const value = raw.trim().toLowerCase()
  const at = value.lastIndexOf('@')
  if (at <= 0 || at === value.length - 1) return null
  const username = value.slice(0, at)
  const slug = value.slice(at + 1)
  if (!TEAM_USERNAME_RE.test(username) || !TEAM_SLUG_RE.test(slug)) return null
  return { username, slug }
}

export function teamTokenHash(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex')
}

export function readTeamToken(req: NextRequest): string | null {
  const auth = req.headers.get('authorization')
  if (auth?.toLowerCase().startsWith('bearer ')) return auth.slice(7).trim() || null
  return req.cookies.get(TEAM_SESSION_COOKIE)?.value ?? null
}

function isHttps(req: NextRequest | undefined): boolean {
  if (!req) return false
  const proto = req.headers.get('x-forwarded-proto')?.split(',')[0]?.trim().toLowerCase()
  if (proto) return proto === 'https'
  try {
    return req.nextUrl.protocol === 'https:'
  } catch {
    return false
  }
}

export function attachTeamCookie(
  res: NextResponse,
  token: string,
  rememberMe: boolean,
  req?: NextRequest,
): NextResponse {
  res.cookies.set(TEAM_SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: isHttps(req),
    path: '/',
    maxAge: rememberMe ? TEAM_SESSION_TTL_REMEMBER_MS / 1000 : undefined,
  })
  return res
}

export function clearTeamCookie(res: NextResponse, req?: NextRequest): NextResponse {
  res.cookies.set(TEAM_SESSION_COOKIE, '', {
    httpOnly: true,
    sameSite: 'lax',
    secure: isHttps(req),
    path: '/',
    maxAge: 0,
  })
  return res
}

export async function createTeamSession(
  member: TeamMember,
  rememberMe: boolean,
  deviceClass: string | null,
): Promise<{ session: TeamSession; token: string }> {
  const token = randomBytes(32).toString('hex')
  const session = await db.teamSession.create({
    data: {
      token: teamTokenHash(token),
      memberId: member.id,
      teamId: member.teamId,
      deviceClass,
      expiresAt: new Date(Date.now() + (rememberMe ? TEAM_SESSION_TTL_REMEMBER_MS : TEAM_SESSION_TTL_MS)),
    },
  })
  return { session, token }
}

export interface TeamContext {
  member: TeamMember
  team: Team
  session: TeamSession
}

/** Resolve the caller's team session, or null. Never throws. */
export async function getTeamContext(req: NextRequest): Promise<TeamContext | null> {
  const token = readTeamToken(req)
  if (!token) return null
  const session = await db.teamSession.findUnique({ where: { token: teamTokenHash(token) } })
  if (!session || session.revokedAt || session.expiresAt.getTime() < Date.now()) return null
  const member = await db.teamMember.findUnique({ where: { id: session.memberId } })
  if (!member || member.status !== 'ACTIVE') return null
  const team = await db.team.findUnique({ where: { id: member.teamId } })
  if (!team || team.status !== 'ACTIVE') return null
  // Session/team binding: a token minted for team A can never act on team B.
  if (session.teamId !== team.id) return null
  void db.teamSession
    .update({ where: { id: session.id }, data: { lastUsedAt: new Date() } })
    .catch(() => undefined)
  return { member, team, session }
}

/** Authenticated team member (any role). */
export async function requireTeamMember(req: NextRequest): Promise<TeamContext> {
  const ctx = await getTeamContext(req)
  if (!ctx) throw new HttpError(401, 'TEAM AUTHENTICATION REQUIRED')
  return ctx
}

/** The single manager of the team. Every governance route uses this. */
export async function requireTeamManager(req: NextRequest): Promise<TeamContext> {
  const ctx = await requireTeamMember(req)
  if (ctx.member.role !== 'MANAGER') {
    throw new HttpError(403, 'ONLY THE TEAM MANAGER MAY DO THAT')
  }
  return ctx
}

export async function logTeamAudit(
  teamId: string,
  actorId: string | null,
  action: string,
  detail?: string,
): Promise<void> {
  await db.teamAudit
    .create({ data: { teamId, actorId, action, detail: detail ?? null } })
    .catch(() => undefined)
}

// ── DTOs live in team-contracts.ts so client components can share them.
export {
  toTeamDTO,
  toTeamMemberDTO,
  toTeamConversationDTO,
} from '@/lib/team-contracts'
export type {
  TeamDTO,
  TeamMemberDTO,
  TeamConversationDTO,
  TeamMessageDTO,
} from '@/lib/team-contracts'

export function isTeamManager(member: { role: string }): boolean {
  return member.role === 'MANAGER'
}

/** Guard used by the chat routes: the caller must belong to the conversation. */
export async function assertConversationMembership(
  conversationId: string,
  memberId: string,
  teamId: string,
): Promise<void> {
  const conversation = await db.teamConversation.findFirst({
    where: { id: conversationId, teamId },
    select: { id: true },
  })
  if (!conversation) throw new HttpError(404, 'CONVERSATION NOT FOUND')
  const membership = await db.teamConversationMember.findUnique({
    where: { conversationId_memberId: { conversationId, memberId } },
    select: { id: true },
  })
  if (!membership) throw new HttpError(403, 'NOT A MEMBER OF THIS CONVERSATION')
}
