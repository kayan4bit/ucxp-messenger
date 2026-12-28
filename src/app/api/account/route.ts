// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — DELETE /api/account
// Irreversible account deletion (the right-to-erasure path).
//
//   body { password }   — real accounts must re-authenticate with
//                         their scrypt password (401 WRONG PASSWORD on
//                         mismatch, 400 when missing); test artifacts
//                         (isTest) skip the password check.
//
// The wipe: sessions, contacts (owner+target), every DIRECT
// conversation containing the user (with all messages, wrapped keys
// and referenced media assets + their disk files), group memberships
// (remaining groups get a keyEpoch bump), owned media assets and
// upload sessions (with disk files), and the Matrix link row.
// KEPT: KeyTransparencyEntry rows (hash-chain
// integrity, no plaintext PII) and BanRecords (ban enforcement
// survives deletion). The AccountLedger gets a DELETED tombstone so
// the boot reconcile never resurrects the account; the entity-store
// mirror files are purged too.
// ─────────────────────────────────────────────────────────────
import { NextRequest, NextResponse } from 'next/server'
import {
  HttpError,
  requireUser,
  verifyPassword,
  errorResponse,
  clearSessionCookie,
  checkRate,
  assertBoundedBody,
  isOwnerUser,
} from '@/lib/auth'
import { signalAccount } from '@/lib/account-durability'
import { writeGroupFile, writeMailboxFile, purgeUserFiles } from '@/lib/entity-store'
import { join } from 'path'
import { rmSync } from 'fs'
import { db } from '@/lib/db'
import { dbDir } from '@/lib/paths'

// BUGFIX (standalone cwd): resolve through the project root — the
// standalone server chdir's into .next/standalone (wiped on rebuild).
const UPLOADS_DIR = join(dbDir(), 'uploads')

/** Best-effort disk unlink for a storage-backed media asset. */
function unlinkBestEffort(storagePath: string | null | undefined): void {
  if (!storagePath) return
  try {
    rmSync(storagePath, { force: true })
  } catch {
    /* best-effort */
  }
}

