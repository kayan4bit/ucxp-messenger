import { PrismaClient } from '@prisma/client'
const db = new PrismaClient()
const convs = await db.conversation.findMany({ include: { members: { include: { user: { select: { username: true } } } }, messages: { select: { id: true, sender: { select: { username: true } }, kind: true, createdAt: true }, orderBy: { createdAt: 'asc' } } } })
for (const c of convs) {
  console.log('CONV', c.id, c.type, c.name || '(direct)', 'created', c.createdAt.toISOString())
  console.log('  members:', c.members.map(m => `${m.user.username}(${m.role})`).join(', '))
  for (const m of c.messages) console.log('  msg', m.id.slice(0,8), m.kind, 'from', m.sender.username, m.createdAt.toISOString())
}
const media = await db.mediaAsset.count()
console.log('MEDIA:', media)
await db.$disconnect()
