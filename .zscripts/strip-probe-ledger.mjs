import { PrismaClient } from '@prisma/client'
const db = new PrismaClient()
const l = await db.accountLedger.deleteMany({ where: { username: 'goldprobe2026' } })
const s = await db.securityEvent.deleteMany({ where: { detail: { contains: 'goldprobe2026' } } })
const kt = await db.keyTransparencyEntry.deleteMany({ where: { userId: { startsWith: 'cmx7' } } })
console.log('ledger:', l.count, 'securityEvents:', s.count, 'kt:', kt.count)
await db.$disconnect()
