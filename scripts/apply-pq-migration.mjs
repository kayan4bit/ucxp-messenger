import { readFileSync } from 'fs'
import pg from 'pg'
const conf = readFileSync('.persistence.conf', 'utf8')
const url = conf.match(/UCXP_PG_URL='([^']+)'/)[1]
const client = new pg.Client({ connectionString: url, ssl: { rejectUnauthorized: false } })
await client.connect()
const stmts = [
  `ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "pqSigningPubKey" TEXT`,
  `ALTER TABLE "Message" ADD COLUMN IF NOT EXISTS "signaturePq" TEXT`,
  `ALTER TABLE "Prekey" ADD COLUMN IF NOT EXISTS "pqPubJwk" TEXT`,
  `ALTER TABLE "Prekey" ADD COLUMN IF NOT EXISTS "pqSignature" TEXT`,
  `ALTER TABLE "ConversationKey" ADD COLUMN IF NOT EXISTS "wrapMode" TEXT`,
]
for (const s of stmts) {
  await client.query(s)
  console.log('ok', s.slice(0, 60))
}
await client.end()
