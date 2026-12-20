import { PrismaClient } from '@prisma/client'
const db = new PrismaClient()
const convs = await db.conversation.findMany({
  include: {
    members: { include: { user: { select: { username: true } } } },
    messages: { select: { id: true, senderId: true, kind: true, createdAt: true, sender: { select: { username: true } } } },
  },
})
for (const c of convs) {
  console.log(
    JSON.stringify({
      id: c.id,
      type: c.type,
      name: c.name,
      pub: c.isPublic,
      createdAt: c.createdAt,
      members: c.members.map((m) => m.user.username),
      msgCount: c.messages.length,
      msgs: c.messages.map((m) => m.sender.username + ":" + m.kind),
      lastMsg: c.messages.at(-1)?.createdAt ?? null,
    }),
  )
}
await db.$disconnect()
