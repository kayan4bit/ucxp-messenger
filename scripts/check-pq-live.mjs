import { PrismaClient } from '@prisma/client'
const db = new PrismaClient()
const msgs = await db.message.findMany({ orderBy: { createdAt: 'desc' }, take: 3, select: { id: true, signature: true, signaturePq: true, createdAt: true, sender: { select: { username: true, pqSigningPubKey: true } } } })
for (const m of msgs) console.log(m.sender.username, 'ecdsa:', !!m.signature, 'dsa:', !!m.signaturePq, 'senderDsa:', !!m.sender.pqSigningPubKey)
const keys = await db.conversationKey.findMany({ orderBy: { createdAt: 'desc' }, take: 5, select: { wrapMode: true, pqCt: true, keyVersion: true, forUser: { select: { username: true } } } })
for (const k of keys) console.log('key', k.forUser.username, 'mode:', k.wrapMode, 'pqCt:', !!k.pqCt, 'v', k.keyVersion)
const users = await db.user.findMany({ select: { username: true, pqSigningPubKey: true, pqPubKey: true } })
console.log('users:', users.map(u => `${u.username}:dsa=${!!u.pqSigningPubKey},kem=${!!u.pqPubKey}`).join(' '))
await db.$disconnect()
