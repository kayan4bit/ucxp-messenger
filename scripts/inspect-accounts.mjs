// One-off account audit: list users, ledger coverage, find ghosts/probes.
import { PrismaClient } from '@prisma/client'

const db = new PrismaClient()

const users = await db.user.findMany({
  select: {
    id: true, email: true, username: true, displayName: true,
    isTest: true, createdAt: true, lastSeenAt: true,
    lockedUntil: true, failedLoginCount: true,
    _count: { select: { sessions: true, members: true, messages: true } },
  },
  orderBy: { createdAt: 'asc' },
})

const ledger = await db.accountLedger.findMany({
  orderBy: { createdAt: 'asc' },
  select: { userId: true, kind: true, email: true, username: true, createdAt: true },
})

const ledgerByUser = new Map()
for (const e of ledger) ledgerByUser.set(e.userId, e)

console.log(`=== USERS (${users.length}) ===`)
for (const u of users) {
  const l = ledgerByUser.get(u.id)
  console.log(JSON.stringify({
    id: u.id,
    email: u.email,
    username: u.username,
    displayName: u.displayName,
    isTest: u.isTest,
    createdAt: u.createdAt.toISOString(),
    lastSeenAt: u.lastSeenAt ? u.lastSeenAt.toISOString() : null,
    locked: !!u.lockedUntil && u.lockedUntil.getTime() > Date.now(),
    sessions: u._count.sessions,
    conversations: u._count.members,
    messages: u._count.messages,
    ledger: l ? `${l.kind}@${l.createdAt.toISOString()}` : 'NONE',
  }))
}
console.log(`=== LEDGER ENTRIES: ${ledger.length} ===`)
const conversations = await db.conversation.findMany({ select: { id: true, type: true, name: true, isPublic: true, _count: { select: { members: true, messages: true } } } })
console.log(`=== CONVERSATIONS (${conversations.length}) ===`)
for (const c of conversations) console.log(JSON.stringify({ id: c.id, type: c.type, name: c.name, isPublic: c.isPublic, members: c._count.members, messages: c._count.messages }))

await db.$disconnect()
