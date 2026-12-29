// One-off: retroactive DELETED tombstones for the accounts purged on
// 2026-12-29 (the purge ran before the tombstone INSERT was fixed for the
// Postgres AccountLedger shape). Idempotent — skips users that still exist.
import { createHash } from 'node:crypto'
import pg from 'pg'

const url = process.argv[2]
const client = new pg.Client({ connectionString: url, ssl: { rejectUnauthorized: false } })

const PURGED = [
  ['cmwrph26x0000pco0cg68s18o', 'alphatest'],
  ['cmwrphidp0007pco0vihlvd2g', 'betatest'],
  ['cmwrre0c3000mpcsjqhwrn3ky', 'probealpha'],
  ['cmwrre0ds000tpcsjywmm6o85', 'probebeta'],
  ['cmwtqbw7v0006n4rrmjk69jr5', 'qatester1795466388'],
  ['cmwtqdcfm000xn4rr6kxxb22p', 'qapeer1795466456'],
  ['cmy4neuce0041nw0v832ba2sc', 'kayan_erkama_real'],
]

try {
  await client.connect()
  for (const [id, username] of PURGED) {
    const exists = await client.query(`SELECT 1 FROM "User" WHERE id = $1`, [id])
    if (exists.rowCount > 0) {
      console.log(`@${username} still exists — skip`)
      continue
    }
    const already = await client.query(
      `SELECT 1 FROM "AccountLedger" WHERE "userId" = $1 AND kind = 'DELETED'`,
      [id],
    )
    if (already.rowCount > 0) {
      console.log(`@${username} already tombstoned — skip`)
      continue
    }
    const body = JSON.stringify({ v: 1, id, username, reason: 'test-account-purge' })
    const hash = createHash('sha256').update(`GENESIS|DELETED|${id}|${body}`).digest('hex')
    await client.query(
      `INSERT INTO "AccountLedger" ("id","userId","username","kind","payload","prevHash","hash","createdAt")
       VALUES (concat('tomb-', md5(random()::text)), $1, $2, 'DELETED', $3, 'GENESIS', $4, now())`,
      [id, username, body, hash],
    )
    console.log(`tombstoned @${username}`)
  }
} catch (e) {
  console.error('FAILED:', e.message)
  process.exit(1)
} finally {
  await client.end().catch(() => {})
}
