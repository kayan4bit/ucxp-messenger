import { PrismaClient } from '@prisma/client';

const db = new PrismaClient();

async function main() {
  const users = await db.user.findMany({
    select: { id: true, username: true, displayName: true, isTest: true, status: true, createdAt: true },
    orderBy: { createdAt: 'asc' },
  });
  const out = JSON.stringify(users, null, 1);
  process.stdout.write(out + '\n');
  process.stderr.write(`TOTAL: ${users.length}\n`);
  await db.$disconnect();
}

main().catch((e) => {
  process.stderr.write('ERROR: ' + (e?.message ?? String(e)) + '\n');
  process.exitCode = 1;
});
