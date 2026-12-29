import { PrismaClient } from '@prisma/client';

const db = new PrismaClient();

async function main() {
  // Raw SQL via Prisma to inspect the vault mirror table
  const table = process.env.UCXP_PG_TABLE || 'vault_objects';
  const rows = await db.$queryRawUnsafe(
    `SELECT path, tombstoned, bytes, updated_at FROM ${table} ORDER BY path`
  ) as Array<{ path: string; tombstoned: boolean; bytes: number; updated_at: Date }>;
  const out = rows.map(r => `${r.tombstoned ? 'TOMB' : 'LIVE'} ${String(r.bytes).padStart(7)} ${r.path}`);
  process.stdout.write(out.join('\n') + '\n');
  process.stdout.write(`TOTAL vault rows: ${rows.length} (live: ${rows.filter(r => !r.tombstoned).length})\n`);

  const teams = await db.team.findMany({ include: { members: { include: { user: { select: { username: true } } } } } });
  for (const t of teams) {
    process.stdout.write(`TEAM ${t.slug} (${t.name}): ${t.members.map(m => m.user?.username).join(', ')}\n`);
  }
  const counts = {
    conversations: await db.conversation.count(),
    messages: await db.message.count(),
    sessions: await db.session.count(),
  };
  process.stdout.write(JSON.stringify(counts) + '\n');
  await db.$disconnect();
}

main().catch((e) => {
  process.stderr.write('ERROR: ' + (e?.message ?? String(e)) + '\n');
  process.exitCode = 1;
});
