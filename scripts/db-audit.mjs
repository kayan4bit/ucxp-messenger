import { PrismaClient } from '@prisma/client';
const p = new PrismaClient();
const users = await p.user.count();
const sessions = await p.session.count();
const prekeys = await p.prekey.count();
const msgs = await p.message.count();
let matrix = 0; try { matrix = await p.matrixLink.count(); } catch {}
const names = await p.user.findMany({ select: { username: true, createdAt: true }, orderBy: { createdAt: 'asc' } });
console.log(JSON.stringify({ users, sessions, prekeys, msgs, matrix, names: names.map(n => n.username + '@' + n.createdAt.toISOString().slice(0,10)) }, null, 2));
await p.$disconnect();
