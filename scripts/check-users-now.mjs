import { PrismaClient } from '@prisma/client'
const db = new PrismaClient({ datasourceUrl: 'file:' + process.cwd() + '/db/custom.db' })
const users = await db.user.findMany({ select: { id: true, username: true, email: true, displayName: true, status: true, createdAt: true } })
console.log('USERS:', JSON.stringify(users))
console.log('messages:', await db.message.count(), 'conversations:', await db.conversation.count(), 'sessions:', await db.session.count())
await db.$disconnect()
