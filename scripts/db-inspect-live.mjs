// Read-only production DB inspection — answers:
//  1) how many accounts exist (and which look like test accounts)
//  2) is the user's account locked / banned / rate-limited into lockdown
//  3) how big is the database (2 GB plan limit?)
//  4) row counts of the heaviest tables
// No writes. Safe to run any time.
import pg from 'pg'

const url = process.argv[2]
if (!url) {
  console.error('usage: node scripts/db-inspect-live.mjs <postgres-url>')
  process.exit(1)
}

const client = new pg.Client({ connectionString: url, ssl: { rejectUnauthorized: false } })

const q = (text) => client.query(text)

try {
  await client.connect()

  const size = await q(`SELECT pg_size_pretty(pg_database_size(current_database())) AS db_size,
                               pg_database_size(current_database()) AS db_bytes`)
  console.log('DATABASE SIZE:', size.rows[0].db_size, `(${size.rows[0].db_bytes} bytes)`)

  const users = await q(`SELECT username, "displayName", status,
                                 "failedLoginCount", "lockedUntil", "createdAt", "lastSeenAt"
                          FROM "User" ORDER BY "createdAt" ASC`)
  console.log(`\nUSERS (${users.rows.length}):`)
  for (const u of users.rows) {
    const locked = u.lockedUntil && new Date(u.lockedUntil) > new Date() ? ` LOCKED-UNTIL ${u.lockedUntil}` : ''
    console.log(
      `  @${u.username}  "${u.displayName}"  ${u.status}  fails=${u.failedLoginCount}${locked}  created=${u.createdAt?.toISOString?.() ?? u.createdAt}`
    )
  }

  const counts = await q(`SELECT
      (SELECT count(*) FROM "Session") AS sessions,
      (SELECT count(*) FROM "Message") AS messages,
      (SELECT count(*) FROM "Conversation") AS conversations,
      (SELECT count(*) FROM "ConversationMember") AS conv_members,
      (SELECT count(*) FROM "MediaAsset") AS media,
      (SELECT count(*) FROM "AccountLedger") AS ledger,
      (SELECT count(*) FROM "SecurityEvent") AS security_events,
      (SELECT count(*) FROM "Team") AS teams,
      (SELECT count(*) FROM "TeamMessage") AS team_messages,
      (SELECT count(*) FROM "TeamMember") AS team_members,
      (SELECT count(*) FROM "Prekey") AS prekeys,
      (SELECT count(*) FROM "KeyTransparencyEntry") AS kt_entries,
      (SELECT count(*) FROM "PushSubscription") AS push_subs,
      (SELECT count(*) FROM "StatusUpdate") AS status_updates`)
  console.log('\nTABLE COUNTS:', JSON.stringify(counts.rows[0], null, 2))

  const bigTables = await q(`SELECT relname AS table_name,
                                     pg_size_pretty(pg_total_relation_size(c.oid)) AS total_size,
                                     pg_total_relation_size(c.oid) AS bytes
                              FROM pg_class c
                              JOIN pg_namespace n ON n.oid = c.relnamespace
                              WHERE n.nspname = current_schema() AND c.relkind = 'r'
                              ORDER BY pg_total_relation_size(c.oid) DESC
                              LIMIT 12`)
  console.log('\nBIGGEST TABLES:')
  for (const t of bigTables.rows) console.log(`  ${t.table_name.padEnd(28)} ${t.total_size.padEnd(10)} (${t.bytes} bytes)`)

  const vaultBlob = await q(`SELECT username, length("vaultBlob") AS vault_len
                             FROM "User" WHERE "vaultBlob" IS NOT NULL ORDER BY vault_len DESC LIMIT 8`)
  console.log('\nVAULT BLOB SIZES (top):')
  for (const v of vaultBlob.rows) console.log(`  @${v.username}: ${v.vault_len} chars`)
} catch (e) {
  console.error('INSPECT FAILED:', e.message)
  process.exit(1)
} finally {
  await client.end().catch(() => {})
}
