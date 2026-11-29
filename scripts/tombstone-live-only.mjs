// One-shot: sticky DELETED tombstone for a live-only test account so the
// deploy-time pull (sync-live-db merge) skips it forever.
import { createHash } from 'node:crypto'
import { PrismaClient } from '@prisma/client'

const TARGETS = [
  { id: 'cmwrpiqnp000hpg0afmfcsp5h', username: 'sumrandom', email: 'sumrandom@ucxp.local' },
]
const db = new PrismaClient()
const chainHash = (prev, kind, uid, payload) =>
  createHash('sha256').update(`${prev}|${kind}|${uid}|${payload}`).digest('hex')

for (const t of TARGETS) {
  const existing = await db.accountLedger.findFirst({
    where: { userId: t.id },
    orderBy: { createdAt: 'desc' },
  })
  if (existing?.kind === 'DELETED') {
    console.log(`${t.username}: tombstone already present`)
    continue
  }
  const prevHash = existing?.hash ?? 'GENESIS'
  const payload = 'null'
  const hash = chainHash(prevHash, 'DELETED', t.id, payload)
  await db.accountLedger.create({
    data: {
      userId: t.id,
      email: t.email,
      username: t.username,
      kind: 'DELETED',
      payload,
      prevHash,
      hash,
    },
  })
  console.log(`${t.username}: tombstone appended (prev=${prevHash.slice(0, 10)}…)`)
}

// Verify every touched chain.
for (const t of TARGETS) {
  const rows = await db.accountLedger.findMany({
    where: { userId: t.id },
    orderBy: { createdAt: 'asc' },
  })
  let prev = 'GENESIS'
  let ok = true
  for (const r of rows) {
    const expect = chainHash(prev, r.kind, r.userId, r.payload)
    if (r.prevHash !== prev || r.hash !== expect) {
      ok = false
      break
    }
    prev = r.hash
  }
  console.log(`${t.username}: ledger verify ok=${ok} entries=${rows.length}`)
}
await db.$disconnect()
