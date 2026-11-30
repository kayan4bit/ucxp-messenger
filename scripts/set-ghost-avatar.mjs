// Set the UCXP PROJECT avatar on ghost through the app's own PATCH
// /api/users path (ledger SYNC + entity-store mirror included), then
// verify the DB column and the db/accounts/<id>.json tier carry it.
import { readFileSync } from 'node:fs'
import { PrismaClient } from '@prisma/client'

const BASE = 'http://127.0.0.1:3000'
const db = new PrismaClient()

const png = readFileSync('/tmp/ucxp-ghost-avatar.png')
const dataUrl = `data:image/png;base64,${png.toString('base64')}`
console.log(`avatar data-url length: ${dataUrl.length} chars (cap 400000)`)

// 1) login as ghost (owner password)
const loginRes = await fetch(`${BASE}/api/auth/login`, {
  method: 'POST',
  headers: { 'content-type': 'application/json', origin: BASE },
  body: JSON.stringify({ email: '@ghost', password: 'GHOST-UCXP-2026!' }),
})
if (!loginRes.ok) throw new Error(`login failed: HTTP ${loginRes.status}`)
const { sessionToken } = await loginRes.json()
console.log('login ok (username @ghost + owner password)')

// 2) PATCH the avatar
const patchRes = await fetch(`${BASE}/api/users`, {
  method: 'PATCH',
  headers: {
    'content-type': 'application/json',
    authorization: `Bearer ${sessionToken}`,
    origin: BASE,
  },
  body: JSON.stringify({ avatar: dataUrl }),
})
if (!patchRes.ok) {
  throw new Error(`avatar patch failed: HTTP ${patchRes.status} ${await patchRes.text()}`)
}
const patched = await patchRes.json()
console.log(`patch ok — avatar length on wire: ${patched?.user?.avatar?.length ?? 0}`)

// 3) verify DB + disk tier
const u = await db.user.findUnique({ where: { username: 'ghost' } })
console.log('DB avatar length:', u.avatar?.length ?? 0)
console.log('display name:', JSON.stringify(u.displayName))
const { readEntityFile } = await import('./lib/entity-file.mjs')
const accFile = readEntityFile(`db/accounts/${u.id}.json`)
console.log('tier file avatar length:', accFile.avatar?.length ?? 0, '| version:', accFile.version)

await db.$disconnect()
console.log('DONE — ghost pfp restored as UCXP PROJECT logo')
