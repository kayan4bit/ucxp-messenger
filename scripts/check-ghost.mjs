import { PrismaClient } from '@prisma/client'
const db = new PrismaClient({ datasourceUrl: 'file:' + process.cwd() + '/db/custom.db' })
const g = await db.user.findUnique({ where: { username: 'ghost' }, select: { avatar: true, displayName: true, settings: true } })
console.log('ghost displayName:', g?.displayName, 'avatarLen:', g?.avatar?.length ?? 0, 'settings:', g?.settings)
await db.$disconnect()
