import { PrismaClient } from '@prisma/client'
const p = new PrismaClient()
const a = await p.user.findUnique({ where: { username: 'uijourneya' }, select: { id: true } })
const b = await p.user.findUnique({ where: { username: 'uijourneyb' }, select: { id: true } })
const convs = await p.conversation.findMany({
  where: { members: { some: { userId: { in: [a.id, b.id] } } } },
  include: { _count: { select: { messages: true, members: true } } },
})
for (const c of convs) console.log('conv', c.id, 'type', c.type, 'members', c._count.members, 'msgs', c._count.messages)
await p.$disconnect()
