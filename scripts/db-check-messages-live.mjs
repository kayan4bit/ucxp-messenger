// Read-only: conversations + message counts on live PG
import pg from 'pg'

const url = process.argv[2]
const client = new pg.Client({ connectionString: url, ssl: { rejectUnauthorized: false } })
const q = (t, p = []) => client.query(t, p)

await client.connect()
const convs = await q(`
  SELECT c.id, c.type, c."createdAt",
         (SELECT count(*) FROM "Message" m WHERE m."conversationId" = c.id) AS msgs,
         (SELECT max(m."createdAt") FROM "Message" m WHERE m."conversationId" = c.id) AS last_at
  FROM "Conversation" c ORDER BY c."createdAt" ASC`)
console.log(`CONVERSATIONS (${convs.rows.length}):`)
for (const c of convs.rows) {
  const members = await q(`SELECT u.username FROM "ConversationMember" cm
    JOIN "User" u ON u.id = cm."userId" WHERE cm."conversationId" = $1`, [c.id])
  console.log(`  ${c.id.slice(0, 8)}… ${c.type}  msgs=${c.msgs}  members=[${members.rows.map((r) => r.username).join(', ')}]  last=${c.last_at ?? 'none'}`)
}
const total = await q(`SELECT count(*)::int AS n FROM "Message"`)
const latest = await q(`SELECT id, "conversationId", "senderId", kind, "createdAt" FROM "Message" ORDER BY "createdAt" DESC LIMIT 12`)
console.log(`\nTOTAL MESSAGES: ${total.rows[0].n}`)
console.log('LATEST 12:')
for (const m of latest.rows) {
  const u = await q(`SELECT username FROM "User" WHERE id = $1`, [m.senderId])
  console.log(`  ${m.createdAt.toISOString()} conv=${m.conversationId.slice(0, 8)} from=@${u.rows[0]?.username ?? '?'} kind=${m.kind}`)
}
await client.end()
