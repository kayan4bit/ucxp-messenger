import { PrismaClient } from '@prisma/client'
const db = new PrismaClient()
const users = await db.user.findMany({ select: { id: true, username: true, displayName: true, isTest: true, status: true, createdAt: true, failedLoginCount: true }, orderBy: { createdAt: 'asc' } })
console.log('USERS:', users.length)
for (const u of users) console.log(JSON.stringify(u))
const ledger = await db.accountLedger.findMany({ select: { userId: true, username: true, kind: true, createdAt: true }, orderBy: { createdAt: 'asc' } })
console.log('LEDGER:', ledger.length)
const byUser = {}
for (const l of ledger) { const k = l.username || l.userId; byUser[k] = (byUser[k] || 0) + 1 }
console.log(JSON.stringify(byUser))
const counts = {
  sessions: await db.session.count(), conversations: await db.conversation.count(),
  messages: await db.message.count(), contacts: await db.contact.count(),
  securityEvents: await db.securityEvent.count(), pushSubs: await db.pushSubscription.count(),
  prekeys: await db.prekey.count(), statusPosts: await db.statusPost.count(),
  blocks: await db.blockRecord.count(), passkeys: await db.webAuthnCredential.count(),
  bans: await db.banRecord.count(),
}
console.log('COUNTS:', JSON.stringify(counts))
await db.$disconnect()
