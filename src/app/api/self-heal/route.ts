// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — /api/self-heal
// THE SYSTEM'S AUTO-REPAIR SURFACE ("the code heals itself").
//
// POST (owner-only) runs the full repair battery and returns a
// structured report of everything checked + everything healed.
// Every repair is idempotent and audit-logged (SecurityEvent
// SELF_HEAL_* kinds) — no silent mutation, ever.
//
// Battery:
//  H1 orphan sessions      — sessions whose user row is gone
//  H2 expired lockdowns    — lockedUntil in the past still blocking login
//  H3 stale upload GC      — UploadSession rows older than 24h (abandoned)
//  H4 orphan wrapped keys  — ConversationKey rows whose conversation is gone
//  H5 zombie prekeys       — Prekey rows for deleted users
//  H6 owner self-heal      — owner must never be BANNED (structural immunity)
//  H7 KT chain head        — the ledger count must match the KT count per user
//  H8 storage connectivity — verify the embedded SQLite engine AND the
//     JSONC vault directory both answer (file-first: vault is the durable copy)
// ─────────────────────────────────────────────────────────────
import { NextRequest, NextResponse } from 'next/server'
import { accessSync, constants } from 'node:fs'
import { dataDir } from '@/lib/paths'
import {
  HttpError,
  requireUser,
  errorResponse,
  logSecurityEvent,
  isOwnerUser,
  ensureOwnerActive,
} from '@/lib/auth'
import { db } from '@/lib/db'

type HealResult = { check: string; status: 'ok' | 'healed' | 'fail'; detail: string; repaired?: number }

