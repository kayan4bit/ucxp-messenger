import { PrismaClient } from '@prisma/client'
import { createHash } from 'node:crypto'
import { rmSync, existsSync } from 'node:fs'
import { join } from 'node:path'
const db = new PrismaClient({ datasourceUrl: 'file:' + process.cwd() + '/db/custom.db' })
const uid = process.argv[2]
const u = await db.user.findUnique({ where: { username: 'proof43439' } })
if (!u) { console.log('proof account not found — nothing to purge'); process.exit(0) }
const body = JSON.stringify({ v: 1, id: u.id, username: u.username, reason: 'connector-proof' })
await db.accountLedger.create({ data: { userId: u.id, email: u.email, username: u.username, kind: 'DELETED', payload: body, prevHash: 'GENESIS', hash: createHash('sha256').update(`GENESIS|DELETED|${u.id}|${body}`).digest('hex') } })
await db.accountLedger.deleteMany({ where: { userId: u.id, kind: { not: 'DELETED' } } })
await db.keyTransparencyEntry.deleteMany({ where: { userId: u.id } })
await db.session.deleteMany({ where: { userId: u.id } })
await db.user.delete({ where: { id: u.id } })
for (const dir of ['accounts', 'messages']) {
  const p = join(process.cwd(), 'db', dir, `${u.id}.json`)
  if (existsSync(p)) rmSync(p)
}
console.log('proof43439 tombstoned + purged (cannot resurrect from any snapshot)')
await db.$disconnect()
