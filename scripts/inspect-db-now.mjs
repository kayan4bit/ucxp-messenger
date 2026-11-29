// Inspect current DB state: users, sessions, conversations, ledger tail.
import { PrismaClient } from '@prisma/client';

const db = new PrismaClient();

const users = await db.user.findMany({
  orderBy: { createdAt: 'asc' },
  select: {
    id: true, email: true, username: true, displayName: true,
    status: true, isTest: true, createdAt: true, lastSeenAt: true,
    avatar: true, failedLoginCount: true, lockedUntil: true,
  },
});

console.log('=== USERS (' + users.length + ') ===');
for (const u of users) {
  console.log(JSON.stringify({
    id: u.id,
    username: u.username,
    displayName: u.displayName,
    email: u.email,
    status: u.status,
    isTest: u.isTest,
    createdAt: u.createdAt?.toISOString(),
    lastSeenAt: u.lastSeenAt?.toISOString(),
    avatarLen: u.avatar ? u.avatar.length : 0,
    failedLoginCount: u.failedLoginCount,
    lockedUntil: u.lockedUntil?.toISOString() ?? null,
  }));
}

const sessions = await db.session.count();
const convs = await db.conversation.findMany({
  select: { id: true, type: true, name: true, createdAt: true, updatedAt: true },
  orderBy: { updatedAt: 'desc' },
});
console.log('=== SESSIONS:', sessions, '===');
console.log('=== CONVERSATIONS (' + convs.length + ') ===');
for (const c of convs) {
  const members = await db.conversationMember.findMany({
    where: { conversationId: c.id },
    select: { userId: true, role: true },
  });
  const msgCount = await db.message.count({ where: { conversationId: c.id } });
  console.log(JSON.stringify({ ...c, members, msgCount }));
}

const ledger = await db.accountLedger.findMany({
  orderBy: { createdAt: 'asc' },
  select: { userId: true, username: true, email: true, kind: true, createdAt: true },
});
console.log('=== LEDGER (' + ledger.length + ') ===');
for (const l of ledger) {
  console.log(JSON.stringify(l));
}

const contacts = await db.contact.findMany();
console.log('=== CONTACTS (' + contacts.length + ') ===');
for (const c of contacts) console.log(JSON.stringify(c));

await db.$disconnect();