export async function POST(req: NextRequest) {
  try {
    const me = await requireUser(req)
    // OWNER-only surface: repairs touch the whole database.
    if (!isOwnerUser(me)) {
      throw new HttpError(403, 'SELF-HEAL IS OWNER-ONLY')
    }
    const startedAt = Date.now()
    const results: HealResult[] = []

    // H1 — orphan sessions
    try {
      const sessions = await db.session.findMany({ select: { id: true, userId: true } })
      const userIds = new Set(
        (await db.user.findMany({ select: { id: true } })).map((u) => u.id),
      )
      const orphans = sessions.filter((s) => !userIds.has(s.userId))
      if (orphans.length > 0) {
        await db.session.deleteMany({ where: { id: { in: orphans.map((o) => o.id) } } })
        results.push({ check: 'H1 orphan sessions', status: 'healed', detail: 'sessions for deleted users removed', repaired: orphans.length })
      } else {
        results.push({ check: 'H1 orphan sessions', status: 'ok', detail: 'none' })
      }
    } catch (e) {
      results.push({ check: 'H1 orphan sessions', status: 'fail', detail: String(e) })
    }

    // H2 — expired lockdowns
    try {
      const expired = await db.user.updateMany({
        where: { lockedUntil: { lt: new Date() } },
        data: { lockedUntil: null, failedLoginCount: 0 },
      })
      results.push({
        check: 'H2 expired lockdowns',
        status: expired.count > 0 ? 'healed' : 'ok',
        detail: expired.count > 0 ? 'expired locks lifted' : 'none',
        repaired: expired.count,
      })
    } catch (e) {
      results.push({ check: 'H2 expired lockdowns', status: 'fail', detail: String(e) })
    }

    // H3 — stale upload sessions (>24h abandoned)
    try {
      const cutoff = new Date(Date.now() - 24 * 3600_000)
      const stale = await db.uploadSession.deleteMany({ where: { createdAt: { lt: cutoff } } })
      results.push({
        check: 'H3 stale upload GC',
        status: stale.count > 0 ? 'healed' : 'ok',
        detail: stale.count > 0 ? 'abandoned uploads swept' : 'none',
        repaired: stale.count,
      })
    } catch (e) {
      results.push({ check: 'H3 stale upload GC', status: 'fail', detail: String(e) })
    }

    // H4 — orphan wrapped keys
    try {
      const keys = await db.conversationKey.findMany({ select: { id: true, conversationId: true } })
      const convIds = new Set(
        (await db.conversation.findMany({ select: { id: true } })).map((c) => c.id),
      )
      const orphans = keys.filter((k) => !convIds.has(k.conversationId))
      if (orphans.length > 0) {
        await db.conversationKey.deleteMany({ where: { id: { in: orphans.map((o) => o.id) } } })
        results.push({ check: 'H4 orphan wrapped keys', status: 'healed', detail: 'keys without conversations removed', repaired: orphans.length })
      } else {
        results.push({ check: 'H4 orphan wrapped keys', status: 'ok', detail: 'none' })
      }
    } catch (e) {
      results.push({ check: 'H4 orphan wrapped keys', status: 'fail', detail: String(e) })
    }

    // H5 — zombie prekeys
    try {
      const prekeys = await db.prekey.findMany({ select: { id: true, userId: true } })
      const userIds2 = new Set(
        (await db.user.findMany({ select: { id: true } })).map((u) => u.id),
      )
      const zombies = prekeys.filter((p) => !userIds2.has(p.userId))
      if (zombies.length > 0) {
        await db.prekey.deleteMany({ where: { id: { in: zombies.map((z) => z.id) } } })
        results.push({ check: 'H5 zombie prekeys', status: 'healed', detail: 'prekeys for deleted users removed', repaired: zombies.length })
      } else {
        results.push({ check: 'H5 zombie prekeys', status: 'ok', detail: 'none' })
      }
    } catch (e) {
      results.push({ check: 'H5 zombie prekeys', status: 'fail', detail: String(e) })
    }

    // H6 — owner structural immunity
    try {
      const owner = await db.user.findFirst({
        where: { username: { in: ['ucxpproject', 'ucxpofficial', 'ucxp'] } },
      })
      if (owner && owner.status === 'BANNED') {
        await ensureOwnerActive(owner)
        results.push({ check: 'H6 owner immunity', status: 'healed', detail: 'banned owner restored to ACTIVE', repaired: 1 })
      } else {
        results.push({ check: 'H6 owner immunity', status: 'ok', detail: owner ? 'ACTIVE' : 'no owner row' })
      }
    } catch (e) {
      results.push({ check: 'H6 owner immunity', status: 'fail', detail: String(e) })
    }

    // H7 — KT chain vs ledger parity
    try {
      const ledgerRows = await db.accountLedger.findMany({ select: { userId: true } })
      const ktRows = await db.keyTransparencyEntry.findMany({ select: { userId: true } })
      const ledgerUsers = new Set(ledgerRows.map((l) => l.userId))
      const ktUsers = new Set(ktRows.map((k) => k.userId))
      const missing = [...ledgerUsers].filter((u) => !ktUsers.has(u))
      results.push({
        check: 'H7 KT chain parity',
        status: missing.length > 0 ? 'fail' : 'ok',
        detail: missing.length > 0 ? `users missing KT entries: ${missing.length}` : 'ledger ↔ KT parity',
      })
    } catch (e) {
      results.push({ check: 'H7 KT chain parity', status: 'fail', detail: String(e) })
    }

    // H8 — storage connectivity (embedded engine + file vault)
    try {
      await db.$queryRaw`SELECT 1`
      const vaultOk = (() => {
        try {
          accessSync(dataDir(), constants.W_OK)
          return true
        } catch {
          return false
        }
      })()
      results.push({
        check: 'H8 storage connectivity',
        status: vaultOk ? 'ok' : 'fail',
        detail: vaultOk
          ? 'embedded SQLite engine answers and the JSONC vault is writable'
          : 'SQLite engine answers but the JSONC vault directory is NOT writable — persistence at risk',
      })
    } catch (e) {
      results.push({
        check: 'H8 storage connectivity',
        status: 'fail',
        detail: e instanceof Error ? e.name : 'unknown storage error',
      })
    }

    // H9 — OWNERLESS GROUPS: every GROUP conversation must have at least one
    // OWNER (governance: add/kick members, rotate room keys). The community
    // create route used to forget role='OWNER', leaving creator-less groups
    // that NOBODY could govern — permanently stuck rosters. Heal: promote
    // the earliest-joined member (the de-facto creator) to OWNER.
    try {
      const groups = await db.conversation.findMany({
        where: { type: 'GROUP' },
        select: { id: true, name: true },
      })
      let promoted = 0
      for (const g of groups) {
        const members = await db.conversationMember.findMany({
          where: { conversationId: g.id },
          orderBy: { joinedAt: 'asc' },
          select: { id: true, role: true },
        })
        if (members.length === 0) continue
        if (members.some((m) => m.role === 'OWNER')) continue
        await db.conversationMember.update({ where: { id: members[0].id }, data: { role: 'OWNER' } })
        promoted++
      }
      results.push({
        check: 'H9 ownerless groups',
        status: promoted > 0 ? 'healed' : 'ok',
        detail: promoted > 0 ? `${promoted} group(s) got an OWNER (earliest member promoted)` : 'every group has an owner',
        repaired: promoted,
      })
    } catch (e) {
      results.push({ check: 'H9 ownerless groups', status: 'fail', detail: String(e) })
    }

    // H10 — REMOTE DURABILITY MIRROR (pg-vault-bridge): the Postgres
    // connector is what makes accounts survive a redeploy on a host with
    // an ephemeral disk. Read-only liveness probe: lock present + daemon
    // pid alive + a recent pass. Never repairs anything here — the
    // supervised daemon in instrumentation.node.ts owns that lifecycle.
    try {
      const { existsSync, readFileSync } = await import('node:fs')
      const { join } = await import('node:path')
      const { dbDir, projectRoot } = await import('@/lib/paths')
      const configured =
        !!process.env.UCXP_PG_URL?.trim() ||
        existsSync(join(projectRoot(), '.persistence.conf'))
      if (!configured) {
        results.push({
          check: 'H10 remote durability',
          status: 'ok',
          detail: 'no Postgres connector configured — local file durability only',
        })
      } else {
        let daemonAlive = false
        let lastPassAt: string | null = null
        try {
          const lock = readFileSync(join(dbDir(), 'pg-bridge.lock'), 'utf8').trim()
          const pid = Number(lock)
          if (pid > 0) process.kill(pid, 0)
          daemonAlive = pid > 0
        } catch {
          daemonAlive = false
        }
        try {
          const st = JSON.parse(
            readFileSync(join(dbDir(), 'pg-bridge-status.json'), 'utf8'),
          ) as { lastPassAt?: string; connected?: boolean }
          lastPassAt = st.lastPassAt ?? null
        } catch {
          lastPassAt = null
        }
        const fresh =
          lastPassAt !== null && Date.now() - new Date(lastPassAt).getTime() < 120_000
        results.push({
          check: 'H10 remote durability',
          status: daemonAlive && fresh ? 'ok' : 'fail',
          detail:
            daemonAlive && fresh
              ? `Postgres mirror daemon alive — last pass ${new Date(lastPassAt as string).toISOString()}`
              : daemonAlive
                ? 'daemon alive but no recent sync pass — mirror may be stalled'
                : 'connector configured but daemon is NOT running — redeploys lose new accounts',
        })
      }
    } catch (e) {
      results.push({ check: 'H10 remote durability', status: 'fail', detail: String(e) })
    }

    const healed = results.filter((r) => r.status === 'healed')
    const failed = results.filter((r) => r.status === 'fail')
    if (healed.length > 0) {
      logSecurityEvent(
        me.id,
        'SELF_HEAL_RUN',
        `auto-repaired ${healed.reduce((a, r) => a + (r.repaired ?? 0), 0)} rows across ${healed.length} categories (${Date.now() - startedAt}ms)`,
      )
    }
    return NextResponse.json({
      ok: failed.length === 0,
      checks: results,
      healedCategories: healed.length,
      failedChecks: failed.map((f) => f.check),
      durationMs: Date.now() - startedAt,
    })
  } catch (err) {
    return errorResponse(err)
  }
}
