// Inspect the existing vault_objects table on the remote Prisma Postgres.
// Read-only: list the object paths/digests so we can decide whether the
// remote mirror is newer than the local data/ vault before dropping it.
import pg from 'pg'
import { readFileSync } from 'node:fs'

const conf = readFileSync('.persistence.conf', 'utf8')
const url = conf.match(/DATABASE_URL\s*=\s*"?([^"\s]+)"?/)?.[1]
if (!url) throw new Error('no DATABASE_URL in .persistence.conf')

const client = new pg.Client({ connectionString: url })
await client.connect()

// table info
const info = await client.query(`
  SELECT column_name, data_type FROM information_schema.columns
  WHERE table_name = 'vault_objects' ORDER BY ordinal_position
`)
console.log('columns:', info.rows.map(r => `${r.column_name}:${r.data_type}`).join(', '))

const count = await client.query('SELECT count(*)::int AS n FROM vault_objects')
console.log('rows:', count.rows[0].n)

const sample = await client.query(
  `SELECT * FROM vault_objects ORDER BY 1 LIMIT 3`
)
for (const row of sample.rows) {
  const slim = { ...row }
  for (const k of Object.keys(slim)) {
    if (typeof slim[k] === 'string' && slim[k].length > 60) slim[k] = slim[k].slice(0, 57) + '…'
  }
  console.log(JSON.stringify(slim))
}

// newest updated rows
const tsCol = info.rows.some(r => r.column_name === 'updated_at')
  ? 'updated_at' : info.rows.some(r => r.column_name === 'synced_at') ? 'synced_at' : null
if (tsCol) {
  const newest = await client.query(
    `SELECT path, ${tsCol} FROM vault_objects ORDER BY ${tsCol} DESC LIMIT 5`
  )
  console.log('newest synced objects:')
  for (const r of newest.rows) console.log(' ', r.path, r[tsCol])
}
await client.end()
