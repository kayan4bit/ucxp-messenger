// Inspect the production Postgres: count enc1: (at-rest sealed) values per table,
// list tables + row counts, and check for bridge/snapshot tables.
import pg from 'pg'

const url = process.env.PG_URL
if (!url) {
  console.error('PG_URL not set')
  process.exit(1)
}
const client = new pg.Client({ connectionString: url, ssl: { rejectUnauthorized: false } })
await client.connect()

const tablesRes = await client.query(
  `SELECT table_name FROM information_schema.tables WHERE table_schema='public' ORDER BY table_name`,
)
const tables = tablesRes.rows.map((r) => r.table_name)
console.log('TABLES:', tables.join(', '))

for (const t of tables) {
  const countRes = await client.query(`SELECT COUNT(*)::int AS n FROM "${t}"`)
  console.log(`\n== ${t}: ${countRes.rows[0].n} rows`)
  // sample columns
  const colsRes = await client.query(
    `SELECT column_name, data_type FROM information_schema.columns WHERE table_schema='public' AND table_name=$1 ORDER BY ordinal_position`,
    [t],
  )
  console.log('   cols:', colsRes.rows.map((c) => `${c.column_name}:${c.data_type}`).join(', '))
  // count enc1: sealed values in text columns
  for (const c of colsRes.rows) {
    if (!c.data_type.startsWith('text') && !c.data_type.startsWith('character')) continue
    try {
      const sealed = await client.query(
        `SELECT COUNT(*)::int AS n FROM "${t}" WHERE "${c.column_name}" LIKE 'enc1:%'`,
      )
      if (sealed.rows[0].n > 0) console.log(`   SEALED enc1: ${c.column_name} = ${sealed.rows[0].n}`)
    } catch (e) {
      console.log(`   (col ${c.column_name} not searchable: ${e.message})`)
    }
  }
}
await client.end()
console.log('DONE')
