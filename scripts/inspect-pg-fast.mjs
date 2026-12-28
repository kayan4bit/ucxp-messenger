// Fast pass: per table, ONE query that ORs LIKE 'enc1:%' across text columns.
import pg from 'pg'

const url = process.env.PG_URL
const client = new pg.Client({ connectionString: url, ssl: { rejectUnauthorized: false }, statement_timeout: 25000 })
await client.connect()

const tablesRes = await client.query(
  `SELECT table_name FROM information_schema.tables WHERE table_schema='public' ORDER BY table_name`,
)
for (const { table_name } of tablesRes.rows) {
  try {
    const countRes = await client.query(`SELECT COUNT(*)::int AS n FROM "${table_name}"`)
    const colsRes = await client.query(
      `SELECT column_name FROM information_schema.columns
       WHERE table_schema='public' AND table_name=$1
         AND (data_type LIKE 'text%' OR data_type LIKE 'character%')
         AND column_name NOT IN ('id','hash','prevHash','userId','ownerId','username','conversationId','senderId','code')`,
      [table_name],
    )
    const cols = colsRes.rows.map((r) => r.column_name)
    let sealedInfo = ''
    if (cols.length > 0) {
      const or = cols.map((c) => `"${c}" LIKE 'enc1:%'`).join(' OR ')
      const sealedRes = await client.query(
        `SELECT COUNT(*)::int AS n FROM "${table_name}" WHERE ${or}`,
      )
      if (sealedRes.rows[0].n > 0) sealedInfo = `  << SEALED=${sealedRes.rows[0].n}`
    }
    console.log(`${table_name}: ${countRes.rows[0].n} rows${sealedInfo}`)
  } catch (e) {
    console.log(`${table_name}: ERROR ${e.message}`)
  }
}
await client.end()
console.log('DONE')
