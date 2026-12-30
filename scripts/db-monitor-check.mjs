import { readFileSync } from 'node:fs'
const conf = readFileSync('.persistence.conf', 'utf8')
const m = conf.match(/DATABASE_URL=(\S+)/)
if (m) process.env.DATABASE_URL = m[1]
import { PrismaClient } from '@prisma/client'
const db = new PrismaClient()
const users = await db.user.findMany({ select: { username: true, pqPubKey: true, isTest: true, createdAt: true } })
console.log('USERS(' + users.length + '):', users.map(u => `${u.username}${u.isTest ? '[TEST]' : ''}${u.pqPubKey ? '[PQ]' : ''}@${u.createdAt.toISOString().slice(0, 10)}`).join(', '))
const pqPre = await db.$queryRawUnsafe('SELECT COUNT(*)::int AS n, COUNT("pqPubJwk")::int AS pq FROM "Prekey"')
console.log('PREKEYS:', JSON.stringify(pqPre))
try {
  const wrap = await db.$queryRawUnsafe('SELECT "wrapMode", COUNT(*)::int AS n FROM "ConversationKey" GROUP BY "wrapMode"')
  console.log('WRAP_MODES:', JSON.stringify(wrap))
} catch (e) { console.log('WRAP_MODES_ERR:', String(e).slice(0, 160)) }
const teams = await db.team.findMany({ select: { slug: true, status: true } })
console.log('TEAMS:', JSON.stringify(teams))
const counts = await db.$queryRawUnsafe('SELECT COUNT(*)::int AS n FROM "ConversationKey"')
console.log('CONVERSATION_KEYS:', JSON.stringify(counts))
await db.$disconnect()
