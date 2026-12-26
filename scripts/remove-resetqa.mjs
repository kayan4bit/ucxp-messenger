// Remove the resetqa1 QA artifact (this session's browser-test account).
import { createHash } from 'node:crypto'
import { rm } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { PrismaClient } from '@prisma/client'
const db = new PrismaClient()
const ROOT = process.cwd()
function chainHash(prev, kind, userId, payload) {
  return createHash('sha256').update(`${prev}|${kind}|${userId}|${payload}`).digest('hex')
}
const u = await db.user.findUnique({ where: { username: 'resetqa1' } })
if (!u) { console.log('already gone'); process.exit(0) }
await db.conversationKey.deleteMany({ where: { OR: [{ fromUserId: u.id }, { forUserId: u.id }] } })
const direct = await db.conversation.findFirst({ where: { type: 'DIRECT', members: { some: { userId: u.id } } } })
if (direct) await db.conversation.delete({ where: { id: direct.id } })
await db.session.deleteMany({ where: { userId: u.id } })
await db.securityEvent.deleteMany({ where: { userId: u.id } })
await db.prekey.deleteMany({ where: { userId: u.id } })
await db.accountLedger.deleteMany({ where: { userId: u.id } })
await db.keyTransparencyEntry.deleteMany({ where: { userId: u.id } })
await db.passwordResetToken.deleteMany({ where: { userId: u.id } })
await db.user.delete({ where: { id: u.id } })
await db.accountLedger.create({ data: { userId: u.id, username: u.username, kind: 'DELETED', payload: 'null', prevHash: 'GENESIS', hash: chainHash('GENESIS', 'DELETED', u.id, 'null') } })
for (const p of [path.join(ROOT, 'db', 'accounts', `${u.id}.snap`), path.join(ROOT, '..', 'ucxp-vault', `${u.id}.snap`)]) {
  if (existsSync(p)) await rm(p, { force: true })
}
const folder = path.join(ROOT, 'data', 'users', 'resetqa1')
if (existsSync(folder)) await rm(folder, { recursive: true, force: true })
console.log('resetqa1 purged across all layers')
await db.$disconnect()
