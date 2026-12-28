// ONE-TIME MIGRATION — seed the remote PostgreSQL store from the
// freshly restored JSONC vault (data/). Runs hydrateFromDisk() against
// DATABASE_URL from .persistence.conf and prints verification counts.
import { readFileSync } from 'node:fs'

const conf = readFileSync('.persistence.conf', 'utf8')
const url = conf.match(/DATABASE_URL\s*=\s*"?([^"\s]+)"?/)?.[1]
if (!url) throw new Error('no DATABASE_URL in .persistence.conf')
process.env.DATABASE_URL = url

const { PrismaClient } = await import('@prisma/client')
const { hydrateFromDisk } = await import('../src/lib/entity-store.ts')

const counts = await hydrateFromDisk()
console.log('hydration counts:', JSON.stringify(counts))

const p = new PrismaClient()
const [users, teams, teamConvs, teamMsgs, convs, msgs, groups] = await Promise.all([
  p.user.count(),
  p.team.count(),
  p.teamConversation.count(),
  p.teamMessage.count(),
  p.conversation.count(),
  p.message.count(),
  p.conversationMember.count(),
])
console.log(
  `users=${users} teams=${teams} teamConvs=${teamConvs} teamMsgs=${teamMsgs} convs=${convs} msgs=${msgs} members=${groups}`,
)
const names = await p.user.findMany({ select: { username: true, displayName: true } })
for (const u of names) console.log(`  user: @${u.username} (${u.displayName})`)
await p.$disconnect()
console.log('POSTGRES SEED: DONE')
