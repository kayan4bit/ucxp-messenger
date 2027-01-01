// Hydration test helper: wipes the given user + ALL conversations/messages/
// contacts from SQLite (JSON tiers on disk stay intact) so the next boot
// must restore everything from db/accounts/*.json + db/messages/*.json +
// db/groups/*.json.
import { PrismaClient } from '@prisma/client'
if (process.env.UCXP_CONFIRM_WIPE_ALL !== '1') {
  console.error('Refusing to run: this wipes all conversations and messages. Set UCXP_CONFIRM_WIPE_ALL=1 to confirm.')
  process.exit(1)
}
const p = new PrismaClient({ datasources: { db: { url: process.env.DATABASE_URL ?? 'file:/home/z/my-project/db/custom.db' } } })
const target = process.argv[2]

;(async () => {
  await p.message.deleteMany({})
  await p.conversationKey.deleteMany({})
  await p.conversationMember.deleteMany({})
  await p.conversation.deleteMany({})
  await p.contact.deleteMany({})
  if (target) {
    await p.session.deleteMany({ where: { userId: target } })
    await p.user.deleteMany({ where: { id: target } })
  }
  const counts = {
    users: await p.user.count(),
    messages: await p.message.count(),
    conversations: await p.conversation.count(),
    contacts: await p.contact.count(),
  }
  console.log('  wiped. remaining:', JSON.stringify(counts))
  await p.$disconnect()
})().catch((e) => { console.error(e); process.exit(1) })
