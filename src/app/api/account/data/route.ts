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
    // sizes — heavy on the DB. Rate-limit it.
    if (!checkRate(`data-export:${me.id}`, 5, 60_000)) throw new HttpError(429, 'RATE LIMITED')
    const [memberships, msgCount, mediaAssets, contactCount, sessionCount, ledgerRows] =
      await Promise.all([
        db.conversationMember.findMany({
          where: { userId: me.id },
          include: { conversation: { select: { type: true } } },
        }),
        db.message.count({ where: { senderId: me.id } }),
        db.mediaAsset.findMany({ where: { ownerId: me.id }, select: { size: true, storagePath: true, ciphertext: true } }),
        db.contact.count({ where: { ownerId: me.id } }),
        db.session.count({ where: { userId: me.id } }),
        db.accountLedger.findMany({
          where: { userId: me.id },
          orderBy: { createdAt: 'asc' },
          select: { createdAt: true },
        }),
      ])

    const direct = memberships.filter((m) => m.conversation.type === 'DIRECT').length
    const groups = memberships.filter((m) => m.conversation.type === 'GROUP').length

    let inlineBytes = 0
    let diskFiles = 0
    let diskBytes = 0
    for (const a of mediaAssets) {
      if (a.storagePath && existsSync(a.storagePath)) {
        diskFiles += 1
        try {
          diskBytes += statSync(a.storagePath).size
        } catch {
          /* file vanished — skip */
        }
      } else {
        inlineBytes += a.ciphertext.length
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
        mediaAssets: mediaAssets.length,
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
