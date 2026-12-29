// One-off pre-deploy safety check (read-only): confirms the keeper set
// carries nothing sealed at rest (TOTP secrets, team bodies) so shipping
// without the live .vault-at-rest.key remains harmless — same contract as
// the 2026-12-27/28 redeploy waves.
import pg from 'pg'

const url = process.argv[2]
const client = new pg.Client({ connectionString: url, ssl: { rejectUnauthorized: false } })

try {
  await client.connect()
  const totp = await client.query(`SELECT username FROM "User" WHERE "totpEnabled" = true`)
  console.log('TOTP enabled:', totp.rows.length === 0 ? 'none (safe)' : totp.rows.map((r) => '@' + r.username).join(', '))
  const teamMsgs = await client.query(`SELECT count(*)::int AS n FROM "TeamMessage"`)
  console.log('team messages:', teamMsgs.rows[0].n, teamMsgs.rows[0].n === 0 ? '(safe)' : '(CHECK: sealed bodies exist)')
  const teamKeys = await client.query(`SELECT count(*)::int AS n FROM "TeamKeyWrap"`)
  console.log('team key wraps:', teamKeys.rows[0].n)
  const users = await client.query(`SELECT username, "totpPending" FROM "User" ORDER BY username`)
  console.log('keepers:', users.rows.map((r) => '@' + r.username).join(', '))
} catch (e) {
  console.error('FAILED:', e.message)
  process.exit(1)
} finally {
  await client.end().catch(() => {})
}
