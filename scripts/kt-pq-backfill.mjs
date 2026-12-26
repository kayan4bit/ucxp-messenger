// Legacy KT rows predate the pqKey column: their hashes were 3-field.
// Backfill: re-hash every row 4-field (pqKey='none' for legacy keys) and
// re-chain from GENESIS, so the 4-field verifier passes on the whole chain.
import { createHash } from 'node:crypto'
import { PrismaClient } from '@prisma/client'
import { fileURLToPath } from 'node:url'
const db = new PrismaClient()
async function main() {
  const users = await db.keyTransparencyEntry.groupBy({ by: ['userId'] })
  for (const { userId } of users) {
    const rows = await db.keyTransparencyEntry.findMany({ where: { userId }, orderBy: { seq: 'asc' } })
    let prev = 'GENESIS'
    for (const e of rows) {
      const pq = e.pqKey ?? 'none'
      const hash = createHash('sha256').update(`${prev}|${e.identityKey}|${e.signingKey}|${pq}`).digest('hex')
      await db.keyTransparencyEntry.update({
        where: { id: e.id },
        data: { pqKey: pq, prevHash: prev, hash },
      })
      prev = hash
    }
    console.log(`user ${userId.slice(-6)}: re-chained ${rows.length} entries`)
  }
  console.log('KT backfill complete (4-field hashing everywhere).')
}
main().finally(() => db.$disconnect())
