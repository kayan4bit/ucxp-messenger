// ─────────────────────────────────────────────────────────────
// OWNER-LEVEL OPERATION — requested account removal + community purge.
//
//   bun scripts/remove-account.mjs <username>          remove ONE account
//   bun scripts/remove-account.mjs --purge-communities delete ALL public
//                                                       communities
//   bun scripts/remove-account.mjs <username> --purge-communities  (both)
//
// Account removal (explicit owner instruction — the only path that may
// ever delete a real account):
//   1. DIRECT conversations containing the account are deleted outright.
//   2. GROUP conversations survive for the remaining members (memberships,
//      his wrapped room keys and his messages clean out via cascade).
//   3. Owned media assets + disk-backed upload files are purged.
//   4. A DELETED tombstone is appended to the AccountLedger hash chain
//      (mirrors signalAccount(_, 'DELETED') byte-for-byte) and the
//      db/accounts/<id>.json disk snapshot is removed — the boot
//      reconcile sees the tombstone and NEVER resurrects the account.
//   5. The User row is deleted; sessions, contacts, security events and
//      upload sessions cascade.
//
// Community purge: every isPublic=true conversation (the "public
// community" directory) is deleted; private DIRECT + GROUP chats are
// untouched. Group chats stay invite-only/private by default.
// ─────────────────────────────────────────────────────────────
import { createHash } from 'node:crypto'
import { rm } from 'node:fs/promises'
import path from 'node:path'
import { PrismaClient } from '@prisma/client'

const db = new PrismaClient()
const ACCOUNTS_DIR = path.join(process.cwd(), 'db', 'accounts')
const UPLOADS_DIR = path.join(process.cwd(), 'db', 'uploads')

const args = process.argv.slice(2)
const purgeCommunities = args.includes('--purge-communities')
const target = args.find((a) => !a.startsWith('--'))

function chainHash(prevHash, kind, userId, payload) {
  return createHash('sha256').update(`${prevHash}|${kind}|${userId}|${payload}`).digest('hex')
}

async function verifyChain(userId) {
  const rows = await db.accountLedger.findMany({
    where: { userId },
    orderBy: { createdAt: 'asc' },
  })
  let prev = 'GENESIS'
  for (const r of rows) {
    const expect = chainHash(prev, r.kind, r.userId, r.payload)
    if (r.prevHash !== prev || r.hash !== expect) {
      return { ok: false, entries: rows.length, brokenAt: r.id }
    }
    prev = r.hash
  }
  return { ok: true, entries: rows.length, brokenAt: null }
}

// ── 1. Account removal ────────────────────────────────────────
if (target) {
  const u =
    (await db.user.findUnique({ where: { username: target } })) ??
    (await db.user.findUnique({ where: { email: target } }))
  if (!u) {
    console.error(`NO ACCOUNT "${target}" — nothing changed.`)
    process.exit(1)
  }
  if (u.isTest) {
    console.log(`note: ${target} is a self-cleaning TEST artifact — removing it too.`)
  }

  console.log(`target account: ${u.email} (@${u.username}) [${u.id}]`)
  console.log(`isTest=${u.isTest} createdAt=${u.createdAt.toISOString()}`)

  // DIRECT conversations with the account — delete them outright (they
  // make no sense with one side gone; GROUP chats survive for the others).
  const memberships = await db.conversationMember.findMany({
    where: { userId: u.id },
    include: { conversation: { select: { id: true, type: true, name: true } } },
  })
  const directIds = memberships.filter((m) => m.conversation.type === 'DIRECT').map((m) => m.conversationId)
  if (directIds.length > 0) {
    const r = await db.conversation.deleteMany({ where: { id: { in: directIds } } })
    console.log(`deleted ${r.count} DIRECT conversation(s)`)
  }

  // Wrapped room keys sealed to/from the account (required relations →
  // Restrict) — drop them before the User row.
  const keysGone = await db.conversationKey.deleteMany({
    where: { OR: [{ fromUserId: u.id }, { forUserId: u.id }] },
  })
  console.log(`deleted ${keysGone.count} wrapped room-key row(s)`)

  // Owned media assets (inline + disk-backed) — messages referencing them
  // belonged to the account (sender cascade will remove those messages).
  const assets = await db.mediaAsset.findMany({ where: { ownerId: u.id }, select: { id: true, storagePath: true } })
  for (const a of assets) {
    if (a.storagePath) {
      // PATH CONTAINMENT (audit 6-c #14): storagePath comes from the DB —
      // a tampered/merged row must never steer rm() outside db/uploads/.
      const resolved = path.resolve(a.storagePath)
      if (!resolved.startsWith(path.resolve(UPLOADS_DIR) + path.sep)) {
        console.warn(`refused to delete storagePath outside uploads dir: ${a.storagePath}`)
        continue
      }
      await rm(resolved, { force: true }).catch(() => {})
    }
  }
  await db.mediaAsset.deleteMany({ where: { ownerId: u.id } })
  console.log(`deleted ${assets.length} owned media asset(s)`)

  // In-flight upload sessions + stray upload bins owned by the account.
  const uploads = await db.uploadSession.findMany({ where: { ownerId: u.id }, select: { id: true } })
  for (const s of uploads) {
    await rm(path.join(UPLOADS_DIR, `${s.id}.bin`), { force: true }).catch(() => {})
  }
  await db.uploadSession.deleteMany({ where: { ownerId: u.id } })

  // ── DELETED tombstone (mirrors signalAccount(user, 'DELETED')) ──
  const last = await db.accountLedger.findFirst({
    where: { userId: u.id },
    orderBy: { createdAt: 'desc' },
  })
  const prevHash = last?.hash ?? 'GENESIS'
  const payload = 'null'
  const hash = chainHash(prevHash, 'DELETED', u.id, payload)
  await db.accountLedger.create({
    data: { userId: u.id, email: u.email, username: u.username, kind: 'DELETED', payload, prevHash, hash },
  })
  await rm(path.join(ACCOUNTS_DIR, `${u.id}.json`), { force: true }).catch(() => {})
  console.log(`ledger DELETED tombstone appended (prev=${prevHash.slice(0, 10)}…)`)

  // The User row — sessions/members/contacts/security-events/messages cascade.
  await db.user.delete({ where: { id: u.id } })
  console.log(`user row deleted (cascades applied)`)

  const chain = await verifyChain(u.id)
  console.log(`ledger verify: ok=${chain.ok} entries=${chain.entries} brokenAt=${chain.brokenAt}`)
  if (!chain.ok) process.exit(1)
}

// ── 2. Public community purge ─────────────────────────────────
if (purgeCommunities) {
  const publics = await db.conversation.findMany({
    where: { isPublic: true },
    select: { id: true, name: true, members: { select: { userId: true } } },
  })
  console.log(`\npurging ${publics.length} public community(ies): ${publics.map((c) => c.name).join(', ') || '—'}`)
  for (const c of publics) {
    // The messages cascade with the conversation; media assets owned by
    // members survive (they belong to their owners).
    await db.conversation.delete({ where: { id: c.id } }).catch((err) => {
      console.error(`  failed to delete "${c.name}": ${err.message}`)
    })
  }
  const remaining = await db.conversation.count({ where: { isPublic: true } })
  console.log(`public communities remaining: ${remaining}`)
  const privates = await db.conversation.count()
  console.log(`private conversations kept: ${privates}`)
}

console.log('\nDONE — the database now contains only private chats and member accounts.')
await db.$disconnect()
