// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — GET /api/account/data
// "My data" — a LIVE database pull for the signed-in user: the
// profile row, per-user counts, storage footprint and the
// durability ledger anchor. Proof that every user has their own
// place in the database that pulls back after every update.
// ─────────────────────────────────────────────────────────────
import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { requireUser, errorResponse, HttpError, checkRate } from '@/lib/auth'
import { MyDataDTO } from '@/lib/contracts'
import { verifyChain } from '@/lib/account-durability'
import { existsSync, statSync } from 'fs'
import { join } from 'path'
import { dbDir } from '@/lib/paths'

// Disk-backed media assets live under db/uploads/<asset>.bin (audit L-18:
// the dead UPLOAD_DIR placeholder is gone — the path is owned by the
// media routes; storage stats below read the DB rows directly).

export async function GET(req: NextRequest) {
  try {
    const me = await requireUser(req)

    // AUDIT C6-L5: this export pulls EVERY inline ciphertext just to measure
    // sizes — heavy on the DB. Rate-limit it. BUG FIX (user report: "failed to
    // pull data"): the settings panel re-pulls this on every open, and the old
    // 5/60s ceiling turned normal navigation into RATE LIMITED → "Failed to
    // pull your data". Read-only stats for the signed-in user; 30/min is ample
    // headroom while still bounding the DB cost.
    if (!checkRate(`data-export:${me.id}`, 30, 60_000)) throw new HttpError(429, 'RATE LIMITED')
    const [memberships, msgCount, contactCount, sessionCount, ledgerRows, inlineAgg, diskPaths] =
      await Promise.all([
        db.conversationMember.findMany({
          where: { userId: me.id },
          include: { conversation: { select: { type: true } } },
        }),
        db.message.count({ where: { senderId: me.id } }),
        db.contact.count({ where: { ownerId: me.id } }),
        db.session.count({ where: { userId: me.id } }),
        db.accountLedger.findMany({
          where: { userId: me.id },
          orderBy: { createdAt: 'asc' },
          select: { createdAt: true },
        }),
        // PERF (faster pull): SUM(LENGTH(ciphertext)) in SQL instead of
        // shipping every inline base64 blob to the app layer just to
        // measure it — the old path moved megabytes per request.
        // BUGFIX (2026-12-30 e2e, Postgres engine): the identifiers MUST be
        // quoted. PostgreSQL folds unquoted `MediaAsset`/`ownerId` to
        // lowercase (42P01: relation "mediaasset" does not exist) and the
        // whole export 500'd for EVERY user on the production engine — the
        // query only worked on the legacy SQLite engine, which is
        // case-insensitive. Quoted = correct on both.
        db.$queryRaw<{ files: number | bigint; bytes: number | bigint }[]>`
          SELECT COUNT(*) AS files, COALESCE(SUM(LENGTH("ciphertext")), 0) AS bytes
          FROM "MediaAsset" WHERE "ownerId" = ${me.id} AND "storagePath" IS NULL`,
        db.mediaAsset.findMany({
          where: { ownerId: me.id, storagePath: { not: null } },
          select: { storagePath: true },
        }),
      ])

    const mediaAssets = inlineAgg[0]?.files
      ? Number(inlineAgg[0].files) + diskPaths.length
      : diskPaths.length

    const direct = memberships.filter((m) => m.conversation.type === 'DIRECT').length
    const groups = memberships.filter((m) => m.conversation.type === 'GROUP').length

    const inlineBytes = Number(inlineAgg[0]?.bytes ?? 0)
    let diskFiles = 0
    let diskBytes = 0
    for (const a of diskPaths) {
      if (a.storagePath && existsSync(a.storagePath)) {
        diskFiles += 1
        try {
          diskBytes += statSync(a.storagePath).size
        } catch {
          /* file vanished — skip */
        }
      }
    }

    const chain = await verifyChain(me.id)

    const dto: MyDataDTO = {
      account: {
        id: me.id,
        username: me.username,
        displayName: me.displayName,
        createdAt: me.createdAt.toISOString(),
        hasAvatar: !!me.avatar,
        isTest: me.isTest,
      },
      counts: {
        conversations: memberships.length,
        direct,
        groups,
        messagesSent: msgCount,
        mediaAssets,
        contacts: contactCount,
        sessions: sessionCount,
        ledgerEntries: ledgerRows.length,
      },
      storage: { inlineBytes, diskFiles, diskBytes },
      ledger: {
        firstSignalAt: ledgerRows.length > 0 ? ledgerRows[0].createdAt.toISOString() : null,
        lastSignalAt:
          ledgerRows.length > 0 ? ledgerRows[ledgerRows.length - 1].createdAt.toISOString() : null,
        chainOk: chain.ok,
        diskSnapshot: existsSync(join(dbDir(), 'accounts', `${me.id}.json`)),
        permanent: !me.isTest,
      },
    }
    return NextResponse.json({ data: dto })
  } catch (err) {
    return errorResponse(err)
  }
}
