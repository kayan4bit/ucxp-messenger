// Read-only: recent security events + session state — reconstructs
// exactly what happened on the user's recent sign-in attempts.
import pg from 'pg'

const url = process.argv[2]
const client = new pg.Client({ connectionString: url, ssl: { rejectUnauthorized: false } })

try {
  await client.connect()

  console.log('── recent security events (latest 25) ──')
  const ev = await client.query(`
    SELECT e.kind, e.detail, e."createdAt", u.username
    FROM "SecurityEvent" e LEFT JOIN "User" u ON u.id = e."userId"
    ORDER BY e."createdAt" DESC LIMIT 25`)
  for (const r of ev.rows) {
    console.log(`  ${r.createdAt?.toISOString?.() ?? r.createdAt}  @${r.username ?? '?'}  ${r.kind}  ${r.detail ?? ''}`)
  }

  console.log('\n── live sessions per user ──')
  const sess = await client.query(`
    SELECT u.username, count(*) AS n, max(s."createdAt") AS latest
    FROM "Session" s JOIN "User" u ON u.id = s."userId"
    GROUP BY u.username ORDER BY latest DESC`)
  for (const r of sess.rows) {
    console.log(`  @${r.username}: ${r.n} session(s), latest ${r.latest?.toISOString?.() ?? r.latest}`)
  }

  console.log('\n── accounts with vault present ──')
  const v = await client.query(`
    SELECT username, length("vaultBlob") AS blob_len, "lastSeenAt"
    FROM "User" ORDER BY "lastSeenAt" DESC NULLS LAST`)
  for (const r of v.rows) {
    console.log(`  @${r.username}  vault=${r.blob_len ?? 'NULL'}  lastSeen=${r.lastSeenAt?.toISOString?.() ?? 'never'}`)
  }
} catch (e) {
  console.error('FAILED:', e.message)
  process.exit(1)
} finally {
  await client.end().catch(() => {})
}
