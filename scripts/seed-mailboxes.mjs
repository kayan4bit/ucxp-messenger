import { PrismaClient } from '@prisma/client'
import { createHash } from 'node:crypto'
import { writeFileSync, renameSync } from 'node:fs'
import { join } from 'node:path'
const db = new PrismaClient()
const ROOT = '/home/z/my-project'
function atomic(p, c) { writeFileSync(p + '.tmp', c, 'utf8'); renameSync(p + '.tmp', p) }
function canonical(v) {
  if (v === null || v === undefined) return 'null'
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`
  if (typeof v === 'object') { return `{${Object.keys(v).sort().map(k => `${JSON.stringify(k)}:${canonical(v[k])}`).join(',')}}` }
  return JSON.stringify(v)
}
async function main() {
  const users = await db.user.findMany()
  for (const u of users) {
    const contacts = await db.contact.findMany({ where: { ownerId: u.id }, orderBy: { createdAt: 'asc' } })
    const convs = await db.conversation.findMany({ where: { type: 'DIRECT', members: { some: { userId: u.id } } }, include: { members: { select: { userId: true } } } })
    const conversations = []
    for (const conv of convs) {
      const peerId = conv.members.find(m => m.userId !== u.id)?.userId ?? null
      const rows = await db.message.findMany({ where: { conversationId: conv.id }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 500 })
      rows.reverse()
      conversations.push({ id: conv.id, peerId, name: null, messages: rows.map(m => ({ id: m.id, kind: m.kind, senderId: m.senderId, ciphertext: m.ciphertext, iv: m.iv, signature: m.signature, mediaId: m.mediaId, replyToId: m.replyToId, ttlSeconds: m.ttlSeconds, createdAt: m.createdAt.toISOString() })) })
    }
    const body = { version: 1, userId: u.id, contacts: contacts.map(c => ({ targetUserId: c.targetUserId, nickname: c.nickname, createdAt: c.createdAt.toISOString() })), conversations }
    const digest = createHash('sha256').update(canonical(body)).digest('hex')
    const file = {}
    for (const k of Object.keys(body).sort()) file[k] = body[k]
    file.digest = digest
    atomic(join(ROOT, 'db', 'messages', `${u.id}.json`), JSON.stringify(file, null, 2))
    console.log('seeded mailbox', u.username, u.id)
  }
  await db.$disconnect()
}
main().catch(e => { console.error(e); process.exit(1) })
