import { PrismaClient } from '@prisma/client';
const db = new PrismaClient();
async function main() {
  const users = await db.user.findMany({ select: { id: true, username: true, displayName: true, isTest: true, status: true, createdAt: true } });
  console.log(JSON.stringify(users, null, 1));
  console.log('TOTAL:', users.length);
}
main().finally(() => process.exit(0));
