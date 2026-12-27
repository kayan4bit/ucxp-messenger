// Mint Bob's session, socket into the relay, send a call invite into the
// Alice<->Bob DIRECT conversation. Alice's LIVE browser gets the ring.
import { webcrypto as crypto } from 'node:crypto'
console.log('BOOT')
import { PrismaClient } from '@prisma/client'
import { io } from 'socket.io-client'
const db = new PrismaClient()
console.log('DB-AFTER-IMPORT')
const alice = await db.user.findFirst({ where: { username: 'alicewave1137' } })
const bob = await db.user.findFirst({ where: { username: 'bobwave1168' } })
if (!alice || !bob) { console.log('MISSING ACCOUNTS'); process.exit(1) }
const m = await db.conversationMember.findFirst({ where: { userId: alice.id } })
let direct = null
for (const mm of await db.conversationMember.findMany({ where: { userId: alice.id } })) {
  const conv = await db.conversation.findUnique({ where: { id: mm.conversationId }, include: { members: true } })
  if (conv?.type === 'DIRECT' && conv.members.some((x) => x.userId === bob.id)) { direct = conv; break }
}
if (!direct) { console.log('NO DIRECT CONV'); process.exit(1) }
const tok = 'minted-' + crypto.randomUUID().replace(/-/g, '')
await db.session.create({ data: { userId: bob.id, token: tok, userAgent: 'ring-probe', expiresAt: new Date(Date.now() + 300_000) } })
const s = io('http://localhost:3005', { transports: ['websocket'] })
await new Promise((r) => s.on('connect', r))
await new Promise((r) => s.on('erk:auth:ok', r))
s.emit('erk:auth', { token: tok })
const callId = crypto.randomUUID()
s.emit('erk:call:invite', { conversationId: direct.id, callId, kind: 'audio', quality: '1080p' })
console.log('INVITE SENT callId=' + callId)
// wait for a hangup reply (Alice declining) or 40s
await new Promise((r) => {
  s.on('erk:call:hangup', (p) => { console.log('HANGUP RECEIVED reason=' + (p && p.reason)); r() })
  setTimeout(r, 40000)
})
s.disconnect(); process.exit(0)
