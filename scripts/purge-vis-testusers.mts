// Purge remaining test-battery users (team e2e aa/bb, call-ring pairs)
// via the app's own deletion helpers — same hygiene as /api/account DELETE.
import { PrismaClient } from '@prisma/client'

const PATTERNS = [/^aa[0-9a-z]+$/, /^bb[0-9a-z]+$/, /^ring[ab]/]
const KEEP = new Set(['ucxpproject', 'ucxpofficial', 'ucxp', 'memo', 'kayan_erkama_real'])

const p = new PrismaClient()
const users = await p.user.findMany({ select: { id: true, username: true } })
const targets = users.filter((u) => u.username && !KEEP.has(u.username) && PATTERNS.some((re) => re.test(u.username)))
console.log(`purging ${targets.length}:`, targets.map((t) => t.username).join(', '))

const { signalAccount } = await import('../src/lib/account-durability.ts')
const { purgeUserFiles } = await import('../src/lib/entity-store.ts')

for (const u of targets) {
  await p.conversationKey.deleteMany({ where: { OR: [{ forUserId: u.id }, { fromUserId: u.id }] } })
  await p.conversationMember.deleteMany({ where: { userId: u.id } })
  await p.session.deleteMany({ where: { userId: u.id } })
  // messages cascade via the User relation (onDelete: Cascade)
  await signalAccount(u.id, 'purge', `test-battery cleanup ${u.username}`)
  await purgeUserFiles(u.id)
  await p.user.delete({ where: { id: u.id } })
  console.log('purged', u.username)
}
// drop conversations that lost all their members
await p.conversation.deleteMany({ where: { members: { none: {} } } })
await p.$disconnect()
console.log('done')
