// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — /api/internal/vault-sync (relay → app ingest)
//
// Server-to-server only, gated by UCXP_SYNC_TOKEN (timing-safe
// compare, same as /api/internal/presence). This is the REPLAY
// TARGET for the operator-run remote vault relay: an operator
// machine that collected sealed account snapshots from a live host
// can push them into ANY database this app is connected to —
// including a fresh deployment after a rebuild.
//
// Body:
//   { kind: 'REGISTER'|'SYNC'|'RESTORED',
//     sealedSnapshot: sealAtRest(JSON.stringify(AccountSnapshot)) }
//     → openAtRest → structural validation (validSnapshot) →
//       restoreFromSnapshot (CREATE-ONLY — an existing live account is
//       never overwritten by an older replayed snapshot, ISA-002).
//   { kind: 'DELETED', userId, username? }
//     → purge the account's rows, then write a DURABLE ledger tombstone
//       (tombstoneAccount) so reconcile can never resurrect it (ISA-011).
//
// The relay only ever handles SEALED ciphertext, so this endpoint is
// the only place the at-rest key opens a payload — server-side only,
// never logged, never echoed back.
// ─────────────────────────────────────────────────────────────
import { NextRequest, NextResponse } from 'next/server'
import { timingSafeEqual } from 'crypto'
import { rmSync } from 'fs'
import { checkRate, errorResponse, HttpError, assertBoundedBody } from '@/lib/auth'
import { resolveSyncToken } from '@/lib/sync-token'
import { openAtRest } from '@/lib/at-rest'
import {
  restoreFromSnapshot,
  tombstoneAccount,
  validSnapshot,
  type AccountSnapshot,
} from '@/lib/account-durability'
import { purgeUserFiles, writeGroupFile, writeMailboxFile } from '@/lib/entity-store'
import { revokeRealtimeMembership } from '@/lib/realtime-revoke'
import { db } from '@/lib/db'

const SYNC_TOKEN = resolveSyncToken()

function tokenOk(supplied: string): boolean {
  if (!SYNC_TOKEN || !supplied) return false
  const a = Buffer.from(supplied, 'utf8')
  const b = Buffer.from(SYNC_TOKEN, 'utf8')
  return a.length === b.length && timingSafeEqual(a, b)
}

interface VaultSyncBody {
  kind?: string
  sealedSnapshot?: string
  userId?: string
  username?: string | null
}

const MAX_SYNC_BODY = 1_500_000 // sealed snapshot ≈ avatar(≤400KB b64) + keys + hash

/** Delete every row that references the user (mirrors DELETE /api/account). */
async function purgeAccountRows(userId: string): Promise<void> {
  await db.session.deleteMany({ where: { userId } })
  await db.contact.deleteMany({ where: { OR: [{ ownerId: userId }, { targetUserId: userId }] } })
  const ownedAssets = await db.mediaAsset.findMany({
    where: { ownerId: userId },
    select: { id: true, storagePath: true },
  })
  for (const a of ownedAssets) {
    if (a.storagePath) {
      try {
        rmSync(a.storagePath, { force: true })
      } catch {
        /* best-effort disk unlink */
      }
    }
    await db.mediaAsset.delete({ where: { id: a.id } }).catch(() => {})
  }
  await db.uploadSession.deleteMany({ where: { ownerId: userId } })
  await db.matrixLink.deleteMany({ where: { userId } })
  // Remove only this user's messages; the peer keeps their side of a DIRECT
  // conversation (ISA-018) and no other member's media is touched.
  await db.message.deleteMany({ where: { senderId: userId } })
  await db.conversationKey.deleteMany({
    where: { OR: [{ forUserId: userId }, { fromUserId: userId }] },
  })
  const memberships = await db.conversationMember.findMany({
    where: { userId },
    select: { conversation: { select: { type: true } }, conversationId: true },
  })
  await db.conversationMember.deleteMany({ where: { userId } })
  // F5 parity with DELETE /api/account: evict live sockets, rotate rooms the
  // user left and refresh their mirror files.
  for (const m of memberships) {
    await revokeRealtimeMembership(userId, m.conversationId).catch(() => {})
    if (m.conversation.type === 'GROUP') {
      const remaining = await db.conversationMember.count({
        where: { conversationId: m.conversationId },
      })
      if (remaining === 0) {
        await db.conversation.delete({ where: { id: m.conversationId } }).catch(() => {})
      } else {
        await db.conversation
          .update({
            where: { id: m.conversationId },
            data: { keyEpoch: { increment: 1 }, updatedAt: new Date() },
          })
          .catch(() => {})
        await writeGroupFile(m.conversationId)
      }
    }
  }
  const orphans = await db.conversation.findMany({
    where: { type: 'DIRECT', members: { none: {} } },
    select: { id: true },
  })
  for (const c of orphans) {
    await db.conversation.delete({ where: { id: c.id } }).catch(() => {})
  }
}

