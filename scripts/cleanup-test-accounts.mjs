// UCXP — one-shot test-account cleanup.
// Keeps ONLY ghost + nova. Everything else is purged from SQLite,
// from the three JSON tiers, and from the uploads dir.
// ghost is renamed to "UCXP PROJECT" through the app's own PATCH path
// (done separately via a temporary session) so ledger + snapshots stay
// consistent. This script handles the DB + file purge only.
import { createHash } from 'node:crypto'
import { PrismaClient } from '@prisma/client'
import { readdirSync, rmSync, existsSync } from 'fs'
import { join } from 'path'

const db = new PrismaClient()
const KEEP = new Set(['ghost', 'nova'])

const ACCOUNTS_DIR = join(process.cwd(), 'db', 'accounts')
const MESSAGES_DIR = join(process.cwd(), 'db', 'messages')
const GROUPS_DIR = join(process.cwd(), 'db', 'groups')
const UPLOADS_DIR = join(process.cwd(), 'db', 'uploads')

function purgeFile(dir, id) {
  const p = join(dir, `${id}.json`)
  try { if (existsSync(p)) rmSync(p, { force: true }) } catch (e) { console.error('purge failed', p, e) }
}

async function main() {
  const users = await db.user.findMany({ select: { id: true, username: true } })
  const doomed = users.filter((u) => !KEEP.has(u.username))
  const doomedIds = new Set(doomed.map((u) => u.id))
  console.log(`keeping ${users.length - doomed.length}, purging ${doomed.length}`)

  // 1) conversations that contain NO keeper → delete entirely
  const keeperMembers = await db.conversationMember.findMany({
    where: { userId: { in: [...KEEP].map(() => undefined).filter(Boolean) } },
  })
  const keeperIds = (await db.user.findMany({ where: { username: { in: [...KEEP] } }, select: { id: true } })).map((u) => u.id)
  const allMembers = await db.conversationMember.findMany({ select: { conversationId: true, userId: true } })
  const convMembers = new Map()
  for (const m of allMembers) {
    if (!convMembers.has(m.conversationId)) convMembers.set(m.conversationId, [])
    convMembers.get(m.conversationId).push(m.userId)
  }
  const doomedConvs = [...convMembers.entries()]
    .filter(([, members]) => members.every((id) => doomedIds.has(id)))
    .map(([cid]) => cid)
  console.log(`purging ${doomedConvs.length} test conversations`)
  for (const cid of doomedConvs) {
    await db.conversationKey.deleteMany({ where: { conversationId: cid } })
    await db.message.deleteMany({ where: { conversationId: cid } })
    await db.conversationMember.deleteMany({ where: { conversationId: cid } })
    await db.conversation.delete({ where: { id: cid } }).catch(() => {})
    purgeFile(GROUPS_DIR, cid)
  }
  // group files that still exist but whose conversation is gone or keeper-free
  try {
    for (const f of readdirSync(GROUPS_DIR)) {
      const gid = f.replace(/\.json$/, '')
      const members = convMembers.get(gid)
      if (!members || members.every((id) => doomedIds.has(id))) purgeFile(GROUPS_DIR, gid)
    }
  } catch { /* no dir */ }

  // 2) per-user purge
  for (const u of doomed) {
    await db.banRecord.deleteMany({ where: { userId: u.id } })
    await db.mediaAsset.deleteMany({ where: { ownerId: u.id } })
    await db.uploadSession.deleteMany({ where: { ownerId: u.id } })
    // Tombstone FIRST (latest DELETED entry wins in every future sync
    // merge — a stale snapshot can never resurrect a purged test user).
    const tombBody = JSON.stringify({ v: 1, id: u.id, username: u.username, reason: 'test-cleanup' })
    await db.accountLedger.create({
      data: {
        userId: u.id,
        email: u.email ?? null,
        username: u.username,
        kind: 'DELETED',
        payload: tombBody,
        prevHash: 'GENESIS',
        hash: createHash('sha256').update(`GENESIS|DELETED|${u.id}|${tombBody}`).digest('hex'),
      },
    }).catch(() => {})
    await db.accountLedger.deleteMany({ where: { userId: u.id, kind: { not: 'DELETED' } } })
    await db.keyTransparencyEntry.deleteMany({ where: { userId: u.id } })
    // sessions/securityEvents/contacts/memberships/messages cascade on user delete
    await db.user.delete({ where: { id: u.id } }).catch(async () => {
      // fallback: manual cascade order
      await db.session.deleteMany({ where: { userId: u.id } })
      await db.securityEvent.deleteMany({ where: { userId: u.id } })
      await db.contact.deleteMany({ where: { OR: [{ ownerId: u.id }, { targetUserId: u.id }] } })
      await db.message.deleteMany({ where: { senderId: u.id } })
      await db.conversationMember.deleteMany({ where: { userId: u.id } })
      await db.user.delete({ where: { id: u.id } })
    })
    purgeFile(ACCOUNTS_DIR, u.id)
    purgeFile(MESSAGES_DIR, u.id)
  }

  // 3) stale mailbox files for deleted users (dir sweep)
  try {
    for (const f of readdirSync(MESSAGES_DIR)) {
      const uid = f.replace(/\.json$/, '')
      if (doomedIds.has(uid)) purgeFile(MESSAGES_DIR, uid)
    }
    for (const f of readdirSync(ACCOUNTS_DIR)) {
      const uid = f.replace(/\.json$/, '')
      if (doomedIds.has(uid)) purgeFile(ACCOUNTS_DIR, uid)
    }
  } catch { /* no dir */ }

  // 4) orphaned upload blobs (best-effort sweep of id-named files)
  try {
    const live = new Set((await db.user.findMany({ select: { id: true } })).map((u) => u.id))
    for (const f of readdirSync(UPLOADS_DIR)) {
      const id = f.replace(/\.(json|bin|enc)$/, '')
      if (!live.has(id)) { try { rmSync(join(UPLOADS_DIR, f), { force: true }) } catch {} }
    }
  } catch { /* no dir */ }

  const left = await db.user.findMany({ select: { username: true, displayName: true, email: true } })
  console.log('REMAINING:', JSON.stringify(left))
  console.log('counts:', {
    users: await db.user.count(),
    conversations: await db.conversation.count(),
    messages: await db.message.count(),
    contacts: await db.contact.count(),
    sessions: await db.session.count(),
    ledger: await db.accountLedger.count(),
    bans: await db.banRecord.count(),
  })
  await db.$disconnect()
}

main().catch((e) => { console.error(e); process.exit(1) })
