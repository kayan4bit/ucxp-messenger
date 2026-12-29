import { PrismaClient } from '@prisma/client'
const db = new PrismaClient()
const users = await db.user.findMany({ where: { username: { in: ['pqgamma7f3a', 'pqdelta7f3a'] } }, select: { username: true, pqSigningPubKey: true } })
console.log(users.map((u) => `${u.username}:dsa=${!!u.pqSigningPubKey}`).join(' '))
const p = await db.prekey.findMany({ where: { user: { username: { in: ['pqgamma7f3a', 'pqdelta7f3a'] } } }, select: { keyId: true, isOneTime: true, pqPubJwk: true, pqSignature: true, user: { select: { username: true } } } })
console.log('prekeys', p.length, 'withPQ', p.filter((x) => x.pqPubJwk).length, 'withSig', p.filter((x) => x.pqSignature).length)
await db.$disconnect()
