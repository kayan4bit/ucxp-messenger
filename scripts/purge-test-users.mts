#!/usr/bin/env tsx
// Purge test-battery user artifacts from the live sandbox DB + vault,
// calling the app's OWN deletion helpers (signalAccount ledger chain +
// purgeUserFiles vault cleanup) so the data hygiene is identical to
// /api/account DELETE. KEEP-LIST: owner + real humans + qa-verify team.
import { PrismaClient } from '@prisma/client'

const KEEP = new Set(['ucxpproject', 'ucxpofficial', 'ucxp', 'memo', 'kayan_erkama_real'])
const TEST_PATTERNS = [
  /^user[abc]my/, // e2e probe users (userbmy…, usercmy…)
  /^rva[0-9a-z]+$/, /^rvb[0-9a-z]+$/, // relay-revoke battery
  /^ma[0-9a-z]+$/, /^mb[0-9a-z]+$/, /^mc[0-9a-z]+$/, // "Msg ma/mb/mc" triples
  /^m[abc]ma3zbr$/, // mama3zbr family (relay-revoke battery)
  /^test_(mia|noah)$/, // messaging battery
  /^uijourney[ab]$/, // this session's UI journey users
]

const p = new PrismaClient()
const users = await p.user.findMany({ select: { id: true, username: true } })
const targets = users.filter((u) => u.username && !KEEP.has(u.username) && TEST_PATTERNS.some((re) => re.test(u.username!)))
console.log(`purging ${targets.length} test user(s):`, targets.map((t) => t.username).join(', '))

// App's own helpers (hash-chained ledger + disk snapshot + vault files)
const { signalAccount } = await import('../src/lib/account-durability.ts')
const { purgeUserFiles } = await import('../src/lib/entity-store.ts')

for (const u of targets) {
  // Wrapped keys both directions, memberships, contacts, sessions, prekeys
  await p.conversationKey.deleteMany({ where: { OR: [{ forUserId: u.id }, { fromUserId: u.id }] } })
  await p.conversationMember.deleteMany({ where: { userId: u.id } })
  await p.contact.deleteMany({ where: { OR: [{ ownerId: u.id }, { targetUserId: u.id }] } })
  await p.session.deleteMany({ where: { userId: u.id } })
  await p.pushSubscription.deleteMany({ where: { userId: u.id } })
  await p.uploadSession.deleteMany({ where: { ownerId: u.id } })
  await p.matrixLink.deleteMany({ where: { userId: u.id } })
  await p.passwordResetToken.deleteMany({ where: { userId: u.id } })
  await p.statusPost.deleteMany({ where: { userId: u.id } })
  // DIRECT conversations they were in — delete leftover rows
  const solo = await p.conversation.findMany({
    where: { type: 'DIRECT', members: { some: { userId: u.id } } },
    select: { id: true },
  })
  for (const c of solo) {
    await p.message.deleteMany({ where: { conversationId: c.id } })
    await p.conversation.delete({ where: { id: c.id } }).catch(() => undefined)
  }
  // Ledger tombstone via the app's own chain-aware helper
  await signalAccount(u as never, 'DELETED', { force: true })
  // Vault folder + index entry
  try { purgeUserFiles(u.id, u.username) } catch (err) { console.warn('  vault purge warn:', (err as Error).message) }
  await p.user.delete({ where: { id: u.id } })
  console.log('  deleted:', u.username)
}
await p.$disconnect()
console.log('done')
