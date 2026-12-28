// One-off: purge ONLY accounts created in the last N hours (test junk from
// suites accidentally run against the production Postgres). Pre-existing
// users are NEVER touched. Read-only listing first, delete with --yes.
import { PrismaClient } from '@prisma/client'
const db = new PrismaClient()
const HOURS = Number(process.argv.includes('--hours') ? process.argv[process.argv.indexOf('--hours') + 1] : 3)
const YES = process.argv.includes('--yes')
const KEEP = new Set(['ucxpproject', 'kayan_erkama_real', 'memo', 'mehmet', 'ucxpofficial', 'ghost', 'nova'])
const cutoff = new Date(Date.now() - HOURS * 3600_000)
const users = await db.user.findMany({ where: { createdAt: { gte: cutoff } }, select: { id: true, username: true, displayName: true, createdAt: true } })
const doomed = users.filter((u) => !KEEP.has(u.username))
console.log(`created since ${cutoff.toISOString()}: ${users.length}, purging ${doomed.length}`)
for (const u of doomed) console.log(`  - ${u.username} (${u.displayName}) ${u.createdAt.toISOString()}`)
if (!YES) { console.log('DRY RUN — pass --yes to delete'); await db.$disconnect(); process.exit(0) }
for (const u of doomed) {
  const uid = u.id
  const convs = (await db.conversationMember.findMany({ where: { userId: uid }, select: { conversationId: true } })).map((m) => m.conversationId)
  const convMembers = await db.conversationMember.findMany({ where: { conversationId: { in: convs } }, select: { conversationId: true, userId: true } })
  const byConv = new Map()
  for (const m of convMembers) { if (!byConv.has(m.conversationId)) byConv.set(m.conversationId, new Set()); byConv.get(m.conversationId).add(m.userId) }
  const onlyMine = convs.filter((c) => [...byConv.get(c)].every((id) => doomed.some((d) => d.id === id)))
  for (const cid of onlyMine) {
    await db.message.deleteMany({ where: { conversationId: cid } })
    await db.conversationKey.deleteMany({ where: { conversationId: cid } })
    await db.conversationMember.deleteMany({ where: { conversationId: cid } })
    await db.conversation.deleteMany({ where: { id: cid } })
  }
  await db.message.deleteMany({ where: { senderId: uid } })
  await db.session.deleteMany({ where: { userId: uid } })
  await db.pushSubscription.deleteMany({ where: { userId: uid } })
  await db.contact.deleteMany({ where: { OR: [{ ownerId: uid }, { targetUserId: uid }] } })
  await db.blockRecord.deleteMany({ where: { OR: [{ blockerId: uid }, { blockedId: uid }] } })
  await db.securityEvent.deleteMany({ where: { userId: uid } })
  await db.keyTransparencyEntry.deleteMany({ where: { userId: uid } })
  await db.prekey.deleteMany({ where: { userId: uid } })
  await db.passwordResetToken.deleteMany({ where: { userId: uid } })
  await db.privacySetting.deleteMany({ where: { userId: uid } })
  await db.mediaAsset.deleteMany({ where: { ownerId: uid } })
  await db.uploadSession.deleteMany({ where: { ownerId: uid } })
  await db.accountLedger.deleteMany({ where: { userId: uid } })
  // Profile is 1:1 keyed by the same id with onDelete: Cascade — the user
  // delete below removes it (and every other cascade child) automatically.
  await db.user.delete({ where: { id: uid } })
  console.log(`purged ${u.username}`)
}
console.log('DONE')
await db.$disconnect()
