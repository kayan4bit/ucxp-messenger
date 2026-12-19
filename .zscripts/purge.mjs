import { PrismaClient } from '@prisma/client'
const db = new PrismaClient()
for (const m of ['messageEnvelope','message','notificationEvent','conversationMember','conversation','preKey','clientDevice','session','asset']) {
  const n = await db[m].deleteMany()
  console.log(m, n.count)
}
const u = await db.user.deleteMany()
console.log('user', u.count)
await db.$disconnect()
