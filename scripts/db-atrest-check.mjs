import { PrismaClient } from '@prisma/client'
const db = new PrismaClient()
const totp = await db.user.count({ where: { totpEnabled: true } })
const teams = await db.team.count()
const teamMsgs = await db.teamMessage.count().catch(() => -1)
const teamMembers = await db.teamMember.count().catch(() => -1)
console.log(JSON.stringify({ totpUsers: totp, teams, teamMembers, teamMsgs }))
await db.$disconnect()
