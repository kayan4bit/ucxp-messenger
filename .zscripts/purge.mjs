import { PrismaClient } from '@prisma/client'
if (process.env.UCXP_CONFIRM_WIPE_ALL !== '1') {
  console.error('Refusing to run: this wipes every account. Set UCXP_CONFIRM_WIPE_ALL=1 to confirm.')
  process.exit(1)
}
const db = new PrismaClient()
for (const m of ['messageEnvelope','message','notificationEvent','conversationMember','conversation','preKey','clientDevice','session','asset']) {
  const n = await db[m].deleteMany()
  console.log(m, n.count)
}
const u = await db.user.deleteMany()
console.log('user', u.count)
await db.$disconnect()