export async function POST(req: NextRequest) {
  try {
    const supplied = req.headers.get('x-ucxp-sync-token') ?? ''
    if (!tokenOk(supplied)) throw new HttpError(401, 'SYNC TOKEN REQUIRED')
    if (!checkRate('internal-vault-sync', 600, 60 * 1000)) {
      throw new HttpError(429, 'RATE LIMITED')
    }
    assertBoundedBody(req, MAX_SYNC_BODY)
    const body = (await req.json().catch(() => null)) as VaultSyncBody | null
    if (!body || typeof body !== 'object') throw new HttpError(400, 'INVALID BODY')

    if (body.kind === 'DELETED') {
      if (typeof body.userId !== 'string' || !body.userId || body.userId.length > 128) {
        throw new HttpError(400, 'userId REQUIRED FOR TOMBSTONE')
      }
      const existing = await db.user.findUnique({
        where: { id: body.userId },
        select: { id: true, username: true },
      })
      if (existing) {
        // Collect surviving DIRECT peers so their mailbox mirrors refresh.
        const directMemberships = await db.conversationMember.findMany({
          where: { userId: existing.id, conversation: { type: 'DIRECT' } },
          select: { conversationId: true },
        })
        const directIds = directMemberships.map((m) => m.conversationId)
        const peers = directIds.length
          ? await db.conversationMember.findMany({
              where: { conversationId: { in: directIds }, userId: { not: existing.id } },
              select: { userId: true },
            })
          : []
        await purgeAccountRows(existing.id)
        await db.user.delete({ where: { id: existing.id } })
        await tombstoneAccount(existing.id, existing.username)
        purgeUserFiles(existing.id, existing.username)
        for (const p of peers) await writeMailboxFile(p.userId)
        return NextResponse.json({ ok: true, removed: existing.username })
      }
      // No live row — still write the durable tombstone so a stale ledger
      // snapshot or disk mirror cannot resurrect the account on reconcile.
      await tombstoneAccount(body.userId, typeof body.username === 'string' ? body.username : null)
      return NextResponse.json({ ok: true, removed: null })
    }

    if (typeof body.sealedSnapshot !== 'string' || !body.sealedSnapshot) {
      throw new HttpError(400, 'sealedSnapshot REQUIRED')
    }
    const plain = openAtRest(body.sealedSnapshot)
    if (!plain) throw new HttpError(400, 'UNSEAL FAILED — AT-REST KEY MISMATCH?')
    let snap: AccountSnapshot
    try {
      snap = JSON.parse(plain) as AccountSnapshot
    } catch {
      throw new HttpError(400, 'SEALED PAYLOAD IS NOT VALID JSON')
    }
    if (!validSnapshot(snap)) throw new HttpError(400, 'SNAPSHOT FAILED STRUCTURAL VALIDATION')

    // ISA-002: replay is CREATE-ONLY. Never overwrite an existing account
    // (by id or by claimed username) with an older/time-shifted snapshot.
    const existingById = await db.user.findUnique({
      where: { id: snap.id },
      select: { id: true, username: true },
    })
    const existingByName = snap.username
      ? await db.user.findUnique({ where: { username: snap.username }, select: { id: true } })
      : null
    if (existingById || existingByName) {
      return NextResponse.json({
        ok: true,
        restored: existingById?.username ?? null,
        id: existingById?.id ?? snap.id,
        skipped: 'ACCOUNT EXISTS — OVERWRITE REFUSED',
      })
    }
    // Tombstoned identities are never resurrected by a replayed snapshot.
    const latestLedger = await db.accountLedger.findFirst({
      where: { userId: snap.id },
      orderBy: { createdAt: 'desc' },
      select: { kind: true },
    })
    if (latestLedger?.kind === 'DELETED') {
      return NextResponse.json({ ok: true, restored: null, id: snap.id, skipped: 'ACCOUNT TOMBSTONED' })
    }

    const user = await restoreFromSnapshot(snap, { createOnly: true })
    // A concurrent writer may have created the row between the checks above.
    if (user.passwordHash !== snap.passwordHash || user.vaultBlob !== snap.vaultBlob) {
      return NextResponse.json({
        ok: true,
        restored: user.username,
        id: user.id,
        skipped: 'ACCOUNT EXISTS — OVERWRITE REFUSED',
      })
    }
    return NextResponse.json({ ok: true, restored: user.username, id: user.id })
  } catch (err) {
    return errorResponse(err)
  }
}
