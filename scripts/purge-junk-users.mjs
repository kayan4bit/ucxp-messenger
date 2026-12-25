#!/usr/bin/env node
// ─────────────────────────────────────────────────────────────
// purge-junk-users.mjs <sqlite-file-url>
//
// Removes test-junk accounts (ring*, mauk/mbuk/mcuk messaging-test users)
// and every row that references them, so a packaged db never ships junk
// to production (hydration is create-only — junk rows would SURVIVE a
// deploy). Vault folders of those users are handled separately
// (untracked, deleted at test time).
// ─────────────────────────────────────────────────────────────
import { PrismaClient } from '@prisma/client'

const url = process.argv[2]
if (!url || !/^file:/.test(url)) {
  console.error('usage: node scripts/purge-junk-users.mjs file:/path/to/custom.db')
  process.exit(1)
}
const p = new PrismaClient({ datasources: { db: { url } } })

const JUNK = ['ringa%', 'ringb%', 'mauk%', 'mbuk%', 'mcuk%']

;(async () => {
  const junk = await p.user.findMany({
    where: { OR: JUNK.map((pat) => ({ username: { startsWith: pat.replace('%', '') } })) },
    select: { id: true, username: true },
  })
  // username startsWith per pattern
  const ids = junk.filter((u) => /^(ring|mauk|mbuk|mcuk)/.test(u.username ?? '')).map((u) => u.id)
  console.log(`junk users found: ${ids.length}`, junk.map((u) => u.username).join(','))

  for (const id of ids) {
    const convs = await p.conversationMember.findMany({ where: { userId: id }, select: { conversationId: true } })
    const convIds = convs.map((c) => c.conversationId)
    if (convIds.length) {
      await p.message.deleteMany({ where: { conversationId: { in: convIds } } })
      await p.conversationKey.deleteMany({ where: { conversationId: { in: convIds } } })
      await p.conversationMember.deleteMany({ where: { conversationId: { in: convIds } } })
      await p.conversation.deleteMany({ where: { id: { in: convIds } } })
    }
    await p.contact.deleteMany({ where: { OR: [{ ownerId: id }, { targetUserId: id }] } })
    await p.session.deleteMany({ where: { userId: id } })
    await p.blockRecord.deleteMany({ where: { OR: [{ blockerId: id }, { blockedId: id }] } })
    await p.user.deleteMany({ where: { id } })
  }

  const counts = {
    users: await p.user.count(),
    messages: await p.message.count(),
    conversations: await p.conversation.count(),
  }
  console.log('  remaining:', JSON.stringify(counts))
  await p.$disconnect()
})().catch((e) => {
  console.error(e)
  process.exit(1)
})
