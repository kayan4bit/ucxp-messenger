// UCXP — read-only audit of live production data before any redeploy.
// Answers the REDEPLOY SAFETY WARNING question: is there at-rest-sealed
// data (TOTP secrets, team message bodies) that a fresh vault key would
// make unreadable? NEVER writes. NEVER prints secrets or message bodies.
import pg from 'pg'

const url = process.argv[2]
if (!url || !/^postgres(?:ql)?:\/\//.test(url)) {
  console.error('usage: node scripts/audit-live-data.mjs <postgres-url>')
  process.exit(1)
}
const client = new pg.Client({ connectionString: url, ssl: { rejectUnauthorized: false } })
await client.connect()

const q = async (sql, values = []) => (await client.query(sql, values)).rows

const users = await q(
  `SELECT id, username, "isTest", "totpEnabled", "totpSecret" IS NOT NULL AS has_totp_secret,
          "createdAt" FROM "User" ORDER BY "createdAt" ASC`
)
console.log('== User rows ==')
for (const u of users) {
  console.log(
    `  ${u.username ?? '(no handle)'}  isTest=${u.isTest}  totpEnabled=${u.totpEnabled}  hasTotpSecret=${u.has_totp_secret}  created=${u.createdAt?.toISOString?.() ?? u.createdAt}`
  )
}

const teams = await q(`SELECT id, name, "createdAt" FROM "Team" ORDER BY "createdAt"`)
console.log('== Teams ==')
for (const t of teams) console.log(`  ${t.id}  ${t.name}  created=${t.createdAt?.toISOString?.() ?? t.createdAt}`)

const tm = await q(`SELECT COUNT(*)::int AS n FROM "TeamMessage"`)
const tc = await q(`SELECT COUNT(*)::int AS n FROM "TeamConversation"`)
const tmm = await q(`SELECT COUNT(*)::int AS n FROM "TeamMember"`)
console.log(`== Team data ==`)
console.log(`  TeamMessage=${tm[0].n}  TeamConversation=${tc[0].n}  TeamMember=${tmm[0].n}`)

const encrypted = await q(
  `SELECT COUNT(*)::int AS n FROM "TeamMessage" WHERE "ciphertext" IS NOT NULL`
).catch(() => null)
if (encrypted) console.log(`  TeamMessage with ciphertext=${encrypted[0].n}`)

// Any other sealed-looking content columns (body starts with a sealed marker)?
const sealedSample = await q(
  `SELECT COUNT(*)::int AS n FROM "TeamMessage" WHERE left("ciphertext", 12) = 'ucxp-seal:v'`
).catch(() => null)
if (sealedSample) console.log(`  TeamMessage sealed-body rows=${sealedSample[0].n}`)

const tombstones = await q(`SELECT COUNT(*)::int AS n FROM "LedgerEntry" WHERE op = 'DELETED'`).catch(() => null)
console.log(`== Sync ledger DELETED tombstones: ${tombstones ? tombstones[0].n : 'n/a (no LedgerEntry table)'}`)

const tables = await q(
  `SELECT relname AS t, n_live_tup AS rows FROM pg_stat_user_tables ORDER BY n_live_tup DESC LIMIT 15`
)
console.log('== Table row estimates ==')
for (const t of tables) console.log(`  ${t.t}: ~${t.rows}`)

await client.end()
console.log('AUDIT COMPLETE (read-only)')
