import { PrismaClient } from '@prisma/client'
const db = new PrismaClient()
const users = await db.user.findMany({ select: { id: true, username: true, email: true, status: true } })
console.log('USERS:', JSON.stringify(users))
const convs = await db.conversation.findMany({
  select: {
    id: true,
    type: true,
    name: true,
    isPublic: true,
    members: { select: { user: { select: { username: true } } } },
  },
})
console.log(
  'CONVS:',
  JSON.stringify(
    convs.map((c) => ({ id: c.id, type: c.type, name: c.name, pub: c.isPublic, members: c.members.map((m) => m.user.username) })),
  ),
)
console.log('MESSAGES total:', await db.message.count())
const contacts = await db.contact.findMany({
  include: { owner: { select: { username: true } }, target: { select: { username: true } } },
})
console.log('CONTACTS:', JSON.stringify(contacts.map((c) => `${c.owner.username}->${c.target.username}`)))
console.log('SESSIONS:', await db.session.count())
const ledger = await db.accountLedger.findMany({ orderBy: { createdAt: 'asc' }, select: { userId: true, username: true, kind: true } })
console.log('LEDGER:', JSON.stringify(ledger.map((l) => `${l.username ?? l.userId}:${l.kind}`)))
await db.$disconnect()