/** Delete media asset rows (+ disk files) by id set, ignoring missing ones. */
async function purgeMediaAssets(mediaIds: string[]): Promise<void> {
  for (const mediaId of mediaIds) {
    try {
      const asset = await db.mediaAsset.findUnique({ where: { id: mediaId } })
      if (!asset) continue
      unlinkBestEffort(asset.storagePath)
      await db.mediaAsset.delete({ where: { id: mediaId } })
    } catch {
      /* already gone */
    }
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const me = await requireUser(req)

    // AUDIT C6-M2: the owner account IS the site's moderation anchor (owner
    // console, unban powers, ban immunity). Deleting it would leave a live
    // deployment with no owner and let the next `ucxp` registrant claim the
    // role — structural risk, so it is refused outright.
    if (isOwnerUser(me)) {
      throw new HttpError(403, 'THE OWNER ACCOUNT CANNOT BE DELETED — TRANSFER THE ROLE FIRST')
    }

    // ── Re-authentication gate ─────────────────────────────────
    // Test artifacts skip the password check (they are purged immediately).
    if (!me.isTest) {
      // SECURITY (audit M-3): the deletion body is just {password} — tiny.
      assertBoundedBody(req, 4096)
      const body = (await req.json().catch(() => null)) as
        | { password?: string }
        | null
      const password = typeof body?.password === 'string' ? body.password : ''
      if (!password) throw new HttpError(400, 'PASSWORD REQUIRED TO CONFIRM DELETION')
      // SECURITY (audit M-10): this re-auth was previously unthrottled — a
      // hijacked session could brute-force the password offline-style with
      // zero lockout. Same budget as login's per-identifier limiter.
      if (!checkRate(`acct-del:${me.id}`, 10, 15 * 60_000)) {
        throw new HttpError(429, 'TOO MANY ATTEMPTS — TRY AGAIN LATER')
      }
      if (!verifyPassword(password, me.passwordHash)) {
        throw new HttpError(401, 'WRONG PASSWORD')
      }
    }

    // ── Audit trail entry BEFORE the row disappears ────────────
    try {
      await db.securityEvent.create({
        data: {
          userId: me.id,
          kind: 'ACCOUNT_DELETION',
          detail: 'ACCOUNT DELETED — ALL DATA WIPED (LEDGER TOMBSTONED, BANS PRESERVED)',
        },
      })
    } catch {
      /* audit is best-effort */
    }

    // ── Conversations ───────────────────────────────────────────
    const memberships = await db.conversationMember.findMany({
      where: { userId: me.id },
      select: { conversationId: true },
    })
    const myConversationIds = memberships.map((m) => m.conversationId)
    const conversations = myConversationIds.length
      ? await db.conversation.findMany({
          where: { id: { in: myConversationIds } },
          select: { id: true, type: true },
        })
      : []

    // ISA-018/F4: refresh surviving peers' mirrors AFTER the User row (and
    // my messages via cascade) is gone, so no deleted-account ciphertext is
    // left in their JSONC mirrors.
    const refreshMailboxes = new Set<string>()
    const refreshGroups = new Set<string>()

    for (const conv of conversations) {
      if (conv.type === 'DIRECT') {
        // ISA-018: deleting my account must not destroy the peer's copy of
        // the conversation history. Leave the conversation in place for the
        // other member: only MY membership, wrapped keys and (via the User
        // cascade below) MY messages are removed; the peer's messages stay.
        const members = await db.conversationMember.findMany({
          where: { conversationId: conv.id },
          select: { userId: true },
        })
        const otherIds = members.map((m) => m.userId).filter((uid) => uid !== me.id)
        await db.conversationMember.deleteMany({
          where: { conversationId: conv.id, userId: me.id },
        })
        await db.conversationKey.deleteMany({
          where: { conversationId: conv.id, OR: [{ forUserId: me.id }, { fromUserId: me.id }] },
        })
        const remaining = await db.conversationMember.count({
          where: { conversationId: conv.id },
        })
        if (remaining === 0) {
          // Nobody left in the chat — safe to remove the empty shell.
          await db.conversation.delete({ where: { id: conv.id } })
        }
        // Refresh the surviving peer's mailbox mirror after deletion.
        for (const otherId of otherIds) refreshMailboxes.add(otherId)
      } else {
        // GROUP — drop the membership + their wrapped keys, bump the epoch
        // (rotation signal for the remaining members), refresh the mirror.
        await db.conversationMember.deleteMany({
          where: { conversationId: conv.id, userId: me.id },
        })
        await db.conversationKey.deleteMany({
          where: { conversationId: conv.id, forUserId: me.id },
        })
        const remaining = await db.conversationMember.count({
          where: { conversationId: conv.id },
        })
        if (remaining === 0) {
          await db.conversation.delete({ where: { id: conv.id } })
        } else {
          await db.conversation.update({
            where: { id: conv.id },
            data: { keyEpoch: { increment: 1 }, updatedAt: new Date() },
          })
        }
        refreshGroups.add(conv.id)
      }
    }

    // ── Contacts (owner + target edges) ────────────────────────
    // Other users' mailbox mirrors list THEIR contact edges pointing at
    // this account — collect those owners so their files can be refreshed
    // after the edges disappear.
    const contactOwners = await db.contact.findMany({
      where: { targetUserId: me.id },
      select: { ownerId: true },
    })
    await db.contact.deleteMany({
      where: { OR: [{ ownerId: me.id }, { targetUserId: me.id }] },
    })
    for (const row of contactOwners) {
      if (row.ownerId !== me.id) refreshMailboxes.add(row.ownerId)
    }

    // ── Owned media assets + in-flight uploads (with disk files) ──
    const ownedAssets = await db.mediaAsset.findMany({
      where: { ownerId: me.id },
      select: { id: true, storagePath: true },
    })
    await purgeMediaAssets(ownedAssets.map((a) => a.id))
    const uploads = await db.uploadSession.findMany({
      where: { ownerId: me.id },
      select: { id: true },
    })
    await db.uploadSession.deleteMany({ where: { ownerId: me.id } })
    for (const u of uploads) {
      try {
        rmSync(join(UPLOADS_DIR, `${u.id}.bin`), { force: true })
      } catch {
        /* best-effort */
      }
    }

    // ── Matrix link row (bridge service retired — row deletion revokes) ─
    await db.matrixLink.deleteMany({ where: { userId: me.id } })

    // ── Sessions (all of them — including this one) ────────────
    await db.session.deleteMany({ where: { userId: me.id } })

    // ── Wrapped keys — every row BY or FOR this user (FK safety) ─
    // ConversationKey has RESTRICT foreign keys to User on both the
    // wrapper and the wrappee, so every row referencing the account
    // must be removed before the User row itself can go.
    await db.conversationKey.deleteMany({
      where: { OR: [{ forUserId: me.id }, { fromUserId: me.id }] },
    })

    // ── Ledger tombstone + entity-store purge ──────────────────
    // KEEP KeyTransparencyEntry rows (hash-chain integrity, no plaintext
    // PII) and KEEP BanRecords (ban enforcement survives deletion).
    await signalAccount(me, 'DELETED', { force: true })
    purgeUserFiles(me.id, me.username)

    // ── The row itself (cascades anything left behind) ─────────
    await db.user.delete({ where: { id: me.id } })

    // Refresh surviving peers' mirrors now that my messages are gone.
    for (const uid of refreshMailboxes) {
      if (uid !== me.id) await writeMailboxFile(uid)
    }
    for (const cid of refreshGroups) await writeGroupFile(cid)

    const res = NextResponse.json({ deleted: true })
    return clearSessionCookie(res, req)
  } catch (err) {
    return errorResponse(err)
  }
}
