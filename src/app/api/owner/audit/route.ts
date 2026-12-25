// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — GET /api/owner/audit
// OWNER-ONLY console feed (username ∈ OWNER_USERNAMES, currently @ucxp).
//
// What the AI agent / automation actually does is fully observable here:
//   · AccountLedger tail  — every durable DB mutation ever signaled
//     (REGISTER / SYNC / RESTORED / DELETED), hash-chained, no payloads
//     (payloads contain credential material — NEVER shipped)
//   · SecurityEvent tail  — logins, lockdowns, key rotations, ban events,
//     owner-immunity actions
//   · BanRecords          — active + historical device bans (unban target list)
//   · Users               — live account states for the ban-control panel
//   · System              — durability chain check, sync daemon heartbeat,
//     push config presence, process info, server log tail (filtered)
//
// Same rules as every other route: requireUser (session + same-origin),
// plus the owner gate. Read-only. Rate limited. No secrets ever leave.
// ─────────────────────────────────────────────────────────────
import { NextRequest, NextResponse } from 'next/server'
import { readFileSync } from 'fs'
import { db } from '@/lib/db'
import {
  requireUser,
  isOwnerUser,
  HttpError,
  errorResponse,
  checkRate,
  rateKeyFromRequest,
} from '@/lib/auth'
import { verifyChain } from '@/lib/account-durability'
import { getVapid } from '@/lib/push'

export const dynamic = 'force-dynamic'

const TAIL = 80

function tailFileLines(candidates: string[], maxBytes = 24 * 1024): string[] {
  for (const f of candidates) {
    try {
      const raw = readFileSync(f, 'utf8')
      const slice = raw.slice(-maxBytes)
      return slice
        .split('\n')
        .filter(Boolean)
        .slice(-60)
        // REDACT (audit wave 3): pairing codes ride URLs (GET /api/auth/pair/poll?code=…)
        // — short-lived, but they are credentials and must never ship to the
        // owner console log tail. Same for other common query secrets.
        .map((l) => l.replace(/([?&](?:code|q|token|secret)=)[^\s"&]+/gi, '$1[REDACTED]'))
    } catch {
      /* file missing in this runtime — try next */
    }
  }
  return []
}

export async function GET(req: NextRequest) {
  try {
    const me = await requireUser(req)
    if (!isOwnerUser(me)) throw new HttpError(403, 'OWNER CONSOLE — ACCESS RESTRICTED')
    if (!checkRate(`owner-audit:${rateKeyFromRequest(req)}`, 30, 60 * 1000)) {
      throw new HttpError(429, 'TOO MANY REQUESTS')
    }

    const [users, ledger, events, bans, chain] = await Promise.all([
      db.user.findMany({
        select: {
          id: true,
          username: true,
          displayName: true,
          status: true,
          bannedReason: true,
          bannedAt: true,
          lockedUntil: true,
          failedLoginCount: true,
          lastSeenAt: true,
          createdAt: true,
        },
        orderBy: { createdAt: 'asc' },
        // BOUND (audit wave 3): the owner console is a single request —
        // an unbounded findMany serialized the entire directory per open.
        take: 500,
      }),
      db.accountLedger.findMany({
        select: { kind: true, username: true, userId: true, hash: true, createdAt: true },
        orderBy: { createdAt: 'desc' },
        take: TAIL,
      }),
      db.securityEvent.findMany({
        select: { kind: true, detail: true, createdAt: true, user: { select: { username: true } } },
        orderBy: { createdAt: 'desc' },
        take: TAIL,
      }),
      db.banRecord.findMany({
        select: {
          id: true,
          username: true,
          deviceToken: true,
          reason: true,
          category: true,
          confidence: true,
          active: true,
          createdAt: true,
        },
        orderBy: { createdAt: 'desc' },
        take: 50,
      }),
      verifyChain(),
    ])

    // Sync daemon heartbeat (auto-sync-live.mjs writes this every cycle).
    let sync: { ok: boolean; finishedAt: string | null; tail: string } = {
      ok: false,
      finishedAt: null,
      tail: 'no heartbeat file',
    }
    try {
      const raw = JSON.parse(readFileSync('db/sync/auto-sync-status.json', 'utf8')) as {
        ok?: boolean
        finishedAt?: string
        outputTail?: string
      }
      sync = {
        ok: !!raw.ok,
        finishedAt: raw.finishedAt ?? null,
        tail: (raw.outputTail ?? '').split('\n').slice(-4).join(' | '),
      }
    } catch {
      /* heartbeat missing — daemon not started in this runtime */
    }

    // Server log tail — the operational footprint (request lines + script
    // markers). Both dev (dev.log) and production (server.log) runtimes covered.
    const logTail = tailFileLines(['dev.log', 'server.log'])

    const vapid = getVapid()

    return NextResponse.json(
      {
        users: users.map((u) => ({
          ...u,
          isOwner: u.username === me.username,
        })),
        ledger,
        securityEvents: events,
        bans: bans.map((b) => ({ ...b, deviceToken: b.deviceToken ? b.deviceToken.slice(0, 8) + '…' : null })),
        chain,
        system: {
          uptimeSec: Math.round(process.uptime()),
          node: process.version,
          sync,
          pushConfigured: !!vapid,
          logTail,
          generatedAt: new Date().toISOString(),
        },
      },
      { headers: { 'Cache-Control': 'no-store' } },
    )
  } catch (err) {
    return errorResponse(err)
  }
}
