import { readFileSync } from 'node:fs';
import pg from 'pg';
const url = readFileSync('.persistence.conf','utf8').match(/^DATABASE_URL=(.+)$/m)[1].trim();
const c = new pg.Client({ connectionString: url });
await c.connect();
const cols = await c.query("select column_name from information_schema.columns where table_name='vault_objects'");
console.log('vault_objects cols:', cols.rows.map(r=>r.column_name).join(', '));
const counts = {};
for (const t of ['Team','TeamMember','TeamMessage','TeamConversation','WebAuthnCredential','StatusPost','User','Message','Session']) {
  const r = await c.query(`select count(*)::int as n from "${t}"`);
  counts[t] = r.rows[0].n;
}
console.log('counts:', JSON.stringify(counts));
await c.end();
